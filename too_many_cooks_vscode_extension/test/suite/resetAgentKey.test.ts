// [VSIX-RESET-KEY] #13 E2E: "Reset Agent Key…" on an agent row issues a fresh
// key, copies it to the clipboard, the old key stops working and the new one
// works. Cancelling, or a row without an agent, changes nothing.

import * as vscode from 'vscode';
import { accepted, missingAgent, registerAgents, updatePlan, useLiveServerSuite } from './agentScenario';
import {
  assertEqual,
  assertOk,
  assertShownErrorMessage,
  callToolString,
  getShownInformationMessages,
  getTestAPI,
  installDialogMocks,
  makeAgentTreeItem,
  mockWarningMessage,
  restoreDialogMocks,
} from './testHelpers';
import { CLIPBOARD_SENTINEL } from './clipboard';

const RESET_KEY = 'tooManyCooks.resetAgentKey';
const CONFIRM = 'Reset Key';
const KEY_PATTERN = /^[0-9a-f]{64}$/u;
const UNAUTHORIZED = '"code":"UNAUTHORIZED"';
const GONE_AGENT = 'reset-key-gone';
/** Plan update with an explicit key: the raw tool result text. */
async function planWithKey(name: string, key: string): Promise<string> {
  return await callToolString(getTestAPI(), 'plan', { action: 'update', agent_key: key, agent_name: name, current_task: 'after reset', goal: 'reset key' });
}

suite('Reset agent key', () => {
  useLiveServerSuite();
  suiteSetup(() => { installDialogMocks(); });
  suiteTeardown(() => { restoreDialogMocks(); });

  test('confirm issues a new key, copies it, retires the old one; cancel and no-agent change nothing', async () => {
    const [agent = missingAgent('agent')] = await registerAgents(['reset-key']);
    await updatePlan(agent, 'before', 'old key works');

    // Cancel: no reset, clipboard untouched, old key still valid.
    await vscode.env.clipboard.writeText(CLIPBOARD_SENTINEL);
    mockWarningMessage(undefined);
    await vscode.commands.executeCommand(RESET_KEY, makeAgentTreeItem(agent.name));
    assertEqual(await vscode.env.clipboard.readText(), CLIPBOARD_SENTINEL, 'cancel leaves the clipboard alone');
    assertOk(accepted(await planWithKey(agent.name, agent.key)), 'old key still works after cancel');

    // No agent on the row: error shown, nothing copied.
    await vscode.commands.executeCommand(RESET_KEY, undefined);
    assertShownErrorMessage('No agent selected');
    assertEqual(await vscode.env.clipboard.readText(), CLIPBOARD_SENTINEL, 'no agent leaves the clipboard alone');

    // Stale row (agent gone from the DB): the server refuses, so an error is shown,
    // nothing is copied and no success is claimed.
    mockWarningMessage(CONFIRM);
    await vscode.commands.executeCommand(RESET_KEY, makeAgentTreeItem(GONE_AGENT));
    assertShownErrorMessage(`Failed to reset key for ${GONE_AGENT}`);
    assertEqual(await vscode.env.clipboard.readText(), CLIPBOARD_SENTINEL, 'a refused reset leaves the clipboard alone');
    assertOk(!getShownInformationMessages().some((msg) => msg.includes(`New key for ${GONE_AGENT}`)), 'no success claimed for a refused reset');

    // Confirm: a fresh 64-hex key lands on the clipboard.
    mockWarningMessage(CONFIRM);
    await vscode.commands.executeCommand(RESET_KEY, makeAgentTreeItem(agent.name));
    const newKey = await vscode.env.clipboard.readText();
    assertOk(KEY_PATTERN.test(newKey), `clipboard holds a key, got ${newKey.length} chars`);
    assertOk(newKey !== agent.key, 'the key changed');
    assertOk(getShownInformationMessages().some((msg) => msg.includes(`New key for ${agent.name} copied`)), 'success message shown');

    // The old key is rejected; the new key works.
    const oldKeyResult = await planWithKey(agent.name, agent.key);
    assertOk(oldKeyResult.includes(UNAUTHORIZED), `old key rejected as UNAUTHORIZED after reset: ${oldKeyResult}`);
    assertOk(accepted(await planWithKey(agent.name, newKey)), 'new key accepted');
  });
});
