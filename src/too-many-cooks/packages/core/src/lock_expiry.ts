/// [LOCK-EXPIRE] Issue #16: server-side automatic lock expiry sweep & notification helpers.
///
/// Shared by lock_tool (read-time sweep), admin_routes (/admin/status sweep),
/// and bin/server (periodic timer sweep) so expired locks disappear automatically
/// and push `lock_expired` once to both the admin stream and connected agents.

import type { TooManyCooksDb } from "./db-interface.js";
import type { Logger } from "./logger.js";
import type { Result } from "./result.js";
import type { DbError, FileLock } from "./types.gen.js";

/** Interval between background server lock-expiry sweeps (ms). */
export const LOCK_EXPIRY_SWEEP_MS: number = 1000;

/** Build the wire payload for a `lock_expired` notification. */
export const lockExpiredPayload: (lock: FileLock) => Record<string, unknown> = (
  lock: FileLock,
): Record<string, unknown> => ({
  file_path: lock.filePath,
  agent_name: lock.agentName,
});

/** Delete every expired lock and invoke `onExpired` once per removed lock. */
export const sweepExpiredLocks: (
  db: TooManyCooksDb,
  onExpired: (lock: FileLock) => void,
  log?: Logger,
) => Promise<readonly FileLock[]> = async (
  db: TooManyCooksDb,
  onExpired: (lock: FileLock) => void,
  log?: Logger,
): Promise<readonly FileLock[]> => {
  if (db.expireExpiredLocks === undefined) { return []; }
  const result: Result<readonly FileLock[], DbError> = await db.expireExpiredLocks();
  if (!result.ok) {
    log?.warn(`Lock expiry sweep failed: ${result.error.message}`);
    return [];
  }
  for (const lock of result.value) {
    log?.info(`Lock expired on ${lock.filePath} (was held by ${lock.agentName})`);
    onExpired(lock);
  }
  return result.value;
};
