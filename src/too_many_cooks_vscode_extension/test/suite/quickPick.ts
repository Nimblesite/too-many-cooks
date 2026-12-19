// Drives a real Quick Pick from E2E tests: run the command, then press Enter
// (quickInput.accept) until the command settles. Enter on no picker does nothing.

import * as vscode from 'vscode';

const ACCEPT: string = 'quickInput.accept';
const POLL_MS: number = 50;

/** Run `command` with no args and accept its Quick Pick's first row as soon as it opens. */
export async function runAndAcceptFirst(command: string, timeoutMs: number): Promise<void> {
  const state: { settled: boolean } = { settled: false };
  const picking: Thenable<unknown> = vscode.commands.executeCommand(command);
  void Promise.resolve(picking).finally((): void => { state.settled = true; });
  const deadline: number = Date.now() + timeoutMs;
  while (!state.settled) {
    if (Date.now() > deadline) { throw new Error(`Timed out: ${command} quick pick never accepted`); }
    await vscode.commands.executeCommand(ACCEPT);
    await new Promise<void>((resolve: () => void): void => { setTimeout(resolve, POLL_MS); });
  }
  await picking;
}
