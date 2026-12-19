/// [MSG-VISIBILITY] Private messages (the default) are readable only by their
/// recipient; public messages are readable by any agent but sit in the unread
/// inbox of their recipient only. Broadcasts are always public.

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert";
import type { Message, TooManyCooksDb } from "too-many-cooks-core";
import { freshTestDb, registerAgent, requireDb, teardownTestDb } from "./support/db_fixture.js";
import { expectOk } from "./support/assertions.js";

const TEST_DB_PATH = ".test_message_visibility.db";
const OVERVIEW_LIMIT = 10;

type Agent = { readonly agentName: string; readonly agentKey: string };

/** Each message's content and visibility, sorted (same-millisecond sends tie on created_at). */
const contents = (messages: readonly Message[]): readonly string[] =>
  messages.map((m) => `${m.content}:${m.isPublic ? "public" : "private"}`).sort();

describe("message visibility", () => {
  let db: TooManyCooksDb | undefined;
  let alice: Agent = { agentName: "", agentKey: "" };
  let bob: Agent = { agentName: "", agentKey: "" };
  let carol: Agent = { agentName: "", agentKey: "" };

  beforeEach(async () => {
    db = freshTestDb(TEST_DB_PATH).db;
    alice = await registerAgent(db, "alice");
    bob = await registerAgent(db, "bob");
    carol = await registerAgent(db, "carol");
  });

  afterEach(async () => {
    await teardownTestDb(db, TEST_DB_PATH);
  });

  const inbox = async (agent: Agent, unreadOnly: boolean): Promise<readonly Message[]> =>
    expectOk(await requireDb(db).getMessages(agent.agentName, agent.agentKey, { unreadOnly }), "get must be ok");

  it("private reaches only its recipient; public is readable by all but unread only for its recipient", async () => {
    const d = requireDb(db);
    expectOk(await d.sendMessage(alice.agentName, alice.agentKey, bob.agentName, "private to bob"), "send private");
    expectOk(
      await d.sendMessage(alice.agentName, alice.agentKey, bob.agentName, "public to bob", { isPublic: true }),
      "send public",
    );
    expectOk(
      await d.sendMessage(alice.agentName, alice.agentKey, bob.agentName, "explicit private", { isPublic: false }),
      "send explicit private",
    );
    expectOk(await d.sendMessage(alice.agentName, alice.agentKey, "*", "broadcast"), "send broadcast");

    // Carol: nothing addressed to her, so her unread inbox holds the broadcast only.
    assert.deepStrictEqual(contents(await inbox(carol, true)), ["broadcast:public"], "carol's unread inbox: broadcast only");
    assert.deepStrictEqual(
      contents(await inbox(carol, false)),
      ["broadcast:public", "public to bob:public"],
      "carol can read public, never private",
    );

    // Carol reading bob's public message does not mark it read for bob.
    assert.deepStrictEqual(
      contents(await inbox(bob, true)),
      ["broadcast:public", "explicit private:private", "private to bob:private", "public to bob:public"],
      "bob's unread inbox holds everything addressed to him plus the broadcast, flags intact",
    );
    assert.strictEqual((await inbox(bob, true)).length, 0, "bob's next unread poll is empty");

    // Overview counts follow the same rules.
    const carolOverview = expectOk(await d.getMessageOverview(carol.agentName, OVERVIEW_LIMIT), "overview");
    assert.strictEqual(carolOverview.total, 2, "carol sees the broadcast and the public message");
    assert.strictEqual(carolOverview.unread, 0, "carol has read the broadcast");
    const aliceOverview = expectOk(await d.getMessageOverview(alice.agentName, OVERVIEW_LIMIT), "overview");
    assert.strictEqual(aliceOverview.total, 4, "the sender sees everything it sent");
    assert.strictEqual(aliceOverview.unread, 0, "nothing is unread for the sender");
  });

  it("a broadcast is public even when sent with isPublic false, and listAllMessages carries every flag", async () => {
    const d = requireDb(db);
    expectOk(await d.sendMessage(bob.agentName, bob.agentKey, "*", "forced public", { isPublic: false }), "send");
    expectOk(await d.sendMessage(bob.agentName, bob.agentKey, carol.agentName, "secret"), "send");
    assert.deepStrictEqual(contents(await inbox(alice, false)), ["forced public:public"], "alice reads the broadcast, not the secret");
    assert.deepStrictEqual(
      contents(expectOk(await d.listAllMessages(), "list")),
      ["forced public:public", "secret:private"],
      "admin listing keeps each message's visibility",
    );
  });
});
