/// [CI-RELEASE] [RELEASE-CHANNELS] Every `working-directory:` and `path:` in the GitHub workflows
/// must point at the repo as it is laid out now. v0.18.0's npm publish died on
/// release.yml's SBOM step `path: too-many-cooks`, left behind by the move under
/// `src/`; PR CI never runs release.yml, so only this test can catch it.

import { describe, it } from "node:test";
import assert from "node:assert";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { REPO_ROOT } from "./support/release_stamp.js";

const WORKFLOW_DIR: string = join(REPO_ROOT, ".github", "workflows");
/** `path:` / `working-directory:` lines with a literal (non-expression) value. */
const PATH_LINE: RegExp = /^\s*(?<key>working-directory|path):\s*(?<value>[^\s$|#]+)\s*$/u;
/** Roots that only exist on the runner: build outputs and downloaded artifacts. */
const GENERATED_ROOTS: ReadonlySet<string> = new Set(["artifacts", "build.tgz", "dist"]);
const WORKING_DIRECTORY: string = "working-directory";

type WorkflowPath = {
  readonly key: string;
  readonly value: string;
  readonly where: string;
};

const pathsIn = (file: string): readonly WorkflowPath[] =>
  readFileSync(join(WORKFLOW_DIR, file), "utf8")
    .split("\n")
    .flatMap((line: string, index: number): readonly WorkflowPath[] => {
      const groups: Record<string, string> | undefined = PATH_LINE.exec(line)?.groups;
      return typeof groups === "undefined"
        ? []
        : [{ key: groups.key ?? "", value: (groups.value ?? "").replace(/\/$/u, ""), where: `${file}:${String(index + 1)}` }];
    });

const firstSegment = (value: string): string => value.split("/")[0] ?? "";
const isGenerated = (value: string): boolean => GENERATED_ROOTS.has(firstSegment(value));

/** A working directory must exist; any other path must at least start in a real root. */
const resolves = (entry: WorkflowPath): boolean =>
  isGenerated(entry.value) ||
  existsSync(join(REPO_ROOT, entry.key === WORKING_DIRECTORY ? entry.value : firstSegment(entry.value)));

describe("workflow_paths_test", () => {
  const files: readonly string[] = readdirSync(WORKFLOW_DIR).filter((file: string) => file.endsWith(".yml"));
  const entries: readonly WorkflowPath[] = files.flatMap(pathsIn);

  it("finds the workflows and their paths", () => {
    assert.ok(files.includes("release.yml"), `release.yml MUST be scanned; found ${files.join(", ")}`);
    assert.ok(entries.length > GENERATED_ROOTS.size, `paths MUST be parsed; got ${String(entries.length)}`);
    assert.ok(
      entries.some((entry: WorkflowPath) => entry.where.startsWith("release.yml") && entry.key === WORKING_DIRECTORY),
      "release.yml working-directory lines MUST be parsed",
    );
  });

  it("every working-directory and path resolves in the repo", () => {
    const stale: readonly string[] = entries
      .filter((entry: WorkflowPath) => !resolves(entry))
      .map((entry: WorkflowPath) => `${entry.where} ${entry.key}: ${entry.value}`);
    assert.deepStrictEqual(stale, [], `stale workflow paths:\n${stale.join("\n")}`);
  });
});
