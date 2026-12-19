/// Configuration for Too Many Cooks data layer ([ARCH-DEFAULTS]: every default lives here).
///
/// SINGLE SOURCE OF TRUTH for database path resolution.
/// Only the MCP server uses the database. The VSCode extension
/// communicates exclusively via HTTP to the MCP server.
/// The database is ALWAYS at `${workspaceFolder}/.too_many_cooks/data.db`.

import path from "node:path";
import { type Result, error, success } from "./result.js";

/** Data layer configuration. */
export type TooManyCooksDataConfig = {
  readonly dbPath: string;
  readonly lockTimeoutMs: number;
  readonly maxMessageLength: number;
  readonly maxPlanLength: number;
};

/** Resolve database path for a workspace folder. */
export const resolveDbPath: (workspaceFolder: string) => string = (workspaceFolder: string): string =>
  {return `${workspaceFolder}/.too_many_cooks/data.db`};

/** Resolve logs directory for a workspace folder (co-located with the DB). */
export const resolveLogsDir: (workspaceFolder: string) => string = (workspaceFolder: string): string =>
  {return `${workspaceFolder}/.too_many_cooks/logs`};

/** Default lock timeout in milliseconds (10 minutes). */
export const DEFAULT_LOCK_TIMEOUT_MS: number = 600000;

/** Default maximum message length in characters. */
export const DEFAULT_MAX_MESSAGE_LENGTH: number = 200;

/** Default maximum plan field length in characters. */
export const DEFAULT_MAX_PLAN_LENGTH: number = 100;

/** Create config with explicit dbPath. */
export const createDataConfig: (params: {
  readonly dbPath: string;
  readonly lockTimeoutMs?: number;
  readonly maxMessageLength?: number;
  readonly maxPlanLength?: number;
}) => TooManyCooksDataConfig = (params: {
  readonly dbPath: string;
  readonly lockTimeoutMs?: number;
  readonly maxMessageLength?: number;
  readonly maxPlanLength?: number;
}): TooManyCooksDataConfig => {return {
  dbPath: params.dbPath,
  lockTimeoutMs: params.lockTimeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS,
  maxMessageLength: params.maxMessageLength ?? DEFAULT_MAX_MESSAGE_LENGTH,
  maxPlanLength: params.maxPlanLength ?? DEFAULT_MAX_PLAN_LENGTH,
}};

/** Create config from workspace folder. */
export const createDataConfigFromWorkspace: (
  workspaceFolder: string,
) => TooManyCooksDataConfig = (
  workspaceFolder: string,
): TooManyCooksDataConfig => {return createDataConfig({ dbPath: resolveDbPath(workspaceFolder) })};

/** Get workspace folder from TMC_WORKSPACE env var or process.cwd(). */
export const getWorkspaceFolder: () => string = (): string =>
  {return process.env.TMC_WORKSPACE ?? process.cwd()};

/** Default server port. */
export const DEFAULT_PORT: number = 4040;

/** Highest TCP port number. */
const MAX_PORT: number = 65535;
/** A port is digits only: no sign, decimals, exponents or trailing junk. */
const PORT_PATTERN: RegExp = /^\d+$/u;

/** [SERVER-PORT-VALID] TMC_PORT, or 4040 when unset. Anything but a whole number 1-65535 is an error, never a silent fallback. */
export const getServerPort: () => Result<number, string> = (): Result<number, string> => {
  const raw: string | undefined = process.env.TMC_PORT;
  if (raw === undefined) {return success(DEFAULT_PORT);}
  const port: number = PORT_PATTERN.test(raw) ? Number(raw) : 0;
  return port >= 1 && port <= MAX_PORT
    ? success(port)
    : error(`TMC_PORT must be a whole number from 1 to ${String(MAX_PORT)} (got ${JSON.stringify(raw)})`);
};

/** Default configuration using the resolved workspace folder. */
export const defaultConfig: TooManyCooksDataConfig =
  createDataConfigFromWorkspace(getWorkspaceFolder());

/** Join path segments. */
export const pathJoin: (segments: readonly string[]) => string = (segments: readonly string[]): string =>
  {return path.join(...segments)};
