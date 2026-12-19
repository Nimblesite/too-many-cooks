#!/usr/bin/env node
/// Entry point for Too Many Cooks MCP server ([SERVER-LIFECYCLE]).
///
/// Starts ONE Express HTTP server per workspace folder (default port 4040) with:
/// - `/mcp` — MCP Streamable HTTP for agent connections
/// - `/admin/*` — REST + Streamable HTTP for the VSCode extension
///
/// Process isolation is by folder and the server NEVER kills another process:
/// - [SERVER-SINGLE-INSTANCE] refuse to start if TMC already runs in this folder
/// - [SERVER-PORT-CONFLICT] step aside cleanly on EADDRINUSE (never kill the owner)
/// - [SERVER-STATE-ISOLATION] all state lives in `${workspace}/.too_many_cooks/`
/// - [SERVER-EPIPE] a dead stdio pipe can never loop into the logger
///
/// [SWR-VERSION-CLI-OUTPUT] `--version` / `--version --json` and both MCP
/// handshakes report the version stamped into this package's package.json.

import crypto from "node:crypto";
import type { Server } from "node:http";
import express, { type Request, type Response } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { handleVersionArgs } from "@nimblesite/shipwright-mcp";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import {
  type AdminEventHub,
  type AgentEventHub,
  EVENT_AGENT_DEACTIVATED,
  EVENT_LOCK_EXPIRED,
  type FileLock,
  LOCK_EXPIRY_SWEEP_MS,
  type Logger,
  type Result,
  type ServerInfo,
  type TooManyCooksDb,
  createAdminEventHub,
  createAgentEventHub,
  createMcpServerForDb,
  defaultConfig,
  getServerPort,
  getWorkspaceFolder,
  lockExpiredPayload,
  registerAdminRoutes,
  serverInfoFor,
  sweepExpiredLocks,
} from "too-many-cooks-core";

import { createBackend } from "../src/backend.js";
import { createLogger } from "./logger.js";
import {
  type LockOutcome,
  acquireServerLock,
  errorCode,
  releaseServerLock,
  resolveLockPath,
} from "./server_lock.js";
import {
  extractBody,
  ignoreStreamOpen,
  registerSessionRoutes,
} from "./session_routes.js";

/// [SERVER-EPIPE] A dead stdout/stderr pipe is unrecoverable, not fatal-loopable.
/// Without an 'error' listener an EPIPE surfaces as an uncaughtException, which
/// used to re-enter the logger and write the "fatal" line to the same broken
/// stream forever — the multi-gigabyte log loop in issue #33. Consume it here.
const installPipeGuards: () => void = (): void => {
  const swallow: () => void = (): void => { /* a broken stdio pipe is not recoverable */ };
  process.stdout.on("error", swallow);
  process.stderr.on("error", swallow);
};

const installProcessHandlers: (log: Logger) => void = (log: Logger): void => {
  installPipeGuards();
  const shutdown: (signal: string) => void = (signal: string): void => {
    log.info("Server shutting down", { signal });
    process.exit(0);
  };
  process.on("SIGTERM", (): void => { shutdown("SIGTERM"); });
  process.on("SIGINT", (): void => { shutdown("SIGINT"); });
  process.on("uncaughtException", (err: Error): void => {
    if (errorCode(err) === "EPIPE") {return;} // [SERVER-EPIPE] never re-enter the logger on a dead pipe
    log.fatal("Uncaught exception", { error: String(err), stack: err.stack ?? "" });
  });
  process.on("unhandledRejection", (reason: unknown): void => {
    if (errorCode(reason) === "EPIPE") {return;} // [SERVER-EPIPE] same rule as above
    log.fatal("Unhandled rejection", { error: String(reason) });
  });
};

/// Print the version and exit when asked — before any logger or lock file exists.
const exitOnVersionFlag: (info: ServerInfo) => void = (info: ServerInfo): void => {
  const out: ReturnType<typeof handleVersionArgs> = handleVersionArgs(process.argv.slice(2), {
    ...info, kind: "mcp", language: "typescript", product: info.name,
  });
  if (!out.ok || out.value === undefined) {throw new Error(out.error);}
  if (!out.value.handled) {return;}
  process.stdout.write(out.value.stdout);
  process.exit(0);
};

const FATAL_SEE_LOG: string = "Server failed to start; see .too_many_cooks/ logs";

const main: () => Promise<void> = async (): Promise<void> => {
  const info: Result<ServerInfo, string> = serverInfoFor(import.meta.url);
  if (!info.ok) {throw new Error(info.error);}
  exitOnVersionFlag(info.value);
  const log: Logger = createLogger();
  installProcessHandlers(log);
  log.info("Server starting...");
  const workspace: string = getWorkspaceFolder();
  const port: number = validPortOrExit(log);
  const lockPath: string = resolveLockPath(workspace);
  guardSingleInstance(lockPath, workspace, port, log);
  process.on("exit", (): void => { releaseServerLock(lockPath); });
  try {
    await startServer(log, port, info.value);
  } catch (e) {
    log.fatal("Fatal error", { error: String(e) });
    // The cause is in the log; never echo it, it can carry the cloud API key.
    throw new Error(FATAL_SEE_LOG);
  }
};

/// [SERVER-PORT-VALID] Refuse a bad TMC_PORT before taking the folder lock.
const validPortOrExit: (log: Logger) => number = (log: Logger): number => {
  const port: Result<number, string> = getServerPort();
  if (port.ok) {return port.value;}
  log.fatal(port.error);
  return process.exit(1);
};

/// [SERVER-SINGLE-INSTANCE] Claim this workspace folder, or exit cleanly if another
/// LIVE Too Many Cooks already owns it. The other process is left completely
/// untouched — we never kill it ([SERVER-NO-KILL]).
const guardSingleInstance: (lockPath: string, workspace: string, port: number, log: Logger) => void = (
  lockPath: string,
  workspace: string,
  port: number,
  log: Logger,
): void => {
  const result: Result<LockOutcome, string> = acquireServerLock(lockPath, port, Date.now());
  if (!result.ok) {
    log.fatal("Could not acquire single-instance lock", { workspace, error: result.error });
    process.exit(1);
  }
  if (result.value.kind === "busy") {
    log.error(
      "Too Many Cooks is already running in this folder — refusing to start a second instance",
      { workspace, existingPid: result.value.existing.pid, existingPort: result.value.existing.port },
    );
    process.exit(1);
  }
  log.info("Acquired single-instance lock", { workspace, port });
};

/// [SERVER-PORT-CONFLICT] If the port is taken, step aside cleanly. Too Many Cooks
/// NEVER kills the process holding a port ([SERVER-NO-KILL]) — run a different
/// folder on a different TMC_PORT instead.
const handleListenError: (err: Error, port: number, log: Logger) => void = (
  err: Error,
  port: number,
  log: Logger,
): void => {
  if (errorCode(err) === "EADDRINUSE") {
    log.error(
      "Port already in use by another process — stepping aside (Too Many Cooks never kills the process holding a port). Set TMC_PORT to run on a different port.",
      { port },
    );
    process.exit(1);
  }
  log.fatal("Server listen error", { port, error: String(err) });
  process.exit(1);
};

const startServer: (log: Logger, port: number, serverInfo: ServerInfo) => Promise<void> = async (
  log: Logger,
  port: number,
  serverInfo: ServerInfo,
): Promise<void> => {
  log.info("Creating server...");

  const cfg: typeof defaultConfig = defaultConfig;

  const dbResult: ReturnType<typeof createBackend> = createBackend(cfg, log);
  if (!dbResult.ok) {throw new Error(dbResult.error);}
  const db: TooManyCooksDb = dbResult.value;
  log.info("Database created.");

  const app: ReturnType<typeof express> = express();
  registerStreamableRoutes(app, db, cfg, log, serverInfo);

  // Express 5 also calls this back with the bind error; that path is logged by
  // handleListenError, so only a successful bind may claim to be listening.
  const server: Server = app.listen(port, (err?: Error): void => {
    if (typeof err === "undefined") { log.info("Server listening", { port }); }
  });
  // [SERVER-PORT-CONFLICT] Never crash unhandled on a busy port — step aside.
  server.on("error", (err: Error): void => { handleListenError(err, port, log); });

  // Keep event loop alive
  const KEEP_ALIVE_INTERVAL_MS: number = 60000;
  setInterval((): void => { /* Noop */ }, KEEP_ALIVE_INTERVAL_MS);
  await new Promise<void>((): void => { /* Noop */ });
};

/// [SERVER-ROUTE-SESSIONS] Registers the MCP and admin Streamable-HTTP routes.
/// The two route pairs differ only in their session map and initializer.
const registerStreamableRoutes: (
  app: ReturnType<typeof express>,
  db: TooManyCooksDb,
  cfg: typeof defaultConfig,
  log: Logger,
  serverInfo: ServerInfo,
) => void = (
  app: ReturnType<typeof express>,
  db: TooManyCooksDb,
  cfg: typeof defaultConfig,
  log: Logger,
  serverInfo: ServerInfo,
): void => {
  const transports: Map<string, StreamableHTTPServerTransport> =
    new Map<string, StreamableHTTPServerTransport>();
  const agentHub: AgentEventHub = createAgentEventHub();
  const adminHub: AdminEventHub = createAdminEventHub();
  const emitLockExpired: (lock: FileLock) => void = (lock: FileLock): void => {
    const payload: Record<string, unknown> = lockExpiredPayload(lock);
    adminHub.pushEvent(EVENT_LOCK_EXPIRED, payload);
    agentHub.pushEvent(EVENT_LOCK_EXPIRED, payload);
  };
  // [ADMIN-PRUNE-CONNECTED] Agents bound to an open MCP session: listed in status, never pruned.
  registerAdminRoutes(app, db, adminHub, emitLockExpired, (): readonly string[] => [...agentHub.sessionAgentNames.values()]);
  startLockExpirySweeper(db, emitLockExpired, log);
  const mcpCtx: McpSessionContext = { transports, db, cfg, log, adminHub, agentHub, serverInfo };
  registerSessionRoutes(
    app,
    {
      mcp: {
        transports,
        initialize: async (req: Request, res: Response): Promise<void> => {
          await initializeMcpSession(req, res, mcpCtx);
        },
        onStreamOpen: (sessionId: string): void => {
          agentHub.activeStreamSessions.add(sessionId);
        },
      },
      admin: {
        transports: adminHub.transports,
        initialize: async (req: Request, res: Response): Promise<void> => {
          await initializeAdminSession(req, res, adminHub, log, serverInfo);
        },
        onStreamOpen: ignoreStreamOpen,
      },
    },
    log,
  );
};

/// [LOCK-EXPIRE] Issue #16: periodically sweep expired locks and push `lock_expired`
/// to both the admin stream and connected agents without requiring any client call.
const startLockExpirySweeper: (
  db: TooManyCooksDb,
  onExpired: (lock: FileLock) => void,
  log: Logger,
) => void = (
  db: TooManyCooksDb,
  onExpired: (lock: FileLock) => void,
  log: Logger,
): void => {
  let sweeping: boolean = false;
  const runSweep = async (): Promise<void> => {
    if (sweeping) { return; }
    sweeping = true;
    try {
      await sweepExpiredLocks(db, onExpired, log);
    } finally {
      sweeping = false;
    }
  };
  setInterval((): void => {
    runSweep().catch((e: unknown): void => {
      log.warn("Lock expiry sweep error", { error: String(e) });
    });
  }, LOCK_EXPIRY_SWEEP_MS);
};

/**
 * Assert that a value satisfies both StreamableHTTPServerTransport and Transport.
 * Required due to exactOptionalPropertyTypes incompatibility in @modelcontextprotocol/sdk:
 * Transport.onclose is `() => void` but StreamableHTTPServerTransport.onclose is `(() => void) | undefined`.
 */
const assertMcpTransport: (transport: unknown) => asserts transport is StreamableHTTPServerTransport & Transport = (
  _transport: unknown,
): asserts _transport is StreamableHTTPServerTransport & Transport => { /* type-only assertion */ };

/** Context for initializing an MCP session. */
type McpSessionContext = {
  readonly transports: Map<string, StreamableHTTPServerTransport>;
  readonly db: TooManyCooksDb;
  readonly cfg: typeof defaultConfig;
  readonly log: Logger;
  readonly adminHub: AdminEventHub;
  readonly agentHub: AgentEventHub;
  readonly serverInfo: ServerInfo;
};

/// [SERVER-ROUTE-SESSIONS] Builds one session transport, reporting its ID to `onOpen`.
const createSessionTransport: (onOpen: (sessionId: string) => void) => StreamableHTTPServerTransport = (
  onOpen: (sessionId: string) => void,
): StreamableHTTPServerTransport =>
  new StreamableHTTPServerTransport({
    sessionIdGenerator: (): string => {return crypto.randomUUID()},
    onsessioninitialized: onOpen,
  });

/// [CONN-LIFECYCLE] [CONN-ACTIVE] When an agent's last bound session closes, tell the VSIX and the
/// agents it went offline, once ([ADMIN-PRUNE-CONNECTED]: it is now prunable).
const announceIfLastSession = (ctx: McpSessionContext, agentName: string | undefined): void => {
  if (agentName === undefined || [...ctx.agentHub.sessionAgentNames.values()].includes(agentName)) { return; }
  const payload: Record<string, unknown> = { agent_name: agentName };
  ctx.adminHub.pushEvent(EVENT_AGENT_DEACTIVATED, payload);
  ctx.agentHub.pushEvent(EVENT_AGENT_DEACTIVATED, payload);
};

/** Wire up transport close handler for agent sessions. */
const wireAgentTransportClose: (
  transport: StreamableHTTPServerTransport,
  ctx: McpSessionContext,
) => void = (
  transport: StreamableHTTPServerTransport,
  ctx: McpSessionContext,
): void => {
  transport.onclose = (): void => {
    const sid: string | undefined = transport.sessionId;
    if (sid !== undefined) {
      ctx.log.info("Session closed", { sessionId: sid });
      const agentName: string | undefined = ctx.agentHub.sessionAgentNames.get(sid);
      ctx.transports.delete(sid);
      ctx.agentHub.servers.delete(sid);
      ctx.agentHub.sessionAgentNames.delete(sid);
      ctx.agentHub.activeStreamSessions.delete(sid);
      announceIfLastSession(ctx, agentName);
    }
  };
};

/** Initialize an MCP agent session (POST /mcp with initialize body). */
const initializeMcpSession: (
  req: Request,
  res: Response,
  ctx: McpSessionContext,
) => Promise<void> = async (
  req: Request,
  res: Response,
  ctx: McpSessionContext,
): Promise<void> => {
  const body: unknown = extractBody(req);
  const transport: StreamableHTTPServerTransport = createSessionTransport((sid: string): void => {
    ctx.log.info("Session init", { sessionId: sid });
    ctx.transports.set(sid, transport);
  });

  wireAgentTransportClose(transport, ctx);
  await connectSession(createAgentMcpServer(transport, ctx), transport, ctx.agentHub.servers, { req, res, body });
};

/** Request triple handed to a freshly created session transport. */
type SessionRequest = { readonly req: Request; readonly res: Response; readonly body: unknown };

/** Connects a server to its session transport, serves the init request, then registers the server by session id. */
const connectSession: (
  server: McpServer,
  transport: StreamableHTTPServerTransport,
  servers: Map<string, McpServer>,
  request: SessionRequest,
) => Promise<void> = async (
  server: McpServer,
  transport: StreamableHTTPServerTransport,
  servers: Map<string, McpServer>,
  request: SessionRequest,
): Promise<void> => {
  assertMcpTransport(transport);
  await server.connect(transport);
  await transport.handleRequest(request.req, request.res, request.body);
  const sid: string | undefined = transport.sessionId;
  if (sid !== undefined) {
    servers.set(sid, server);
  }
};

/** Builds the MCP server bound to one agent session transport. */
const createAgentMcpServer: (
  transport: StreamableHTTPServerTransport,
  ctx: McpSessionContext,
) => McpServer = (
  transport: StreamableHTTPServerTransport,
  ctx: McpSessionContext,
): McpServer => {
  const serverResult: ReturnType<typeof createMcpServerForDb> = createMcpServerForDb(ctx.db, ctx.cfg, ctx.log, {
    adminPush: ctx.adminHub.pushEvent,
    agentPush: ctx.agentHub.pushEvent,
    agentPushToAgent: ctx.agentHub.pushToAgent,
    serverInfo: ctx.serverInfo,
    onSessionSet: (agentName: string): void => {
      const sid: string | undefined = transport.sessionId;
      if (sid !== undefined) {
        ctx.agentHub.sessionAgentNames.set(sid, agentName);
      }
    },
  });
  if (!serverResult.ok) {throw new Error(serverResult.error);}
  return serverResult.value;
};

/** Initialize an admin session (POST /admin/events with initialize body). */
const initializeAdminSession: (
  req: Request,
  res: Response,
  hub: AdminEventHub,
  log: Logger,
  serverInfo: ServerInfo,
) => Promise<void> = async (
  req: Request,
  res: Response,
  hub: AdminEventHub,
  log: Logger,
  serverInfo: ServerInfo,
): Promise<void> => {
  const body: unknown = extractBody(req);
  const transport: StreamableHTTPServerTransport = createSessionTransport((sid: string): void => {
    log.info("Admin session init", { sessionId: sid });
    hub.transports.set(sid, transport);
  });

  transport.onclose = (): void => {
    const sid: string | undefined = transport.sessionId;
    if (sid !== undefined) {
      log.info("Admin session closed", { sessionId: sid });
      hub.transports.delete(sid);
      hub.servers.delete(sid);
    }
  };

  const server: McpServer = new McpServer(serverInfo, { capabilities: { logging: {} } });
  await connectSession(server, transport, hub.servers, { req, res, body });
};

main().catch((e: unknown): void => {
  console.error("Fatal:", e);
  process.exit(1);
});
