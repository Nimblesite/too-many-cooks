/// [MSG-TAGS] Over the MCP wire: a `#tag` message notifies the tag's members
/// only, never the sender or a non-member, and members read it with `get`.

import { describe, it, before, after } from "node:test";
import assert from "node:assert";

import {
  type SpawnedServer,
  buildBaseUrl,
  resetServerViaAdmin,
  spawnServer,
  stopAndRemove,
  waitForServer,
} from "./support/server_process.js";
import { type McpHttpClient, clientFactory } from "./support/mcp_http.js";
import { getRecordArrayField, getRecordField, getStringField, parseJsonRecord } from "./support/json.js";
import type { SseEventCollector } from "./support/sse.js";
import { collectEvents, connectAgentEventsStream } from "./support/streaming.js";

const TEST_PORT = 4064;
const BASE_URL = buildBaseUrl(TEST_PORT);
const TMP_PREFIX = "/tmp/tmc-msg-tags-wire-";
const EVENT_MESSAGE_SENT = "message_sent";
const EVENT_TIMEOUT_MS = 1500;
const CONTENT = "deploy at 5 🚀";

const newClient = clientFactory(BASE_URL, { name: "msg-tags-wire-test", version: "1.0" });

/** One registered agent: its session and its notification stream. */
type Agent = { readonly name: string; readonly client: McpHttpClient; readonly stream: SseEventCollector };

/** Registers `name` with `tags` on a fresh session and opens its stream. */
const join = async (name: string, tags: readonly string[]): Promise<Agent> => {
  const client = newClient();
  await client.initSession();
  const reply = parseJsonRecord(await client.callTool("register", { name, tags }));
  assert.strictEqual(typeof reply.agent_key, "string", `${name} registered`);
  return { name, client, stream: await connectAgentEventsStream(BASE_URL, client.getSessionId()) };
};

/** `message_sent` events `agent` received (0 = wait out the timeout to prove none). */
const sentEvents = async (agent: Agent, expected: number): Promise<readonly string[]> =>
  await collectEvents(agent.stream, EVENT_MESSAGE_SENT, expected, EVENT_TIMEOUT_MS);

let spawned: SpawnedServer | undefined;

describe("tag messages over the MCP wire", () => {
  before(async () => {
    spawned = spawnServer({ port: TEST_PORT, tmpPrefix: TMP_PREFIX });
    await waitForServer(BASE_URL);
    await resetServerViaAdmin(BASE_URL);
  });

  after(async () => {
    await stopAndRemove({ proc: spawned?.proc, workspace: spawned?.workspace });
  });

  it("notifies tag members only; members read it, others never do", async () => {
    const sender = await join("tmw-sender", ["backend"]);
    const member = await join("tmw-member", ["backend", "ui"]);
    const outsider = await join("tmw-outsider", ["ui"]);

    const sent = parseJsonRecord(
      await sender.client.callTool("message", { action: "send", to_agent: "#Backend", content: CONTENT }),
    );
    assert.strictEqual(sent.sent, true, `send to #Backend: ${JSON.stringify(sent)}`);

    const memberEvents = await sentEvents(member, 1);
    assert.strictEqual(memberEvents.length, 1, "the member is notified once");
    assert.ok(memberEvents[0]?.includes(CONTENT), "the notification carries the content");
    assert.deepStrictEqual(await sentEvents(outsider, 0), [], "a non-member is never notified");
    assert.deepStrictEqual(await sentEvents(sender, 0), [], "the sender is not notified of its own tag message");

    const read = async (agent: Agent, unreadOnly: boolean): Promise<readonly string[]> =>
      getRecordArrayField(
        parseJsonRecord(await agent.client.callTool("message", { action: "get", unread_only: unreadOnly })),
        "messages",
      ).map((m) => `${getStringField(m, "content")}@${String(m.to_tag)}`);
    const recent = getRecordArrayField(getRecordField(parseJsonRecord(await member.client.callTool("status", {})), "messages"), "recent");
    assert.deepStrictEqual(recent.map((h) => h.to_tag), ["backend"], "status recent header carries the tag");
    assert.deepStrictEqual(await read(member, true), [`${CONTENT}@backend`], "member reads it with its tag");
    assert.deepStrictEqual(await read(outsider, false), [], "non-member cannot read it at all");
    assert.deepStrictEqual(await read(sender, true), [], "sender's unread stays empty");

    const ghost = await sender.client.callToolRaw("message", { action: "send", to_agent: "#ghost", content: "x" });
    assert.strictEqual(ghost.isError, true, "a tag nobody holds is rejected");
  });
});
