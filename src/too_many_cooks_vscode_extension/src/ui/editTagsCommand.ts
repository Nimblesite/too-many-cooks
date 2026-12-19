// [VSIX-TAG-CHIPS] "Edit Tags…" sets an agent's tags through /admin/set-tags.
// The box starts with the current tags; an empty box clears them.

import * as vscode from 'vscode';
import { parseTagInput, tagLabels } from './tags';
import type { AgentIdentity } from '../state/types';
import type { DialogService } from '../services/dialogService';
import type { LogFn } from '../services/logging';
import type { StoreManager } from '../services/storeManager';
import { attemptOrReport } from './commandFailure';
import { collectAgentNames } from './tree/treeItemUtils';
import { getDialogService } from '../services/dialogService';

export const EDIT_TAGS_COMMAND: string = 'tooManyCooks.editAgentTags';

function currentTags(storeManager: Readonly<StoreManager>, name: string): readonly string[] {
  const agent: AgentIdentity | undefined = storeManager.state.agents.find(
    (candidate: Readonly<AgentIdentity>): boolean => { return candidate.agentName === name; },
  );
  return agent?.tags ?? [];
}

async function editTags(storeManager: Readonly<StoreManager>, logFn: LogFn, name: string): Promise<void> {
  const dialogs: DialogService = getDialogService();
  const input: string | undefined = await dialogs.showInputBox({
    placeHolder: 'backend, ui',
    prompt: `Tags for ${name}: a-z, 0-9, -; up to 10. Empty clears.`,
    value: tagLabels(currentTags(storeManager, name)),
  });
  if (typeof input === 'undefined') { return; }
  const tags: readonly string[] = parseTagInput(input);
  await attemptOrReport({ dialogs, logFn }, `Failed to set tags for ${name}`, async (): Promise<void> => {
    await storeManager.setAgentTags(name, tags);
    logFn(`Set tags for ${name}: ${tags.join(',')}`);
  });
}

export function registerEditTagsCommand(storeManager: Readonly<StoreManager>, logFn: LogFn): vscode.Disposable {
  return vscode.commands.registerCommand(EDIT_TAGS_COMMAND, async (item?: vscode.TreeItem): Promise<void> => {
    const [name] = collectAgentNames(item, []);
    if (typeof name === 'undefined') {
      await getDialogService().showErrorMessage('No agent selected');
      return;
    }
    await editTags(storeManager, logFn, name);
  });
}
