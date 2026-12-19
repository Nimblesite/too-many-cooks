// HTTP helpers for StoreManager — extracted to keep storeManager.ts under 300 LOC.

import type { ConnectionTarget } from './connectionTypes';
import type { LogFn } from './logging';
import type { StatusData } from './statusParser';
import type { Store } from '../state/store';
import { postJsonRequest } from './httpClient';

/** Local base URL prefix. */
const LOCAL_BASE_URL_PREFIX: string = 'http://localhost:';

/** Authorization header key. */
const AUTHORIZATION_HEADER: string = 'Authorization';

/** Authorization bearer prefix. */
const AUTH_BEARER_PREFIX: string = 'Bearer ';

/** Content-Type header key. */
const CONTENT_TYPE_HEADER: string = 'Content-Type';

/** Content-Type JSON value. */
const CONTENT_TYPE_JSON: string = 'application/json';

/** Workspace ID header key. */
const WORKSPACE_ID_HEADER: string = 'X-Workspace-Id';

/** Tenant ID header key. */
const TENANT_ID_HEADER: string = 'X-Tenant-Id';

export { LOCAL_BASE_URL_PREFIX };

/** Build base URL from a connection target. */
export function buildBaseUrl(target: ConnectionTarget): string {
  return target.mode === 'local'
    ? `${LOCAL_BASE_URL_PREFIX}${String(target.port)}`
    : target.apiUrl;
}

/** Build auth headers for cloud mode. Returns empty record for local. */
export function buildAuthHeaders(target: ConnectionTarget): Readonly<Record<string, string>> {
  if (target.mode !== 'cloud') {
    return {};
  }
  return {
    [AUTHORIZATION_HEADER]: `${AUTH_BEARER_PREFIX}${target.apiKey}`,
    [CONTENT_TYPE_HEADER]: CONTENT_TYPE_JSON,
    [TENANT_ID_HEADER]: target.tenantId,
    [WORKSPACE_ID_HEADER]: target.workspaceId,
  };
}

/** Fetch with auth headers injected for cloud mode. */
export async function fetchWithAuth(
  url: string,
  authHeaders: Readonly<Record<string, string>>,
): Promise<Response> {
  const headers: Headers = new Headers();
  for (const [key, value] of Object.entries(authHeaders)) {
    headers.set(key, value);
  }
  return await fetch(url, { headers });
}

/** Minimal shape of a fetch Response needed to validate its status. */
export interface StatusLike {
  readonly ok: boolean;
  readonly status: number;
}

/**
 * [VSIX-REFRESH-SURFACE] Issue #43: a non-ok /admin/status response must surface
 * as an error, never be silently swallowed — otherwise the UI keeps showing stale
 * pre-delete data with no indication anything failed. Throws on non-ok so callers
 * (and the connect flow) react instead of leaving a stale view on screen.
 */
export function ensureStatusOk(response: StatusLike): void {
  if (!response.ok) {
    throw new Error(`Status refresh failed: server returned ${String(response.status)}`);
  }
}

/** POST JSON with auth headers injected for cloud mode. */
export async function postJsonWithAuth(
  url: string,
  body: Readonly<Record<string, unknown>>,
  authHeaders: Readonly<Record<string, string>>,
): Promise<string> {
  return await postJsonRequest(url, body, authHeaders);
}

/** Log and dispatch a freshly fetched status snapshot into `store`. */
export function dispatchStatusData(
  store: Readonly<Store>,
  log: LogFn,
  decrypted: Readonly<StatusData>,
): void {
  log(
    `[StoreManager] refreshStatus: ${String(decrypted.agents.length)} agents, ` +
    `${String(decrypted.locks.length)} locks, ` +
    `${String(decrypted.messages.length)} msgs, ` +
    `${String(decrypted.plans.length)} plans`,
  );
  store.dispatch({ agents: decrypted.agents, type: 'SetAgents' });
  store.dispatch({ names: decrypted.connected, type: 'SetConnectedAgents' });
  store.dispatch({ locks: decrypted.locks, type: 'SetLocks' });
  store.dispatch({ messages: decrypted.messages, type: 'SetMessages' });
  store.dispatch({ plans: decrypted.plans, type: 'SetPlans' });
}
