// Test-scoped writes to the extension's user (Global) settings: one
// implementation for every suite that overrides a tooManyCooks.* setting.

import * as vscode from 'vscode';

const SECTION: string = 'tooManyCooks';

/** Set (or with `undefined`, clear) a tooManyCooks.* user setting. */
export async function setGlobalSetting(key: string, value: unknown): Promise<void> {
  await vscode.workspace.getConfiguration(SECTION).update(key, value, vscode.ConfigurationTarget.Global);
}
