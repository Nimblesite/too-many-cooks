/// Tests for mcpProtocol async functions using a local HTTP server.

import { describe, it } from 'node:test';
import assert from 'node:assert';
import type http from 'node:http';
import { closeMcpSession, initMcpSession, mcpJsonRpcRequest } from '../../src/services/mcpProtocol';
import { CONTENT_TYPE_JSON, HTTP_NOT_FOUND, HTTP_OK, MCP_SESSION_HEADER, requireRecord, useHttpTestServer } from './testSupport';

const TEST_PORT: number = 19877;
const BASE_URL: string = `http://localhost:${String(TEST_PORT)}`;
const JSON_RPC_VERSION = '2.0';
const SESSION_ID = 'session-abc-123';
const ANONYMOUS_SESSION_ID = 'test';
const NOT_FOUND_BODY = 'Not found';
const NON_RECORD_RESULT = 'not-a-record';
const INVALID_REQUEST_CODE = -32600;
const INVALID_REQUEST_MESSAGE = 'Invalid request';
const CLOSE_PATH = '/mcp-close';
/** Nothing listens here: the close fails at the network layer. */
const UNREACHABLE_URL = 'http://localhost:1';

/** Write a JSON-RPC response body. */
function sendJson(res: http.ServerResponse, payload: unknown): void {
  res.writeHead(HTTP_OK, { 'content-type': CONTENT_TYPE_JSON });
  res.end(JSON.stringify(payload));
}

/** Write a JSON-RPC response body with a session header. */
function sendJsonWithSession(res: http.ServerResponse, payload: unknown): void {
  res.writeHead(HTTP_OK, { 'content-type': CONTENT_TYPE_JSON, [MCP_SESSION_HEADER]: SESSION_ID });
  res.end(JSON.stringify(payload));
}

/** JSON-RPC error payloads the mock server returns, keyed by request method. */
const ERROR_RESPONSES: Readonly<Record<string, { readonly code: number; readonly message?: string }>> = {
  'test/error-no-message': { code: INVALID_REQUEST_CODE },
  'test/error-with-message': { code: INVALID_REQUEST_CODE, message: INVALID_REQUEST_MESSAGE },
};

/** Mock server: routes each request by URL. */
function handleRequest(req: http.IncomingMessage, body: string, res: http.ServerResponse): void {
  const url: string = req.url ?? '/';

  if (url === '/mcp') {
    const parsed: Record<string, unknown> = requireRecord(JSON.parse(body), 'jsonrpc request');
    const method: unknown = parsed.method;

    if (method === 'initialize') {
      sendJsonWithSession(res, {
        id: parsed.id,
        jsonrpc: JSON_RPC_VERSION,
        result: { protocolVersion: '2025-03-26', capabilities: {}, serverInfo: { name: 'test' } },
      });
      return;
    }

    if (method === 'notifications/initialized') {
      sendJson(res, { jsonrpc: JSON_RPC_VERSION });
      return;
    }

    if (method === 'tools/call') {
      sendJson(res, {
        id: parsed.id,
        jsonrpc: JSON_RPC_VERSION,
        result: { content: [{ type: 'text', text: '{"ok":true}' }] },
      });
      return;
    }

    if (typeof method === 'string' && ERROR_RESPONSES[method]) {
      sendJson(res, { id: parsed.id, jsonrpc: JSON_RPC_VERSION, error: ERROR_RESPONSES[method] });
      return;
    }

    if (method === 'test/non-record-result') {
      sendJson(res, { id: parsed.id, jsonrpc: JSON_RPC_VERSION, result: NON_RECORD_RESULT });
      return;
    }

    sendJson(res, { id: parsed.id, jsonrpc: JSON_RPC_VERSION, result: {} });
    return;
  }

  // [ADMIN-PRUNE-CONNECTED] DELETE ends only the session named in the header.
  if (url === CLOSE_PATH) {
    const matches: boolean = req.method === 'DELETE' && req.headers[MCP_SESSION_HEADER] === SESSION_ID;
    res.writeHead(matches ? HTTP_OK : HTTP_NOT_FOUND);
    res.end();
    return;
  }

  if (url === '/mcp-no-session') {
    sendJson(res, { id: 1, jsonrpc: JSON_RPC_VERSION, result: {} });
    return;
  }

  res.writeHead(HTTP_NOT_FOUND);
  res.end(NOT_FOUND_BODY);
}

/** JSON-RPC error cases and the message each must surface. */
const ERROR_CASES: readonly { readonly message: string; readonly method: string; readonly name: string }[] = [
  { message: INVALID_REQUEST_MESSAGE, method: 'test/error-with-message', name: 'mcpJsonRpcRequest throws on error with message' },
  { message: 'Error', method: 'test/error-no-message', name: 'mcpJsonRpcRequest throws on error without message' },
];

describe('mcpProtocol async', () => {
  useHttpTestServer(TEST_PORT, handleRequest);

  it('initMcpSession returns session ID', async () => {
    const sessionId: string = await initMcpSession(BASE_URL, '/mcp', 'test-client');
    assert.strictEqual(sessionId, SESSION_ID);
  });

  it('initMcpSession throws when no session ID', async () => {
    await assert.rejects(
      async (): Promise<void> => { await initMcpSession(BASE_URL, '/mcp-no-session', 'test'); },
      (err: unknown): boolean => {
        return err instanceof Error && err.message.includes('No session ID');
      },
    );
  });

  it('mcpJsonRpcRequest sends request and returns result', async () => {
    const result: Record<string, unknown> = await mcpJsonRpcRequest({
      baseUrl: BASE_URL,
      method: 'tools/call',
      params: { name: 'test', arguments: {} },
      sessionId: SESSION_ID,
    });
    assert.notStrictEqual(result.content, undefined);
  });

  it('mcpJsonRpcRequest returns empty object for non-record result', async () => {
    const result: Record<string, unknown> = await mcpJsonRpcRequest({
      baseUrl: BASE_URL,
      method: 'test/non-record-result',
      params: {},
      sessionId: ANONYMOUS_SESSION_ID,
    });
    assert.deepStrictEqual(result, {});
  });

  it('closeMcpSession reports success, refusal and network failure without throwing', async () => {
    assert.strictEqual(await closeMcpSession(BASE_URL, CLOSE_PATH, SESSION_ID), true, 'known session closes');
    assert.strictEqual(await closeMcpSession(BASE_URL, CLOSE_PATH, ANONYMOUS_SESSION_ID), false, 'unknown session refused');
    assert.strictEqual(await closeMcpSession(BASE_URL, '/missing', SESSION_ID), false, '404 path');
    assert.strictEqual(await closeMcpSession(UNREACHABLE_URL, CLOSE_PATH, SESSION_ID), false, 'network failure is false, not a throw');
  });

  for (const errorCase of ERROR_CASES) {
    it(errorCase.name, async () => {
      await assert.rejects(
        async (): Promise<void> => {
          await mcpJsonRpcRequest({
            baseUrl: BASE_URL,
            method: errorCase.method,
            params: {},
            sessionId: ANONYMOUS_SESSION_ID,
          });
        },
        (err: unknown): boolean => {
          return err instanceof Error && err.message === errorCase.message;
        },
      );
    });
  }
});
