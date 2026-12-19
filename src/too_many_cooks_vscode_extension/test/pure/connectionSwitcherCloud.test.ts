/// [SWITCHER-CLOUD-DECRYPT] Cloud-mode status goes through the injected
/// StatusDecryptor before it reaches the store.
///
/// Drives the real StoreManager against a local stub of the cloud API: it
/// serves `/admin/status` with ciphertext and the `/admin/events` session.
/// Each case refreshes and asserts what the store holds. The live cloud
/// round-trips are covered by the cloud backend's own suites.

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert';
import type http from 'node:http';
import type { AgentPlan, FileLock, Message } from '../../src/state/types';
import { StoreManager, type StatusDecryptor } from '../../src/services/storeManager';
import type { CloudTarget, LocalTarget } from '../../src/services/connectionTypes';
import { makeCloudTarget, makeLocalTarget, requireRecord, useHttpTestServer } from './testSupport';

const TEST_PORT: number = 19883;
const BASE_URL: string = `http://localhost:${String(TEST_PORT)}`;
const API_KEY: string = 'stub-api-key';
const EXPECTED_AUTH: string = `Bearer ${API_KEY}`;
const DEFAULT_PORT: number = 4040;
const HTTP_OK: number = 200;
const HTTP_UNAUTHORIZED: number = 401;
const HTTP_NOT_FOUND: number = 404;
const CONTENT_TYPE_JSON: string = 'application/json';
const CONTENT_TYPE_SSE: string = 'text/event-stream';
const SESSION_HEADER: string = 'mcp-session-id';
const SESSION_ID: string = 'cloud-decrypt-session';
const JSON_RPC_VERSION: string = '2.0';
const STATUS_PATH: string = '/admin/status';
const EVENTS_PATH: string = '/admin/events';
const CIPHER_PREFIX: string = 'ENC:';

const AGENT_A: string = 'cloud-agent-a';
const AGENT_B: string = 'cloud-agent-b';
const LOCK_FILE: string = '/src/secret.ts';
const LOCK_REASON: string = 'rotating keys';
const MESSAGE_ID: string = 'cloud-msg-1';
const MESSAGE_TEXT: string = 'deploy at noon';
const PLAN_GOAL: string = 'ship encryption';
const PLAN_TASK: string = 'write the decryptor';
const REGISTERED_AT: number = 1000;
const LAST_ACTIVE: number = 1500;
const ACQUIRED_AT: number = 2000;
const EXPIRES_AT: number = 3000;
const LOCK_VERSION: number = 4;
const CREATED_AT: number = 5000;
const UPDATED_AT: number = 6000;

/** What `/admin/status` answers: every content field is ciphertext. */
const CIPHER_STATUS: Readonly<Record<string, unknown>> = {
  agents: [{ active: true, agent_name: AGENT_A, last_active: LAST_ACTIVE, registered_at: REGISTERED_AT }],
  locks: [{
    acquired_at: ACQUIRED_AT, agent_name: AGENT_A, expires_at: EXPIRES_AT,
    file_path: LOCK_FILE, reason: `${CIPHER_PREFIX}${LOCK_REASON}`, version: LOCK_VERSION,
  }],
  messages: [{
    content: `${CIPHER_PREFIX}${MESSAGE_TEXT}`, created_at: CREATED_AT, from_agent: AGENT_A,
    id: MESSAGE_ID, read_at: null, to_agent: AGENT_B,
  }],
  plans: [{
    agent_name: AGENT_A, current_task: `${CIPHER_PREFIX}${PLAN_TASK}`,
    goal: `${CIPHER_PREFIX}${PLAN_GOAL}`, updated_at: UPDATED_AT,
  }],
};

/** Write a JSON body, optionally with the MCP session header. */
function sendJson(res: http.ServerResponse, payload: unknown, session: boolean): void {
  const headers: Record<string, string> = { 'content-type': CONTENT_TYPE_JSON };
  if (session) { headers[SESSION_HEADER] = SESSION_ID; }
  res.writeHead(HTTP_OK, headers);
  res.end(JSON.stringify(payload));
}

/** Answer the admin event session: initialize, initialized, then an idle stream. */
function handleEvents(req: http.IncomingMessage, body: string, res: http.ServerResponse): void {
  if (req.method === 'GET') {
    res.writeHead(HTTP_OK, { 'content-type': CONTENT_TYPE_SSE });
    res.flushHeaders();
    return;
  }
  const rpc: Record<string, unknown> = requireRecord(JSON.parse(body), 'jsonrpc request');
  sendJson(res, { id: rpc.id, jsonrpc: JSON_RPC_VERSION, result: { capabilities: {} } }, true);
}

/** Status requests seen, with their Authorization header. */
const statusAuth: (string | undefined)[] = [];

/** Stub cloud API. A cloud status read without the bearer key is refused. */
function handleRequest(req: http.IncomingMessage, body: string, res: http.ServerResponse): void {
  const url: string = req.url ?? '/';
  if (url === EVENTS_PATH) { handleEvents(req, body, res); return; }
  if (url !== STATUS_PATH) { res.writeHead(HTTP_NOT_FOUND); res.end(); return; }
  const auth: string | undefined = req.headers.authorization;
  statusAuth.push(auth);
  if (auth !== undefined && auth !== EXPECTED_AUTH) { res.writeHead(HTTP_UNAUTHORIZED); res.end(); return; }
  sendJson(res, CIPHER_STATUS, false);
}

/** Strip the cipher prefix; anything without it is undecryptable. */
function unwrap(value: string): string | null {
  return value.startsWith(CIPHER_PREFIX) ? value.substring(CIPHER_PREFIX.length) : null;
}

/** Decrypt every row with `fn`, or fail the whole collection. */
function decryptAll<T>(rows: readonly T[], fn: (row: T) => T | null): { readonly ok: boolean; readonly value?: readonly T[] } {
  const out: T[] = [];
  for (const row of rows) {
    const next: T | null = fn(row);
    if (next === null) { return { ok: false }; }
    out.push(next);
  }
  return { ok: true, value: out };
}

function decryptLock(lock: FileLock): FileLock | null {
  const reason: string | null = lock.reason === null ? null : unwrap(lock.reason);
  return reason === null ? null : { ...lock, reason };
}

function decryptMessage(msg: Message): Message | null {
  const content: string | null = unwrap(msg.content);
  return content === null ? null : { ...msg, content };
}

function decryptPlan(plan: AgentPlan): AgentPlan | null {
  const goal: string | null = unwrap(plan.goal);
  const currentTask: string | null = unwrap(plan.currentTask);
  return goal === null || currentTask === null ? null : { ...plan, currentTask, goal };
}

/** A working workspace decryptor. */
const WORKING: StatusDecryptor = {
  decryptLocks: (locks: readonly FileLock[]) => decryptAll(locks, decryptLock),
  decryptMessages: (msgs: readonly Message[]) => decryptAll(msgs, decryptMessage),
  decryptPlans: (plans: readonly AgentPlan[]) => decryptAll(plans, decryptPlan),
};

/** Wrong key for messages only: that collection fails, the rest decrypt. */
const MESSAGES_FAIL: StatusDecryptor = { ...WORKING, decryptMessages: () => ({ ok: false }) };

/** Wrong key for everything. */
const ALL_FAIL: StatusDecryptor = {
  decryptLocks: () => ({ ok: false }),
  decryptMessages: () => ({ ok: false }),
  decryptPlans: () => ({ ok: false }),
};

/** The single row of a collection the stub always serves one of. */
function only<T>(rows: readonly T[], label: string): T {
  assert.strictEqual(rows.length, 1, `${label}: exactly one row, never dropped`);
  const [row]: readonly T[] = rows;
  if (row === undefined) { throw new Error(`${label}: missing row`); }
  return row;
}

/** Plaintext (identity) fields are never touched by decryption. */
function assertIdentityFields(sm: StoreManager): void {
  const lock: FileLock = only(sm.state.locks, 'locks');
  assert.deepStrictEqual(
    [lock.filePath, lock.agentName, lock.acquiredAt, lock.expiresAt, lock.version],
    [LOCK_FILE, AGENT_A, ACQUIRED_AT, EXPIRES_AT, LOCK_VERSION],
  );
  const msg: Message = only(sm.state.messages, 'messages');
  assert.deepStrictEqual(
    [msg.id, msg.fromAgent, msg.toAgent, msg.createdAt, msg.readAt],
    [MESSAGE_ID, AGENT_A, AGENT_B, CREATED_AT, null],
  );
  const plan: AgentPlan = only(sm.state.plans, 'plans');
  assert.deepStrictEqual([plan.agentName, plan.updatedAt], [AGENT_A, UPDATED_AT]);
  assert.strictEqual(only(sm.state.agents, 'agents').agentName, AGENT_A);
}

/** The content fields the store holds: [lock reason, message, goal, task]. */
function contentFields(sm: StoreManager): readonly (string | null)[] {
  const plan: AgentPlan = only(sm.state.plans, 'plans');
  return [only(sm.state.locks, 'locks').reason, only(sm.state.messages, 'messages').content, plan.goal, plan.currentTask];
}

const CIPHER_FIELDS: readonly string[] =
  [`${CIPHER_PREFIX}${LOCK_REASON}`, `${CIPHER_PREFIX}${MESSAGE_TEXT}`, `${CIPHER_PREFIX}${PLAN_GOAL}`, `${CIPHER_PREFIX}${PLAN_TASK}`];
const PLAIN_FIELDS: readonly string[] = [LOCK_REASON, MESSAGE_TEXT, PLAN_GOAL, PLAN_TASK];

describe('[SWITCHER-CLOUD-DECRYPT] cloud status decryption', () => {
  const logs: string[] = [];
  const sm: StoreManager = new StoreManager('/tmp/cloud-decrypt', (line: string): void => { logs.push(line); });
  // Hooks run in registration order: close the event stream before the stub
  // server closes (it waits for open connections), and boot the stub first.
  after((): void => { sm.disconnect(); });
  useHttpTestServer(TEST_PORT, handleRequest);
  before(async (): Promise<void> => {
    sm.setTarget(makeCloudTarget({ apiKey: API_KEY, apiUrl: BASE_URL }));
    await sm.connect();
  });

  it('ConnectionTarget types discriminate cloud from local', () => {
    const cloud: CloudTarget = makeCloudTarget({ apiKey: API_KEY, apiUrl: BASE_URL });
    assert.deepStrictEqual([cloud.mode, cloud.apiUrl, cloud.apiKey, cloud.transport], ['cloud', BASE_URL, API_KEY, 'stdio']);
    const local: LocalTarget = makeLocalTarget();
    assert.deepStrictEqual([local.mode, local.port, local.transport], ['local', DEFAULT_PORT, 'http-streamable']);
  });

  it('connects in cloud mode, sends the bearer key, and shows ciphertext until a decryptor is set', () => {
    assert.strictEqual(sm.isConnected, true);
    assert.strictEqual(sm.getConnectionMode(), 'cloud');
    assert.ok(statusAuth.includes(EXPECTED_AUTH), 'status read carries the cloud bearer key');
    assert.deepStrictEqual(contentFields(sm), CIPHER_FIELDS);
    assertIdentityFields(sm);
  });

  it('decrypts lock reason, message content, plan goal and task; identity fields untouched', async () => {
    sm.setDecryptor(WORKING);
    await sm.refreshStatus();
    assert.deepStrictEqual(contentFields(sm), PLAIN_FIELDS);
    assertIdentityFields(sm);
  });

  it('a failing collection keeps its original rows while the others still decrypt', async () => {
    sm.setDecryptor(MESSAGES_FAIL);
    await sm.refreshStatus();
    assert.deepStrictEqual(contentFields(sm), [LOCK_REASON, `${CIPHER_PREFIX}${MESSAGE_TEXT}`, PLAN_GOAL, PLAN_TASK]);
    assertIdentityFields(sm);
  });

  it('a decryptor that fails everything keeps every row as served', async () => {
    sm.setDecryptor(ALL_FAIL);
    await sm.refreshStatus();
    assert.deepStrictEqual(contentFields(sm), CIPHER_FIELDS);
    assertIdentityFields(sm);
  });

  it('clearing the decryptor returns to the raw rows, and re-setting it decrypts again', async () => {
    sm.setDecryptor(null);
    await sm.refreshStatus();
    assert.deepStrictEqual(contentFields(sm), CIPHER_FIELDS);
    sm.setDecryptor(WORKING);
    await sm.refreshStatus();
    assert.deepStrictEqual(contentFields(sm), PLAIN_FIELDS);
    assert.ok(logs.some((line: string): boolean => line.includes('refreshStatus: 1 agents, 1 locks, 1 msgs, 1 plans')));
  });
});
