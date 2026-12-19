// Cloud connection picker — prompts for cloud credentials and connects in stdio mode.
// Cloud-only code lives in its own files, excluded from coverage [COVERAGE-CLOUD-EXCLUDED].
//
// Spec: docs/specs/vsix/connection.md [VSIX-CONNECTION-SWITCHER]

import type { CloudTarget, ConnectionTarget } from '../services/connectionTypes';
import { type DialogInputOptions, getDialogService } from '../services/dialogService';
import type { ConnectionManager } from '../services/connectionManager';
import type { LogFn } from '../services/logging';
import type { McpConfigManager } from '../services/mcpConfigManager';

/** Input box prompts. */
const PROMPT_API_KEY: string = 'API Key (stored in OS keychain)';
const PROMPT_API_URL: string = 'TMC Cloud API URL';
const PROMPT_PASSPHRASE: string = 'Workspace passphrase (stored in OS keychain)';
const PROMPT_TENANT_ID: string = 'Tenant ID';
const PROMPT_WORKSPACE_ID: string = 'Workspace ID';

/** Input box placeholder. */
const PLACEHOLDER_API_URL: string = 'https://your-project.supabase.co/functions/v1/tmc-api';

/** Sentinel for a cancelled input box (avoids referencing undefined). */
const NO_INPUT: null = null;

/** What the cloud flow needs from the picker. */
export interface CloudPickerDeps {
  readonly connectionManager: ConnectionManager;
  readonly log: LogFn;
  readonly mcpConfigManager: McpConfigManager;
}

/** Points the store at a target, connects, and remembers it. */
export type StoreConnector = (target: ConnectionTarget) => Promise<void>;

/** Read one input box value, returning null when cancelled or empty. */
async function readInput(options: Readonly<DialogInputOptions>): Promise<string | null> {
  const value: string | typeof NO_INPUT = await getDialogService().showInputBox(options) ?? NO_INPUT;
  if (value === NO_INPUT || value.length === 0) { return null; }
  return value;
}

/** Prompt for a single input box value. Returns null if cancelled or empty. */
async function promptInput(
  prompt: string,
  password: boolean,
): Promise<string | null> {
  return await readInput({ password, prompt });
}

/** Prompt for API URL with a placeholder. Returns null if cancelled or empty. */
async function promptApiUrl(): Promise<string | null> {
  return await readInput({ placeHolder: PLACEHOLDER_API_URL, prompt: PROMPT_API_URL });
}

/** Prompt the user for cloud credentials. Returns null if cancelled. */
async function promptCloudCredentials(): Promise<CloudTarget | null> {
  const apiUrl: string | null = await promptApiUrl();
  if (apiUrl === null) { return null; }

  const apiKey: string | null = await promptInput(PROMPT_API_KEY, true);
  if (apiKey === null) { return null; }

  const tenantId: string | null = await promptInput(PROMPT_TENANT_ID, false);
  if (tenantId === null) { return null; }

  const workspaceId: string | null = await promptInput(PROMPT_WORKSPACE_ID, false);
  if (workspaceId === null) { return null; }

  const passphrase: string | null = await promptInput(PROMPT_PASSPHRASE, true);
  if (passphrase === null) { return null; }

  return { apiKey, apiUrl, mode: 'cloud', passphrase, tenantId, transport: 'stdio', workspaceId };
}

/** Handle cloud connection: each agent spawns its own stdio process with cloud env vars. */
export async function handleCloudConnection(deps: CloudPickerDeps, connectStore: StoreConnector): Promise<void> {
  const cloudTarget: CloudTarget | null = await promptCloudCredentials();
  if (cloudTarget === null) { return; }

  deps.log('[ConnectionPicker] Connecting to cloud (stdio)...');
  await deps.connectionManager.connectCloud(cloudTarget);

  deps.mcpConfigManager.writeStdioConfig(deps.mcpConfigManager.detectAgents(), {
    apiKey: cloudTarget.apiKey,
    passphrase: cloudTarget.passphrase,
    workspaceId: cloudTarget.workspaceId,
  });

  await connectStore(cloudTarget);
  deps.log('[ConnectionPicker] Cloud connected (stdio)');
}
