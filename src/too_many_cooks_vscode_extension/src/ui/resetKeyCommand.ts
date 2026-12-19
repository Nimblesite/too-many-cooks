// [VSIX-RESET-KEY] "Reset Agent Key…" issues a fresh key for an agent that lost its own.
// The new key is copied to the clipboard and the old key stops working.
// Stored keys are never read or shown.

import * as vscode from 'vscode';
import type { AgentRegistration } from '../state/types.gen';
import type { DialogService } from '../services/dialogService';
import type { LogFn } from '../services/logging';
import type { StoreManager } from '../services/storeManager';
import { attemptOrReport } from './commandFailure';
import { collectAgentNames } from './tree/treeItemUtils';
import { getDialogService } from '../services/dialogService';

export const RESET_KEY_COMMAND: string = 'tooManyCooks.resetAgentKey';
const CONFIRM: string = 'Reset Key';

async function resetAndCopy(storeManager: Readonly<StoreManager>, logFn: LogFn, name: string): Promise<void> {
  const dialogs: DialogService = getDialogService();
  await attemptOrReport({ dialogs, logFn }, `Failed to reset key for ${name}`, async (): Promise<void> => {
    const registration: AgentRegistration = await storeManager.resetAgentKey(name);
    await vscode.env.clipboard.writeText(registration.agentKey);
    logFn(`Reset key for agent ${name} (key: present)`);
    await dialogs.showInformationMessage(`New key for ${name} copied to the clipboard`);
  });
}

export function registerResetKeyCommand(storeManager: Readonly<StoreManager>, logFn: LogFn): vscode.Disposable {
  return vscode.commands.registerCommand(RESET_KEY_COMMAND, async (item?: vscode.TreeItem): Promise<void> => {
    const dialogs: DialogService = getDialogService();
    const [name] = collectAgentNames(item, []);
    if (typeof name === 'undefined') {
      await dialogs.showErrorMessage('No agent selected');
      return;
    }
    const confirm: string | undefined = await dialogs.showWarningMessage(
      `Reset the key for "${name}"? Its current key stops working. The new key is copied to your clipboard.`,
      { modal: true },
      CONFIRM,
    );
    if (confirm !== CONFIRM) { return; }
    await resetAndCopy(storeManager, logFn, name);
  });
}
