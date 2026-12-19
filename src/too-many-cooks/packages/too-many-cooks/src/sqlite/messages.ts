/// SQLite message operations: send, fetch, mark-read and the bounded overview.

import type Database from "better-sqlite3";

import {
  type DbError,
  ERR_NOT_FOUND,
  type Logger,
  type Message,
  type MessageOverview,
  type Result,
  type SendMessageOptions,
  type TooManyCooksDataConfig,
  TAG_ADDRESS_PREFIX,
  error,
  messageFromJson,
  normalizeTags,
  success,
} from "too-many-cooks-core";

import { messageHeaderFromJson } from "../json-guards.js";
import type { MessageMethodGroup } from "../db-method-groups.js";
import {
  BROADCAST_RECIPIENT,
  asyncDbOp,
  attempt,
  authenticated,
  listAll,
  newMessageId,
  now,
  runOrMiss,
  toRow,
  toRows,
  validateContentLength,
  withStringColumn,
} from "./shared.js";

/** Column `markMessageRead` reads the recipient from. */
const TO_AGENT_COLUMN: string = "to_agent";

/** Error when a message row carries no usable recipient. */
const INVALID_TO_AGENT: string = "Invalid to_agent in message";

/** Insert a message row. */
const SQL_INSERT_MESSAGE: string =
  "INSERT INTO messages (id, from_agent, to_agent, content, created_at, is_public, to_tag) VALUES (?, ?, ?, ?, ?, ?, ?)";

/** [MSG-TAGS] Does any agent hold the tag? */
const SQL_TAG_HELD: string = "SELECT 1 AS held FROM agent_tags WHERE tag = ? LIMIT 1";

/// [MSG-TAGS] The tags an agent holds, as a subquery. One param: agentName.
const CALLER_TAGS: string = "(SELECT tag FROM agent_tags WHERE agent_name = ?)";

/** Record a broadcast read receipt. */
const SQL_INSERT_BROADCAST_READ: string =
  "INSERT OR IGNORE INTO message_reads (message_id, agent_name, read_at) VALUES (?, ?, ?)";

/** Mark a direct message read (only for its recipient). */
const SQL_MARK_DIRECT_READ: string = "UPDATE messages SET read_at = ? WHERE id = ? AND to_agent = ?";

/** Read a message's recipient. */
const SQL_GET_RECIPIENT: string = "SELECT to_agent FROM messages WHERE id = ?";

/// [MSG-AUTO-READ] [MSG-TAGS] A caller's UNREAD inbox: unread direct messages,
/// plus broadcasts and tag messages for its tags that it has no receipt for. A
/// sender's own broadcast or tag message is never unread for it (#133).
/// Params: [agentName × 4].
const UNREAD_FOR_AGENT_WHERE: string =
  "(m.to_agent = ? AND m.read_at IS NULL) OR (m.to_agent = '*' AND m.from_agent <> ? " +
  `AND (m.to_tag IS NULL OR m.to_tag IN ${CALLER_TAGS}) ` +
  "AND NOT EXISTS (SELECT 1 FROM message_reads mr WHERE mr.message_id = m.id AND mr.agent_name = ?))";

/** [MSG-AUTO-READ] The unread inbox, newest first. Params: [agentName × 4]. */
const SQL_UNREAD_FOR_AGENT: string = `SELECT m.* FROM messages m WHERE ${UNREAD_FOR_AGENT_WHERE} ORDER BY m.created_at DESC`;

/// [MSG-AUTO-READ] [MSG-VISIBILITY] [MSG-TAGS] Every message a caller may read:
/// its own inbox, every public message (broadcasts are public) and tag
/// messages for its tags. Params: [agentName × 2].
const SQL_VISIBLE_FOR_AGENT: string =
  `SELECT m.* FROM messages m WHERE (m.to_agent = ? OR m.is_public = 1 OR m.to_tag IN ${CALLER_TAGS}) ` +
  "ORDER BY m.created_at DESC";

/// [STATUS-BOUNDED] List every message, newest first.
const SQL_LIST_ALL_MESSAGES: string = "SELECT * FROM messages ORDER BY created_at DESC";

/// [STATUS-BOUNDED] Issues #41/#42: columns for a message header — never `content`.
const MESSAGE_HEADER_COLUMNS: string = "id, from_agent, to_agent, created_at, read_at, to_tag";

/// [STATUS-BOUNDED] [MSG-VISIBILITY] [MSG-TAGS] Predicate: every message visible
/// to a named caller (own inbox, own sent, public, and tag messages for its
/// tags). Params: [agentName × 3].
const VISIBLE_TO_AGENT_WHERE: string = `m.to_agent = ? OR m.from_agent = ? OR m.is_public = 1 OR m.to_tag IN ${CALLER_TAGS}`;

/** Number of agentName params each predicate takes. */
const UNREAD_PARAM_COUNT: number = 4;
const VISIBLE_PARAM_COUNT: number = 3;
const VISIBLE_GET_PARAM_COUNT: number = 2;

/** `count` copies of the caller's name, for the predicates above. */
const nameParams = (agentName: string, count: number): string[] => Array.from({ length: count }, (): string => agentName);

/** [MSG-TAGS] Where a message goes: an agent, or the broadcast row tagged `toTag`. */
export type Address = { readonly toAgent: string; readonly toTag: string | null };

/** [MSG-TAGS] Resolve `#tag` to its tag (NOT_FOUND when nobody holds it); anything else addresses that agent. */
export const resolveAddress = (db: Database.Database, toAgent: string): Result<Address, DbError> => {
  if (!toAgent.startsWith(TAG_ADDRESS_PREFIX)) {
    return success({ toAgent, toTag: null });
  }
  const tags: Result<readonly string[], DbError> = normalizeTags([toAgent.slice(TAG_ADDRESS_PREFIX.length)]);
  if (!tags.ok) {
    return tags;
  }
  const tag: string = tags.value[0] ?? "";
  return toRow(db.prepare(SQL_TAG_HELD).get(tag)) === undefined
    ? error({ code: ERR_NOT_FOUND, message: `No agent holds tag ${TAG_ADDRESS_PREFIX}${tag}` })
    : success({ toAgent: BROADCAST_RECIPIENT, toTag: tag });
};

/** A message row to insert. */
export type NewMessage = Omit<Message, "readAt">;

/** Insert a message row and return its id. Shared by sendMessage/adminSendMessage. */
export const insertMessage = (db: Database.Database, row: NewMessage): Result<string, DbError> => {
  // [MSG-VISIBILITY] A broadcast is public whatever the caller asked; a tag message is not a broadcast.
  const isBroadcast: boolean = row.toAgent === BROADCAST_RECIPIENT && row.toTag === null;
  const visible: number = row.isPublic || isBroadcast ? 1 : 0;
  return attempt((): Result<string, DbError> => {
    db.prepare(SQL_INSERT_MESSAGE).run(row.id, row.fromAgent, row.toAgent, row.content, row.createdAt, visible, row.toTag);
    return success(row.id);
  });
};

/** [MSG-VISIBILITY] What a sender asks to deliver. */
export type MessageDraft = {
  readonly toAgent: string;
  readonly content: string;
  readonly isPublic: boolean;
};

/** Send a message between agents. */
const sendMessage = (
  db: Database.Database,
  log: Logger,
  fromAgent: string,
  fromKey: string,
  draft: MessageDraft,
  maxLen: number
): Result<string, DbError> => {
  log.debug(`Sending ${draft.isPublic ? "public" : "private"} message from ${fromAgent} to ${draft.toAgent}`);
  return authenticated(db, fromAgent, fromKey, (): Result<string, DbError> => composeMessage(db, fromAgent, draft, maxLen));
};

/** No preparation before inserting. */
const NO_PREPARATION = (): Result<void, DbError> => success(undefined);

/** Validate the length, resolve the address ([MSG-TAGS]), run `prepare`, then insert. Shared by send and admin send. */
export const composeMessage = (
  db: Database.Database,
  fromAgent: string,
  draft: MessageDraft,
  maxLen: number,
  prepare: (address: Address) => Result<void, DbError> = NO_PREPARATION
): Result<string, DbError> => {
  const valid: Result<void, DbError> = validateContentLength(draft.content, maxLen);
  if (!valid.ok) {
    return valid;
  }
  const address: Result<Address, DbError> = resolveAddress(db, draft.toAgent);
  if (!address.ok) {
    return address;
  }
  const prepared: Result<void, DbError> = prepare(address.value);
  return prepared.ok
    ? insertMessage(db, { ...address.value, id: newMessageId(), fromAgent, content: draft.content, createdAt: now(), isPublic: draft.isPublic })
    : prepared;
};

/** [MSG-AUTO-READ] Run one read-marking statement for a message. */
const runMarkRead = (
  directStmt: Database.Statement,
  broadcastStmt: Database.Statement,
  agentName: string,
  msg: Message,
  timestamp: number
): void => {
  if (msg.toAgent === BROADCAST_RECIPIENT) {
    broadcastStmt.run(msg.id, agentName, timestamp);
    return;
  }
  directStmt.run(timestamp, msg.id, agentName);
};

/** Auto-mark fetched messages as read. Direct messages update read_at;
 *  broadcasts insert into message_reads. Failures are logged, never thrown. */
const autoMarkRead = (
  db: Database.Database,
  log: Logger,
  agentName: string,
  messages: readonly Message[]
): void => {
  const unread: readonly Message[] = messages.filter((msg: Message): boolean => msg.readAt === null);
  if (unread.length === 0) {
    return;
  }
  const timestamp: number = now();
  try {
    const directStmt: Database.Statement = db.prepare(SQL_MARK_DIRECT_READ);
    const broadcastStmt: Database.Statement = db.prepare(SQL_INSERT_BROADCAST_READ);
    for (const msg of unread) {
      try {
        runMarkRead(directStmt, broadcastStmt, agentName, msg, timestamp);
      } catch (innerErr: unknown) {
        log.warn(`Failed to mark message ${msg.id} as read: ${String(innerErr)}`);
      }
    }
    log.debug(`Auto-marked ${String(unread.length)} messages as read for ${agentName}`);
  } catch (e: unknown) {
    log.warn(`Failed to auto-mark messages read: ${String(e)}`);
  }
};

/** Get messages for an agent. */
const getMessages = (
  db: Database.Database,
  log: Logger,
  agentName: string,
  agentKey: string,
  unreadOnly: boolean
): Result<readonly Message[], DbError> => {
  log.trace(`Getting messages for ${agentName} (unreadOnly: ${String(unreadOnly)})`);
  return authenticated(db, agentName, agentKey, (): Result<readonly Message[], DbError> =>
    attempt((): Result<readonly Message[], DbError> => fetchMessages(db, log, agentName, unreadOnly))
  );
};

/** Run the inbox query and auto-mark the fetched messages read. */
const fetchMessages = (
  db: Database.Database,
  log: Logger,
  agentName: string,
  unreadOnly: boolean
): Result<readonly Message[], DbError> => {
  const sql: string = unreadOnly ? SQL_UNREAD_FOR_AGENT : SQL_VISIBLE_FOR_AGENT;
  const params: string[] = nameParams(agentName, unreadOnly ? UNREAD_PARAM_COUNT : VISIBLE_GET_PARAM_COUNT);
  const messageList: Message[] = toRows(db.prepare(sql).all(...params)).map(messageFromJson);
  autoMarkRead(db, log, agentName, messageList);
  return success(messageList);
};

/** Mark one read: broadcasts insert a receipt, direct messages set read_at. */
const recordRead = (
  db: Database.Database,
  messageId: string,
  toAgent: string,
  agentName: string
): Result<void, DbError> => {
  if (toAgent === BROADCAST_RECIPIENT) {
    return attempt((): Result<void, DbError> => {
      db.prepare(SQL_INSERT_BROADCAST_READ).run(messageId, agentName, now());
      return success(undefined);
    });
  }
  return markDirectRead(db, messageId, agentName);
};

/** Set read_at on a direct message owned by the caller. */
const markDirectRead = (db: Database.Database, messageId: string, agentName: string): Result<void, DbError> => {
  return attempt((): Result<void, DbError> =>
    runOrMiss(db.prepare(SQL_MARK_DIRECT_READ), [now(), messageId, agentName], {
      code: ERR_NOT_FOUND,
      message: "Message not found",
    })
  );
};

/** Look up the recipient and mark the message read for the caller. */
const markMessageRead = (db: Database.Database, messageId: string, agentName: string): Result<void, DbError> => {
  const row: Record<string, unknown> | undefined = toRow(db.prepare(SQL_GET_RECIPIENT).get(messageId));
  if (row === undefined) {
    return error({ code: ERR_NOT_FOUND, message: "Message not found" });
  }
  return withStringColumn(row, TO_AGENT_COLUMN, INVALID_TO_AGENT, (toAgent: string) =>
    recordRead(db, messageId, toAgent, agentName));
};

/** Mark a message as read. */
const markRead = (
  db: Database.Database,
  log: Logger,
  messageId: string,
  agentName: string,
  agentKey: string
): Result<void, DbError> => {
  log.trace(`Marking message ${messageId} as read for ${agentName}`);
  return authenticated(db, agentName, agentKey, (): Result<void, DbError> =>
    attempt((): Result<void, DbError> => markMessageRead(db, messageId, agentName))
  );
};

/** List all messages. */
const listAllMessages = (db: Database.Database, log: Logger): Result<readonly Message[], DbError> =>
  listAll(db, log, SQL_LIST_ALL_MESSAGES, messageFromJson, "messages");

/** Run a COUNT(*) query returning column `c` and narrow it to a number. */
const countRows = (db: Database.Database, sql: string, params: ReadonlyArray<number | string>): number => {
  const row: Record<string, unknown> | undefined = toRow(db.prepare(sql).get(...params));
  return typeof row?.c === "number" ? row.c : 0;
};

/// [STATUS-BOUNDED] Overview for a named caller: total visible, unread inbox
/// count, and a bounded slice of recent unread inbox headers.
const agentMessageOverview = (db: Database.Database, agentName: string, limit: number): MessageOverview => {
  const total: number = countRows(
    db,
    `SELECT COUNT(*) AS c FROM messages m WHERE ${VISIBLE_TO_AGENT_WHERE}`,
    nameParams(agentName, VISIBLE_PARAM_COUNT)
  );
  const unreadParams: string[] = nameParams(agentName, UNREAD_PARAM_COUNT);
  const unread: number = countRows(db, `SELECT COUNT(*) AS c FROM messages m WHERE ${UNREAD_FOR_AGENT_WHERE}`, unreadParams);
  const sql: string =
    `SELECT ${MESSAGE_HEADER_COLUMNS} FROM messages m WHERE ${UNREAD_FOR_AGENT_WHERE}` +
    " ORDER BY m.created_at DESC LIMIT ?";
  const rows: ReadonlyArray<Record<string, unknown>> = toRows(db.prepare(sql).all(...unreadParams, limit));
  return { total, unread, recent: rows.map(messageHeaderFromJson) };
};

/// [STATUS-BOUNDED] [MSG-TAGS] Overview for an unresolved caller: true
/// broadcasts only (never tag messages). Reads cannot be tracked without an
/// identity, so every broadcast counts as unread.
const BROADCASTS_WHERE: string = "to_agent = ? AND to_tag IS NULL";
const broadcastMessageOverview = (db: Database.Database, limit: number): MessageOverview => {
  const total: number = countRows(db, `SELECT COUNT(*) AS c FROM messages WHERE ${BROADCASTS_WHERE}`, [BROADCAST_RECIPIENT]);
  const sql: string = `SELECT ${MESSAGE_HEADER_COLUMNS} FROM messages WHERE ${BROADCASTS_WHERE} ORDER BY created_at DESC LIMIT ?`;
  const rows: ReadonlyArray<Record<string, unknown>> = toRows(db.prepare(sql).all(BROADCAST_RECIPIENT, limit));
  return { total, unread: total, recent: rows.map(messageHeaderFromJson) };
};

/// [STATUS-BOUNDED] Issues #41/#42: bounded, SQL-filtered inbox overview. No
/// auto-mark-read side effect — `status` is a read-only overview.
const getMessageOverview = (
  db: Database.Database,
  log: Logger,
  agentName: string | null,
  limit: number
): Result<MessageOverview, DbError> => {
  log.trace(`Building message overview (caller: ${agentName ?? "anonymous"})`);
  return attempt((): Result<MessageOverview, DbError> =>
    success(agentName === null ? broadcastMessageOverview(db, limit) : agentMessageOverview(db, agentName, limit))
  );
};

/** Build message operations. */
export const createMessageOps = (
  db: Database.Database,
  log: Logger,
  config: TooManyCooksDataConfig
): MessageMethodGroup => ({
  getMessages: async (
    name: string,
    key: string,
    options?: { unreadOnly?: boolean }
  ): Promise<Result<readonly Message[], DbError>> =>
    await Promise.resolve(getMessages(db, log, name, key, options?.unreadOnly ?? true)),
  getMessageOverview: asyncDbOp(getMessageOverview, db, log),
  listAllMessages: asyncDbOp(listAllMessages, db, log),
  markRead: asyncDbOp(markRead, db, log),
  sendMessage: async (
    from: string,
    key: string,
    to: string,
    content: string,
    options?: SendMessageOptions
  ): Promise<Result<string, DbError>> =>
    await Promise.resolve(
      sendMessage(db, log, from, key, { toAgent: to, content, isPublic: options?.isPublic ?? false }, config.maxMessageLength)
    ),
});
