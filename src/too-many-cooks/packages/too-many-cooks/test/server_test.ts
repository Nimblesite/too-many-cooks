/// Tests for server.ts - createTooManyCooksServer.

import { describe, it } from "node:test";
import assert from "node:assert";
import { createConsoleLogger, createTooManyCooksServer } from "../src/server.js";
import { createTestLogger } from "./support/handlers.js";
import { nonEmptyLines } from "./support/text.js";

describe("createTooManyCooksServer", () => {
  it("creates server with default config", () => {
    const result = createTooManyCooksServer();
    assert.strictEqual(result.ok, true);
  });

  it("creates server with custom config", () => {
    const config = {
      dbPath: `.test_server_${String(Date.now())}.db`,
      lockTimeoutMs: 5000,
      maxMessageLength: 100,
      maxPlanLength: 50,
    };
    const logger = createTestLogger();
    const result = createTooManyCooksServer(config, logger);
    assert.strictEqual(result.ok, true);
  });

  it("fails with invalid db path", () => {
    const captured: string = captureStdio((): void => {
      const config = {
        // Below a regular file, so no user, root included, can create it.
        dbPath: `${process.execPath}/nested/db.sqlite`,
        lockTimeoutMs: 5000,
        maxMessageLength: 100,
        maxPlanLength: 50,
      };
      const result = createTooManyCooksServer(config);
      assert.strictEqual(result.ok, false);
    });
    const leaked: readonly string[] = nonEmptyLines(captured).filter(
      (s: string): boolean => /\[(?:ERROR|FATAL)\]/u.test(s),
    );
    assert.deepStrictEqual(
      leaked,
      [],
      `createTooManyCooksServer leaked [ERROR]/[FATAL] log lines to stdio. They MUST be captured by a caller-provided logger:\n${leaked.join("\n")}`,
    );
  });

  it("createConsoleLogger writes prefixed level lines with structured data to stderr", () => {
    const captured: string = captureStdio((): void => {
      const log = createConsoleLogger();
      log.debug("debug line");
      log.info("info line", { port: 4747 });
      log.warn("warn line", {});
      log.error("error line");
    });
    assert.deepStrictEqual(nonEmptyLines(captured), [
      "[TMC] [DEBUG] debug line",
      '[TMC] [INFO] info line {"port":4747}',
      "[TMC] [WARN] warn line",
      "[TMC] [ERROR] error line",
    ]);
  });
});

/** Runs `fn` with stdout/stderr captured; returns everything written. */
const captureStdio = (fn: () => void): string => {
  const chunks: string[] = [];
  const origStderr = process.stderr.write.bind(process.stderr);
  const origStdout = process.stdout.write.bind(process.stdout);
  const record = (chunk: unknown): boolean => {
    chunks.push(String(chunk));
    return true;
  };
  process.stderr.write = record;
  process.stdout.write = record;
  try {
    fn();
  } finally {
    process.stderr.write = origStderr;
    process.stdout.write = origStdout;
  }
  return chunks.join("");
};
