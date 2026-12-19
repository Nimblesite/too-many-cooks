/// [ADMIN-HTTP] Error-path tests for admin_routes: DB failures map to HTTP 500
/// carrying the DbError code on /admin/reset and /admin/prune, /admin/status
/// falls back to empty collections when DB list calls error, and dead push
/// transports are pruned when sendLoggingMessage rejects.

import { describe, it } from "node:test";
import assert from "node:assert";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  type DbError,
  ERR_DATABASE,
  type Result,
  type TooManyCooksDb,
  createAdminEventHub,
  error,
  registerAdminRoutes,
} from "too-many-cooks-core";

import { bindTestDb } from "./support/db_fixture.js";
import { getArrayField, getStringField, parseJsonRecord } from "./support/json.js";
import { closeServer, postAdmin } from "./support/server_process.js";

const TEST_DB_PATH = ".test_admin_routes_errors.db";
const HTTP_OK = 200;
const HTTP_SERVER_ERROR = 500;
const SIMULATED_ERROR_MESSAGE = "simulated db failure";
const SIMULATED_DB_ERROR: DbError = {
  code: ERR_DATABASE,
  message: SIMULATED_ERROR_MESSAGE,
};

/** Build a failing DbError result for any async DB method. */
const dbFailure = async <T>(): Promise<Result<T, DbError>> =>
  await Promise.resolve(error(SIMULATED_DB_ERROR));

/** Wrap a real DB so reset, prune, expiry sweep, and list queries fail with ERR_DATABASE. */
const wrapWithDbFailures = (base: TooManyCooksDb): TooManyCooksDb => ({
  ...base,
  adminPrune: async (): Promise<Result<void, DbError>> => await dbFailure(),
  adminReset: async (): Promise<Result<void, DbError>> => await dbFailure(),
  expireExpiredLocks: async () => await dbFailure(),
  listAgents: async () => await dbFailure(),
  listAllMessages: async () => await dbFailure(),
  listLocks: async () => await dbFailure(),
  listPlans: async () => await dbFailure(),
});

/** These suites never expire a lock; the admin routes still require a handler. */
const ignoreExpiredLock = (): void => { /* no lock expires here */ };

/** Start an ephemeral HTTP server hosting admin routes over `db`. */
const startAdminApp = async (
  db: TooManyCooksDb,
): Promise<{ readonly baseUrl: string; readonly close: () => Promise<void> }> => {
  const app = express();
  const hub = createAdminEventHub();
  registerAdminRoutes(app, db, hub, ignoreExpiredLock);
  const server: Server = await new Promise<Server>((resolve: (s: Server) => void): void => {
    const listening = app.listen(0, (): void => { resolve(listening); });
  });
  const addr: string | AddressInfo | null = server.address();
  const port: number = typeof addr === "object" && addr !== null ? addr.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${String(port)}`,
    close: async (): Promise<void> => {
      await closeServer(server);
    },
  };
};

describe("[ADMIN-HTTP] admin_routes DB-failure 500 paths and push cleanup", () => {
  const testDb = bindTestDb(TEST_DB_PATH);

  it("maps DB failures to HTTP 500 with DbError code on reset and prune, and empty arrays on status", async () => {
    const failingDb = wrapWithDbFailures(testDb.db());
    const app = await startAdminApp(failingDb);
    try {
      const resetReply = await postAdmin(app.baseUrl, "/admin/reset", {});
      assert.strictEqual(resetReply.status, HTTP_SERVER_ERROR, "reset DB error must return 500");
      const resetJson = parseJsonRecord(resetReply.text);
      assert.strictEqual(getStringField(resetJson, "code"), ERR_DATABASE);
      assert.strictEqual(getStringField(resetJson, "message"), SIMULATED_ERROR_MESSAGE);

      const pruneReply = await postAdmin(app.baseUrl, "/admin/prune", { before: Date.now() });
      assert.strictEqual(pruneReply.status, HTTP_SERVER_ERROR, "prune DB error must return 500");
      const pruneJson = parseJsonRecord(pruneReply.text);
      assert.strictEqual(getStringField(pruneJson, "code"), ERR_DATABASE);
      assert.strictEqual(getStringField(pruneJson, "message"), SIMULATED_ERROR_MESSAGE);

      const statusResp = await fetch(`${app.baseUrl}/admin/status`);
      assert.strictEqual(statusResp.status, HTTP_OK, "status returns 200 with empty collections on list errors");
      const statusJson = parseJsonRecord(await statusResp.text());
      for (const key of ["agents", "locks", "plans", "messages"]) {
        assert.deepStrictEqual(getArrayField(statusJson, key), [], `${key} defaults to empty array on DB error`);
      }
    } finally {
      await app.close();
    }
  });

  it("removes dead admin servers and transports when push delivery throws", async () => {
    const hub = createAdminEventHub();
    const deadServer = new McpServer(
      { name: "dead-admin", version: "1.0.0" },
      { capabilities: { logging: {} } },
    );
    const deadTransport = new StreamableHTTPServerTransport({});
    const sessionKey = "dead-session-1";
    hub.servers.set(sessionKey, deadServer);
    hub.transports.set(sessionKey, deadTransport);

    // Calling sendLoggingMessage on an unconnected McpServer rejects -> hub must prune both maps.
    hub.pushEvent("state_reset", {});
    await new Promise<void>((resolve: () => void): void => { setImmediate(resolve); });
    await new Promise<void>((resolve: () => void): void => { setImmediate(resolve); });

    assert.strictEqual(hub.servers.has(sessionKey), false, "failed admin server evicted");
    assert.strictEqual(hub.transports.has(sessionKey), false, "failed admin transport evicted");
  });
});
