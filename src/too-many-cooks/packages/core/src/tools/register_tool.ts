/// Register tool - agent registration, reconnection, session binding and whoami.
/// [TOOL-REGISTER] [SESSION-IDENTITY] [SESSION-IDENTITY-BIND] [TOOL-WHOAMI] [AGENT-TAGS]

import { z } from "zod";

import type { Logger } from "../logger.js";
import type { NotificationEmitter } from "../notifications.js";
import {
  EVENT_AGENT_ACTIVATED,
  EVENT_AGENT_REGISTERED,
  EVENT_AGENT_TAGS_CHANGED,
} from "../notifications.js";
import type { TooManyCooksDb } from "../db-interface.js";
import { type Result, success } from "../result.js";
import { agentTagsChangedPayload, applyAgentTags, normalizeTags } from "../tags.js";
import { type AgentRegistration, type DbError, ERR_UNAUTHORIZED, agentRegistrationToJson } from "../types.js";
import {
  type CallToolResult,
  type SessionGetter,
  type SessionIdentity,
  type SessionSetter,
  type ToolCallback,
  textContent,
} from "../mcp-types.js";
import { errorContent, jsonResult, makeErrorResult, toJsonSchema, toolConfig, unknownActionError } from "./tool_utils.js";

const ACTION_WHOAMI: string = "whoami";

/** Register tool input — the ONE source of the wire schema. */
export const REGISTER_INPUT_SHAPE: z.ZodRawShape = {
  action: z.enum([ACTION_WHOAMI]).optional().describe("whoami"),
  name: z.string().optional().describe("FIRST: name (1-50)"),
  key: z.string().optional().describe("RECONNECT: key"),
  tags: z.array(z.string()).optional().describe("replace; [] clears"),
};

/** JSON Schema of the register input (derived from the zod shape). */
export const REGISTER_INPUT_SCHEMA: Record<string, unknown> = toJsonSchema(REGISTER_INPUT_SHAPE);

/** Tool config for register. */
export const REGISTER_TOOL_CONFIG = toolConfig(
  "Register Agent",
  'First: {name} → key (save). RECONNECT: {key}. {action:"whoami"}. tags: yours.',
  REGISTER_INPUT_SCHEMA
);

// ---------------------------------------------------------------------------
// Session binding guard [SESSION-IDENTITY-BIND] (#64, #9)
// ---------------------------------------------------------------------------

const sessionBoundError = (message: string): CallToolResult =>
  makeErrorResult({ code: ERR_UNAUTHORIZED, message });

// ---------------------------------------------------------------------------
// Whoami handler [TOOL-WHOAMI] (#10)
// ---------------------------------------------------------------------------

const handleWhoami = (getSession: SessionGetter): CallToolResult => {
  const session: SessionIdentity | null = getSession();
  if (session === null) {
    return errorContent("not_registered: call register first");
  }
  return jsonResult({ agent_name: session.agentName });
};

// ---------------------------------------------------------------------------
// Reconnect handler
// ---------------------------------------------------------------------------

const handleReconnect = async (
  db: TooManyCooksDb,
  emitter: NotificationEmitter,
  log: Logger,
  getSession: SessionGetter,
  setSession: SessionSetter,
  keyArg: string
): Promise<CallToolResult> => {
  const existing: SessionIdentity | null = getSession();
  if (existing !== null && existing.agentKey !== keyArg) {
    log.warn(`Reconnect refused: session already bound to ${existing.agentName}`);
    return sessionBoundError(`Key does not match this session's bound identity (${existing.agentName})`);
  }
  const lookupResult: Result<string, DbError> = await db.lookupByKey(keyArg);
  if (!lookupResult.ok) {
    log.warn(`Reconnect failed: ${lookupResult.error.code}`);
    return makeErrorResult(lookupResult.error);
  }
  setSession(lookupResult.value, keyArg);
  await db.activate(lookupResult.value);
  emitter.emit(EVENT_AGENT_ACTIVATED, { agent_name: lookupResult.value });
  log.info(`Agent reconnected: ${lookupResult.value}`);
  return jsonResult({ agent_name: lookupResult.value, agent_key: keyArg });
};

// ---------------------------------------------------------------------------
// First registration handler
// ---------------------------------------------------------------------------

const registerOrReset = async (
  db: TooManyCooksDb,
  nameArg: string,
): Promise<Result<AgentRegistration, DbError>> => {
  const reg: Result<AgentRegistration, DbError> = await db.register(nameArg);
  if (!reg.ok && reg.error.message.includes("already registered")) {
    return await db.adminResetKey(nameArg);
  }
  return reg;
};

const handleFirstRegistration = async (
  db: TooManyCooksDb,
  emitter: NotificationEmitter,
  log: Logger,
  getSession: SessionGetter,
  setSession: SessionSetter,
  nameArg: string
): Promise<CallToolResult> => {
  const existing: SessionIdentity | null = getSession();
  if (existing !== null) {
    log.warn(`Register refused: session already bound to ${existing.agentName}`);
    return sessionBoundError(
      `Session already bound to ${existing.agentName}; open a new MCP session to register another agent`,
    );
  }
  const reg: Result<AgentRegistration, DbError> = await registerOrReset(db, nameArg);
  if (!reg.ok) {
    log.warn(`Registration failed: ${reg.error.code}`);
    return makeErrorResult(reg.error);
  }
  setSession(reg.value.agentName, reg.value.agentKey);
  await db.activate(reg.value.agentName);
  emitter.emit(EVENT_AGENT_REGISTERED, { agent_name: reg.value.agentName, registered_at: Date.now() });
  log.info(`Agent registered: ${reg.value.agentName}`);
  return { content: [textContent(JSON.stringify(agentRegistrationToJson(reg.value)))], isError: false };
};

// ---------------------------------------------------------------------------
// Input validation
// ---------------------------------------------------------------------------

type RegisterInputReconnect = { readonly mode: "reconnect"; readonly keyArg: string };
type RegisterInputNew = { readonly mode: "new"; readonly nameArg: string };
type RegisterInputWhoami = { readonly mode: "whoami" };
type RegisterInputError = { readonly mode: "error"; readonly result: CallToolResult };
type RegisterInput = RegisterInputError | RegisterInputNew | RegisterInputReconnect | RegisterInputWhoami;

const extractNonEmptyString = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 ? value : null;

const parseActionArg = (
  actionArg: string,
  nameArg: string | null,
  keyArg: string | null,
): RegisterInput => {
  if (actionArg !== ACTION_WHOAMI) {
    return { mode: "error", result: unknownActionError(actionArg) };
  }
  if (nameArg !== null || keyArg !== null) {
    return { mode: "error", result: errorContent("validation: whoami does not accept name or key") };
  }
  return { mode: "whoami" };
};

const parseRegisterArgs = (args: Record<string, unknown>): RegisterInput => {
  const actionArg: string | null = extractNonEmptyString(args.action);
  const nameArg: string | null = extractNonEmptyString(args.name);
  const keyArg: string | null = extractNonEmptyString(args.key);

  if (actionArg !== null) {
    return parseActionArg(actionArg, nameArg, keyArg);
  }
  if (nameArg !== null && keyArg !== null) {
    return { mode: "error", result: errorContent("validation: pass name OR key, not both") };
  }
  if (keyArg !== null) {
    return { mode: "reconnect", keyArg };
  }
  if (nameArg !== null) {
    return { mode: "new", nameArg };
  }
  return { mode: "error", result: errorContent("missing_parameter: name or key required") };
};

const noSession: SessionGetter = (): null => null;

/** [AGENT-TAGS] The tags asked for on this call, validated; null when omitted (tags unchanged).
 * A lone value counts as one tag, as on /admin/set-tags. */
const parseTagsArg = (args: Record<string, unknown>): Result<readonly string[] | null, DbError> => {
  const { tags }: { tags?: unknown } = args;
  return tags === undefined ? success(null) : normalizeTags(Array.isArray(tags) ? tags : [tags]);
};

/** [AGENT-TAGS] Set the bound agent's tags after a successful register/reconnect, then push the change. */
const withTagsApplied = async (
  db: TooManyCooksDb,
  emitter: NotificationEmitter,
  agentName: string,
  tags: readonly string[],
  result: CallToolResult,
): Promise<CallToolResult> => {
  const set: Result<readonly string[], DbError> = await applyAgentTags(db, agentName, tags);
  if (!set.ok) {
    return makeErrorResult(set.error);
  }
  emitter.emitAdmin(EVENT_AGENT_TAGS_CHANGED, agentTagsChangedPayload(agentName, set.value));
  return result;
};

/** Run a register or reconnect, binding the session through `bind`. */
const bindAgent = async (
  db: TooManyCooksDb,
  emitter: NotificationEmitter,
  logger: Logger,
  getSession: SessionGetter,
  bind: SessionSetter,
  parsed: RegisterInputNew | RegisterInputReconnect,
): Promise<CallToolResult> =>
  parsed.mode === "reconnect"
    ? await handleReconnect(db, emitter, logger.child({ tool: "register", mode: "reconnect" }), getSession, bind, parsed.keyArg)
    : await handleFirstRegistration(db, emitter, logger.child({ tool: "register", agentName: parsed.nameArg }), getSession, bind, parsed.nameArg);

/** Create register tool handler. */
export const createRegisterHandler = (
  db: TooManyCooksDb,
  emitter: NotificationEmitter,
  logger: Logger,
  setSession: SessionSetter,
  getSession: SessionGetter = noSession,
): ToolCallback => {
  return async (args: Record<string, unknown>): Promise<CallToolResult> => {
    const parsed: RegisterInput = parseRegisterArgs(args);
    if (parsed.mode === "error") {
      return parsed.result;
    }
    if (parsed.mode === "whoami") {
      return handleWhoami(getSession);
    }
    const tags: Result<readonly string[] | null, DbError> = parseTagsArg(args);
    if (!tags.ok) {
      return makeErrorResult(tags.error);
    }
    const bound: { name: string | null } = { name: null };
    const bind: SessionSetter = (name: string, key: string): void => {
      bound.name = name;
      setSession(name, key);
    };
    const result: CallToolResult = await bindAgent(db, emitter, logger, getSession, bind, parsed);
    return tags.value === null || bound.name === null ? result : await withTagsApplied(db, emitter, bound.name, tags.value, result);
  };
};
