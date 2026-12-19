/// StoreManager against a scripted local server: every failure on the admin
/// event stream, the status read and the MCP tool path is logged and survived,
/// never thrown or lost. The stub hands out each stream response on cue, so the
/// sequence is deterministic: refused → one event then end → socket destroyed
/// → idle.

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert';
import type http from 'node:http';
import { StoreManager } from '../../src/services/storeManager';
import { makeLocalTarget, requireRecord, useHttpTestServer } from './testSupport';

const TEST_PORT: number = 19884;
const HTTP_OK: number = 200;
const HTTP_SERVER_ERROR: number = 500;
const HTTP_UNAVAILABLE: number = 503;
const CONTENT_TYPE_JSON: string = 'application/json';
const CONTENT_TYPE_SSE: string = 'text/event-stream';
const SESSION_HEADER: string = 'mcp-session-id';
const SESSION_ID: string = 'resilience-session';
const STATUS_PATH: string = '/admin/status';
const EVENTS_PATH: string = '/admin/events';
const MCP_PATH: string = '/mcp';
const AGENT: string = 'resilient-agent';
const REGISTERED_AT: number = 100;
const LAST_ACTIVE: number = 200;
const EVENT_LINE: string = 'data: {"event":"lock_acquired"}\n\n';
const WAIT_STEP_MS: number = 10;
const WAIT_LIMIT_MS: number = 10000;

const LOG_CONNECT_CALLED: string = '[StoreManager] connect() called';
const LOG_STREAM_REFUSED: string = '[AdminEventStream] Stream connect failed';
const LOG_STREAM_DONE: string = '[AdminEventStream] Stream done after 1 events';
const LOG_REFRESH_FAILED: string = '[StoreManager] Refresh failed: Error: Status refresh failed: server returned 500';
const LOG_STREAM_ERROR: string = '[AdminEventStream] Stream error';
const LOG_NOT_RECORD: string = '[StoreManager] refreshStatus: response is not a record';
const LOG_LOOP_STOPPED: string = '[AdminEventStream] Reconnect loop stopped (disconnected)';

/** How the stub answers `/admin/status`. */
type StatusMode = 'array' | 'error' | 'ok';

/** Mutable script the stub follows; tests advance it. */
interface Script {
  statusMode: StatusMode;
  streamGets: number;
  readonly held: http.ServerResponse[];
}

const script: Script = { held: [], statusMode: 'ok', streamGets: 0 };

const OK_STATUS: Readonly<Record<string, unknown>> = {
  agents: [{ agent_name: AGENT, last_active: LAST_ACTIVE, registered_at: REGISTERED_AT }],
  locks: [],
  messages: [],
  plans: [],
};

function sendJson(res: http.ServerResponse, status: number, payload: unknown, headers: Record<string, string>): void {
  res.writeHead(status, { 'content-type': CONTENT_TYPE_JSON, ...headers });
  res.end(JSON.stringify(payload));
}

function handleStatus(res: http.ServerResponse): void {
  if (script.statusMode === 'error') { sendJson(res, HTTP_SERVER_ERROR, { error: 'down' }, {}); return; }
  sendJson(res, HTTP_OK, script.statusMode === 'array' ? [] : OK_STATUS, {});
}

/** First GET is refused; every later GET is held until the test releases it. */
function handleEvents(req: http.IncomingMessage, body: string, res: http.ServerResponse): void {
  if (req.method !== 'GET') {
    const rpc: Record<string, unknown> = requireRecord(JSON.parse(body), 'jsonrpc');
    sendJson(res, HTTP_OK, { id: rpc.id, jsonrpc: '2.0', result: { capabilities: {} } }, { [SESSION_HEADER]: SESSION_ID });
    return;
  }
  script.streamGets += 1;
  if (script.streamGets === 1) { res.writeHead(HTTP_UNAVAILABLE); res.end(); return; }
  res.writeHead(HTTP_OK, { 'content-type': CONTENT_TYPE_SSE });
  res.flushHeaders();
  script.held.push(res);
}

function handleRequest(req: http.IncomingMessage, body: string, res: http.ServerResponse): void {
  const url: string = req.url ?? '/';
  if (url === STATUS_PATH) { handleStatus(res); return; }
  if (url === EVENTS_PATH) { handleEvents(req, body, res); return; }
  // MCP tool path is down: no session is ever issued.
  if (url === MCP_PATH) { sendJson(res, HTTP_SERVER_ERROR, { error: 'mcp down' }, {}); return; }
  res.writeHead(HTTP_SERVER_ERROR); res.end();
}

const logs: string[] = [];

/** Resolve once `predicate` holds; fail with the log tail if it never does. */
async function waitFor(label: string, predicate: () => boolean): Promise<void> {
  const deadline: number = Date.now() + WAIT_LIMIT_MS;
  while (!predicate()) {
    if (Date.now() > deadline) { throw new Error(`Timed out waiting for ${label}. Logs:\n${logs.slice(-15).join('\n')}`); }
    await new Promise<void>((resolve: () => void): void => { setTimeout(resolve, WAIT_STEP_MS); });
  }
}

function logged(fragment: string): boolean {
  return logs.some((line: string): boolean => line.includes(fragment));
}

function countLogged(fragment: string): number {
  return logs.filter((line: string): boolean => line.includes(fragment)).length;
}

/** The held stream response the stub is currently serving (the newest). */
async function nextHeldStream(count: number): Promise<http.ServerResponse> {
  await waitFor(`stream GET #${String(count + 1)}`, (): boolean => script.held.length >= count);
  const res: http.ServerResponse | undefined = script.held[count - 1];
  if (res === undefined) { throw new Error('held stream missing'); }
  return res;
}

describe('StoreManager resilience against a scripted local server', () => {
  const sm: StoreManager = new StoreManager('/tmp/resilience', (line: string): void => { logs.push(line); });
  after((): void => { sm.disconnect(); });
  useHttpTestServer(TEST_PORT, handleRequest);
  before((): void => { sm.setTarget(makeLocalTarget(TEST_PORT)); });

  it('concurrent connects share one attempt; isConnecting reports it while in flight', async () => {
    assert.strictEqual(sm.isConnecting, false);
    const first: Promise<void> = sm.connect();
    assert.strictEqual(sm.isConnecting, true, 'connecting while the first attempt runs');
    const second: Promise<void> = sm.connect();
    await Promise.all([first, second]);
    assert.strictEqual(sm.isConnected, true);
    assert.strictEqual(sm.isConnecting, false);
    assert.strictEqual(countLogged(LOG_CONNECT_CALLED), 2, 'both callers entered connect');
    assert.deepStrictEqual(sm.state.agents.map((a: { readonly agentName: string }): string => a.agentName), [AGENT]);
    assert.strictEqual(sm.state.connectionStatus, 'connected');
  });

  it('a refused event stream is logged and retried', async () => {
    await waitFor('refused stream log', (): boolean => logged(LOG_STREAM_REFUSED));
    assert.strictEqual(script.streamGets >= 1, true);
    assert.strictEqual(sm.isConnected, true, 'a refused stream does not disconnect');
  });

  it('an event triggers a refresh; a failing detached refresh is logged, not thrown', async () => {
    const stream: http.ServerResponse = await nextHeldStream(1);
    script.statusMode = 'error';
    stream.end(EVENT_LINE);
    await waitFor('stream done', (): boolean => logged(LOG_STREAM_DONE));
    await waitFor('refresh failure', (): boolean => logged(LOG_REFRESH_FAILED));
    assert.deepStrictEqual(sm.state.agents.map((a: { readonly agentName: string }): string => a.agentName), [AGENT], 'store keeps the last good rows');
    assert.strictEqual(sm.isConnected, true);
  });

  it('a stream torn down mid-read is logged as a stream error and reconnected', async () => {
    script.statusMode = 'ok';
    const stream: http.ServerResponse = await nextHeldStream(2);
    stream.socket?.destroy();
    await waitFor('stream error', (): boolean => logged(LOG_STREAM_ERROR));
    await nextHeldStream(3);
    assert.strictEqual(sm.isConnected, true);
  });

  it('a status body that is not a record is logged and leaves the store as it was', async () => {
    script.statusMode = 'array';
    await sm.refreshStatus();
    assert.strictEqual(logged(LOG_NOT_RECORD), true);
    assert.deepStrictEqual(sm.state.agents.map((a: { readonly agentName: string }): string => a.agentName), [AGENT]);
    script.statusMode = 'ok';
  });

  it('a tool call that fails on both attempts returns an error JSON instead of throwing', async () => {
    const result: string = await sm.callTool('status', {});
    const parsed: Record<string, unknown> = requireRecord(JSON.parse(result), 'tool error');
    assert.strictEqual(typeof parsed['error'], 'string');
    assert.match(String(parsed['error']), /No session ID in response/u);
    assert.strictEqual(logged('[StoreManager] callTool failed — retrying with fresh session'), true);
  });

  it('disconnect stops the reconnect loop without one more refresh', async () => {
    const refreshesBefore: number = countLogged('[StoreManager] refreshStatus:');
    sm.disconnect();
    await waitFor('loop stopped', (): boolean => logged(LOG_LOOP_STOPPED));
    assert.strictEqual(countLogged('[StoreManager] refreshStatus:'), refreshesBefore, 'no refresh after disconnect');
    assert.strictEqual(sm.isConnected, false);
    assert.strictEqual(sm.state.connectionStatus, 'disconnected');
    assert.deepStrictEqual(sm.state.agents, []);
  });
});
