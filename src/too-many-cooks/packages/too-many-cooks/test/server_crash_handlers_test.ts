/// [SERVER-CRASH-LOG] A stray throw or rejection anywhere in the server is logged
/// fatal with its cause, and the server keeps serving; an EPIPE is swallowed
/// without touching the logger ([SERVER-EPIPE]). Faults are raised inside the
/// real server process by test/fixtures/fault_injector.ts, loaded via NODE_OPTIONS.

import { after, describe, it } from "node:test";
import assert from "node:assert";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import {
  type STILL_RUNNING,
  adminStatusCode,
  buildBaseUrl,
  type SpawnedServer,
  sleep,
  spawnServer,
  stopAndRemoveAll,
  waitForExit,
  waitForServer,
} from "./support/server_process.js";

const PORT = 4099;
const TMP_PREFIX = "/tmp/tmc-crash-";
const LOGS_REL = join(".too_many_cooks", "logs");
const INJECTOR = join(import.meta.dirname, "fixtures", "fault_injector.ts");
const INJECT_SIGNAL = "SIGUSR2";
const STATUS_OK = 200;
const EXIT_OK = 0;
const EXIT_TIMEOUT_MS = 20000;
const WAIT_ATTEMPTS = 100;
const WAIT_INTERVAL_MS = 100;
const ROUNDS = 3;
const REQUESTS_PER_ROUND = 5;
const UNCAUGHT = { label: "Uncaught exception", cause: "injected-uncaught" };
const REJECTION = { label: "Unhandled rejection", cause: "injected-rejection" };
const EPIPE_CAUSE = "injected-epipe";

/** Every log file the server wrote, concatenated. */
const readLogs = (workspace: string): string => {
  const dir: string = join(workspace, LOGS_REL);
  return readdirSync(dir).map((name: string): string => readFileSync(join(dir, name), "utf-8")).join("");
};

/** Occurrences of `needle` in `text`. */
const count = (text: string, needle: string): number => text.split(needle).length - 1;

/** Poll the log until `needle` appears `times` times; returns the log. */
const waitForLog = async (workspace: string, needle: string, times: number): Promise<string> => {
  for (let i = 0; i < WAIT_ATTEMPTS; i++) {
    const logs: string = readLogs(workspace);
    if (count(logs, needle) >= times) { return logs; }
    await sleep(WAIT_INTERVAL_MS);
  }
  return readLogs(workspace);
};

describe("server logs stray throws and rejections, and keeps serving", () => {
  const spawned: SpawnedServer[] = [];

  after(async () => {
    await stopAndRemoveAll(spawned, "SIGKILL");
  });

  it("logs each fault fatal with its cause, swallows EPIPE, serves on, exits 0", async () => {
    const env = { ...process.env, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import tsx --import ${INJECTOR}` };
    const server = spawnServer({ port: PORT, tmpPrefix: TMP_PREFIX, captureStderr: true, env });
    spawned.push(server);
    await waitForServer(buildBaseUrl(PORT), WAIT_ATTEMPTS, WAIT_INTERVAL_MS);
    assert.strictEqual(count(readLogs(server.workspace), UNCAUGHT.label), 0, "no fatal before any fault");

    for (let round = 1; round <= ROUNDS; round++) {
      server.proc.kill(INJECT_SIGNAL);
      const logs: string = await waitForLog(server.workspace, REJECTION.cause, round);
      for (const fault of [UNCAUGHT, REJECTION]) {
        assert.strictEqual(count(logs, fault.label), round, `round ${String(round)}: "${fault.label}" logged once per fault`);
        assert.strictEqual(count(logs, `"error":"Error: ${fault.cause}"`), round, `round ${String(round)}: cause "${fault.cause}" in the log:\n${logs}`);
      }
      assert.ok(!logs.includes(EPIPE_CAUSE), `round ${String(round)}: EPIPE never reaches the logger`);
      for (let request = 0; request < REQUESTS_PER_ROUND; request++) {
        assert.strictEqual(await adminStatusCode(PORT), STATUS_OK, `round ${String(round)}: still serving`);
      }
    }
    const stderr: string = server.stderr.join("");
    assert.ok(stderr.includes(UNCAUGHT.cause) && stderr.includes(REJECTION.cause), "fatal lines reach stderr too");
    assert.ok(!stderr.includes(EPIPE_CAUSE), "EPIPE is not echoed to stderr");

    server.proc.kill("SIGTERM");
    const code: number | null | typeof STILL_RUNNING = await waitForExit(server.proc, EXIT_TIMEOUT_MS);
    assert.strictEqual(code, EXIT_OK, "the faults do not stop a clean shutdown");
  });
});
