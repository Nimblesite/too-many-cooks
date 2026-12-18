// Clipboard helpers shared by the copy-command E2E suites.

import * as vscode from 'vscode';
import { assertEqual } from './testHelpers';

/** Planted before each copy so an untouched clipboard is detectable. */
export const CLIPBOARD_SENTINEL: string = 'clipboard-sentinel-untouched';

/** Plant the sentinel, run `command` with `args`, and return the clipboard text. */
export async function copyVia(command: string, ...args: readonly unknown[]): Promise<string> {
  await vscode.env.clipboard.writeText(CLIPBOARD_SENTINEL);
  await vscode.commands.executeCommand(command, ...args);
  return await vscode.env.clipboard.readText();
}

/** Assert the clipboard still holds the sentinel after a command invocation. */
export async function assertClipboardUnchanged(assertion: string, command: string, ...args: readonly unknown[]): Promise<void> {
  assertEqual(await copyVia(command, ...args), CLIPBOARD_SENTINEL, assertion);
}
