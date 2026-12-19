/// [AGENT-TAGS] Agents carry tags: 1-30 chars of [a-z0-9-] (input lowercased),
/// at most 10, stored in their own table with an ON DELETE CASCADE FK, shown on
/// every identity read. Setting replaces; [] clears.

import { describe, it } from "node:test";
import assert from "node:assert";
import { type AgentIdentity, ERR_NOT_FOUND, ERR_VALIDATION, MAX_TAGS_PER_AGENT, type TooManyCooksDb } from "too-many-cooks-core";
import { bindTestDb, registerAgent } from "./support/db_fixture.js";
import { assertDefined, expectErr, expectOk } from "./support/assertions.js";

const TEST_DB_PATH = ".test_agent_tags.db";
const FUTURE_MS = 60_000;

/** The db's setAgentTags; SQLite always provides it. */
const setTags = (db: TooManyCooksDb): NonNullable<TooManyCooksDb["setAgentTags"]> => {
  const set: TooManyCooksDb["setAgentTags"] = db.setAgentTags;
  assertDefined(set, "SQLite must provide setAgentTags");
  return set;
};

/** Every active agent's tags, by name. */
const tagsByName = async (db: TooManyCooksDb): Promise<Readonly<Record<string, readonly string[]>>> =>
  Object.fromEntries(
    expectOk(await db.listAgents(), "listAgents").map((a: AgentIdentity) => [a.agentName, a.tags]),
  );

/** Inputs that must be rejected, and the text the error must contain. */
const REJECTED: ReadonlyArray<readonly [readonly unknown[], string]> = [
  [["has space"], "has space"],
  [["under_score"], "under_score"],
  [[""], "invalid tag"],
  [["x".repeat(31)], "x".repeat(31)],
  [["ok", "émoji"], "émoji"],
  [["ok", 7], "7"],
  [Array.from({ length: MAX_TAGS_PER_AGENT + 1 }, (_: unknown, i: number) => `t${String(i)}`), "at most 10"],
];

describe("agent tags", () => {
  const testDb = bindTestDb(TEST_DB_PATH);

  it("sets, canonicalises, replaces and clears tags, shown on listAgents and authenticate", async () => {
    const db = testDb.db();
    const alice = await registerAgent(db, "tag-alice");
    const bob = await registerAgent(db, "tag-bob");
    assert.deepStrictEqual(await tagsByName(db), { "tag-alice": [], "tag-bob": [] }, "new agents have no tags");

    const stored = expectOk(await setTags(db)(alice.agentName, ["UI", "backend", "ui", "x".repeat(30)]), "valid set");
    assert.deepStrictEqual(stored, ["backend", "ui", "x".repeat(30)], "lowercased, de-duplicated, sorted");
    expectOk(await setTags(db)(bob.agentName, ["release"]), "bob set");
    assert.deepStrictEqual(await tagsByName(db), { "tag-alice": stored, "tag-bob": ["release"] }, "both listed");
    const authed = expectOk(await db.authenticate(alice.agentName, alice.agentKey), "authenticate");
    assert.deepStrictEqual(authed.tags, stored, "authenticate carries tags");

    assert.deepStrictEqual(expectOk(await setTags(db)(alice.agentName, ["qa"]), "replace"), ["qa"], "replace");
    assert.deepStrictEqual((await tagsByName(db))["tag-alice"], ["qa"], "old tags gone after replace");
    assert.deepStrictEqual(expectOk(await setTags(db)(alice.agentName, []), "clear"), [], "clear");
    assert.deepStrictEqual(await tagsByName(db), { "tag-alice": [], "tag-bob": ["release"] }, "only alice cleared");
  });

  it("rejects bad tags naming the offender, leaving stored tags untouched; unknown agents are NOT_FOUND", async () => {
    const db = testDb.db();
    const carol = await registerAgent(db, "tag-carol");
    expectOk(await setTags(db)(carol.agentName, ["keep"]), "seed");
    for (const [input, named] of REJECTED) {
      const err = expectErr(await setTags(db)(carol.agentName, input), `reject ${JSON.stringify(input)}`);
      assert.strictEqual(err.code, ERR_VALIDATION, `code for ${JSON.stringify(input)}`);
      assert.ok(err.message.includes(named), `"${err.message}" names ${named}`);
    }
    assert.deepStrictEqual((await tagsByName(db))["tag-carol"], ["keep"], "rejections change nothing");
    for (const ghost of ["nobody", "*"]) {
      assert.strictEqual(expectErr(await setTags(db)(ghost, ["x"]), ghost).code, ERR_NOT_FOUND, `${ghost} not found`);
    }
  });

  it("drops an agent's tags when the agent is deleted or pruned", async () => {
    const db = testDb.db();
    const dave = await registerAgent(db, "tag-dave");
    const erin = await registerAgent(db, "tag-erin");
    const fred = await registerAgent(db, "tag-fred");
    for (const agent of [dave, erin, fred]) {
      expectOk(await setTags(db)(agent.agentName, ["shared", agent.agentName]), `seed ${agent.agentName}`);
    }
    expectOk(await db.adminDeleteAgent(dave.agentName), "delete dave");
    assert.deepStrictEqual(Object.keys(await tagsByName(db)).sort(), ["tag-erin", "tag-fred"], "dave deleted");
    expectOk(await db.adminPrune(Date.now() + FUTURE_MS, []), "prune everyone idle before the cutoff");
    assert.deepStrictEqual(await tagsByName(db), {}, "erin and fred pruned");

    // Re-registering each name starts with no tags: the cascade left no rows behind.
    for (const name of ["tag-dave", "tag-erin", "tag-fred"]) {
      const again = await registerAgent(db, name);
      assert.deepStrictEqual(expectOk(await db.authenticate(again.agentName, again.agentKey), name).tags, [], name);
    }
  });
});
