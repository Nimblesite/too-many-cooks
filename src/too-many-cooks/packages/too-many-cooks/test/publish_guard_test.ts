/// [RELEASE-PUBLISH-GUARD] #20: a local `npm publish` from a package folder must
/// fail before anything is packed, while release.yml's `npm publish <tarball>`
/// (which runs no lifecycle scripts) still works. Every case is a --dry-run, so
/// nothing is ever published, even when the guard is missing.

import { describe, it } from "node:test";
import assert from "node:assert";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { rmSync } from "node:fs";
import { join, resolve } from "node:path";

/** Both published packages. */
const PACKAGE_DIRS: readonly string[] = [
  resolve(import.meta.dirname, ".."),
  resolve(import.meta.dirname, "..", "..", "core"),
];

/** Text the guard prints so the user knows the only publish path. */
const GUARD_HINT: string = "release.yml";

/** Dist-tag for the 0.0.0-dev prerelease; release.yml also always passes --tag. */
const DEV_TAG: string = "dev";

/** Run npm with arguments in `cwd`, capturing output. */
const npm = (cwd: string, args: readonly string[]): SpawnSyncReturns<string> =>
  spawnSync("npm", [...args], { cwd, encoding: "utf8" });

describe("publish_guard_test", () => {
  for (const dir of PACKAGE_DIRS) {
    it(`folder publish is refused in ${dir}`, () => {
      const result: SpawnSyncReturns<string> = npm(dir, ["publish", "--dry-run", "--tag", DEV_TAG]);
      assert.notStrictEqual(result.status, 0, `npm publish from ${dir} MUST fail; stdout: ${result.stdout}`);
      assert.ok(result.stderr.includes(GUARD_HINT), `guard MUST point at ${GUARD_HINT}; stderr: ${result.stderr}`);
    });

    it(`tarball publish (the release.yml path) is allowed in ${dir}`, () => {
      const packed: SpawnSyncReturns<string> = npm(dir, ["pack", "--silent", "--ignore-scripts"]);
      assert.strictEqual(packed.status, 0, `npm pack MUST succeed: ${packed.stderr}`);
      const tarball: string = join(dir, packed.stdout.trim().split("\n").pop() ?? "");
      try {
        const result: SpawnSyncReturns<string> = npm(dir, ["publish", "--dry-run", "--tag", DEV_TAG, tarball]);
        assert.strictEqual(result.status, 0, `tarball publish MUST pass the guard: ${result.stderr}`);
        assert.ok(!result.stderr.includes(GUARD_HINT), "tarball publish MUST NOT run the guard");
      } finally {
        rmSync(tarball, { force: true });
      }
    });
  }
});
