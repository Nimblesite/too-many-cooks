// HTTP client utilities for MCP server communication.

const CONTENT_TYPE_JSON: string = 'application/json';
const MCP_ACCEPT_HEADER: string = 'application/json, text/event-stream';
export const DATA_PREFIX: string = 'data: ';
const NO_EXTRA_HEADERS: Readonly<Record<string, string>> = {};
/** Prefix of the error thrown when the server answers a POST with a non-2xx status. */
const SERVER_REFUSED_PREFIX: string = 'Server refused';
/** Every TMC /admin/status payload lists its agents under this key. */
const STATUS_AGENTS_KEY: string = 'agents';

function buildMcpHeaders(sessionId: string | null): Headers {
  const headers: Headers = new Headers();
  headers.set('accept', MCP_ACCEPT_HEADER);
  headers.set('content-type', CONTENT_TYPE_JSON);
  if (sessionId !== null) {
    headers.set('mcp-session-id', sessionId);
  }
  return headers;
}

export async function streamableHttpPost(
  url: string,
  body: string,
  sessionId: string | null,
): Promise<Response> {
  return await fetch(url, {
    body,
    headers: buildMcpHeaders(sessionId),
    method: 'POST',
  });
}

export async function postJsonRequest(
  url: string,
  body: Readonly<Record<string, unknown>>,
  extraHeaders: Readonly<Record<string, string>> = NO_EXTRA_HEADERS,
): Promise<string> {
  const headers: Headers = new Headers();
  headers.set('content-type', CONTENT_TYPE_JSON);
  for (const [key, value] of Object.entries(extraHeaders)) {
    headers.set(key, value);
  }
  const response: Response = await fetch(url, {
    body: JSON.stringify(body),
    headers,
    method: 'POST',
  });
  const text: string = await response.text();
  if (!response.ok) { throw new Error(`${SERVER_REFUSED_PREFIX} (${String(response.status)}): ${text}`); }
  return text;
}

/** [CONN-LOCAL-PORT-IN-USE] True only when `baseUrl` answers /admin/status
 *  with a TMC status payload: any other server answering 200 is not TMC. */
export async function checkServerAvailable(baseUrl: string): Promise<boolean> {
  try {
    const response: Response = await fetch(`${baseUrl}/admin/status`);
    const body: unknown = response.ok ? await response.json() : null;
    return isRecord(body) && Array.isArray(body[STATUS_AGENTS_KEY]);
  } catch {
    return false;
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseStreamableHttpResponse(text: string): Record<string, unknown> {
  if (text.trimStart().startsWith('{')) {
    const parsed: unknown = JSON.parse(text);
    if (isRecord(parsed)) { return parsed; }
  }

  for (const line of text.split('\n')) {
    if (line.startsWith(DATA_PREFIX)) {
      const lineData: string = line.substring(DATA_PREFIX.length);
      try {
        const parsed: unknown = JSON.parse(lineData);
        if (isRecord(parsed)) {
          return parsed;
        }
      } catch {
        // Skip unparseable event-stream lines
      }
    }
  }

  throw new Error('Could not parse Streamable HTTP response');
}
