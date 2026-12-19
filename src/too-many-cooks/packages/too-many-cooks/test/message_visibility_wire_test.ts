/// [MSG-PRIVACY] [MSG-VISIBILITY] Over the real MCP wire (spawned server, one
/// session per agent): a private message between two agents never reaches a
/// third through `message get` (unread or all) or `status`; a public message is
/// readable by everyone but unread only for its recipient; a sender never gets
/// its own broadcast back (#133).

import { describe, it } from "node:test";
import assert from "node:assert";

import { type BoundAgentSession, bindWireSuite } from "./support/streaming.js";
import { getNumberField, getRecordArrayField, getRecordField, getStringField, parseJsonRecord } from "./support/json.js";

const TEST_PORT = 4062;
const TMP_PREFIX = "/tmp/tmc-msg-visibility-wire-";
const CLIENT_INFO = { name: "msg-visibility-wire-test", version: "1.0" };
const BROADCAST = "*";
const ALICE = "wire-alice";
const BOB = "wire-bob";
const CAROL = "wire-carol";
const PRIVATE_TO_BOB = "p-alice-bob";
const PUBLIC_TO_BOB = "u-alice-bob";
const PRIVATE_TO_ALICE = "p-carol-alice";
const BOB_BROADCAST = "b-bob-all";

/** Sends `content` over MCP and asserts the server accepted it. */
const send = async (from: BoundAgentSession, toAgent: string, content: string, isPublic: boolean): Promise<void> => {
  const reply = parseJsonRecord(
    await from.client.callTool("message", { action: "send", to_agent: toAgent, content, public: isPublic }),
  );
  assert.strictEqual(reply.sent, true, `${from.name} → ${toAgent} "${content}" must be accepted`);
};

/** Sorted contents `message get` returns to `who`. */
const get = async (who: BoundAgentSession, unreadOnly: boolean): Promise<readonly string[]> =>
  getRecordArrayField(
    parseJsonRecord(await who.client.callTool("message", { action: "get", unread_only: unreadOnly })),
    "messages",
  )
    .map((m) => getStringField(m, "content"))
    .sort();

/** The messages block of `who`'s `status`. */
const statusMessages = async (who: BoundAgentSession): Promise<Record<string, unknown>> =>
  getRecordField(parseJsonRecord(await who.client.callTool("status", {})), "messages");

/** How many recent headers in `messages` run from `from` to `to`. */
const headersBetween = (messages: Record<string, unknown>, from: string, to: string): number =>
  getRecordArrayField(messages, "recent").filter((h) => h.from_agent === from && h.to_agent === to).length;

/** Asserts `who`'s status totals and its count of unread alice → bob headers ([STATUS-BOUNDED] recent = unread). */
const assertStatus = async (who: BoundAgentSession, expected: Readonly<Record<string, number>>): Promise<void> => {
  const messages = await statusMessages(who);
  assert.strictEqual(getNumberField(messages, "total"), expected.total, `${who.name} status total`);
  assert.strictEqual(getNumberField(messages, "unread"), expected.unread, `${who.name} status unread`);
  assert.strictEqual(headersBetween(messages, ALICE, BOB), expected.aliceToBob, `${who.name} alice→bob headers`);
};

describe("message visibility over the MCP wire", () => {
  const wire = bindWireSuite({ port: TEST_PORT, tmpPrefix: TMP_PREFIX, clientInfo: CLIENT_INFO, resetEach: false });

  it("a third agent never sees a private message; public is readable by all, unread only for its recipient", async () => {
    const alice = await wire.openSession(ALICE);
    const bob = await wire.openSession(BOB);
    const carol = await wire.openSession(CAROL);
    await send(alice, BOB, PRIVATE_TO_BOB, false);
    await send(alice, BOB, PUBLIC_TO_BOB, true);
    await send(carol, ALICE, PRIVATE_TO_ALICE, false);
    await send(bob, BROADCAST, BOB_BROADCAST, false);

    // Status before any get: total counts what each may read; unread and recent hold only what is addressed to it.
    await assertStatus(alice, { total: 4, unread: 2, aliceToBob: 0 });
    await assertStatus(bob, { total: 3, unread: 2, aliceToBob: 2 });
    await assertStatus(carol, { total: 3, unread: 1, aliceToBob: 0 });

    // Unread: each agent gets only what is addressed to it; bob never gets his own broadcast.
    assert.deepStrictEqual(await get(alice, true), [BOB_BROADCAST, PRIVATE_TO_ALICE], "alice unread");
    assert.deepStrictEqual(await get(bob, true), [PRIVATE_TO_BOB, PUBLIC_TO_BOB], "bob unread");
    assert.deepStrictEqual(await get(carol, true), [BOB_BROADCAST], "carol unread: broadcast only");

    // A second unread get returns nothing: everything returned was marked read.
    for (const who of [alice, bob, carol]) {
      assert.deepStrictEqual(await get(who, true), [], `${who.name} unread after get`);
      const messages = await statusMessages(who);
      assert.strictEqual(getNumberField(messages, "unread"), 0, `${who.name} status unread after get`);
    }

    // All: public messages are readable by everyone; the alice → bob private one never reaches carol.
    assert.deepStrictEqual(await get(carol, false), [BOB_BROADCAST, PUBLIC_TO_BOB], "carol all: never the private");
    assert.deepStrictEqual(await get(bob, false), [BOB_BROADCAST, PRIVATE_TO_BOB, PUBLIC_TO_BOB], "bob all");
    assert.deepStrictEqual(await get(alice, false), [BOB_BROADCAST, PRIVATE_TO_ALICE, PUBLIC_TO_BOB], "alice all");
    await assertStatus(carol, { total: 3, unread: 0, aliceToBob: 0 });
  });
});
