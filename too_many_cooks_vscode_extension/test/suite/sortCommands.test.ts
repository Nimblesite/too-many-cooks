// [VSIX-SORT] #36 E2E: each view's "Sort…" command re-orders its tree, the
// choice survives live push events, invalid keys change nothing, and the
// default order comes back when re-selected.

import * as vscode from 'vscode';
import {
  acquireLock,
  missingAgent,
  passMillisecond,
  registerAgents,
  sendMessage,
  useLiveServerSuite,
} from './agentScenario';
import { runAndAcceptFirst } from './quickPick';
import { assertEqual, resetAndDrainAgents, waitForCondition } from './testHelpers';
import type { TestAPI, TreeItemSnapshot } from '../../src/testApi';

const SORT_AGENTS = 'tooManyCooks.sortAgents';
const SORT_MESSAGES = 'tooManyCooks.sortMessages';
const SORT_LOCKS = 'tooManyCooks.sortLocks';
const PICK_TIMEOUT_MS = 10000;
const LOCK_Z = '/sortcmd/z-first.ts';
const LOCK_A = '/sortcmd/a-second.ts';
const MSG_OLD = 'sortcmd-old';
const MSG_NEW = 'sortcmd-new';

function agentRows(api: TestAPI): readonly string[] {
  return api.getAgentsTreeSnapshot().map((row: TreeItemSnapshot) => row.label);
}

function lockRows(api: TestAPI): readonly string[] {
  return api.getLocksTreeSnapshot().flatMap((category: TreeItemSnapshot) => (category.children ?? []).map((row: TreeItemSnapshot) => row.label));
}

function messageRows(api: TestAPI): readonly string[] {
  return api.getMessagesTreeSnapshot().flatMap((row: TreeItemSnapshot) => [MSG_OLD, MSG_NEW].filter((marker: string) => (row.description ?? '').includes(marker)));
}

/** Wait until `rows` shows exactly `expected`, then assert it. */
async function expectRows(rows: () => readonly string[], expected: readonly string[], label: string): Promise<void> {
  const want = JSON.stringify(expected);
  await waitForCondition(() => JSON.stringify(rows()) === want, `${label}: ${want} (got ${JSON.stringify(rows())})`);
  assertEqual(JSON.stringify(rows()), want, label);
}

suite('Sort commands — user-selectable order per view', () => {
  useLiveServerSuite();

  suiteTeardown(async () => {
    await vscode.commands.executeCommand(SORT_AGENTS, 'lastActive');
    await vscode.commands.executeCommand(SORT_MESSAGES, 'newest');
    await vscode.commands.executeCommand(SORT_LOCKS, 'expiry');
  });

  test('agents, messages and locks re-sort on command and keep the order through pushes', async () => {
    const api = await resetAndDrainAgents();
    const [zed = missingAgent('zed'), amy = missingAgent('amy')] = await registerAgents(['sortcmd-zed', 'sortcmd-amy']);
    const byName = [amy.name, zed.name].sort((left, right) => left.localeCompare(right));

    // Default: last active first (amy registered last).
    await expectRows(() => agentRows(api), [amy.name, zed.name], 'default agents order');

    // Name order, then an action by zed (a push event) must NOT reset it.
    await vscode.commands.executeCommand(SORT_AGENTS, 'name');
    await expectRows(() => agentRows(api), byName, 'agents by name');
    await passMillisecond();
    await acquireLock(zed, LOCK_Z);
    await expectRows(() => lockRows(api), [LOCK_Z], 'first lock visible');
    await expectRows(() => agentRows(api), byName, 'name order survives a push');

    // Lock count: zed holds one, amy none.
    await vscode.commands.executeCommand(SORT_AGENTS, 'locks');
    await expectRows(() => agentRows(api), [zed.name, amy.name], 'agents by lock count');

    // Unknown key: nothing changes.
    await vscode.commands.executeCommand(SORT_AGENTS, 'no-such-sort');
    await expectRows(() => agentRows(api), [zed.name, amy.name], 'unknown key ignored');

    // Locks: default expiry puts z first; path order flips them; holder groups by agent name.
    await passMillisecond();
    await acquireLock(amy, LOCK_A);
    await expectRows(() => lockRows(api), [LOCK_Z, LOCK_A], 'locks by expiry (default)');
    await vscode.commands.executeCommand(SORT_LOCKS, 'path');
    await expectRows(() => lockRows(api), [LOCK_A, LOCK_Z], 'locks by path');
    await vscode.commands.executeCommand(SORT_LOCKS, 'holder');
    const holderOrder = amy.name.localeCompare(zed.name) < 0 ? [LOCK_A, LOCK_Z] : [LOCK_Z, LOCK_A];
    await expectRows(() => lockRows(api), holderOrder, 'locks by holder');

    // Messages: newest first by default, oldest first on request.
    await sendMessage(zed, amy.name, MSG_OLD);
    await passMillisecond();
    await sendMessage(amy, zed.name, MSG_NEW);
    await expectRows(() => messageRows(api), [MSG_NEW, MSG_OLD], 'messages newest first (default)');
    await vscode.commands.executeCommand(SORT_MESSAGES, 'oldest');
    await expectRows(() => messageRows(api), [MSG_OLD, MSG_NEW], 'messages oldest first');
    await vscode.commands.executeCommand(SORT_MESSAGES, 'sender');
    const senderOrder = amy.name.localeCompare(zed.name) < 0 ? [MSG_NEW, MSG_OLD] : [MSG_OLD, MSG_NEW];
    await expectRows(() => messageRows(api), senderOrder, 'messages by sender');

    // Back to the defaults — agents via the real quick pick: Enter on its first row (Last active).
    await vscode.commands.executeCommand(SORT_AGENTS, 'name');
    await expectRows(() => agentRows(api), byName, 'agents by name again');
    await runAndAcceptFirst(SORT_AGENTS, PICK_TIMEOUT_MS);
    await expectRows(() => agentRows(api), [amy.name, zed.name], 'quick pick restores last active');
    await vscode.commands.executeCommand(SORT_MESSAGES, 'newest');
    await expectRows(() => messageRows(api), [MSG_NEW, MSG_OLD], 'messages back to newest');
  });
});
