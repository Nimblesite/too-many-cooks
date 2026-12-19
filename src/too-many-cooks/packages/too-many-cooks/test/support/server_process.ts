/// Shared spawned-server lifecycle helpers for integration tests
/// ([DEDUP-DESLOP]): spawn on a port, poll /admin/status until ready,
/// kill, wait for exit, and clean up the temp workspace.

import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { join } from "node:path";

import { SERVER_BINARY, SERVER_NODE_ARGS } from "../../src/config.js";
import { parseJsonRecord } from "./json.js";

export const DEFAULT_POLL_ATTEMPTS = 30;
export const DEFAULT_POLL_INTERVAL_MS = 200;
export const ADMIN_STATUS_PATH = "/admin/status";
export const ADMIN_RESET_PATH = "/admin/reset";
/** Lowest HTTP status that is not a success. */
const HTTP_ERROR_MIN = 300;

/** Sentinel returned by waitForExit when the process never exits. */
export const STILL_RUNNING = "still-running";

/** How long a stopped server may take to exit before it is SIGKILLed. */
const STOP_GRACE_MS = 5000;

/** Where a server writes its log files, relative to its workspace. */
export const SERVER_LOGS_REL = join(".too_many_cooks", "logs");

/** Every log file the server in `workspace` wrote, concatenated. */
export const readServerLogs = (workspace: string): string => {
  const dir: string = join(workspace, SERVER_LOGS_REL);
  return readdirSync(dir).map((name: string): string => readFileSync(join(dir, name), "utf-8")).join("");
};

export const sleep = async (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export const buildBaseUrl = (port: number): string =>
  `http://localhost:${String(port)}`;

export type SpawnedServer = {
  readonly proc: ChildProcess;
  readonly workspace: string;
  readonly stderr: readonly string[];
};

export type SpawnServerOptions = {
  /** TMC_PORT as given: a string lets tests pass malformed values ([SERVER-PORT-VALID]). */
  readonly port: number | string;
  /** Temp-dir prefix; omit when passing an explicit workspace. */
  readonly tmpPrefix?: string;
  /** Explicit workspace dir (overrides tmpPrefix). */
  readonly workspace?: string;
  /** Pipe stderr and collect it (default: inherit). */
  readonly captureStderr?: boolean;
  /** Base env (defaults to the parent environment). */
  readonly env?: NodeJS.ProcessEnv;
  /** Server entry script (defaults to the package's own build). */
  readonly binary?: string;
};

const spawnProc = (
  opts: SpawnServerOptions,
  workspace: string,
): ChildProcess => {
  const baseEnv = opts.env ?? process.env;
  return spawn("node", [...SERVER_NODE_ARGS, opts.binary ?? SERVER_BINARY], {
    stdio: ["pipe", "pipe", opts.captureStderr === true ? "pipe" : "inherit"],
    env: {
      ...baseEnv,
      TMC_PORT: String(opts.port),
      TMC_WORKSPACE: workspace,
    },
  });
};

/** Spawns the server binary on a port with its own temp workspace. */
export const spawnServer = (opts: SpawnServerOptions): SpawnedServer => {
  const workspace =
    opts.workspace ?? mkdtempSync(opts.tmpPrefix ?? "/tmp/tmc-test-");
  const stderr: string[] = [];
  const proc = spawnProc(opts, workspace);
  if (opts.captureStderr === true) {
    proc.stderr?.on("data", (chunk: Buffer): void => {
      stderr.push(chunk.toString());
    });
  }
  return { proc, workspace, stderr };
};

/** Polls GET /admin/status until it responds ok, or throws. */
export const waitForServer = async (
  baseUrl: string,
  attempts: number = DEFAULT_POLL_ATTEMPTS,
  intervalMs: number = DEFAULT_POLL_INTERVAL_MS,
): Promise<void> => {
  const url = `${baseUrl}${ADMIN_STATUS_PATH}`;
  for (let i = 0; i < attempts; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) {
        return;
      }
    } catch {
      // Not ready yet
    }
    if (i === attempts - 1) {
      throw new Error("Server failed to start");
    }
    await sleep(intervalMs);
  }
};

/** Wait for a process to exit; resolves its code, or STILL_RUNNING. */
export const waitForExit = async (
  proc: ChildProcess,
  timeoutMs: number,
): Promise<number | null | typeof STILL_RUNNING> =>
  new Promise((resolve) => {
    // A signal-killed process has exitCode null but signalCode set: it has
    // already exited and will never emit "exit" again.
    if (proc.exitCode !== null || proc.signalCode !== null) {
      resolve(proc.exitCode);
      return;
    }
    const timer = setTimeout((): void => {
      resolve(STILL_RUNNING);
    }, timeoutMs);
    proc.once("exit", (code: number | null): void => {
      clearTimeout(timer);
      resolve(code);
    });
  });

/** Readiness polling for tracked servers: up to 10 s. */
const TRACKED_READY_ATTEMPTS = 100;
const TRACKED_READY_INTERVAL_MS = 100;

/** Spawn a server with stderr captured and add it to `spawned` for teardown. */
export const spawnTracked = (spawned: SpawnedServer[], opts: SpawnServerOptions): SpawnedServer => {
  const server: SpawnedServer = spawnServer({ ...opts, captureStderr: true });
  spawned.push(server);
  return server;
};

/** spawnTracked, then wait until it serves /admin/status on its (numeric) port. */
export const startTracked = async (
  spawned: SpawnedServer[],
  opts: SpawnServerOptions & { readonly port: number },
): Promise<SpawnedServer> => {
  const server: SpawnedServer = spawnTracked(spawned, opts);
  await waitForServer(buildBaseUrl(opts.port), TRACKED_READY_ATTEMPTS, TRACKED_READY_INTERVAL_MS);
  return server;
};

/** How long a SIGTERMed server may take to shut down gracefully. */
const SIGTERM_EXIT_TIMEOUT_MS = 20000;

/** SIGTERM a server and resolve its exit code (STILL_RUNNING if it hangs). */
export const sigtermExitCode = async (proc: ChildProcess): Promise<number | null | typeof STILL_RUNNING> => {
  proc.kill("SIGTERM");
  return waitForExit(proc, SIGTERM_EXIT_TIMEOUT_MS);
};

/** A spawned server (or just a process / just a workspace) to tear down. */
export type Teardown = {
  readonly proc?: ChildProcess | undefined;
  readonly workspace?: string | undefined;
};

/** Stop a server, wait until it has really exited (SIGKILL after a grace
 *  period), THEN remove its workspace. Removing the workspace while the server
 *  still writes its shutdown logs races: rmSync fails with ENOTEMPTY on Linux. */
export const stopAndRemove = async (
  { proc, workspace }: Teardown,
  signal: NodeJS.Signals = "SIGTERM",
): Promise<void> => {
  if (proc !== undefined) {
    proc.kill(signal);
    if ((await waitForExit(proc, STOP_GRACE_MS)) === STILL_RUNNING) {
      proc.kill("SIGKILL");
      await waitForExit(proc, STOP_GRACE_MS);
    }
  }
  if (workspace !== undefined) { rmSync(workspace, { recursive: true, force: true }); }
};

/** stopAndRemove for every server in `servers`, concurrently. */
export const stopAndRemoveAll = async (
  servers: readonly Teardown[],
  signal: NodeJS.Signals = "SIGTERM",
): Promise<void> => {
  await Promise.all(servers.map(async (s: Teardown): Promise<void> => { await stopAndRemove(s, signal); }));
};

export type AdminStatus = {
  readonly status: number;
  readonly body: Record<string, unknown>;
};

/** GETs /admin/status and returns status code plus parsed body. */
export const fetchAdminStatus = async (
  port: number,
): Promise<AdminStatus> => {
  const url = `${buildBaseUrl(port)}${ADMIN_STATUS_PATH}`;
  const response = await fetch(url);
  const body = parseJsonRecord(await response.text());
  return { status: response.status, body };
};

/** GETs /admin/status and returns only its HTTP status code. */
export const adminStatusCode = async (port: number): Promise<number> =>
  (await fetchAdminStatus(port)).status;

/** POSTs /admin/reset; throws when the reset fails. */
/** An admin route's HTTP status and raw body. */
export type AdminReply = { readonly status: number; readonly text: string };

/** POST a JSON body to an admin route ([ADMIN-HTTP]); returns status + raw text. */
export const postAdmin = async (baseUrl: string, route: string, body: unknown): Promise<AdminReply> => {
  const res = await fetch(`${baseUrl}${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, text: await res.text() };
};

export const resetServerViaAdmin = async (baseUrl: string): Promise<void> => {
  const reply = await postAdmin(baseUrl, ADMIN_RESET_PATH, {});
  if (reply.status >= HTTP_ERROR_MIN) {
    throw new Error(`Failed to reset server: ${String(reply.status)}`);
  }
};

/** Close an HTTP server and wait until it has stopped listening. */
export const closeServer = async (server: Server): Promise<void> => {
  await new Promise<void>((resolve: () => void): void => { server.close((): void => { resolve(); }); });
};
