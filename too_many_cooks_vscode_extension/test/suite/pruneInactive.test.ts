// [VSIX-PRUNE] / [ADMIN-PRUNE] E2E: the Prune Inactive command, driven only via
// vscode.commands.executeCommand, removes idle agents (FK cascade takes their
// locks, plans and messages) plus every message older than the cutoff, and
// leaves recent activity untouched. Cancel, nothing-to-prune and quick-pick
// paths must change nothing.

import * as vscode from 'vscode';
import {
  type RegisteredAgent,
  acquireLock,
  missingAgent,
  passMillisecond,
  registerAgents,
  sendMessage,
  updatePlan,
  waitForMessagesInTree,
} from './agentScenario';
import {
  assertAgentsInTree,
  assertEqual,
  assertLocksInTree,
  assertMessagesInTree,
  assertOk,
  assertShownInformationMessage,
  assertShownWarningMessage,
  clearShownDialogMessages,
  dumpAllTrees,
  ensureServerReady,
  findChildByLabel,
  getShownWarningMessages,
  installDialogMocks,
  mockQuickPick,
  mockWarningMessage,
  requireTreeItem,
  resetAndDrainAgents,
  restoreDialogMocks,
  safeDisconnect,
  waitForAgentGone,
  waitForCondition,
  waitForLockInTree,
} from './testHelpers';
import type { TestAPI } from '../../src/testApi';

const PRUNE_COMMAND = 'tooManyCooks.pruneInactive';
const PRUNE_CONFIRM = 'Prune';
const STALE_LOCK = '/prune/stale1.ts';
const LIVE_LOCK = '/prune/live2.ts';
const NEW_MESSAGE = 'prune-new-live-chatter';
const LIVE_GOAL = 'live goal after cutoff';

/** Messages created before the cutoff; all must be pruned. */
const OLD_MESSAGES: readonly string[] = [
  'prune-stale-to-live',
  'prune-live-to-stale',
  'prune-old-live-chatter',
  'prune-old-broadcast',
];
const EXPECTED_COUNTS = '2 agent(s), 4 message(s)';
const ONE_HOUR_EMPTY = '1 hour — 0 agent(s), 0 message(s)';

interface Scenario {
  readonly stale1: RegisteredAgent;
  readonly stale2: RegisteredAgent;
  readonly live: RegisteredAgent;
  readonly live2: RegisteredAgent;
  readonly before: number;
}

/** Old activity, then a clock barrier, then recent activity by the live agents. */
async function seedScenario(api: TestAPI): Promise<Scenario> {
  const [stale1 = missingAgent('stale1'), stale2 = missingAgent('stale2'),
    live = missingAgent('live'), live2 = missingAgent('live2')] =
    await registerAgents(['prune-stale1', 'prune-stale2', 'prune-live', 'prune-live2']);
  await acquireLock(stale1, STALE_LOCK);
  await updatePlan(stale1, 'stale goal', 'stale task');
  await sendMessage(stale1, live.name, 'prune-stale-to-live');
  await sendMessage(live, stale2.name, 'prune-live-to-stale');
  await sendMessage(live, live2.name, 'prune-old-live-chatter');
  await sendMessage(live, '*', 'prune-old-broadcast');
  await waitForMessagesInTree(OLD_MESSAGES);
  const cutoff = await passMillisecond();
  await updatePlan(live, LIVE_GOAL, 'live task');
  await updatePlan(live2, 'live2 goal', 'live2 task');
  await acquireLock(live2, LIVE_LOCK);
  await sendMessage(live, live2.name, NEW_MESSAGE);
  await waitForMessagesInTree([NEW_MESSAGE]);
  await waitForLockInTree(api, LIVE_LOCK);
  return { before: cutoff + 1, live, live2, stale1, stale2 };
}

function lastActiveOf(api: TestAPI, name: string): number {
  return api.getAgents().find((agent) => agent.agentName === name)?.lastActive ?? Number.NaN;
}

function assertUntouched(api: TestAPI, label: string): void {
  assertEqual(api.getAgentCount(), 4, `${label}: 4 agents`);
  assertEqual(api.getMessageCount(), OLD_MESSAGES.length + 1, `${label}: 5 messages`);
  assertEqual(api.getLockCount(), 2, `${label}: 2 locks`);
  assertEqual(api.getPlans().length, 3, `${label}: 3 plans`);
}

suite('Prune Inactive — command E2E', () => {
  suiteSetup(async () => {
    const api = await ensureServerReady();
    await api.refreshStatus();
    installDialogMocks();
  });

  suiteTeardown(async () => {
    restoreDialogMocks();
    await safeDisconnect();
  });

  test('prunes idle agents with their data and old messages, keeps recent activity, and every no-op path changes nothing', async () => {
    const api = await resetAndDrainAgents();
    clearShownDialogMessages();
    const { before, live, live2, stale1, stale2 } = await seedScenario(api);

    // BEFORE: store reflects the timeline on both sides of the cutoff.
    assertOk(lastActiveOf(api, stale1.name) < before, 'stale1 idle before cutoff');
    assertOk(lastActiveOf(api, stale2.name) < before, 'stale2 idle before cutoff');
    assertOk(lastActiveOf(api, live.name) >= before, 'live active after cutoff');
    assertOk(lastActiveOf(api, live2.name) >= before, 'live2 active after cutoff');
    assertUntouched(api, 'before');
    assertLocksInTree(api, [STALE_LOCK, LIVE_LOCK], true);

    // CANCEL at the modal: counts shown, nothing removed.
    mockWarningMessage(undefined);
    await vscode.commands.executeCommand(PRUNE_COMMAND, before);
    assertShownWarningMessage(EXPECTED_COUNTS);
    await api.refreshStatus();
    assertUntouched(api, 'after cancel');

    // CONFIRM: idle agents cascade away, old messages go, recent rows stay.
    mockWarningMessage(PRUNE_CONFIRM);
    await vscode.commands.executeCommand(PRUNE_COMMAND, before);
    await waitForAgentGone(api, stale1.name);
    await waitForAgentGone(api, stale2.name);
    await waitForCondition(() => api.getMessageCount() === 1, 'old messages to drain');
    dumpAllTrees(api, 'after-prune');
    assertShownInformationMessage(`Pruned ${EXPECTED_COUNTS}`);
    assertAgentsInTree(api, [stale1.name, stale2.name], false);
    assertAgentsInTree(api, [live.name, live2.name], true);
    assertEqual(api.getAgentCount(), 2, 'after: 2 live agents');
    assertLocksInTree(api, [STALE_LOCK], false);
    assertLocksInTree(api, [LIVE_LOCK], true);
    assertEqual(api.getLockCount(), 1, 'after: only live2 lock');
    assertEqual(api.getPlans().length, 2, 'after: live plans only');
    assertOk(!api.getPlans().some((plan) => plan.agentName === stale1.name), 'stale1 plan gone');
    assertMessagesInTree(api, OLD_MESSAGES, false);
    assertMessagesInTree(api, [NEW_MESSAGE], true);
    const liveRow = requireTreeItem(api.findAgentInTree(live.name), 'live row');
    const liveMessages = requireTreeItem(findChildByLabel(liveRow, 'Messages') ?? null, 'live Messages node');
    assertEqual(liveMessages.children?.length, 1, 'live Messages node lists only the surviving message');
    assertOk(liveMessages.children?.[0]?.description?.includes(NEW_MESSAGE) === true, 'surviving message row');

    // NOTHING TO PRUNE: same cutoff again skips the modal and the server.
    clearShownDialogMessages();
    await vscode.commands.executeCommand(PRUNE_COMMAND, before);
    assertShownInformationMessage('Nothing to prune');
    assertEqual(getShownWarningMessages().length, 0, 'no confirm when nothing to prune');

    // QUICK PICK cancel: no confirm, no change.
    mockQuickPick(undefined);
    await vscode.commands.executeCommand(PRUNE_COMMAND);
    assertEqual(getShownWarningMessages().length, 0, 'quick pick cancel shows no confirm');

    // QUICK PICK "1 hour": everything is recent, so the counted label is empty and nothing is pruned.
    clearShownDialogMessages();
    mockQuickPick(ONE_HOUR_EMPTY);
    await vscode.commands.executeCommand(PRUNE_COMMAND);
    assertShownInformationMessage('Nothing to prune');
    assertEqual(getShownWarningMessages().length, 0, '1 hour window prunes nothing');
    assertEqual(api.getAgentCount(), 2, 'quick pick leaves both live agents');
    assertEqual(api.getMessageCount(), 1, 'quick pick leaves the recent message');

    // Broadcast sentinel survived: broadcasting still works after the prune.
    await sendMessage(live2, '*', 'prune-post-broadcast');
    await waitForMessagesInTree(['prune-post-broadcast']);
    assertEqual(api.getMessageCount(), 2, 'post-prune broadcast lands');
  });
});
