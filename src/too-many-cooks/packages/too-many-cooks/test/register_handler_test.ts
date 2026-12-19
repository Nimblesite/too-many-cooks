/// Tests for register tool handler (direct import, not via spawned server).

import { describe, it } from "node:test";
import assert from "node:assert";
import { ERR_VALIDATION, type SessionIdentity, success } from "too-many-cooks-core";
import { bindTestDb, registerAgent } from "./support/db_fixture.js";
import { createInMemoryDb } from "./support/in_memory_db.js";
import {
  createSessionCapture,
  parseToolJson,
  registerHandlerFor,
} from "./support/handlers.js";

const TEST_DB_PATH = ".test_register_handler.db";
const MAX_NAME_LENGTH = 50;
/** [TOOL-REGISTER] Names the DB refuses, with the reason each must report. */
const REFUSED_NAMES: ReadonlyArray<{ readonly name: string; readonly reason: string }> = [
  { name: "*", reason: "reserved for broadcasts" },
  { name: "#team", reason: "reserved for tags" },
  { name: "x".repeat(MAX_NAME_LENGTH + 1), reason: "1-50 chars" },
];

/** Session setter that never records (for negative-path tests). */
const noopSetSession = (): void => { /* noop */ };

describe("register handler", () => {
  const testDb = bindTestDb(TEST_DB_PATH);

  /** Registers `name` through a capturing handler; returns payload + session. */
  const registerByName = async (
    name: string,
  ): Promise<{
    readonly parsed: Record<string, unknown>;
    readonly session: SessionIdentity | null;
  }> => {
    const capture = createSessionCapture();
    const handler = registerHandlerFor(testDb.db(), capture.setSession);
    const result = await handler({ name }, {});
    assert.strictEqual(result.isError, false);
    return { parsed: parseToolJson(result), session: capture.session() };
  };

  /** Runs the register handler expecting a tool error; returns its payload. */
  const expectHandlerError = async (
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> => {
    const handler = registerHandlerFor(testDb.db(), noopSetSession);
    const result = await handler(args, {});
    assert.strictEqual(result.isError, true);
    return parseToolJson(result);
  };

  it("registers a new agent with name", async () => {
    const { parsed, session } = await registerByName("test-agent");
    assert.strictEqual(parsed.agent_name, "test-agent");
    assert.strictEqual(typeof parsed.agent_key, "string");
    assert.notStrictEqual(session, null);
    if (session !== null) {
      assert.strictEqual(session.agentName, "test-agent");
    }
  });

  it("reconnects with existing key", async () => {
    const { agentKey } = await registerAgent(testDb.db(), "reconnect-agent");

    const capture = createSessionCapture();
    const handler = registerHandlerFor(testDb.db(), capture.setSession);
    const result = await handler({ key: agentKey }, {});
    assert.strictEqual(result.isError, false);
    const parsed = parseToolJson(result);
    assert.strictEqual(parsed.agent_name, "reconnect-agent");
    assert.strictEqual(parsed.agent_key, agentKey);
    assert.notStrictEqual(capture.session(), null);
  });

  it("fails when both name and key provided", async () => {
    const parsed = await expectHandlerError({ name: "agent", key: "some-key" });
    assert.strictEqual(typeof parsed.error, "string");
  });

  it("fails when neither name nor key provided", async () => {
    const parsed = await expectHandlerError({});
    assert.strictEqual(typeof parsed.error, "string");
  });

  it("fails reconnect with invalid key", async () => {
    await expectHandlerError({ key: "nonexistent-key" });
  });

  it("re-registers an already registered name", async () => {
    await registerAgent(testDb.db(), "duplicate-agent");

    const { parsed, session } = await registerByName("duplicate-agent");
    assert.strictEqual(parsed.agent_name, "duplicate-agent");
    assert.notStrictEqual(session, null);
  });

  it("refuses reserved and over-long names: no session bound, no agent created", async () => {
    for (const { name, reason } of REFUSED_NAMES) {
      const capture = createSessionCapture();
      const result = await registerHandlerFor(testDb.db(), capture.setSession)({ name }, {});
      assert.strictEqual(result.isError, true, name);
      const parsed = parseToolJson(result);
      assert.strictEqual(parsed.code, ERR_VALIDATION, name);
      assert.ok(typeof parsed.message === "string" && parsed.message.includes(reason), `${name}: ${String(parsed.message)}`);
      assert.strictEqual(capture.session(), null, `${name} binds no session`);
    }
    const agents = await testDb.db().listAgents();
    assert.ok(agents.ok);
    const names = agents.value.map((agent) => agent.agentName);
    for (const { name } of REFUSED_NAMES) {
      assert.ok(!names.includes(name), `${name} was not created`);
    }
    const exact = await registerByName("y".repeat(MAX_NAME_LENGTH));
    assert.strictEqual(exact.parsed.agent_name, "y".repeat(MAX_NAME_LENGTH), "50 chars is the limit, inclusive");
  });

  it("[AGENT-TAGS] a lone tag value counts as one tag; a bad one refuses the call", async () => {
    const capture = createSessionCapture();
    const handler = registerHandlerFor(testDb.db(), capture.setSession);
    assert.strictEqual((await handler({ name: "lone-tag", tags: "UI" }, {})).isError, false);
    const listed = await testDb.db().listAgents();
    assert.ok(listed.ok);
    assert.deepStrictEqual(listed.value.find((agent) => agent.agentName === "lone-tag")?.tags, ["ui"], "a string is one tag, lowercased");
    for (const tags of [7, "has space", ["ok", "bad!"]]) {
      const refused = await registerHandlerFor(testDb.db(), noopSetSession)({ name: "bad-tags", tags }, {});
      assert.strictEqual(refused.isError, true, JSON.stringify(tags));
      assert.match(String(parseToolJson(refused).message), /invalid tag/u);
    }
    const agents = await testDb.db().listAgents();
    assert.ok(agents.ok && !agents.value.some((agent) => agent.agentName === "bad-tags"), "invalid tags register nobody");
  });

  it("[AGENT-TAGS] a backend without tag support refuses tags but still registers", async () => {
    const backend = createInMemoryDb({
      activate: async () => await Promise.resolve(success(undefined)),
      register: async (agentName: string) => await Promise.resolve(success({ agentKey: "k-no-tags", agentName })),
    });
    const capture = createSessionCapture();
    const handler = registerHandlerFor(backend, capture.setSession);
    const refused = await handler({ name: "no-tag-backend", tags: ["ui"] }, {});
    assert.strictEqual(refused.isError, true);
    const parsed = parseToolJson(refused);
    assert.strictEqual(parsed.code, ERR_VALIDATION);
    assert.strictEqual(parsed.message, "tags are not supported by this backend");
    assert.strictEqual(capture.session()?.agentName, "no-tag-backend", "the registration itself stands");
    const untagged = await registerHandlerFor(backend, noopSetSession)({ name: "no-tag-backend-2" }, {});
    assert.strictEqual(untagged.isError, false, "no tags asked, nothing refused");
  });

  it("rejects unknown action on register", async () => {
    const parsed = await expectHandlerError({ action: "bogus" });
    assert.strictEqual(typeof parsed.error, "string");
    assert.ok(typeof parsed.error === "string" && parsed.error.includes("Unknown action"));
  });
});
