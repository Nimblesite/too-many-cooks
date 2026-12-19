/// Admin REST endpoints for the VSCode extension.
///
/// The VSIX talks to these endpoints - never touches the DB directly.
/// Streamable HTTP endpoint pushes all state changes in real-time.
/// SHARED: Used by both local and cloud deployments.

import express, { type Express, type Request, type Response } from "express";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { TooManyCooksDb } from "./db-interface.js";
import { EVENT_AGENT_TAGS_CHANGED, EVENT_LOCK_EXPIRED } from "./notifications.js";
import { agentTagsChangedPayload, applyAgentTags } from "./tags.js";
import { lockExpiredPayload, sweepExpiredLocks } from "./lock_expiry.js";
import type { Result } from "./result.js";
import { isRecord } from "./types.js";
import { optionalString } from "./tools/tool_utils.js";
import type { AgentIdentity, AgentPlan, AgentRegistration, DbError, FileLock, Message } from "./types.gen.js";
import {
  agentIdentityToJson,
  agentPlanToJson,
  agentRegistrationToJson,
  dbErrorToJson,
  fileLockToJson,
  messageToJson,
} from "./types-json.js";

/** Logger name for admin push events. */
const ADMIN_LOGGER_NAME: string = "too-many-cooks-admin";

/** [ADMIN-PRUNE] Route, body field and push event for pruning. */
const PRUNE_PATH: string = "/admin/prune";
const PRUNE_BEFORE_FIELD: string = "before";
const PRUNE_EVENT: string = "state_pruned";

/** [AGENT-TAGS] Route and body fields for setting an agent's tags. */
const SET_TAGS_PATH: string = "/admin/set-tags";
const AGENT_NAME_FIELD: string = "agentName";
const TAGS_FIELD: string = "tags";

/** Push events for reset and admin-sent messages. */
const RESET_EVENT: string = "state_reset";
const MESSAGE_SENT_EVENT: string = "message_sent";

/** HTTP status codes used by admin routes. */
const HTTP_BAD_REQUEST: number = 400;
const HTTP_SERVER_ERROR: number = 500;

/** Admin event hub - manages Streamable HTTP transports for pushing real-time events to the VSIX. */
export type AdminEventHub = {
  readonly transports: Map<string, StreamableHTTPServerTransport>;
  readonly servers: Map<string, McpServer>;
  readonly pushEvent: (
    event: string,
    payload: Record<string, unknown>
  ) => void;
};

/** Send a push event to all connected admin servers. */
const sendToServer = async (
  entry: [string, McpServer],
  data: Record<string, unknown>,
  servers: Map<string, McpServer>,
  transports: Map<string, StreamableHTTPServerTransport>
): Promise<void> => {
  const [key, server]: [string, McpServer] = entry;
  console.error(`[TMC] [PUSH] Sending to ${key}`);
  try {
    await server.sendLoggingMessage({
      level: "info",
      logger: ADMIN_LOGGER_NAME,
      data,
    });
    console.error(`[TMC] [PUSH] Sent OK to ${key}`);
  } catch {
    console.error(`[TMC] [PUSH] FAILED ${key}`);
    servers.delete(key);
    transports.delete(key);
  }
};

/** Helper to safely extract body as Record. */
const extractBody = (req: Request): Record<string, unknown> => {
  const body: unknown = req.body;
  return isRecord(body) ? body : {};
};

/** Create an admin event hub for Streamable HTTP push. */
export const createAdminEventHub = (): AdminEventHub => {
  const transports: Map<string, StreamableHTTPServerTransport> = new Map<string, StreamableHTTPServerTransport>();
  const servers: Map<string, McpServer> = new Map<string, McpServer>();

  const pushEvent: AdminEventHub["pushEvent"] = (
    event: string,
    payload: Record<string, unknown>
  ): void => {
    console.error(
      `[TMC] [PUSH] ${event} -> ${String(servers.size)} server(s), ${String(transports.size)} transport(s)`
    );
    const data: Record<string, unknown> = {
      event,
      timestamp: Date.now(),
      payload,
    };
    const pushes: ReadonlyArray<Promise<void>> = [...servers.entries()].map(
      async (entry: [string, McpServer]): Promise<void> => {
        await sendToServer(entry, data, servers, transports);
      }
    );
    Promise.all(pushes).catch((error: unknown): void => {
      console.error(`[TMC] [PUSH] ${event} delivery failed: ${String(error)}`);
    });
  };

  return { transports, servers, pushEvent };
};

/** Send an error response. */
const sendError = (res: Response, code: number, message: string): void => {
  res.status(code).send(message);
};

/** Send a database error as an HTTP error response. */
const sendDbError = (res: Response, code: number, error: DbError): void => {
  sendError(res, code, JSON.stringify(dbErrorToJson(error)));
};

/** Extract a required string field, sending a 400 response when absent. */
const requireStringField = (res: Response, body: Record<string, unknown>, field: string): string | null => {
  const value: string | null = optionalString(body, field);
  if (value === null) {
    sendError(res, HTTP_BAD_REQUEST, `${field} required`);
  }
  return value;
};

/** Register GET /admin/status route. */
const registerStatusRoute = (
  app: Express,
  db: TooManyCooksDb,
  onLockExpired: (lock: FileLock) => void,
): void => {
  app.get("/admin/status", async (_req: Request, res: Response) => {
    await sweepExpiredLocks(db, onLockExpired);
    const agentsResult: Result<readonly AgentIdentity[], DbError> = await db.listAgents();
    const agents: Array<Record<string, unknown>> = agentsResult.ok
      ? agentsResult.value.map(agentIdentityToJson)
      : [];
    const locksResult: Result<readonly FileLock[], DbError> = await db.listLocks();
    const locks: Array<Record<string, unknown>> = locksResult.ok
      ? locksResult.value.map(fileLockToJson)
      : [];
    const plansResult: Result<readonly AgentPlan[], DbError> = await db.listPlans();
    const plans: Array<Record<string, unknown>> = plansResult.ok
      ? plansResult.value.map(agentPlanToJson)
      : [];
    const messagesResult: Result<readonly Message[], DbError> = await db.listAllMessages();
    const messages: Array<Record<string, unknown>> = messagesResult.ok
      ? messagesResult.value.map(messageToJson)
      : [];
    res
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ agents, locks, plans, messages }));
  });
};

/** Register POST /admin/delete-lock route. */
const registerDeleteLockRoute = (app: Express, db: TooManyCooksDb, hub: AdminEventHub): void => {
  registerDeleteRoute(
    app,
    hub,
    "/admin/delete-lock",
    "filePath",
    "lock_released",
    (value: string): Record<string, unknown> => ({ file_path: value }),
    async (value: string): Promise<Result<void, DbError>> => await db.adminDeleteLock(value)
  );
};

/** Register POST /admin/delete-agent route. */
const registerDeleteAgentRoute = (app: Express, db: TooManyCooksDb, hub: AdminEventHub): void => {
  registerDeleteRoute(
    app,
    hub,
    "/admin/delete-agent",
    "agentName",
    "agent_deleted",
    (value: string): Record<string, unknown> => ({ agent_name: value }),
    async (value: string): Promise<Result<void, DbError>> => await db.adminDeleteAgent(value)
  );
};

/** Shared handler for the two admin delete routes: one required field, one
 *  void Result call, then a push event + `{ deleted: true }` on success. */
const registerDeleteRoute = (
  app: Express,
  hub: AdminEventHub,
  routePath: string,
  field: string,
  event: string,
  payload: (value: string) => Record<string, unknown>,
  op: (value: string) => Promise<Result<void, DbError>>
): void => {
  app.post(routePath, async (req: Request, res: Response) => {
    const value: string | null = requireStringField(res, extractBody(req), field);
    if (value === null) { return; }
    const result: Result<void, DbError> = await op(value);
    if (result.ok) {
      hub.pushEvent(event, payload(value));
      res.send(JSON.stringify({ deleted: true }));
    } else {
      sendDbError(res, HTTP_BAD_REQUEST, result.error);
    }
  });
};

/** Register POST /admin/reset-key route. */
const registerResetKeyRoute = (app: Express, db: TooManyCooksDb): void => {
  app.post("/admin/reset-key", async (req: Request, res: Response) => {
    const agentName: string | null = requireStringField(res, extractBody(req), "agentName");
    if (agentName === null) { return; }
    const result: Result<AgentRegistration, DbError> = await db.adminResetKey(agentName);
    if (result.ok) {
      res.send(JSON.stringify(agentRegistrationToJson(result.value)));
    } else {
      sendDbError(res, HTTP_BAD_REQUEST, result.error);
    }
  });
};

/** Register POST /admin/send-message route. */
const registerSendMessageRoute = (app: Express, db: TooManyCooksDb, hub: AdminEventHub): void => {
  app.post("/admin/send-message", async (req: Request, res: Response) => {
    const body: Record<string, unknown> = extractBody(req);
    const fromAgent: string | null = optionalString(body, "fromAgent");
    const toAgent: string | null = optionalString(body, "toAgent");
    const content: string | null = optionalString(body, "content");
    if (fromAgent === null || toAgent === null || content === null) {
      sendError(res, HTTP_BAD_REQUEST, "fromAgent, toAgent, content required");
      return;
    }
    const result: Result<string, DbError> = await db.adminSendMessage(fromAgent, toAgent, content);
    if (result.ok) {
      hub.pushEvent(MESSAGE_SENT_EVENT, {
        from_agent: fromAgent,
        to_agent: toAgent,
        message_id: result.value,
      });
      res.send(JSON.stringify({ sent: true, message_id: result.value }));
    } else {
      sendDbError(res, HTTP_BAD_REQUEST, result.error);
    }
  });
};

/** Register POST /admin/reset route. */
const registerResetRoute = (app: Express, db: TooManyCooksDb, hub: AdminEventHub): void => {
  app.post("/admin/reset", async (_req: Request, res: Response) => {
    const result: Result<void, DbError> = await db.adminReset();
    if (result.ok) {
      hub.pushEvent(RESET_EVENT, {});
      res.send(JSON.stringify({ reset: true }));
    } else {
      sendDbError(res, HTTP_SERVER_ERROR, result.error);
    }
  });
};

/** [ADMIN-PRUNE] Register POST /admin/prune route. */
const registerPruneRoute = (app: Express, db: TooManyCooksDb, hub: AdminEventHub): void => {
  app.post(PRUNE_PATH, async (req: Request, res: Response) => {
    const before: unknown = extractBody(req)[PRUNE_BEFORE_FIELD];
    if (typeof before !== "number" || !Number.isFinite(before)) {
      sendError(res, HTTP_BAD_REQUEST, `${PRUNE_BEFORE_FIELD} required`);
      return;
    }
    const result: Result<void, DbError> = await db.adminPrune(before);
    if (!result.ok) {
      sendDbError(res, HTTP_SERVER_ERROR, result.error);
      return;
    }
    hub.pushEvent(PRUNE_EVENT, { before });
    res.send(JSON.stringify({ pruned: true }));
  });
};

/** [AGENT-TAGS] Register POST /admin/set-tags: replace an agent's tags (`[]` clears). */
const registerSetTagsRoute = (app: Express, db: TooManyCooksDb, hub: AdminEventHub): void => {
  app.post(SET_TAGS_PATH, async (req: Request, res: Response) => {
    const body: Record<string, unknown> = extractBody(req);
    const agentName: string | null = requireStringField(res, body, AGENT_NAME_FIELD);
    if (agentName === null) { return; }
    const tags: unknown = body[TAGS_FIELD];
    const result: Result<readonly string[], DbError> = await applyAgentTags(db, agentName, Array.isArray(tags) ? tags : [tags]);
    if (!result.ok) {
      sendDbError(res, HTTP_BAD_REQUEST, result.error);
      return;
    }
    hub.pushEvent(EVENT_AGENT_TAGS_CHANGED, agentTagsChangedPayload(agentName, result.value));
    res.send(JSON.stringify({ agent_name: agentName, tags: result.value }));
  });
};

/** Register all admin routes on an Express app. */
export const registerAdminRoutes = (
  app: Express,
  db: TooManyCooksDb,
  hub: AdminEventHub,
  onLockExpired?: (lock: FileLock) => void,
): void => {
  app.use(express.json());
  const emitExpired: (lock: FileLock) => void =
    onLockExpired ??
    ((lock: FileLock): void => {
      hub.pushEvent(EVENT_LOCK_EXPIRED, lockExpiredPayload(lock));
    });
  registerStatusRoute(app, db, emitExpired);
  registerDeleteLockRoute(app, db, hub);
  registerDeleteAgentRoute(app, db, hub);
  registerResetKeyRoute(app, db);
  registerSendMessageRoute(app, db, hub);
  registerResetRoute(app, db, hub);
  registerPruneRoute(app, db, hub);
  registerSetTagsRoute(app, db, hub);
};
