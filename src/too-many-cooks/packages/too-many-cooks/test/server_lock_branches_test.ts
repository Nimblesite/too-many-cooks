/// [SERVER-LOCKFILE] Branch coverage for bin/server_lock.ts through its public
/// API with a real filesystem: corrupt lock files, wrong-typed fields, locks
/// held by live processes (EPERM counts as alive), unwritable lock paths, and
/// release semantics for own vs foreign pids.
///
/// [SERVER-NO-KILL] nothing here kills anything — PID probes use signal 0 and
/// PID 1 (launchd/init) is only *probed*, never signalled.

import { afterEach, describe, it } from "node:test";
import assert from "node:assert";
import { chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  acquireServerLock,
  errorCode,
  releaseServerLock,
  resolveLockPath,
} from "../bin/server_lock.js";
import { expectErr, expectOk } from "./support/assertions.js";

const TMP_PREFIX = "/tmp/tmc-lockfile-";
const TEST_PORT = 1234;
const STARTED_AT = 1111;
const INIT_PID = 1;
const OWN_PID = process.pid;
const READ_ONLY_DIR = 0o555;
const WRITABLE_DIR = 0o755;

const workspaces: string[] = [];

/** Create a fresh workspace and register it for teardown. */
const newWorkspace = (): string => {
  const dir = mkdtempSync(TMP_PREFIX);
  workspaces.push(dir);
  return dir;
};

afterEach(() => {
  while (workspaces.length > 0) {
    const dir = workspaces.pop();
    if (dir !== undefined) { rmSync(dir, { recursive: true, force: true }); }
  }
});

/** Write raw lock-file content at `path`, creating parent dirs. */
const writeLockFile = (path: string, content: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, { flag: "w" });
};

const lockJson = (pid: number, port: number, startedAt: number): string =>
  JSON.stringify({ pid, port, startedAt });

/** Acquires a lock at `path` and unwraps the Ok value. */
const acquire = (lockPath: string) =>
  expectOk(acquireServerLock(lockPath, TEST_PORT, STARTED_AT), "acquire must be ok");

describe("resolveLockPath", () => {
  it("places the lock next to data.db in .too_many_cooks", () => {
    const workspace = newWorkspace();
    const lockPath = resolveLockPath(workspace);
    assert.strictEqual(lockPath, join(workspace, ".too_many_cooks", "server.lock"));
  });
});

describe("acquireServerLock", () => {
  it("acquires when no lock file exists", () => {
    const lockPath = resolveLockPath(newWorkspace());
    const result = acquire(lockPath);
    assert.strictEqual(result.kind, "acquired");
    assert.strictEqual(result.path, lockPath);
  });

  it("reports busy when a live foreign process (PID 1) holds the lock", () => {
    const lockPath = resolveLockPath(newWorkspace());
    writeLockFile(lockPath, lockJson(INIT_PID, 99, 1));
    const result = acquire(lockPath);
    assert.strictEqual(result.kind, "busy");
    assert.deepStrictEqual(result.existing, { pid: INIT_PID, port: 99, startedAt: 1 });
    assert.strictEqual(existsSync(lockPath), true);
  });

  it("reports busy when our own live pid holds the lock", () => {
    const lockPath = resolveLockPath(newWorkspace());
    writeLockFile(lockPath, lockJson(OWN_PID, TEST_PORT, STARTED_AT));
    const result = acquire(lockPath);
    assert.strictEqual(result.kind, "busy");
  });

  it("overwrites a corrupt (non-JSON) lock file", () => {
    const lockPath = resolveLockPath(newWorkspace());
    writeLockFile(lockPath, "not json at all");
    const result = acquire(lockPath);
    assert.strictEqual(result.kind, "acquired");
  });

  it("overwrites locks with wrong-typed or missing fields", () => {
    const badLocks: readonly string[] = [
      JSON.stringify({ pid: "1", port: 2, startedAt: 3 }),
      JSON.stringify({ pid: 1, port: "2", startedAt: 3 }),
      JSON.stringify({ pid: 1, port: 2, startedAt: "3" }),
      JSON.stringify({ pid: 1 }),
      JSON.stringify({}),
      JSON.stringify([1, 2, 3]),
      "null",
    ];
    for (const bad of badLocks) {
      const lockPath = resolveLockPath(newWorkspace());
      writeLockFile(lockPath, bad);
      const result = acquire(lockPath);
      assert.strictEqual(result.kind, "acquired");
    }
  });

  it("overwrites a lock left by a dead pid", () => {
    const lockPath = resolveLockPath(newWorkspace());
    const deadPid = 999999;
    writeLockFile(lockPath, lockJson(deadPid, TEST_PORT, STARTED_AT));
    const result = acquire(lockPath);
    assert.strictEqual(result.kind, "acquired");
  });

  it("fails with an error when the lock path is not writable", () => {
    const workspace = newWorkspace();
    const blocker = join(workspace, "blocker");
    closeSync(openSync(blocker, "w"));
    const lockPath = join(blocker, "server.lock");
    const error = expectErr(acquireServerLock(lockPath, TEST_PORT, STARTED_AT), "acquire must fail");
    assert.ok(error.startsWith("Failed to write lock file"));
    assert.ok(error.includes(lockPath));
  });
});

describe("releaseServerLock", () => {
  it("removes the lock when it records our own pid", () => {
    const lockPath = resolveLockPath(newWorkspace());
    const acquired = acquire(lockPath);
    assert.strictEqual(acquired.kind, "acquired");
    releaseServerLock(lockPath);
    assert.strictEqual(existsSync(lockPath), false);
  });

  it("keeps the lock when it records a foreign pid", () => {
    const lockPath = resolveLockPath(newWorkspace());
    writeLockFile(lockPath, lockJson(INIT_PID, TEST_PORT, STARTED_AT));
    releaseServerLock(lockPath);
    assert.strictEqual(existsSync(lockPath), true);
  });

  it("never throws when our own lock cannot be removed, and leaves it in place", () => {
    const lockPath = resolveLockPath(newWorkspace());
    assert.strictEqual(acquire(lockPath).kind, "acquired");
    chmodSync(dirname(lockPath), READ_ONLY_DIR);
    try {
      assert.doesNotThrow(() => { releaseServerLock(lockPath); }, "shutdown cleanup is best-effort");
      assert.strictEqual(existsSync(lockPath), true, "a read-only folder keeps the lock file");
    } finally {
      chmodSync(dirname(lockPath), WRITABLE_DIR);
    }
    releaseServerLock(lockPath);
    assert.strictEqual(existsSync(lockPath), false, "removed once the folder is writable again");
  });

  it("is a no-op when no lock file exists", () => {
    const lockPath = resolveLockPath(newWorkspace());
    releaseServerLock(lockPath);
    assert.strictEqual(existsSync(lockPath), false);
  });
});

describe("errorCode", () => {
  it("reads only a string `code` off a thrown value", () => {
    const coded = Object.assign(new Error("in use"), { code: "EADDRINUSE" });
    assert.strictEqual(errorCode(coded), "EADDRINUSE");
    assert.strictEqual(errorCode({ code: "EPIPE" }), "EPIPE");
    const uncoded: ReadonlyArray<readonly [string, unknown]> = [
      ["plain Error", new Error("plain")], ["numeric code", { code: 5 }], ["null code", { code: null }],
      ["null", null], ["undefined", undefined], ["bare string", "EPIPE"], ["number", 42],
    ];
    for (const [label, value] of uncoded) {
      assert.strictEqual(errorCode(value), undefined, `no code for ${label}`);
    }
  });
});
