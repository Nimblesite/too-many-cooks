/// [ADMIN-HTTP] E2E: every /admin REST route the VSIX uses, over real HTTP
/// against a spawned server. Each route is driven through its success path,
/// its validation path (400 "<field> required", including non-object bodies)
/// and its DB-refusal path (400 carrying the DbError code).

import { describe, it } from "node:test";
import assert from "node:assert";

import {
  bindIntegrationSuite,
  callToolJson,
  registerAgentPair,
} from "./support/integration_server.js";
import { DEFAULT_MAX_MESSAGE_LENGTH, ERR_VALIDATION } from "too-many-cooks-core";
import { buildBaseUrl } from "./support/server_process.js";
import { getArrayField, getStringField, isRecord, parseJsonRecord } from "./support/json.js";

const TEST_PORT = 4061;
const TMP_PREFIX = "/tmp/tmc-admin-http-";
const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const LOCKED_FILE = "/admin-http/locked.ts";
const KEY_PATTERN = /^[0-9a-f]{64}$/u;
const MESSAGE = "admin-http hello";
const NOT_FOUND = "NOT_FOUND";

/** Routes that take one required string field, with that field's name. */
const SINGLE_FIELD_ROUTES: ReadonlyArray<readonly [string, string]> = [
  ["/admin/delete-lock", "filePath"],
  ["/admin/delete-agent", "agentName"],
  ["/admin/reset-key", "agentName"],
];

/** Bodies that carry no usable fields: empty object, array, wrong types. */
const EMPTY_BODIES: readonly unknown[] = [{}, [], { filePath: 1, agentName: null }];

/** Invalid prune cutoffs: missing, string, null, non-finite. */
const BAD_PRUNE_BODIES: readonly unknown[] = [{}, { before: "1" }, { before: null }, []];

type Reply = { readonly status: number; readonly text: string };

const baseUrl = buildBaseUrl(TEST_PORT);

/** POST a JSON body to an admin route and return status + raw text. */
const post = async (route: string, body: unknown): Promise<Reply> => {
  const res = await fetch(`${baseUrl}${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, text: await res.text() };
};

/** GET /admin/status as a record. */
const adminStatus = async (): Promise<Record<string, unknown>> =>
  parseJsonRecord(await (await fetch(`${baseUrl}/admin/status`)).text());

/** Names in one status array field, by `key`. */
const namesIn = async (field: string, key: string): Promise<readonly string[]> =>
  getArrayField(await adminStatus(), field).filter(isRecord).map((row: Record<string, unknown>): string => getStringField(row, key));

/** Assert a 400 whose body is exactly `text`. */
const assertRejected = (reply: Reply, text: string, label: string): void => {
  assert.strictEqual(reply.status, HTTP_BAD_REQUEST, `${label}: status`);
  assert.strictEqual(reply.text, text, `${label}: body`);
};

/** Assert a 400 carrying a DbError with `code`. */
const assertRefused = (reply: Reply, code: string, label: string): void => {
  assert.strictEqual(reply.status, HTTP_BAD_REQUEST, `${label}: status`);
  assert.strictEqual(getStringField(parseJsonRecord(reply.text), "code"), code, `${label}: code`);
};

describe("Admin HTTP routes", () => {
  const suite = bindIntegrationSuite(TEST_PORT, TMP_PREFIX);

  it("validates every route, refuses unknown rows and performs each admin action", async () => {
    // VALIDATION: every single-field route rejects bodies without the field.
    for (const [route, field] of SINGLE_FIELD_ROUTES) {
      for (const body of EMPTY_BODIES) {
        assertRejected(await post(route, body), `${field} required`, `${route} ${JSON.stringify(body)}`);
      }
    }
    for (const body of EMPTY_BODIES) {
      assertRejected(await post("/admin/send-message", body), "fromAgent, toAgent, content required", `send-message ${JSON.stringify(body)}`);
    }
    assertRejected(await post("/admin/send-message", { fromAgent: "a", toAgent: "b" }), "fromAgent, toAgent, content required", "send-message without content");
    for (const body of BAD_PRUNE_BODIES) {
      assertRejected(await post("/admin/prune", body), "before required", `prune ${JSON.stringify(body)}`);
    }

    // REFUSAL: unknown rows come back as 400 with the DbError code.
    assertRefused(await post("/admin/delete-agent", { agentName: "nobody" }), NOT_FOUND, "delete unknown agent");
    assertRefused(await post("/admin/reset-key", { agentName: "nobody" }), NOT_FOUND, "reset unknown agent");
    assertRefused(await post("/admin/delete-lock", { filePath: "/nowhere.ts" }), NOT_FOUND, "delete unknown lock");

    // SETUP over MCP: two agents, one lock.
    const client = suite.client();
    const [holder, peer] = await registerAgentPair(client, "holder", "peer");
    const acquired = await callToolJson(client, "lock", { action: "acquire", file_path: LOCKED_FILE, agent_key: holder.key });
    assert.strictEqual(acquired.acquired, true, "lock acquired");
    assert.deepStrictEqual(await namesIn("locks", "file_path"), [LOCKED_FILE]);

    // DELETE LOCK: gone from status; deleting again is refused.
    const deletedLock = await post("/admin/delete-lock", { filePath: LOCKED_FILE });
    assert.strictEqual(deletedLock.status, HTTP_OK);
    assert.deepStrictEqual(parseJsonRecord(deletedLock.text), { deleted: true });
    assert.deepStrictEqual(await namesIn("locks", "file_path"), []);
    assertRefused(await post("/admin/delete-lock", { filePath: LOCKED_FILE }), NOT_FOUND, "delete lock twice");

    // RESET KEY: fresh 64-hex key for the named agent; the old key stops working.
    const reset = await post("/admin/reset-key", { agentName: peer.name });
    assert.strictEqual(reset.status, HTTP_OK);
    const registration = parseJsonRecord(reset.text);
    assert.strictEqual(registration.agent_name, peer.name);
    const newKey = getStringField(registration, "agent_key");
    assert.match(newKey, KEY_PATTERN);
    assert.notStrictEqual(newKey, peer.key);
    const withOldKey = await client.callToolRaw("plan", { action: "update", agent_key: peer.key, goal: "g", current_task: "t" });
    assert.strictEqual(withOldKey.isError, true, "old key rejected after reset");

    // SEND MESSAGE: lands in status with an id.
    const sent = await post("/admin/send-message", { fromAgent: holder.name, toAgent: peer.name, content: MESSAGE });
    assert.strictEqual(sent.status, HTTP_OK);
    const sentJson = parseJsonRecord(sent.text);
    assert.strictEqual(sentJson.sent, true);
    assert.ok(getStringField(sentJson, "message_id").length > 0, "message id returned");
    assert.deepStrictEqual(await namesIn("messages", "content"), [MESSAGE]);
    const tooLong = "x".repeat(DEFAULT_MAX_MESSAGE_LENGTH + 1);
    assertRefused(await post("/admin/send-message", { fromAgent: holder.name, toAgent: peer.name, content: tooLong }), ERR_VALIDATION, "over-length message");
    assert.deepStrictEqual(await namesIn("messages", "content"), [MESSAGE], "refused message not stored");

    // DELETE AGENT: removed with its messages (FK cascade); deleting again is refused.
    const deletedAgent = await post("/admin/delete-agent", { agentName: holder.name });
    assert.strictEqual(deletedAgent.status, HTTP_OK);
    assert.deepStrictEqual(parseJsonRecord(deletedAgent.text), { deleted: true });
    assert.deepStrictEqual(await namesIn("agents", "agent_name"), [peer.name]);
    assert.deepStrictEqual(await namesIn("messages", "content"), []);
    assertRefused(await post("/admin/delete-agent", { agentName: holder.name }), NOT_FOUND, "delete agent twice");

    // PRUNE: a cutoff in the future removes the idle peer.
    const pruned = await post("/admin/prune", { before: Date.now() + 1 });
    assert.strictEqual(pruned.status, HTTP_OK);
    assert.deepStrictEqual(parseJsonRecord(pruned.text), { pruned: true });
    assert.deepStrictEqual(await namesIn("agents", "agent_name"), []);

    // RESET: clears everything and reports it.
    const cleared = await post("/admin/reset", {});
    assert.strictEqual(cleared.status, HTTP_OK);
    assert.deepStrictEqual(parseJsonRecord(cleared.text), { reset: true });
    const after = await adminStatus();
    for (const field of ["agents", "locks", "plans", "messages"]) {
      assert.deepStrictEqual(getArrayField(after, field), [], `${field} empty after reset`);
    }
  });
});
