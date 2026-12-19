/// [MSG-TAGS] `to_agent: "#tag"` reaches every agent holding the tag WHEN IT
/// READS (late joiners see earlier messages, dropped tags stop seeing them),
/// never anyone else (a public tag message is readable by all but unread only
/// for members), never the sender, with per-agent read receipts. A tag nobody
/// holds is NOT_FOUND, and `#` names are reserved.

import { describe, it } from "node:test";
import assert from "node:assert";
import { ERR_NOT_FOUND, ERR_VALIDATION, type Message, type TooManyCooksDb } from "too-many-cooks-core";
import { bindTestDb, type RegisteredAgent, registerAgent } from "./support/db_fixture.js";
import { expectErr, expectOk } from "./support/assertions.js";

const TEST_DB_PATH = ".test_message_tags.db";
const ADMIN_SENDER = "vsix-admin";

/** Sets `agent`'s tags (SQLite always supports them). */
const tag = async (db: TooManyCooksDb, agent: RegisteredAgent, tags: readonly string[]): Promise<void> => {
  assert.ok(db.setAgentTags !== undefined, "SQLite must provide setAgentTags");
  expectOk(await db.setAgentTags(agent.agentName, tags), `tag ${agent.agentName}`);
};

/** Sorted contents of `agent`'s inbox (unread marks them read, as `get` does). */
const inbox = async (db: TooManyCooksDb, agent: RegisteredAgent, unreadOnly: boolean): Promise<readonly string[]> =>
  expectOk(await db.getMessages(agent.agentName, agent.agentKey, { unreadOnly }), `get ${agent.agentName}`)
    .map((m: Message) => m.content)
    .sort();

/** Sends and asserts success. */
const send = async (db: TooManyCooksDb, from: RegisteredAgent, to: string, content: string, isPublic = false): Promise<void> => {
  expectOk(await db.sendMessage(from.agentName, from.agentKey, to, content, { isPublic }), `${from.agentName} → ${to}`);
};

describe("tag messages", () => {
  const testDb = bindTestDb(TEST_DB_PATH);

  it("reach members only, at read time; public tag messages are readable by all but unread for members only", async () => {
    const db = testDb.db();
    const [alice, bob, carol, dave] = await Promise.all(["alice", "bob", "carol", "dave"].map(async (n) => await registerAgent(db, n)));
    if (alice === undefined || bob === undefined || carol === undefined || dave === undefined) { throw new Error("agents"); }
    await tag(db, alice, ["backend"]);
    await tag(db, bob, ["backend", "ui"]);
    await tag(db, carol, ["ui"]);

    await send(db, alice, "#backend", "be-private");
    await send(db, alice, "#UI", "ui-public", true);
    const stored = expectOk(await db.listAllMessages(), "list").find((m: Message) => m.content === "be-private");
    assert.strictEqual(stored?.toTag, "backend", "the message records its tag");
    assert.strictEqual(stored.isPublic, false, "a tag message is private unless asked");

    // Status before any read: totals and unread follow membership.
    const overview = async (a: RegisteredAgent): Promise<readonly number[]> => {
      const o = expectOk(await db.getMessageOverview(a.agentName, 20), "overview");
      return [o.total, o.unread];
    };
    assert.deepStrictEqual(await overview(alice), [2, 0], "alice: sent both, unread none (own)");
    assert.deepStrictEqual(await overview(bob), [2, 2], "bob: member of both");
    assert.deepStrictEqual(await overview(carol), [1, 1], "carol: ui only");
    assert.deepStrictEqual(await overview(dave), [1, 0], "dave: sees the public one, unread nothing");
    const anonymous = expectOk(await db.getMessageOverview(null, 20), "anonymous overview");
    assert.strictEqual(anonymous.total, 0, "tag messages are never anonymous broadcasts");

    assert.deepStrictEqual(await inbox(db, alice, true), [], "sender never gets its own tag message");
    assert.deepStrictEqual(await inbox(db, bob, true), ["be-private", "ui-public"], "bob unread");
    assert.deepStrictEqual(await inbox(db, bob, true), [], "bob read both");
    assert.deepStrictEqual(await inbox(db, carol, false), ["ui-public"], "carol never sees #backend");
    assert.deepStrictEqual(await inbox(db, dave, true), [], "dave unread: nothing");
    assert.deepStrictEqual(await inbox(db, dave, false), ["ui-public"], "dave can read the public tag message");

    // Late joiner sees earlier messages; bob's read receipt is his alone.
    await tag(db, dave, ["backend"]);
    assert.deepStrictEqual(await inbox(db, dave, true), ["be-private"], "late joiner sees the earlier message");
    // Dropping a tag drops the private tag messages from view.
    await tag(db, bob, []);
    assert.deepStrictEqual(await inbox(db, bob, false), ["ui-public"], "bob after dropping tags: public only");
  });

  it("rejects unknown and malformed tags, reserves # names, and routes admin sends by tag", async () => {
    const db = testDb.db();
    const erin = await registerAgent(db, "erin");
    const fred = await registerAgent(db, "fred");
    await tag(db, fred, ["ops"]);
    const cases: ReadonlyArray<readonly [string, string]> = [["#nobody", ERR_NOT_FOUND], ["#Bad Tag", ERR_VALIDATION], ["#", ERR_VALIDATION]];
    for (const [to, code] of cases) {
      assert.strictEqual(expectErr(await db.sendMessage(erin.agentName, erin.agentKey, to, "x"), to).code, code, to);
    }
    for (const name of ["#ops", "#"]) {
      assert.strictEqual(expectErr(await db.register(name), name).code, ERR_VALIDATION, `${name} reserved`);
    }
    expectOk(await db.adminSendMessage(ADMIN_SENDER, "#OPS", "from-vsix"), "admin → #OPS");
    assert.strictEqual(expectErr(await db.adminSendMessage(ADMIN_SENDER, "#ghost", "x"), "ghost").code, ERR_NOT_FOUND, "ghost");
    assert.deepStrictEqual(await inbox(db, fred, true), ["from-vsix"], "fred gets the admin tag message");
    assert.deepStrictEqual(await inbox(db, erin, false), [], "erin never sees it");
    const names = expectOk(await db.listAgents(), "agents").map((a) => a.agentName);
    assert.ok(!names.some((n) => n.startsWith("#")), `no '#' identity was created: ${names.join(",")}`);
  });
});
