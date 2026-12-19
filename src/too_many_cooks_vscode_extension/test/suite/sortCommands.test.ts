// [VSIX-SORT] #36 E2E: each view's "Sort…" command re-orders its tree, the
// choice survives live push events, invalid keys change nothing, and the
// default order comes back when re-selected.

import * as vscode from 'vscode';
import {
  acquireLock,
  agentRows,
  expectRows,
  freshPair,
  lockRows,
  passMillisecond,
  sendMessage,
  useLiveServerSuite,
} from './agentScenario';
import { runAndAcceptFirst } from './quickPick';
import { callToolString } from './testCore';
import type { TestAPI, TreeItemSnapshot } from '../../src/testApi';

const SORT_AGENTS = 'tooManyCooks.sortAgents';
const SORT_MESSAGES = 'tooManyCooks.sortMessages';
const SORT_LOCKS = 'tooManyCooks.sortLocks';
const PICK_TIMEOUT_MS = 10000;
const LOCK_Z = '/sortcmd/z-first.ts';
const LOCK_A = '/sortcmd/a-second.ts';
const MSG_OLD = 'sortcmd-old';
const MSG_NEW = 'sortcmd-new';

function messageRows(api: TestAPI): readonly string[] {
  return api.getMessagesTreeSnapshot().flatMap((row: TreeItemSnapshot) => [MSG_OLD, MSG_NEW].filter((marker: string) => (row.description ?? '').includes(marker)));
}

/** Apply sort `key` via `command`, then wait for `rows` to show `expected`. */
async function sortAndExpect(
  command: string,
  key: string,
  check: { readonly expected: readonly string[]; readonly label: string; readonly rows: () => readonly string[] },
): Promise<void> {
  await vscode.commands.executeCommand(command, key);
  await expectRows(check.rows, check.expected, check.label);
}

suite('Sort commands — user-selectable order per view', () => {
  useLiveServerSuite();

  suiteTeardown(async () => {
    await vscode.commands.executeCommand(SORT_AGENTS, 'lastActive');
    await vscode.commands.executeCommand(SORT_MESSAGES, 'newest');
    await vscode.commands.executeCommand(SORT_LOCKS, 'expiry');
  });

  test('agents, messages and locks re-sort on command and keep the order through pushes', async () => {
    const { api, agents: [zed, amy] } = await freshPair(['sortcmd-zed', 'sortcmd-amy']);
    const byName = [amy.name, zed.name].sort((left, right) => left.localeCompare(right));

    // Default: last active first (amy registered last).
    await expectRows(() => agentRows(api), [amy.name, zed.name], 'default agents order');

    // Name order, then an action by zed (a push event) must NOT reset it.
    await sortAndExpect(SORT_AGENTS, 'name', { expected: byName, label: 'agents by name', rows: () => agentRows(api) });
    await passMillisecond();
    await acquireLock(zed, LOCK_Z);
    await expectRows(() => lockRows(api), [LOCK_Z], 'first lock visible');
    await expectRows(() => agentRows(api), byName, 'name order survives a push');

    // Lock count: zed holds one, amy none.
    await sortAndExpect(SORT_AGENTS, 'locks', { expected: [zed.name, amy.name], label: 'agents by lock count', rows: () => agentRows(api) });

    // Unknown key: nothing changes.
    await sortAndExpect(SORT_AGENTS, 'no-such-sort', { expected: [zed.name, amy.name], label: 'unknown key ignored', rows: () => agentRows(api) });

    // Locks: default expiry puts z first; path order flips them; holder groups by agent name.
    await passMillisecond();
    await acquireLock(amy, LOCK_A);
    await expectRows(() => lockRows(api), [LOCK_Z, LOCK_A], 'locks by expiry (default)');
    await sortAndExpect(SORT_LOCKS, 'path', { expected: [LOCK_A, LOCK_Z], label: 'locks by path', rows: () => lockRows(api) });
    function orderByName(forAmy: string, forZed: string): readonly string[] {
      return amy.name.localeCompare(zed.name) < 0 ? [forAmy, forZed] : [forZed, forAmy];
    }
    await sortAndExpect(SORT_LOCKS, 'holder', { expected: orderByName(LOCK_A, LOCK_Z), label: 'locks by holder', rows: () => lockRows(api) });

    // Messages: newest first by default, oldest first on request.
    await sendMessage(zed, amy.name, MSG_OLD);
    await passMillisecond();
    await sendMessage(amy, zed.name, MSG_NEW);
    await expectRows(() => messageRows(api), [MSG_NEW, MSG_OLD], 'messages newest first (default)');
    await sortAndExpect(SORT_MESSAGES, 'oldest', { expected: [MSG_OLD, MSG_NEW], label: 'messages oldest first', rows: () => messageRows(api) });
    await sortAndExpect(SORT_MESSAGES, 'sender', { expected: orderByName(MSG_NEW, MSG_OLD), label: 'messages by sender', rows: () => messageRows(api) });

    // Recipient: MSG_OLD went to amy, MSG_NEW to zed.
    await sortAndExpect(SORT_MESSAGES, 'recipient', { expected: orderByName(MSG_OLD, MSG_NEW), label: 'messages by recipient', rows: () => messageRows(api) });
    // Unread first: both are unread, so the newest-first tie-break decides.
    await sortAndExpect(SORT_MESSAGES, 'unread', { expected: [MSG_NEW, MSG_OLD], label: 'unread first, ties newest first', rows: () => messageRows(api) });
    // Message count: each agent sent one and received one, so the name tie-break decides.
    await sortAndExpect(SORT_AGENTS, 'messages', { expected: byName, label: 'equal message counts fall back to name', rows: () => agentRows(api) });

    // Back to the defaults — agents via the real quick pick: Enter on its first row (Last active).
    await sortAndExpect(SORT_AGENTS, 'name', { expected: byName, label: 'agents by name again', rows: () => agentRows(api) });
    await runAndAcceptFirst(SORT_AGENTS, PICK_TIMEOUT_MS);
    await expectRows(() => agentRows(api), [amy.name, zed.name], 'quick pick restores last active');
    await sortAndExpect(SORT_MESSAGES, 'newest', { expected: [MSG_NEW, MSG_OLD], label: 'messages back to newest', rows: () => messageRows(api) });

    // Zed reads its inbox (MSG_NEW): the older but still unread MSG_OLD now sorts first.
    await callToolString(api, 'message', { action: 'get', agent_key: zed.key, agent_name: zed.name });
    await api.refreshStatus();
    await sortAndExpect(SORT_MESSAGES, 'unread', { expected: [MSG_OLD, MSG_NEW], label: 'unread first beats newest first', rows: () => messageRows(api) });
    await sortAndExpect(SORT_MESSAGES, 'newest', { expected: [MSG_NEW, MSG_OLD], label: 'newest ignores read state', rows: () => messageRows(api) });
  });
});
