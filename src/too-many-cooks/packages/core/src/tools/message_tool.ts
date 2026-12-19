/// Message tool - inter-agent messaging. [TOOL-MESSAGE] [MSG-TAGS]

import { z } from "zod";

import type { Logger } from "../logger.js";
import type { NotificationEmitter } from "../notifications.js";
import { EVENT_MESSAGE_SENT } from "../notifications.js";
import type { TooManyCooksDb } from "../db-interface.js";
import type { Result } from "../result.js";
import type { AgentIdentity, DbError, Message } from "../types.js";
import { TAG_ADDRESS_PREFIX } from "../tags.js";
import { messageToJson } from "../types.js";
import type { CallToolResult, SessionGetter, ToolCallback } from "../mcp-types.js";
import { DEFAULT_MAX_MESSAGE_LENGTH } from "../config.js";
import { 
  actionContext,
  agentKeyField,
  errorContent,
  jsonResult,
  limitedText,
  listJsonResult,
  makeErrorResult,
  optionalString,
  toJsonSchema,
  toolConfig,
  unknownActionError,
  withResolvedAgent,
} from "./tool_utils.js";
import type { ActionContext } from "./tool_utils.js";

/** Message tool input — the ONE source of the wire schema. [MCP-TOOL-LIMITS] */
export const messageInputShape = (maxContentLength: number): z.ZodRawShape => ({
  action: z.enum(["send", "get", "mark_read"]).describe("get: your unread only"),
  to_agent: z.string().optional().describe("send: agent, * all, #tag"),
  public: z
    .boolean()
    .optional()
    .describe("send: true = anyone may read"),
  content: limitedText("content", maxContentLength, ""),
  message_id: z.string().optional().describe("mark_read"),
  unread_only: z.boolean().optional().describe("Default true"),
  agent_key: agentKeyField,
});

/** Message tool description — leads with the hard limit agents keep missing. */
export const messageToolDescription = (maxContentLength: number): string =>
  `HARD LIMIT: ${String(maxContentLength)} characters. Be terse: shorthand, clear emojis, paths for detail.`;

/** JSON Schema of the message input at the default limit (derived from the zod shape). */
export const MESSAGE_INPUT_SCHEMA: Record<string, unknown> = toJsonSchema(messageInputShape(DEFAULT_MAX_MESSAGE_LENGTH));

/** Tool config for message (default limit; the server uses the configured one). */
export const MESSAGE_TOOL_CONFIG = toolConfig(
  "Message",
  messageToolDescription(DEFAULT_MAX_MESSAGE_LENGTH),
  MESSAGE_INPUT_SCHEMA
);

// ---------------------------------------------------------------------------
// Action dispatch
// ---------------------------------------------------------------------------

const dispatchAction = async (
  action: string,
  db: TooManyCooksDb,
  emitter: NotificationEmitter,
  log: Logger,
  agentName: string,
  agentKey: string,
  args: Record<string, unknown>
): Promise<CallToolResult> => {
  switch (action) {
    case "send":
      return await handleSend(db, emitter, log, agentName, agentKey, args);
    case "get":
      return await handleGet(
        db,
        agentName,
        agentKey,
        typeof args.unread_only === "boolean"
          ? args.unread_only
          : true
      );
    case "mark_read":
      return await handleMarkRead(
        db,
        agentName,
        agentKey,
        optionalString(args, "message_id")
      );
    default:
      return unknownActionError(action);
  }
};

/** Create message tool handler. */
export const createMessageHandler = (
  db: TooManyCooksDb,
  emitter: NotificationEmitter,
  logger: Logger,
  getSession: SessionGetter
): ToolCallback => {
  return async (args: Record<string, unknown>): Promise<CallToolResult> => {
    const ctx: ActionContext = actionContext(args, logger, "message", {});
    if (ctx.isError) {return ctx.result;}

    return await withResolvedAgent(db, args, getSession, async (agentName: string, agentKey: string): Promise<CallToolResult> =>
      await dispatchAction(ctx.action, db, emitter, ctx.log, agentName, agentKey, args));
  };
};

// ---------------------------------------------------------------------------
// Send
// ---------------------------------------------------------------------------

const handleSend = async (
  db: TooManyCooksDb,
  emitter: NotificationEmitter,
  log: Logger,
  agentName: string,
  agentKey: string,
  args: Record<string, unknown>
): Promise<CallToolResult> => {
  const toAgent: string | null = optionalString(args, "to_agent");
  const content: string | null = optionalString(args, "content");
  if (toAgent === null || content === null) {
    return errorContent("send requires to_agent and content");
  }
  // [MSG-VISIBILITY] Private unless the sender says otherwise.
  const isPublic: boolean = args.public === true;
  const result: Result<string, DbError> = await db.sendMessage(agentName, agentKey, toAgent, content, { isPublic });
  if (!result.ok) {return makeErrorResult(result.error);}
  emitter.emitToAgents(
    EVENT_MESSAGE_SENT,
    { message_id: result.value, from_agent: agentName, to_agent: toAgent, content },
    await recipientsOf(db, agentName, toAgent)
  );
  log.info(`Message sent from ${agentName} to ${toAgent}`);
  return jsonResult({ sent: true, message_id: result.value });
};

/// [MSG-TAGS] Who is notified: a tag message reaches the tag's members except
/// the sender; anything else goes to its addressee (or '*').
const recipientsOf = async (db: TooManyCooksDb, sender: string, toAgent: string): Promise<readonly string[]> => {
  if (!toAgent.startsWith(TAG_ADDRESS_PREFIX)) {
    return [toAgent];
  }
  const tag: string = toAgent.slice(TAG_ADDRESS_PREFIX.length).toLowerCase();
  const agents: Result<readonly AgentIdentity[], DbError> = await db.listAgents();
  return agents.ok
    ? agents.value
      .filter((agent: AgentIdentity): boolean => agent.agentName !== sender && agent.tags.includes(tag))
      .map((agent: AgentIdentity): string => agent.agentName)
    : [];
};

// ---------------------------------------------------------------------------
// Get
// ---------------------------------------------------------------------------

const handleGet = async (
  db: TooManyCooksDb,
  agentName: string,
  agentKey: string,
  unreadOnly: boolean
): Promise<CallToolResult> => {
  const result: Result<readonly Message[], DbError> = await db.getMessages(agentName, agentKey, { unreadOnly });
  return listJsonResult(result, "messages", messageToJson);
};

// ---------------------------------------------------------------------------
// Mark read
// ---------------------------------------------------------------------------

const handleMarkRead = async (
  db: TooManyCooksDb,
  agentName: string,
  agentKey: string,
  messageId: string | null
): Promise<CallToolResult> => {
  if (messageId === null) {
    return errorContent("mark_read requires message_id");
  }
  const result: Result<void, DbError> = await db.markRead(messageId, agentName, agentKey);
  if (!result.ok) {return makeErrorResult(result.error);}
  return jsonResult({ marked: true });
};
