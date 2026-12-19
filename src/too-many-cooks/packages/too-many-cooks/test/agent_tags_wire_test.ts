/// [AGENT-TAGS] Over the wire: `register` takes `tags` on first call and on
/// reconnect (replace; omitted = unchanged; [] clears; bad tags rejected before
/// anything is registered), `/admin/set-tags` does the same for the VSIX, both
/// show in `status` and `/admin/status`, and each change pushes
/// `agent_tags_changed` to the VSIX only, never to agents (tokens).

import { describe, it, before, after } from "node:test";
import assert from "node:assert";

import {
  type SpawnedServer,
  buildBaseUrl,
  fetchAdminStatus,
  postAdmin,
  resetServerViaAdmin,
  spawnServer,
  stopAndRemove,
  waitForServer,
} from "./support/server_process.js";
import { type McpHttpClient, clientFactory } from "./support/mcp_http.js";
import { getRecordArrayField, getStringField, parseJsonRecord } from "./support/json.js";
import { type SseEventCollector, extractEventType } from "./support/sse.js";
import { connectAdminEventsStream, connectAgentEventsStream } from "./support/streaming.js";

const TEST_PORT = 4063;
const BASE_URL = buildBaseUrl(TEST_PORT);
const TMP_PREFIX = "/tmp/tmc-agent-tags-wire-";
const CLIENT_INFO = { name: "agent-tags-wire-test", version: "1.0" };
const SET_TAGS = "/admin/set-tags";
const EVENT_TAGS_CHANGED = "agent_tags_changed";
const EVENT_TIMEOUT_MS = 3000;
const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const ALICE = "tw-alice";
const BOB = "tw-bob";

const newClient = clientFactory(BASE_URL, CLIENT_INFO);

/** A fresh, unbound MCP session. */
const session = async (): Promise<McpHttpClient> => {
  const client = newClient();
  await client.initSession();
  return client;
};

/** Calls `register` on a fresh session; returns the session and the parsed reply (or error text). */
const register = async (args: Record<string, unknown>): Promise<{ client: McpHttpClient; raw: Record<string, unknown> }> => {
  const client = await session();
  return { client, raw: await client.callToolRaw("register", args) };
};

/** First text block of a raw tool result. */
const text = (raw: Record<string, unknown>): string => getStringField(getRecordArrayField(raw, "content")[0] ?? {}, "text");

/** Every agent's tags from a status-shaped body; compact tool output omits an empty list ([TOOL-COMPACT]). */
const tagsIn = (body: Record<string, unknown>): Readonly<Record<string, unknown>> => {
  const out: Record<string, unknown> = {};
  for (const agent of getRecordArrayField(body, "agents")) {
    out[getStringField(agent, "agent_name")] = agent.tags ?? [];
  }
  return out;
};

/** Tags as the MCP `status` tool reports them to `client`. */
const statusTags = async (client: McpHttpClient): Promise<Readonly<Record<string, unknown>>> =>
  tagsIn(parseJsonRecord(await client.callTool("status", {})));

/** Tags as `/admin/status` reports them. */
const adminTags = async (): Promise<Readonly<Record<string, unknown>>> => tagsIn((await fetchAdminStatus(TEST_PORT)).body);

/** Collects raw `agent_tags_changed` events from `stream` until `count` arrive or time runs out. */
const tagEvents = async (stream: SseEventCollector, count: number): Promise<readonly string[]> => {
  const found: string[] = [];
  const deadline = Date.now() + EVENT_TIMEOUT_MS;
  while (found.length < count && Date.now() < deadline) {
    const batch = await stream.waitForEvents(1, deadline - Date.now());
    found.push(...batch.filter((raw) => extractEventType(raw) === EVENT_TAGS_CHANGED));
  }
  return found;
};

let spawned: SpawnedServer | undefined;

describe("agent tags over the wire", () => {
  before(async () => {
    spawned = spawnServer({ port: TEST_PORT, tmpPrefix: TMP_PREFIX });
    await waitForServer(BASE_URL);
    await resetServerViaAdmin(BASE_URL);
  });

  after(async () => {
    await stopAndRemove({ proc: spawned?.proc, workspace: spawned?.workspace });
  });

  it("register and /admin/set-tags set, replace and clear tags; changes reach the VSIX only", async () => {
    const adminStream = await connectAdminEventsStream(BASE_URL, CLIENT_INFO);

    // Bad tags are rejected before anything is registered.
    for (const bad of [["Bad Tag"], ["x".repeat(31)], "notalist", [1]]) {
      const rejected = await register({ name: ALICE, tags: bad });
      assert.strictEqual(rejected.raw.isError, true, `register with tags ${JSON.stringify(bad)} must fail`);
      assert.match(text(rejected.raw), /VALIDATION|tag/u, `error for ${JSON.stringify(bad)} explains`);
    }
    assert.deepStrictEqual(await adminTags(), {}, "no agent registered by a rejected call");

    // First registration with tags (lowercased, sorted); bob registers without.
    const alice = await register({ name: ALICE, tags: ["UI", "backend"] });
    const aliceKey = getStringField(parseJsonRecord(text(alice.raw)), "agent_key");
    const bob = await register({ name: BOB });
    const bobStream = await connectAgentEventsStream(BASE_URL, bob.client.getSessionId());
    assert.deepStrictEqual(await statusTags(bob.client), { [ALICE]: ["backend", "ui"], [BOB]: [] }, "status");

    // Reconnect: omitted = unchanged, a list replaces, [] clears.
    await register({ key: aliceKey });
    assert.deepStrictEqual((await adminTags())[ALICE], ["backend", "ui"], "reconnect without tags keeps them");
    await register({ key: aliceKey, tags: ["qa"] });
    assert.deepStrictEqual((await adminTags())[ALICE], ["qa"], "reconnect with tags replaces");
    await register({ key: aliceKey, tags: [] });
    assert.deepStrictEqual((await adminTags())[ALICE], [], "reconnect with [] clears");

    // The VSIX route.
    const set = await postAdmin(BASE_URL, SET_TAGS, { agentName: BOB, tags: ["release", "UI", "ui"] });
    assert.strictEqual(set.status, HTTP_OK, set.text);
    assert.deepStrictEqual(parseJsonRecord(set.text), { agent_name: BOB, tags: ["release", "ui"] }, "set-tags reply");
    const refused: ReadonlyArray<readonly [Record<string, unknown>, string]> = [
      [{ agentName: BOB, tags: ["no spaces"] }, "VALIDATION"],
      [{ agentName: BOB }, "VALIDATION"],
      [{ agentName: "nobody", tags: ["x"] }, "NOT_FOUND"],
      [{ tags: ["x"] }, "agentName required"],
    ];
    for (const [body, why] of refused) {
      const reply = await postAdmin(BASE_URL, SET_TAGS, body);
      assert.strictEqual(reply.status, HTTP_BAD_REQUEST, `${JSON.stringify(body)} → 400`);
      assert.ok(reply.text.includes(why), `${JSON.stringify(body)}: "${reply.text}" has ${why}`);
    }
    assert.deepStrictEqual(await adminTags(), { [ALICE]: [], [BOB]: ["release", "ui"] }, "refusals changed nothing");

    // One push per successful change, in order, to the VSIX; none to agents.
    const pushed = await tagEvents(adminStream, 4);
    adminStream.close();
    const expected = [
      { agent_name: ALICE, tags: ["backend", "ui"] },
      { agent_name: ALICE, tags: ["qa"] },
      { agent_name: ALICE, tags: [] },
      { agent_name: BOB, tags: ["release", "ui"] },
    ];
    assert.deepStrictEqual(pushed.length, expected.length, `pushed: ${pushed.join(" | ")}`);
    expected.forEach((payload, i) => {
      assert.ok(pushed[i]?.includes(JSON.stringify(payload)), `push ${String(i)} carries ${JSON.stringify(payload)}`);
    });
    const agentSaw = (await bobStream.waitForEvents(0, 0)).filter((raw) => extractEventType(raw) === EVENT_TAGS_CHANGED);
    bobStream.close();
    assert.deepStrictEqual(agentSaw, [], "agents never get agent_tags_changed");
  });
});
