// Connection picker — Quick Pick UI for choosing local or cloud mode.
//
// Spec: docs/specs/vsix/connection.md [VSIX-CONNECTION-SWITCHER]

import * as vscode from 'vscode';
import type { AgentType, ConnectionTarget } from '../services/connectionTypes';
import type { ConnectionManager } from '../services/connectionManager';
import type { LogFn } from '../services/logging';
import type { McpConfigManager } from '../services/mcpConfigManager';
import type { StoreManager } from '../services/storeManager';
import { getDialogService } from '../services/dialogService';
import { handleCloudConnection } from './cloudConnectionPicker';

/** Quick Pick option labels. */
const LABEL_CLOUD: string = 'Connect to TMC Cloud';
const LABEL_DISCONNECT: string = 'Disconnect';
const LABEL_LOCAL: string = 'Start Local Server';

/** Quick Pick descriptions. */
const DESC_CLOUD: string = 'Each agent spawns its own process with cloud env vars (stdio)';
const DESC_DISCONNECT: string = 'Stop server and remove agent MCP configs';
const DESC_LOCAL: string = 'Spin up a local SQLite-backed server';

/** Logged when the picker closes without a choice. */
const PICK_CANCELLED: string = '(cancelled)';

/** Quick Pick placeholder. */
const PICKER_PLACEHOLDER: string = 'Choose connection mode...';

/** GlobalState keys for persisting last connection. */
const STATE_KEY_TARGET: string = 'tmc.lastConnectionTarget';

/** Default local port. */
const DEFAULT_PORT: number = 4040;

/** Sentinel value for clearing global state (avoids referencing undefined). */
const CLEARED: null = null;

/** VS Code configuration section. */
const CONFIG_SECTION: string = 'tooManyCooks';

/** VS Code configuration key for port. */
const CONFIG_KEY_PORT: string = 'port';

/** Resolve the configured local port, falling back to the default. */
function resolveConfiguredPort(): number {
  const config: vscode.WorkspaceConfiguration = vscode.workspace.getConfiguration(CONFIG_SECTION);
  return config.get<number>(CONFIG_KEY_PORT) ?? DEFAULT_PORT;
}

/** Connection picker dependencies. */
export interface ConnectionPickerDeps {
  readonly connectionManager: ConnectionManager;
  readonly globalState: vscode.Memento;
  readonly log: LogFn;
  readonly mcpConfigManager: McpConfigManager;
  readonly storeManager: StoreManager;
}

/** Handle "Start Local Server" selection. */
async function handleLocalServer(deps: ConnectionPickerDeps): Promise<void> {
  const port: number = resolveConfiguredPort();

  deps.log('[ConnectionPicker] Starting local server...');
  await deps.connectionManager.startLocal(port);

  const agents: readonly AgentType[] = deps.mcpConfigManager.detectAgents();
  deps.mcpConfigManager.writeHttpStreamableConfig(agents, port);

  const target: ConnectionTarget = { mode: 'local', port, transport: 'http-streamable' };
  await connectStore(deps, target);
  deps.log('[ConnectionPicker] Local server started and connected');
}

/** Point the store at the target, connect, and remember it for the next activation. */
async function connectStore(deps: ConnectionPickerDeps, target: ConnectionTarget): Promise<void> {
  deps.storeManager.setTarget(target);
  await deps.storeManager.connect();
  await deps.globalState.update(STATE_KEY_TARGET, target);
}

/** Handle "Connect to TMC Cloud": the cloud flow lives in cloudConnectionPicker.ts. */
async function handleCloud(deps: ConnectionPickerDeps): Promise<void> {
  await handleCloudConnection(deps, async (target: ConnectionTarget): Promise<void> => { await connectStore(deps, target); });
}

/** Connect handler for each saved connection mode. */
const RESTORE_HANDLERS: Readonly<Record<ConnectionTarget['mode'], (deps: ConnectionPickerDeps) => Promise<void>>> = {
  cloud: handleCloud,
  local: handleLocalServer,
};

/** Handle disconnect. */
async function handleDisconnect(deps: ConnectionPickerDeps): Promise<void> {
  deps.log('[ConnectionPicker] Disconnecting...');
  deps.storeManager.disconnect();
  deps.connectionManager.disconnect();

  const agents: readonly AgentType[] = deps.mcpConfigManager.detectAgents();
  deps.mcpConfigManager.removeConfig(agents);

  await deps.globalState.update(STATE_KEY_TARGET, CLEARED);
  deps.log('[ConnectionPicker] Disconnected and agent configs removed');
}

/** Show the connection picker Quick Pick. */
export async function showConnectionPicker(deps: ConnectionPickerDeps): Promise<void> {
  const items: readonly vscode.QuickPickItem[] = [
    { description: DESC_LOCAL, label: LABEL_LOCAL },
    { description: DESC_CLOUD, label: LABEL_CLOUD },
    { description: DESC_DISCONNECT, label: LABEL_DISCONNECT },
  ];

  const picked: string | typeof CLEARED = await getDialogService().showQuickPickItems(
    items,
    { placeHolder: PICKER_PLACEHOLDER },
  ) ?? CLEARED;
  deps.log(`[ConnectionPicker] Picked: ${picked ?? PICK_CANCELLED}`);
  if (picked === CLEARED) { return; }

  try {
    switch (picked) {
      case LABEL_LOCAL:
        await handleLocalServer(deps);
        break;
      case LABEL_CLOUD:
        await handleCloud(deps);
        break;
      default:
        // The picker offers exactly three items; the third is Disconnect.
        await handleDisconnect(deps);
        break;
    }
  } catch (err: unknown) {
    deps.log(`[ConnectionPicker] Error: ${String(err)}`);
    await getDialogService().showErrorMessage(`Connection failed: ${String(err)}`);
  }
}

/** Restore the last saved connection on activation. */
export async function restoreLastConnection(deps: ConnectionPickerDeps): Promise<void> {
  const saved: ConnectionTarget | typeof CLEARED = deps.globalState.get<ConnectionTarget>(STATE_KEY_TARGET) ?? CLEARED;
  if (saved === CLEARED) { return; }

  deps.log(`[ConnectionPicker] Restoring last connection: ${saved.mode}/${saved.transport}`);
  try {
    await RESTORE_HANDLERS[saved.mode](deps);
  } catch (err: unknown) {
    deps.log(`[ConnectionPicker] Restore failed: ${String(err)}`);
  }
}
