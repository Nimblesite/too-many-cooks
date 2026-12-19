/// SQLite admin operations: deletes, key resets, transient-data reset and
/// unauthenticated message sending, plus connection close.

import type Database from "better-sqlite3";

import {
  type AgentRegistration,
  type DbError,
  ERR_NOT_FOUND,
  ERR_VALIDATION,
  type Logger,
  type Result,
  type TooManyCooksDataConfig,
  error,
  success,
} from "too-many-cooks-core";

import type { AdminMethodGroup, CloseMethodGroup } from "../db-method-groups.js";
import { SQL_DEACTIVATE_ALL } from "./agents.js";
import { type Address, composeMessage } from "./messages.js";
import {
  BROADCAST_RECIPIENT,
  asyncDbOp,
  attempt,
  ensureInactiveIdentity,
  generateKey,
  now,
  runOrMiss,
} from "./shared.js";

/** Admin: delete a lock by file path. */
const SQL_ADMIN_DELETE_LOCK: string = "DELETE FROM locks WHERE file_path = ?";

/** Admin: delete an agent row (cascades to dependent rows). */
const SQL_ADMIN_DELETE_AGENT: string = "DELETE FROM identity WHERE agent_name = ?";

/** Admin: release every lock an agent holds. */
const SQL_RELEASE_AGENT_LOCKS: string = "DELETE FROM locks WHERE agent_name = ?";

/** Admin: rotate an agent's key. */
const SQL_UPDATE_AGENT_KEY: string = "UPDATE identity SET agent_key = ?, last_active = ? WHERE agent_name = ?";

/** [ADMIN-PRUNE] Delete idle agents no message at/after the cutoff refers to; FK cascade
 *  removes their locks, plans and (older) messages, so no newer message is ever lost. */
const SQL_PRUNE_AGENTS: string = `DELETE FROM identity WHERE last_active < ? AND agent_name <> ?
  AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.created_at >= ?
    AND (m.from_agent = identity.agent_name OR m.to_agent = identity.agent_name))`;

/** [ADMIN-PRUNE-CONNECTED] SQL_PRUNE_AGENTS sparing `keepCount` named agents (open sessions).
 *  SQLite accepts the empty list `NOT IN ()`. */
const pruneAgentsSql = (keepCount: number): string =>
  `${SQL_PRUNE_AGENTS} AND agent_name NOT IN (${Array.from({ length: keepCount }, (): string => "?").join(", ")})`;

/** [ADMIN-PRUNE] Delete messages older than the cutoff, whoever sent them. */
const SQL_PRUNE_MESSAGES: string = "DELETE FROM messages WHERE created_at < ?";

/** Admin: reset all transient data. */
const RESET_STATEMENTS: readonly string[] = [
  "DELETE FROM plans",
  "DELETE FROM messages",
  "DELETE FROM locks",
  SQL_DEACTIVATE_ALL,
];

/** Admin: delete a lock by file path. */
const adminDeleteLock = (db: Database.Database, log: Logger, filePath: string): Result<void, DbError> => {
  log.warn(`Admin deleting lock on ${filePath}`);
  return attempt((): Result<void, DbError> =>
    runOrMiss(db.prepare(SQL_ADMIN_DELETE_LOCK), [filePath], {
      code: ERR_NOT_FOUND,
      message: "Lock not found",
    })
  );
};

/** Admin: delete an agent and all related data. */
const adminDeleteAgent = (db: Database.Database, log: Logger, agentName: string): Result<void, DbError> => {
  log.warn(`Admin deleting agent ${agentName}`);
  if (agentName === BROADCAST_RECIPIENT) {
    return error({ code: ERR_VALIDATION, message: "Cannot delete broadcast sentinel" });
  }
  // Cascade is enforced by the schema (locks, plans, messages.from_agent,
  // messages.to_agent all ON DELETE CASCADE), so the single DELETE on
  // identity removes every dependent row atomically. No manual fan-out —
  // doing so would mask FK regressions.
  return attempt((): Result<void, DbError> =>
    runOrMiss(db.prepare(SQL_ADMIN_DELETE_AGENT), [agentName], {
      code: ERR_NOT_FOUND,
      message: "Agent not found",
    })
  );
};

/** Admin: release an agent's locks; failures are logged, never fatal. */
const releaseAgentLocks = (db: Database.Database, log: Logger, agentName: string): void => {
  try {
    const lockResult: Database.RunResult = db.prepare(SQL_RELEASE_AGENT_LOCKS).run(agentName);
    if (lockResult.changes > 0) {
      log.warn(`Released ${String(lockResult.changes)} locks for agent ${agentName}`);
    }
  } catch (e: unknown) {
    log.warn(`Failed to release locks: ${String(e)}`);
  }
};

/** Admin: rotate an agent's key and report the new registration. */
const updateAgentKey = (db: Database.Database, agentName: string): Result<AgentRegistration, DbError> => {
  const newKey: string = generateKey();
  return attempt((): Result<AgentRegistration, DbError> => {
    const result: Database.RunResult = db.prepare(SQL_UPDATE_AGENT_KEY).run(newKey, now(), agentName);
    return result.changes === 0
      ? error({ code: ERR_NOT_FOUND, message: "Agent not found" })
      : success({ agentName, agentKey: newKey });
  });
};

/** Admin: reset an agent's key. */
const adminResetKey = (db: Database.Database, log: Logger, agentName: string): Result<AgentRegistration, DbError> => {
  log.warn(`Admin resetting key for agent ${agentName}`);
  releaseAgentLocks(db, log, agentName);
  return updateAgentKey(db, agentName);
};

/** Admin: reset all transient data. */
const adminReset = (db: Database.Database, log: Logger): Result<void, DbError> => {
  log.warn("Admin resetting transient data");
  return attempt((): Result<void, DbError> => {
    for (const sql of RESET_STATEMENTS) {
      db.exec(sql);
    }
    return success(undefined);
  });
};

/** [ADMIN-PRUNE] Prune idle agents (except `keep`) and old messages in one transaction. */
const adminPrune = (db: Database.Database, log: Logger, before: number, keep: readonly string[]): Result<void, DbError> =>
  attempt((): Result<void, DbError> => {
    db.transaction((): void => {
      const agents: Database.RunResult = db.prepare(pruneAgentsSql(keep.length)).run(before, BROADCAST_RECIPIENT, before, ...keep);
      const messages: Database.RunResult = db.prepare(SQL_PRUNE_MESSAGES).run(before);
      log.warn(`Admin pruned ${String(agents.changes)} agents (kept ${String(keep.length)} connected), ${String(messages.changes)} more messages before ${String(before)}`);
    })();
    return success(undefined);
  });

/** Auto-create sender/recipient identity rows so the to_agent FK is satisfied.
 *  '*' is skipped because the broadcast sentinel is seeded at DB open.
 *  Auto-created peers are inactive so they don't pollute agent listings; if
 *  they later register for real, the upsert in agents.ts reactivates them. */
const ensureParticipants = (
  db: Database.Database,
  fromAgent: string,
  toAgent: string,
  timestamp: number
): Result<void, DbError> => {
  return attempt((): Result<void, DbError> => {
    ensureInactiveIdentity(db, fromAgent, generateKey(), timestamp);
    if (toAgent !== BROADCAST_RECIPIENT) {
      ensureInactiveIdentity(db, toAgent, generateKey(), timestamp);
    }
    return success(undefined);
  });
};

/** Admin: send a message without auth, creating inactive identities for unknown participants. */
const adminSendMessage = (
  db: Database.Database,
  log: Logger,
  fromAgent: string,
  toAgent: string,
  content: string,
  maxLen: number
): Result<string, DbError> => {
  log.warn(`Admin sending message from ${fromAgent} to ${toAgent}`);
  return composeMessage(db, fromAgent, { toAgent, content, isPublic: false }, maxLen, (address: Address): Result<void, DbError> =>
    ensureParticipants(db, fromAgent, address.toAgent, now()));
};

/** Build admin operations and close. */
export const createAdminOps = (
  db: Database.Database,
  log: Logger,
  config: TooManyCooksDataConfig
): AdminMethodGroup & CloseMethodGroup => ({
  adminDeleteAgent: asyncDbOp(adminDeleteAgent, db, log),
  adminDeleteLock: asyncDbOp(adminDeleteLock, db, log),
  adminPrune: asyncDbOp(adminPrune, db, log),
  adminReset: asyncDbOp(adminReset, db, log),
  adminResetKey: asyncDbOp(adminResetKey, db, log),
  adminSendMessage: async (from: string, to: string, content: string): Promise<Result<string, DbError>> =>
    await Promise.resolve(adminSendMessage(db, log, from, to, content, config.maxMessageLength)),
  close: async (): Promise<Result<undefined, DbError>> => {
    log.info("Closing database");
    return await Promise.resolve(
      attempt((): Result<undefined, DbError> => {
        db.close();
        return success(undefined);
      })
    );
  },
});
