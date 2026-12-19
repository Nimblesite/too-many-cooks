/// [SERVER-PORT-VALID] A TMC_PORT that is set must be a whole number from 1 to
/// 65535. Anything else refuses to start with a message naming the bad value,
/// before the folder lock is taken and before anything listens. Before this,
/// `abc` silently fell back to 4040 (another folder's server, or the user's own),
/// `40x` became port 40, and `0` bound a random port while recording port 0, so
/// nothing could find the server.

import { after, describe, it } from "node:test";
import assert from "node:assert";
import { existsSync } from "node:fs";
import { join } from "node:path";

import {
  STILL_RUNNING,
  type SpawnedServer,
  spawnServer,
  stopAndRemoveAll,
  waitForExit,
} from "./support/server_process.js";

const TMP_PREFIX = "/tmp/tmc-port-env-";
const LOCK_REL_PATH = join(".too_many_cooks", "server.lock");
const EXIT_TIMEOUT_MS = 15000;
const INVALID_MARKER = "TMC_PORT must be a whole number from 1 to 65535";
const LISTENING_MARKER = "Server listening";
/** Numeric-looking but invalid: zero, negative, too big, fractional, trailing junk. */
const NUMERIC_INVALID: readonly string[] = ["0", "-5", "65536", "99999", "5050.5", "40x", "1e3"];
/** Not a number at all: these used to fall back to the default port. */
const NON_NUMERIC: readonly string[] = ["abc", "", " ", "port"];

describe("TMC_PORT is validated before the server starts", () => {
  const spawned: SpawnedServer[] = [];

  after(async () => {
    await stopAndRemoveAll(spawned, "SIGKILL");
  });

  /** Start with TMC_PORT=`raw` and assert a clean refusal that names it. */
  const expectRefused = async (raw: string): Promise<void> => {
    const server = spawnServer({ port: raw, tmpPrefix: TMP_PREFIX, captureStderr: true });
    spawned.push(server);
    const code = await waitForExit(server.proc, EXIT_TIMEOUT_MS);
    const stderr: string = server.stderr.join("");
    assert.notStrictEqual(code, STILL_RUNNING, `TMC_PORT=${JSON.stringify(raw)} must not keep running`);
    assert.notStrictEqual(code, 0, `TMC_PORT=${JSON.stringify(raw)} must exit non-zero`);
    assert.ok(stderr.includes(INVALID_MARKER), `TMC_PORT=${JSON.stringify(raw)} must say why; stderr:\n${stderr}`);
    assert.ok(stderr.includes(JSON.stringify(raw)), `the message names the bad value ${JSON.stringify(raw)}`);
    assert.ok(!stderr.includes(LISTENING_MARKER), `TMC_PORT=${JSON.stringify(raw)} must never listen`);
    assert.ok(!existsSync(join(server.workspace, LOCK_REL_PATH)), `TMC_PORT=${JSON.stringify(raw)} must not take the folder lock`);
  };

  it("refuses numeric-looking values outside 1-65535 or with junk", async () => {
    for (const raw of NUMERIC_INVALID) {
      await expectRefused(raw);
    }
  });

  it("refuses values that are not numbers instead of falling back to 4040", async () => {
    for (const raw of NON_NUMERIC) {
      await expectRefused(raw);
    }
  });
});
