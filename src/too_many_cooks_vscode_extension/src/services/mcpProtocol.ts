// MCP protocol helpers - session initialization, requests, and tool results.

import { parseStreamableHttpResponse, streamableHttpPost } from './httpClient';
import { isRecord } from '../state/models-json.gen';

const SESSION_ID_HEADER: string = 'mcp-session-id';
const DELETE_METHOD: string = 'DELETE';

interface McpRequestConfig {
  readonly baseUrl: string;
  readonly method: string;
  readonly params: Readonly<Record<string, unknown>>;
  readonly sessionId: string | null;
}

async function initMcpSession(baseUrl: string, endpoint: string, clientName: string): Promise<string> {
  const body: string = JSON.stringify({
    id: 1,
    jsonrpc: '2.0',
    method: 'initialize',
    params: {
      capabilities: {},
      clientInfo: { name: clientName, version: '1.0.0' },
      protocolVersion: '2025-03-26',
    },
  });
  const response: Response = await streamableHttpPost(`${baseUrl}${endpoint}`, body, null);
  const sessionId: string | null = response.headers.get('mcp-session-id');
  if (sessionId === null || sessionId === '') {
    throw new Error('No session ID in response');
  }
  const notifyBody: string = JSON.stringify({
    jsonrpc: '2.0',
    method: 'notifications/initialized',
    params: {},
  });
  await streamableHttpPost(`${baseUrl}${endpoint}`, notifyBody, sessionId);
  return sessionId;
}

function isUnknownArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

function extractToolResultText(result: Readonly<Record<string, unknown>>): string {
  const contentArray: unknown = result.content;
  if (!isUnknownArray(contentArray) || contentArray.length === 0) {
    return '{"error":"No content"}';
  }
  const [firstItem]: readonly unknown[] = contentArray;
  if (!isRecord(firstItem)) {
    return '{"error":"Invalid content"}';
  }
  const textValue: unknown = firstItem.text;
  if (typeof textValue === 'string') {
    return textValue;
  }
  return '{"error":"No text content"}';
}

async function mcpJsonRpcRequest(config: Readonly<McpRequestConfig>): Promise<Record<string, unknown>> {
  const body: string = JSON.stringify({
    id: Date.now(),
    jsonrpc: '2.0',
    method: config.method,
    params: config.params,
  });
  const response: Response = await streamableHttpPost(
    `${config.baseUrl}/mcp`,
    body,
    config.sessionId,
  );
  const text: string = await response.text();
  const json: Record<string, unknown> = parseStreamableHttpResponse(text);
  const jsonError: unknown = json.error;
  if (isRecord(jsonError)) {
    const errorMessage: unknown = jsonError.message;
    if (typeof errorMessage === 'string') {
      throw new Error(errorMessage);
    }
    throw new Error('Error');
  }
  const jsonResult: unknown = json.result;
  if (isRecord(jsonResult)) {
    return jsonResult;
  }
  return {};
}

/** End a session (DELETE), so the server stops counting its agent as connected ([ADMIN-PRUNE-CONNECTED]).
 *  Best-effort cleanup: never throws, so a failed close can't make a caller retry the work it closes after. */
async function closeMcpSession(baseUrl: string, endpoint: string, sessionId: string): Promise<boolean> {
  try {
    const response: Response = await fetch(`${baseUrl}${endpoint}`, { headers: { [SESSION_ID_HEADER]: sessionId }, method: DELETE_METHOD });
    return response.ok;
  } catch {
    return false;
  }
}

export { closeMcpSession, extractToolResultText, initMcpSession, mcpJsonRpcRequest };
