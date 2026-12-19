/// Tests for httpClient async functions using a local HTTP server.

import { describe, it } from 'node:test';
import assert from 'node:assert';
import type http from 'node:http';
import { streamableHttpPost, postJsonRequest, checkServerAvailable } from '../../src/services/httpClient';
import { useHttpTestServer } from './testSupport';

const TEST_PORT: number = 19876;
const BASE_URL: string = `http://localhost:${String(TEST_PORT)}`;

/** Mock server: routes each request by URL. */
function handleRequest(req: http.IncomingMessage, body: string, res: http.ServerResponse): void {
  const url: string = req.url ?? '/';

  if (url === '/echo') {
    res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'test-session-123' });
    res.end(body);
    return;
  }

  if (url === '/admin/status') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"agents":[],"locks":[],"messages":[],"plans":[]}');
    return;
  }

  if (url === '/sse-response') {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end('event: message\ndata: {"id":1,"result":{"content":[{"type":"text","text":"hello"}]}}\n\n');
    return;
  }

  res.writeHead(404);
  res.end('Not found');
}

describe('httpClient async functions', () => {
  useHttpTestServer(TEST_PORT, handleRequest);

  it('streamableHttpPost sends POST and returns response', async () => {
    const response: Response = await streamableHttpPost(
      `${BASE_URL}/echo`,
      JSON.stringify({ test: true }),
      null,
    );
    assert.strictEqual(response.ok, true);
    const text: string = await response.text();
    const parsed: Record<string, unknown> = JSON.parse(text) as Record<string, unknown>;
    assert.strictEqual(parsed.test, true);
  });

  it('streamableHttpPost includes session header when provided', async () => {
    const response: Response = await streamableHttpPost(
      `${BASE_URL}/echo`,
      JSON.stringify({ data: 'value' }),
      'my-session-id',
    );
    assert.strictEqual(response.ok, true);
  });

  it('postJsonRequest sends JSON and returns text', async () => {
    const text: string = await postJsonRequest(`${BASE_URL}/echo`, { key: 'val' });
    const parsed: Record<string, unknown> = JSON.parse(text) as Record<string, unknown>;
    assert.strictEqual(parsed.key, 'val');
  });

  it('checkServerAvailable returns true for running server', async () => {
    const available: boolean = await checkServerAvailable(BASE_URL);
    assert.strictEqual(available, true);
  });

  it('checkServerAvailable returns false for unreachable server', async () => {
    const available: boolean = await checkServerAvailable('http://localhost:19999');
    assert.strictEqual(available, false);
  });
});
