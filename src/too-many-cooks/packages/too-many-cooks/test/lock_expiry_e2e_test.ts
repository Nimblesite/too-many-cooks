/// [LOCK-EXPIRE] Issue #16: server-side automatic lock expiry —
/// DB read eviction, handler read sweep + lock_expired emission, and
/// real spawned-server timer expiry pushing lock_expired to both the
/// admin stream and connected agents with ZERO client action.

import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert";
import path from "node:path";
import Database from "better-sqlite3";
import {
  type CallToolResult,
  type NotificationEmitter,
  type SessionIdentity,
  type TooManyCooksDataConfig,
  ERR_NOT_FOUND,
  createDataConfig,
  createLockHandler,
} from "too-many-cooks-core";
import {
  type SpawnedServer,
  ADMIN_STATUS_PATH,
  buildBaseUrl,
  resetServerViaAdmin,
  spawnServer,
  stopAndRemove,
  waitForServer,
} from "./support/server_process.js";
import { type ClientInfo, type McpHttpClient, clientFactory } from "./support/mcp_http.js";
import { type SseEventCollector, extractEventType } from "./support/sse.js";
import { connectAdminEventsStream, connectAgentEventsStream } from "./support/streaming.js";
import { bindAgentDb } from "./support/db_fixture.js";
import { createTestLogger, parseToolJson } from "./support/handlers.js";
import {
  assertFieldSetEquals,
  assertNonNullish,
  expectErr,
  expectOk,
} from "./support/assertions.js";
import {
  getRecordArrayField,
  getRecordField,
  getStringField,
  parseJsonRecord,
} from "./support/json.js";

const TEST_DB_PATH: string = ".test_lock_expiry.db";
const HANDLER_DB_PATH: string = ".test_lock_expiry_handler.db";
const TEST_PORT: number = 4068;
const BASE_URL: string = buildBaseUrl(TEST_PORT);
const TMP_PREFIX: string = "/tmp/tmc-lock-expiry-e2e-";
const CLIENT_INFO: ClientInfo = { name: "lock-expiry-e2e", version: "1.0.0" };
const ADMIN_INFO: ClientInfo = { name: "lock-expiry-admin", version: "1.0.0" };

const EVENT_LOCK_EXPIRED: string = "lock_expired";
const EXPIRED_TTL_MS: number = 0;
const SHORT_TTL_MS: number = 1;
const LIVE_TTL_MS: number = 60000;
const PAST_TIMESTAMP_MS: number = 1;
const SWEEP_EVENT_TIMEOUT_MS: number = 3000;
const INITIAL_EVENTS_COUNT: number = 2;

const DB_EXPIRED_FILE: string = "/db/expired.ts";
const DB_LIVE_FILE: string = "/db/live.ts";
const DB_LIST_EXPIRED_1: string = "/db/list-expired-1.ts";
const DB_LIST_EXPIRED_2: string = "/db/list-expired-2.ts";
const DB_NO_REVIVE_FILE: string = "/db/no-revive.ts";

const HANDLER_EXPIRED_QUERY: string = "/handler/expired-query.ts";
const HANDLER_EXPIRED_LIST: string = "/handler/expired-list.ts";
const HANDLER_LIVE_LIST: string = "/handler/live-list.ts";

const E2E_EXPIRED_FILE: string = "/auto/expired.ts";
const E2E_LIVE_FILE: string = "/auto/live.ts";
const HOLDER_NAME: string = "expiry-holder";
const PEER_NAME: string = "expiry-peer";
const DB_DIR_NAME: string = ".too_many_cooks";
const DB_FILE_NAME: string = "data.db";
const SQL_AGE_LOCK: string = "UPDATE locks SET expires_at = ? WHERE file_path = ?";

type CapturedEvent = {
  readonly event: string;
  readonly payload: Record<string, unknown>;
};

const createSpyEmitter = (captured: CapturedEvent[]): NotificationEmitter => ({
  emit: (event: string, payload: Record<string, unknown>): void => {
    captured.push({ event, payload });
  },
  emitAdmin: (event: string, payload: Record<string, unknown>): void => {
    captured.push({ event, payload });
  },
  emitToAgent: (event: string, payload: Record<string, unknown>): void => {
    captured.push({ event, payload });
  },
});

const waitPast = async (expiresAt: number): Promise<void> => {
  while (Date.now() <= expiresAt) {
    await new Promise<void>((resolve: () => void): void => { setImmediate(resolve); });
  }
};

const ageLockInDb = (workspace: string, filePath: string): void => {
  const dbPath: string = path.join(workspace, DB_DIR_NAME, DB_FILE_NAME);
  const conn: Database.Database = new Database(dbPath);
  const info: Database.RunResult = conn.prepare(SQL_AGE_LOCK).run(PAST_TIMESTAMP_MS, filePath);
  conn.close();
  assert.strictEqual(info.changes, 1, `expected 1 lock row to age for ${filePath}`);
};

const extractEventPayload = (raw: string): Record<string, unknown> => {
  const json: Record<string, unknown> = parseJsonRecord(raw);
  const params: Record<string, unknown> = getRecordField(json, "params");
  const data: Record<string, unknown> = getRecordField(params, "data");
  return getRecordField(data, "payload");
};

const waitForExpiredEvent = async (
  stream: SseEventCollector,
  label: string,
): Promise<Record<string, unknown>> => {
  const deadline: number = Date.now() + SWEEP_EVENT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const remaining: number = Math.max(1, deadline - Date.now());
    const batch: string[] = await stream.waitForEvents(1, remaining);
    for (const raw of batch) {
      if (extractEventType(raw) === EVENT_LOCK_EXPIRED) {
        return extractEventPayload(raw);
      }
    }
  }
  throw new Error(`${label}: timed out waiting for ${EVENT_LOCK_EXPIRED}`);
};

describe("[LOCK-EXPIRE] DB read eviction and renew guard (#16)", () => {
  const agentDb = bindAgentDb(TEST_DB_PATH, "expiry-db-agent");

  it("queryLock and listLocks evict expired locks and keep live ones", async () => {
    const db = agentDb.db();
    const { agentName, agentKey } = agentDb.agent();

    expectOk(await db.acquireLock(DB_EXPIRED_FILE, agentName, agentKey, null, EXPIRED_TTL_MS), "acquire expired");
    expectOk(await db.acquireLock(DB_LIVE_FILE, agentName, agentKey, "active", LIVE_TTL_MS), "acquire live");

    const queriedExpired = expectOk(await db.queryLock(DB_EXPIRED_FILE), "query expired");
    assert.strictEqual(queriedExpired, null, "queryLock must evict expired lock and return null");

    const queriedLive = assertNonNullish(
      expectOk(await db.queryLock(DB_LIVE_FILE), "query live"),
      "live lock must survive query",
    );
    assert.strictEqual(queriedLive.filePath, DB_LIVE_FILE);

    expectOk(await db.acquireLock(DB_LIST_EXPIRED_1, agentName, agentKey, null, EXPIRED_TTL_MS), "acquire list exp 1");
    expectOk(await db.acquireLock(DB_LIST_EXPIRED_2, agentName, agentKey, null, EXPIRED_TTL_MS), "acquire list exp 2");

    const listed = expectOk(await db.listLocks(), "listLocks");
    assertFieldSetEquals(listed, (lock) => lock.filePath, [DB_LIVE_FILE]);
  });

  it("renewLock refuses an already-expired lock", async () => {
    const db = agentDb.db();
    const { agentName, agentKey } = agentDb.agent();

    expectOk(await db.acquireLock(DB_NO_REVIVE_FILE, agentName, agentKey, null, EXPIRED_TTL_MS), "acquire expired");
    const err = expectErr(
      await db.renewLock(DB_NO_REVIVE_FILE, agentName, agentKey, LIVE_TTL_MS),
      "renew must fail for expired lock",
    );
    assert.strictEqual(err.code, ERR_NOT_FOUND);
  });
});

describe("[LOCK-EXPIRE] lock tool read sweep emits lock_expired (#16)", () => {
  const agentDb = bindAgentDb(HANDLER_DB_PATH, "expiry-handler-agent");

  const runCall = async (
    config: TooManyCooksDataConfig,
    captured: CapturedEvent[],
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> => {
    const agent = agentDb.agent();
    const getSession = (): SessionIdentity => ({ agentName: agent.agentName, agentKey: agent.agentKey });
    const handler = createLockHandler(agentDb.db(), config, createSpyEmitter(captured), createTestLogger(), getSession);
    const result: CallToolResult = await handler(args, {});
    assert.strictEqual(result.isError, false, "lock handler call must succeed");
    return parseToolJson(result);
  };

  it("query and list sweep expired locks and emit lock_expired once", async () => {
    const captured: CapturedEvent[] = [];
    const shortConfig: TooManyCooksDataConfig = createDataConfig({ dbPath: HANDLER_DB_PATH, lockTimeoutMs: SHORT_TTL_MS });
    const liveConfig: TooManyCooksDataConfig = createDataConfig({ dbPath: HANDLER_DB_PATH, lockTimeoutMs: LIVE_TTL_MS });

    const acq = await runCall(shortConfig, captured, { action: "acquire", file_path: HANDLER_EXPIRED_QUERY });
    const lock = getRecordField(acq, "lock");
    await waitPast(Number(lock.expires_at));

    captured.length = 0;
    const queryFirst = await runCall(liveConfig, captured, { action: "query", file_path: HANDLER_EXPIRED_QUERY });
    assert.strictEqual(queryFirst.locked, false, "expired lock reported unlocked");
    const queryExpired = captured.filter((entry) => entry.event === EVENT_LOCK_EXPIRED);
    assert.strictEqual(queryExpired.length, 1, "query must emit lock_expired once");
    assert.strictEqual(queryExpired[0]?.payload.file_path, HANDLER_EXPIRED_QUERY);
    assert.strictEqual(queryExpired[0]?.payload.agent_name, agentDb.agent().agentName);

    captured.length = 0;
    await runCall(liveConfig, captured, { action: "query", file_path: HANDLER_EXPIRED_QUERY });
    assert.strictEqual(captured.length, 0, "second query must not emit duplicate lock_expired");

    const acqList = await runCall(shortConfig, captured, { action: "acquire", file_path: HANDLER_EXPIRED_LIST });
    await runCall(liveConfig, captured, { action: "acquire", file_path: HANDLER_LIVE_LIST });
    await waitPast(Number(getRecordField(acqList, "lock").expires_at));

    captured.length = 0;
    const listed = await runCall(liveConfig, captured, { action: "list" });
    const locks = getRecordArrayField(listed, "locks");
    assert.strictEqual(locks.length, 1, "list returns only live lock");
    assert.strictEqual(locks[0]?.file_path, HANDLER_LIVE_LIST);
    const listExpired = captured.filter((entry) => entry.event === EVENT_LOCK_EXPIRED);
    assert.strictEqual(listExpired.length, 1, "list must emit lock_expired for evicted lock");
    assert.strictEqual(listExpired[0]?.payload.file_path, HANDLER_EXPIRED_LIST);
  });
});

describe("[LOCK-EXPIRE] E2E automatic server expiry and push (#16)", () => {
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

  const registerAndConnect = async (
    name: string,
  ): Promise<{ readonly client: McpHttpClient; readonly key: string; readonly stream: SseEventCollector }> => {
    const client: McpHttpClient = newClient();
    await client.initSession();
    const reg: Record<string, unknown> = parseJsonRecord(await client.callTool("register", { name }));
    const key: string = getStringField(reg, "agent_key");
    const stream: SseEventCollector = await connectAgentEventsStream(BASE_URL, client.getSessionId());
    return { client, key, stream };
  };

  it("expires a lock on the server timer with zero client action and pushes lock_expired to admin + agents", async () => {
    const server: SpawnedServer = assertNonNullish(spawned, "spawned server");
    const holder = await registerAndConnect(HOLDER_NAME);
    const peer = await registerAndConnect(PEER_NAME);
    const adminStream: SseEventCollector = await connectAdminEventsStream(BASE_URL, ADMIN_INFO);

    try {
      const acqExp = parseJsonRecord(await holder.client.callTool("lock", { action: "acquire", file_path: E2E_EXPIRED_FILE }));
      const acqLive = parseJsonRecord(await holder.client.callTool("lock", { action: "acquire", file_path: E2E_LIVE_FILE }));
      assert.strictEqual(acqExp.acquired, true, "holder acquires expiring lock");
      assert.strictEqual(acqLive.acquired, true, "holder acquires live lock");

      await adminStream.waitForEvents(INITIAL_EVENTS_COUNT, SWEEP_EVENT_TIMEOUT_MS);
      await holder.stream.waitForEvents(INITIAL_EVENTS_COUNT, SWEEP_EVENT_TIMEOUT_MS);
      await peer.stream.waitForEvents(INITIAL_EVENTS_COUNT, SWEEP_EVENT_TIMEOUT_MS);

      // Age the lock directly in the server's DB with NO client tool call or status request.
      ageLockInDb(server.workspace, E2E_EXPIRED_FILE);

      const [adminPayload, holderPayload, peerPayload] = await Promise.all([
        waitForExpiredEvent(adminStream, "admin stream"),
        waitForExpiredEvent(holder.stream, "holder stream"),
        waitForExpiredEvent(peer.stream, "peer stream"),
      ]);

      for (const payload of [adminPayload, holderPayload, peerPayload]) {
        assert.strictEqual(payload.file_path, E2E_EXPIRED_FILE, "lock_expired names file_path");
        assert.strictEqual(payload.agent_name, HOLDER_NAME, "lock_expired names former holder");
      }

      const statusRes: Response = await fetch(`${BASE_URL}${ADMIN_STATUS_PATH}`);
      assert.strictEqual(statusRes.ok, true, "/admin/status must respond ok");
      const statusJson: Record<string, unknown> = parseJsonRecord(await statusRes.text());
      const remainingLocks = getRecordArrayField(statusJson, "locks");
      assert.strictEqual(remainingLocks.length, 1, "only the live lock remains in /admin/status");
      assert.strictEqual(remainingLocks[0]?.file_path, E2E_LIVE_FILE);

      const takeover = parseJsonRecord(
        await peer.client.callTool("lock", { action: "acquire", file_path: E2E_EXPIRED_FILE }),
      );
      assert.strictEqual(takeover.acquired, true, "peer acquires expired file without force_release");

      const liveQuery = parseJsonRecord(
        await peer.client.callTool("lock", { action: "query", file_path: E2E_LIVE_FILE }),
      );
      assert.strictEqual(liveQuery.locked, true, "live lock remains held");
    } finally {
      adminStream.close();
      holder.stream.close();
      peer.stream.close();
    }
  });
});
