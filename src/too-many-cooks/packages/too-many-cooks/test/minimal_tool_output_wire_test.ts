/// [STATUS-SCOPED] [STATUS-BOUNDED] Issue #42:
/// Wire E2E tests proving:
/// 1. `status` returns the caller's own locks and plan in full, and other agents' locks/plans as counts;
///    `lock list` and `plan list` stay available for the full workspace view.
/// 2. The byte size of `status` and `message get` stays flat as workspace history grows.
/// 3. Tool responses drop null and empty fields (reason:null, error:null, lock:null, read_at:null, tags:[]).

import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert";

import {
  type SpawnedServer,
  buildBaseUrl,
  resetServerViaAdmin,
  spawnServer,
  stopAndRemove,
  waitForServer,
} from "./support/server_process.js";
import { type ClientInfo, type McpHttpClient, clientFactory } from "./support/mcp_http.js";
import {
  getNumberField,
  getRecordArrayField,
  getRecordField,
  parseJsonRecord,
} from "./support/json.js";
import { firstContentText } from "./support/integration_server.js";

const TEST_PORT: number = 4070;
const BASE_URL: string = buildBaseUrl(TEST_PORT);
const TMP_PREFIX: string = "/tmp/tmc-minimal-output-wire-";
const CLIENT_INFO: ClientInfo = { name: "minimal-output-wire", version: "1.0.0" };

const VIEWER_NAME: string = "scoped-viewer";
const VIEWER_FILE: string = "/scoped/viewer-own.ts";
const VIEWER_GOAL: string = "Viewer goal";
const VIEWER_TASK: string = "Viewer task";
const PEER_COUNT: number = 10;
const LOCKS_PER_PEER: number = 2;
const EXTRA_LOCK_COUNT: number = 40;
const EXTRA_MSG_COUNT: number = 50;
const STATUS_GROWTH_LIMIT_BYTES: number = 200;
const MESSAGE_GET_MAX_BYTES: number = 200;

type AgentSession = {
  readonly name: string;
  readonly client: McpHttpClient;
};

describe("[STATUS-SCOPED] minimal tool output wire E2E (#42)", () => {
  let spawned: SpawnedServer | undefined;
  const newClient = clientFactory(BASE_URL, CLIENT_INFO);

  before(async () => {
    spawned = spawnServer({ port: TEST_PORT, tmpPrefix: TMP_PREFIX });
    await waitForServer(BASE_URL);
  });

  after(async () => {
    if (spawned !== undefined) {
      await stopAndRemove({ proc: spawned.proc, workspace: spawned.workspace });
    }
  });

  beforeEach(async () => {
    await resetServerViaAdmin(BASE_URL);
  });

  const openSession = async (name: string): Promise<AgentSession> => {
    const client: McpHttpClient = newClient();
    await client.initSession();
    await client.callTool("register", { name });
    return { name, client };
  };

  it("status scopes locks and plan to caller while counting others; lock list and plan list remain full", async () => {
    const viewer = await openSession(VIEWER_NAME);
    const peers: AgentSession[] = [];
    for (let i = 0; i < PEER_COUNT; i += 1) {
      peers.push(await openSession(`scoped-peer-${String(i)}`));
    }

    await viewer.client.callTool("lock", { action: "acquire", file_path: VIEWER_FILE, reason: "mine" });
    await viewer.client.callTool("plan", { action: "update", goal: VIEWER_GOAL, current_task: VIEWER_TASK });

    for (let i = 0; i < peers.length; i += 1) {
      const peer = peers[i];
      if (peer === undefined) { continue; }
      for (let j = 0; j < LOCKS_PER_PEER; j += 1) {
        await peer.client.callTool("lock", {
          action: "acquire",
          file_path: `/peer/${String(i)}/file-${String(j)}.ts`,
          reason: `secret-peer-reason-${String(i)}`,
        });
      }
      await peer.client.callTool("plan", {
        action: "update",
        goal: `PeerSecretGoal-${String(i)}`,
        current_task: `PeerSecretTask-${String(i)}`,
      });
    }

    const rawStatus: string = await viewer.client.callTool("status", {});
    const status = parseJsonRecord(rawStatus);

    const locks = getRecordField(status, "locks");
    const totalLocks: number = PEER_COUNT * LOCKS_PER_PEER + 1;
    assert.strictEqual(getNumberField(locks, "total"), totalLocks, "locks.total counts every workspace lock");
    assert.strictEqual(getNumberField(locks, "others"), PEER_COUNT * LOCKS_PER_PEER, "locks.others counts peer locks");
    const myLocks = getRecordArrayField(locks, "mine");
    assert.strictEqual(myLocks.length, 1, "locks.mine holds only caller's own lock");
    assert.strictEqual(myLocks[0]?.file_path, VIEWER_FILE);

    const plans = getRecordField(status, "plans");
    assert.strictEqual(getNumberField(plans, "total"), PEER_COUNT + 1, "plans.total counts every workspace plan");
    assert.strictEqual(getNumberField(plans, "others"), PEER_COUNT, "plans.others counts peer plans");
    const myPlan = getRecordField(plans, "mine");
    assert.strictEqual(myPlan.goal, VIEWER_GOAL, "plans.mine holds caller's own plan");
    assert.strictEqual(myPlan.current_task, VIEWER_TASK);

    // Other agents' lock paths and plan text MUST NOT leak into viewer's status payload.
    assert.strictEqual(rawStatus.includes("secret-peer-reason"), false, "peer lock reasons omitted from status");
    assert.strictEqual(rawStatus.includes("PeerSecretGoal"), false, "peer plan goals omitted from status");

    // Full views remain available via lock list and plan list.
    const fullLocks = getRecordArrayField(parseJsonRecord(await viewer.client.callTool("lock", { action: "list" })), "locks");
    assert.strictEqual(fullLocks.length, totalLocks, "lock list still returns all workspace locks");
    const fullPlans = getRecordArrayField(parseJsonRecord(await viewer.client.callTool("plan", { action: "list" })), "plans");
    assert.strictEqual(fullPlans.length, PEER_COUNT + 1, "plan list still returns all workspace plans");
  });

  it("byte size of status and message get stays flat as workspace locks, plans, and messages grow", async () => {
    const viewer = await openSession(VIEWER_NAME);
    const peerA = await openSession("growth-peer-a");
    const peerB = await openSession("growth-peer-b");

    await viewer.client.callTool("lock", { action: "acquire", file_path: VIEWER_FILE });
    await viewer.client.callTool("plan", { action: "update", goal: VIEWER_GOAL, current_task: VIEWER_TASK });
    await peerA.client.callTool("lock", { action: "acquire", file_path: "/growth/base.ts" });
    await peerA.client.callTool("plan", { action: "update", goal: "Base peer goal", current_task: "Base peer task" });
    await peerA.client.callTool("message", { action: "send", to_agent: VIEWER_NAME, content: "base msg" });
    await viewer.client.callTool("message", { action: "get" });

    const baselineStatusBytes: number = Buffer.byteLength(await viewer.client.callTool("status", {}), "utf8");
    const baselineGetBytes: number = Buffer.byteLength(await viewer.client.callTool("message", { action: "get" }), "utf8");

    // Grow workspace history heavily: 40 more peer locks + 50 private peer messages + 10 read viewer messages.
    for (let i = 0; i < EXTRA_LOCK_COUNT; i += 1) {
      await peerA.client.callTool("lock", {
        action: "acquire",
        file_path: `/growth/extra-lock-${String(i)}.ts`,
        reason: "x".repeat(40),
      });
    }
    for (let i = 0; i < EXTRA_MSG_COUNT; i += 1) {
      await peerA.client.callTool("message", {
        action: "send",
        to_agent: peerB.name,
        content: `private-chatter-${String(i)}-${"z".repeat(120)}`,
      });
    }
    for (let i = 0; i < PEER_COUNT; i += 1) {
      await peerA.client.callTool("message", {
        action: "send",
        to_agent: VIEWER_NAME,
        content: `already-read-${String(i)}-${"y".repeat(120)}`,
      });
    }
    await viewer.client.callTool("message", { action: "get" });

    const afterStatusBytes: number = Buffer.byteLength(await viewer.client.callTool("status", {}), "utf8");
    const afterGetBytes: number = Buffer.byteLength(await viewer.client.callTool("message", { action: "get" }), "utf8");

    assert.ok(
      Math.abs(afterStatusBytes - baselineStatusBytes) <= STATUS_GROWTH_LIMIT_BYTES,
      `status size must stay flat as history grows (before=${String(baselineStatusBytes)}, after=${String(afterStatusBytes)})`,
    );
    assert.strictEqual(afterGetBytes, baselineGetBytes, "empty unread message get stays constant size");
    assert.ok(afterGetBytes <= MESSAGE_GET_MAX_BYTES, `empty message get must stay tiny, got ${String(afterGetBytes)}B`);
  });

  it("tool responses drop null and empty fields", async () => {
    const alice = await openSession("compact-alice");
    const bob = await openSession("compact-bob");

    // Acquire without reason -> no "reason":null and no "error":null.
    const acqRaw: string = await alice.client.callTool("lock", { action: "acquire", file_path: "/compact/a.ts" });
    assert.strictEqual(acqRaw.includes('"reason":null'), false, `acquire omits null reason: ${acqRaw}`);
    assert.strictEqual(acqRaw.includes('"error":null'), false, `acquire omits null error: ${acqRaw}`);

    // Contested acquire -> no "lock":null.
    const deniedRaw: Record<string, unknown> = await bob.client.callToolRaw("lock", { action: "acquire", file_path: "/compact/a.ts" });
    const deniedText: string = firstContentText(deniedRaw);
    assert.strictEqual(deniedText.includes('"lock":null'), false, `denied acquire omits null lock: ${deniedText}`);

    // Message get -> unread message omits "read_at":null.
    await alice.client.callTool("message", { action: "send", to_agent: bob.name, content: "compact hello" });
    const getRaw: string = await bob.client.callTool("message", { action: "get" });
    assert.strictEqual(getRaw.includes('"read_at":null'), false, `message get omits null read_at: ${getRaw}`);

    // Acquire with empty reason -> omits empty "reason":"" too.
    const emptyReasonRaw: string = await alice.client.callTool("lock", { action: "acquire", file_path: "/compact/empty.ts", reason: "" });
    assert.strictEqual(emptyReasonRaw.includes('"reason":""'), false, `acquire omits empty reason string: ${emptyReasonRaw}`);

    // Status -> no-plan caller omits "mine":null, and lock without reason omits "reason":null.
    const statusRaw: string = await bob.client.callTool("status", {});
    assert.strictEqual(statusRaw.includes('"mine":null'), false, `status omits null own plan: ${statusRaw}`);
    const aliceStatusRaw: string = await alice.client.callTool("status", {});
    assert.strictEqual(aliceStatusRaw.includes('"reason":null'), false, `status omits null lock reason: ${aliceStatusRaw}`);
    assert.strictEqual(aliceStatusRaw.includes('"reason":""'), false, `status omits empty lock reason: ${aliceStatusRaw}`);
  });
});
