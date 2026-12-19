/// [ADMIN-PRUNE-CONNECTED] #126: prune never removes an agent bound to an open MCP
/// session, however quiet it has been. `/admin/status` lists those agents in
/// `connected` (sorted) so the VSIX counts what prune will really remove. An agent
/// leaves `connected` when its last bound session closes, and the next prune can
/// remove it. [CONN-LIFECYCLE] That moment (its last session closing) pushes
/// `agent_deactivated` to the VSIX and to agents, once per agent, so the VSIX's
/// connected icon updates without polling.

import { describe, it } from "node:test";
import assert from "node:assert";

import { buildBaseUrl, fetchAdminStatus, postAdmin } from "./support/server_process.js";
import { type McpHttpClient, clientFactory } from "./support/mcp_http.js";
import { getRecordArrayField, getStringField, parseJsonRecord } from "./support/json.js";
import { bindWireSuite, collectEvents, connectAdminEventsStream, connectAgentEventsStream } from "./support/streaming.js";

const TEST_PORT = 4065;
const BASE_URL = buildBaseUrl(TEST_PORT);
const TMP_PREFIX = "/tmp/tmc-prune-connected-wire-";
const CLIENT_INFO = { name: "prune-connected-wire-test", version: "1.0" };
const PRUNE = "/admin/prune";
const HTTP_OK = 200;
const LIVE = "pc-live";
const GONE = "pc-gone";
const SECOND = "pc-second";
const UNAUTHORIZED = "UNAUTHORIZED";
const EVENT_DEACTIVATED = "agent_deactivated";
const EVENT_TIMEOUT_MS = 3000;
const WATCHER = "pc-watcher";
const DROPPER = "pc-dropper";
const OTHER = "pc-other";
const MINE: readonly string[] = [DROPPER, OTHER, WATCHER];

/** This test's agents that `/admin/status` lists as connected. */
const connectedMine = async (): Promise<readonly string[]> => {
  const { connected } = await adminView();
  const names: readonly unknown[] = Array.isArray(connected) ? connected : [];
  return names.filter((name): name is string => typeof name === "string" && MINE.includes(name));
};

const newClient = clientFactory(BASE_URL, CLIENT_INFO);

/** Registers on a fresh session and returns the bound session with its key. */
const register = async (args: Record<string, unknown>): Promise<{ client: McpHttpClient; key: string }> => {
  const client = newClient();
  await client.initSession();
  const reply = parseJsonRecord(await client.callTool("register", args));
  return { client, key: getStringField(reply, "agent_key") };
};

/** `/admin/status` agent names and `connected` names. */
const adminView = async (): Promise<{ agents: readonly string[]; connected: unknown }> => {
  const { body } = await fetchAdminStatus(TEST_PORT);
  const agents = getRecordArrayField(body, "agents").map((agent) => getStringField(agent, "agent_name")).sort();
  return { agents, connected: body.connected };
};

/** Prunes everything idle up to now: every agent here is past the cutoff. */
const pruneAll = async (): Promise<void> => {
  const reply = await postAdmin(BASE_URL, PRUNE, { before: Date.now() + 1 });
  assert.strictEqual(reply.status, HTTP_OK, `prune answers 200: ${reply.text}`);
};

/** A lock call on `client`; the reply text (an UNAUTHORIZED error once pruned). */
const lock = async (client: McpHttpClient, filePath: string): Promise<string> =>
  await client.callTool("lock", { action: "acquire", file_path: filePath });

describe("prune keeps connected agents", () => {
  bindWireSuite({ port: TEST_PORT, tmpPrefix: TMP_PREFIX, clientInfo: CLIENT_INFO, resetEach: false });

  it("a quiet agent with an open session survives prune; it goes once its last session closes", async () => {
    const live = await register({ name: LIVE });
    const gone = await register({ name: GONE });
    const second = await register({ name: SECOND });
    assert.deepStrictEqual(await adminView(), { agents: [GONE, LIVE, SECOND], connected: [GONE, LIVE, SECOND] });

    // A disconnected agent leaves `connected` but stays listed until pruned.
    assert.strictEqual(await gone.client.closeSession(), HTTP_OK, "DELETE /mcp ends the session");
    assert.deepStrictEqual(await adminView(), { agents: [GONE, LIVE, SECOND], connected: [LIVE, SECOND] });

    // Prune with every agent idle past the cutoff: only the disconnected one goes.
    await pruneAll();
    assert.deepStrictEqual(await adminView(), { agents: [LIVE, SECOND], connected: [LIVE, SECOND] });
    const liveLock = await lock(live.client, "/src/live.ts");
    assert.ok(!liveLock.includes(UNAUTHORIZED), `the quiet, connected agent keeps its identity: ${liveLock}`);
    assert.match(liveLock, /"acquired":true/u, "and can still lock");

    // Reconnecting by key on a second session, then closing the first, keeps it connected.
    const reconnect = newClient();
    await reconnect.initSession();
    assert.match(await reconnect.callTool("register", { key: second.key }), new RegExp(SECOND, "u"), "reconnect by key");
    assert.strictEqual(await second.client.closeSession(), HTTP_OK);
    await pruneAll();
    assert.deepStrictEqual(await adminView(), { agents: [LIVE, SECOND], connected: [LIVE, SECOND] }, "still bound on the new session");

    // Once its last session closes, the next prune removes it, with its lock.
    assert.strictEqual(await live.client.closeSession(), HTTP_OK);
    assert.deepStrictEqual(await adminView(), { agents: [LIVE, SECOND], connected: [SECOND] });
    await pruneAll();
    assert.deepStrictEqual(await adminView(), { agents: [SECOND], connected: [SECOND] });
    const { body } = await fetchAdminStatus(TEST_PORT);
    assert.deepStrictEqual(getRecordArrayField(body, "locks"), [], "the pruned agent's lock went with it (FK cascade)");
    assert.match(await lock(reconnect, "/src/second.ts"), /"acquired":true/u, "the reconnected agent still works");
  });

  it("an agent's last session closing pushes agent_deactivated to the VSIX and agents, once", async () => {
    const adminStream = await connectAdminEventsStream(BASE_URL, CLIENT_INFO);
    const watcher = await register({ name: WATCHER });
    const agentStream = await connectAgentEventsStream(BASE_URL, watcher.client.getSessionId());
    const dropper = await register({ name: DROPPER });
    const second = newClient();
    await second.initSession();
    assert.match(await second.callTool("register", { key: dropper.key }), new RegExp(DROPPER, "u"), "reconnect on a 2nd session");
    const other = await register({ name: OTHER });

    // Closing one of two sessions keeps the agent connected: no event yet.
    assert.strictEqual(await dropper.client.closeSession(), HTTP_OK);
    assert.deepStrictEqual(await connectedMine(), [DROPPER, OTHER, WATCHER], "still bound on its 2nd session");
    // Its last session, then another agent's only session.
    assert.strictEqual(await second.closeSession(), HTTP_OK);
    assert.strictEqual(await other.client.closeSession(), HTTP_OK);
    assert.deepStrictEqual(await connectedMine(), [WATCHER]);

    const streams = [{ label: "VSIX", stream: adminStream }, { label: "agent", stream: agentStream }];
    for (const { label, stream } of streams) {
      const pushed = await collectEvents(stream, EVENT_DEACTIVATED, MINE.length - 1, EVENT_TIMEOUT_MS);
      const names = pushed.map((raw) => /"agent_name":"(?<name>[^"]+)"/u.exec(raw)?.groups?.name ?? "");
      assert.deepStrictEqual(names, [DROPPER, OTHER], `${label} gets one agent_deactivated per agent whose last session closed: ${pushed.join(" | ")}`);
    }
    assert.deepStrictEqual((await adminView()).agents.filter((name) => MINE.includes(name)), [...MINE], "disconnecting deletes nobody");
  });
});
