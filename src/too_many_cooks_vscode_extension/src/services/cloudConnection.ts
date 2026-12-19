// Cloud connection — validates cloud credentials before the manager switches to cloud mode.
// Cloud-only code lives in its own files, excluded from coverage [COVERAGE-CLOUD-EXCLUDED].
//
// Spec: docs/specs/vsix/connection.md [VSIX-CONNECTION-SWITCHER]

import type { CloudTarget, ConnectionTarget } from './connectionTypes';
import type { LogFn } from './logging';
import { buildAuthHeaders } from './storeManagerHelpers';

/** Cloud validation endpoint (matches cloud-connection.ts pattern). */
const CLOUD_VALIDATE_ENDPOINT: string = 'listAgents';

/** HTTP POST method. */
const HTTP_POST: string = 'POST';

/** Empty JSON body. */
const EMPTY_JSON_BODY: string = '{}';

/** What the connection manager lends the cloud switch. */
export interface CloudSwitch {
  readonly log: LogFn;
  readonly reset: () => void;
  readonly setTarget: (target: ConnectionTarget) => void;
}

/** Validate cloud credentials by calling the listAgents endpoint. */
async function validateCloudCredentials(target: CloudTarget, log: LogFn): Promise<void> {
  log(`[ConnectionManager] Validating cloud credentials at ${target.apiUrl}`);
  const response: Response = await fetch(`${target.apiUrl}/${CLOUD_VALIDATE_ENDPOINT}`, {
    body: EMPTY_JSON_BODY,
    headers: buildAuthHeaders(target),
    method: HTTP_POST,
  });
  if (!response.ok) {
    throw new Error(`Cloud validation failed: HTTP ${String(response.status)}`);
  }
  log('[ConnectionManager] Cloud credentials validated');
}

/** Drop any current connection, validate the cloud target, then switch to it. */
export async function connectToCloud(target: CloudTarget, cloud: CloudSwitch): Promise<void> {
  cloud.reset();
  await validateCloudCredentials(target, cloud.log);
  cloud.setTarget(target);
}
