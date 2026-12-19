/// [SERVER-STARTUP-FAULTS] A server that cannot migrate, open its DB or bind
/// its port exits 1, logs the cause, never claims to be listening, and
/// releases the folder lock ([SERVER-SINGLE-INSTANCE]) so the next start is
/// not refused. [SERVER-REQUEST-FAULT] A request whose handler fails gets a
/// 500 at once (never a hung connection), the cause is logged, and the server
/// serves on. Faults come from test/fixtures/fault_injector.ts via NODE_OPTIONS.

import { after, describe, it } from "node:test";
import assert from "node:assert";
import { existsSync } from "node:fs";
import { join } from "node:path";

import {
  DB_OPEN_FAULT_MESSAGE,
  FAULT_HEADER,
  LISTEN_FAULT_CODE,
  REQUEST_FAULT_MESSAGE,
  faultInjectorEnv,
} from "./fixtures/fault_names.js";
import {
  type SpawnedServer,
  adminStatusCode,
  buildBaseUrl,
  readServerLogs,
  sigtermExitCode,
  startTracked,
  spawnTracked,
  stopAndRemoveAll,
  waitForExit,
} from "./support/server_process.js";

const PORT_REFUSE = 4112;
const PORT_REQUEST = 4113;
const TMP_PREFIX = "/tmp/tmc-fault-";
const LOCK_REL = join(".too_many_cooks", "server.lock");
const EXIT_TIMEOUT_MS = 30000;
const EXIT_FAILED = 1;
const EXIT_OK = 0;
const STATUS_OK = 200;
const STATUS_SERVER_ERROR = 500;
const REQUEST_TIMEOUT_MS = 5000;
const LISTENING_MARKER = "Server listening";
const STARTUP_FAILED_MARKER = "Server failed to start";
const REQUEST_ERROR_MARKER = "Request error";
const FAULTED_REQUESTS = 3;
const INITIALIZE_BODY = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "fault-test", version: "1" } },
});
const MCP_HEADERS: Readonly<Record<string, string>> = {
  "content-type": "application/json",
  accept: "application/json, text/event-stream",
};

/** One startup fault and the cause the server must report for it. */
type Refusal = { readonly fault: string; readonly cause: string; readonly onConsole: string };

const REFUSALS: readonly Refusal[] = [
  {
    fault: "no-migrator",
    cause: `DataProviderMigrate not bundled for ${process.platform}-${process.arch}`,
    onConsole: STARTUP_FAILED_MARKER,
  },
  { fault: "no-schema", cause: "Cannot locate schema/tmc-schema.yaml — package layout is broken", onConsole: STARTUP_FAILED_MARKER },
  { fault: "db-open", cause: `Failed to open database: Error: ${DB_OPEN_FAULT_MESSAGE}`, onConsole: STARTUP_FAILED_MARKER },
  { fault: "listen", cause: `Server listen error {"port":${String(PORT_REFUSE)},"error":"Error: ${LISTEN_FAULT_CODE}"}`, onConsole: LISTEN_FAULT_CODE },
];

const postInitialize = async (port: number, faulted: boolean): Promise<Response> =>
  fetch(`${buildBaseUrl(port)}/mcp`, {
    method: "POST",
    headers: faulted ? { ...MCP_HEADERS, [FAULT_HEADER]: "1" } : MCP_HEADERS,
    body: INITIALIZE_BODY,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

describe("server startup and request faults", () => {
  const spawned: SpawnedServer[] = [];

  after(async () => {
    await stopAndRemoveAll(spawned, "SIGKILL");
  });

  it("refuses to start on each fault: exit 1, cause logged, lock released", async () => {
    for (const { fault, cause, onConsole } of REFUSALS) {
      const server = spawnTracked(spawned, { port: PORT_REFUSE, tmpPrefix: TMP_PREFIX, env: faultInjectorEnv(fault) });
      const code = await waitForExit(server.proc, EXIT_TIMEOUT_MS);
      const stderr: string = server.stderr.join("");
      const logs: string = readServerLogs(server.workspace);
      assert.strictEqual(code, EXIT_FAILED, `${fault}: exits 1; stderr:\n${stderr}`);
      assert.ok(logs.includes(cause), `${fault}: the log names the cause "${cause}"; log:\n${logs}`);
      assert.ok(stderr.includes(onConsole), `${fault}: the console says "${onConsole}"; stderr:\n${stderr}`);
      assert.ok(!logs.includes(LISTENING_MARKER), `${fault}: never claims to be listening`);
      assert.ok(!existsSync(join(server.workspace, LOCK_REL)), `${fault}: the folder lock is released on exit`);
      assert.notStrictEqual(await adminStatusCode(PORT_REFUSE).catch((): number => 0), STATUS_OK, `${fault}: nothing serves the port`);
    }
  });

  it("answers a failing request with 500 at once, logs it, and serves on", async () => {
    const server = await startTracked(spawned, { port: PORT_REQUEST, tmpPrefix: TMP_PREFIX, env: faultInjectorEnv("request") });
    for (let request = 1; request <= FAULTED_REQUESTS; request++) {
      const reply: Response = await postInitialize(PORT_REQUEST, true);
      assert.strictEqual(reply.status, STATUS_SERVER_ERROR, `faulted request ${String(request)} gets a 500`);
      const logs: string = readServerLogs(server.workspace);
      assert.strictEqual(logs.split(REQUEST_FAULT_MESSAGE).length - 1, request, `faulted request ${String(request)}: cause logged once each`);
      assert.ok(logs.includes(REQUEST_ERROR_MARKER), "logged as a request error");
      assert.strictEqual(await adminStatusCode(PORT_REQUEST), STATUS_OK, `after faulted request ${String(request)}: still serving`);
    }
    const healthy: Response = await postInitialize(PORT_REQUEST, false);
    assert.strictEqual(healthy.status, STATUS_OK, "an unflagged MCP initialize still succeeds");
    assert.ok(healthy.headers.get("mcp-session-id") !== null, "and opens a session");
    assert.strictEqual(await sigtermExitCode(server.proc), EXIT_OK, "the faults do not stop a clean shutdown");
  });
});
