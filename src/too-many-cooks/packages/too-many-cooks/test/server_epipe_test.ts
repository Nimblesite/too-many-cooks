/// [SERVER-EPIPE] A dead stdout/stderr pipe (the parent editor went away) must
/// never loop into the logger. Issue #33: an unguarded write to the dead pipe
/// raised EPIPE, the fatal handler logged it to the same pipe, and the log grew
/// to gigabytes. The server must swallow EPIPE, keep serving, keep its log file
/// small and free of fatal lines, and still shut down cleanly.
///
/// This pins the observable guarantee. Node's global console already ignores
/// stream errors, so this test also passes with the server's stdout/stderr
/// 'error' listeners removed: those listeners are defence in depth for a future
/// direct `process.stdout.write`, not something this test can prove.

import { after, describe, it } from "node:test";
import assert from "node:assert";

import {
  adminStatusCode,
  buildBaseUrl,
  readServerLogs,
  type SpawnedServer,
  sigtermExitCode,
  spawnServer,
  stopAndRemoveAll,
  waitForServer,
} from "./support/server_process.js";

const PORT = 4097;
const TMP_PREFIX = "/tmp/tmc-epipe-";
const STATUS_OK = 200;
const EXIT_OK = 0;
const REQUESTS_AFTER_PIPE_DEATH = 25;
const WAIT_ATTEMPTS = 100;
const WAIT_INTERVAL_MS = 100;
/** Far above what 25 requests log, far below a runaway EPIPE loop. */
const MAX_LOG_BYTES = 1_000_000;
const FATAL_MARKERS: readonly string[] = ["Uncaught exception", "Unhandled rejection"];
const EPIPE = "EPIPE";

describe("server survives its stdout/stderr pipes dying", () => {
  const spawned: SpawnedServer[] = [];

  after(async () => {
    await stopAndRemoveAll(spawned, "SIGKILL");
  });

  it("keeps serving, never logs a fatal EPIPE loop, and exits 0 on SIGTERM", async () => {
    const server = spawnServer({ port: PORT, tmpPrefix: TMP_PREFIX, captureStderr: true });
    spawned.push(server);
    await waitForServer(buildBaseUrl(PORT), WAIT_ATTEMPTS, WAIT_INTERVAL_MS);

    // The parent goes away: both read ends close, so every console write now hits EPIPE.
    server.proc.stdout?.destroy();
    server.proc.stderr?.destroy();

    for (let request = 0; request < REQUESTS_AFTER_PIPE_DEATH; request++) {
      assert.strictEqual(await adminStatusCode(PORT), STATUS_OK, `request ${String(request)} served after the pipes died`);
    }

    const logs: string = readServerLogs(server.workspace);
    for (const marker of FATAL_MARKERS) {
      assert.ok(!logs.includes(marker), `no "${marker}" in the log file`);
    }
    assert.ok(!logs.includes(EPIPE), "EPIPE is swallowed, never logged");
    assert.ok(Buffer.byteLength(logs) < MAX_LOG_BYTES, `log stays small (${String(Buffer.byteLength(logs))} bytes)`);

    assert.strictEqual(await sigtermExitCode(server.proc), EXIT_OK, "a dead console does not stop a clean shutdown");
    assert.ok(!readServerLogs(server.workspace).includes(EPIPE), "shutdown with a dead console logs no EPIPE either");
  });
});
