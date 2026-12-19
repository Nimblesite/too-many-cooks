// [VSIX-PRUNE] / [ADMIN-PRUNE] / [VSIX-VIEWS] E2E: the Prune Inactive command, driven only via
// vscode.commands.executeCommand, removes idle agents (FK cascade takes their
// locks, plans and messages) plus every message older than the cutoff, and
// leaves recent activity untouched. An idle agent that a newer message refers
// to is kept with that message. Cancel, nothing-to-prune and quick-pick paths
// must change nothing. [ADMIN-PRUNE-CONNECTED] #126: an agent bound to an open
// MCP session is never pruned, however quiet; the tree marks it connected.

import * as vscode from 'vscode';
import { CONNECTED_AGENT_ICON, DISCONNECTED_AGENT_ICON } from '../../src/ui/tree/agentsTreeProvider';
import { closeMcpSession } from '../../src/services/mcpProtocol';
import {
  type RegisteredAgent,
  acquireLock,
  missingAgent,
  passMillisecond,
  registerAgents,
  sendMessage,
  updatePlan,
  waitForMessagesInTree,
  useLiveServerSuite,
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
  MCP_ENDPOINT,
  TEST_BASE_URL,
  directToolCall,
  dumpAllTrees,
  findChildByLabel,
  getShownWarningMessages,
  initDirectMcpSession,
  installDialogMocks,
  mockQuickPick,
  mockWarningMessage,
  requireTreeItem,
  resetAndDrainAgents,
  restoreDialogMocks,
  waitForAgentGone,
  waitForAgentInTree,
  waitForCondition,
  waitForLockInTree,
} from './testHelpers';
import type { TestAPI } from '../../src/testApi';

const PRUNE_COMMAND = 'tooManyCooks.pruneInactive';
const PRUNE_CONFIRM = 'Prune';
const STALE_LOCK = '/prune/stale1.ts';
const LIVE_LOCK = '/prune/live2.ts';
const NEW_MESSAGE = 'prune-new-live-chatter';
/** Sent after the cutoff to an otherwise idle agent: both must survive. */
const NEW_TO_QUIET = 'prune-new-to-quiet';
const RECENT_MESSAGES: readonly string[] = [NEW_MESSAGE, NEW_TO_QUIET];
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
const ONE_AGENT_PRUNED = '1 agent(s), 0 message(s)';
const CONNECTED_LOCK = '/prune/connected.ts';
const LOCK_ACQUIRED = '"acquired":true';

interface Scenario {
  readonly stale1: RegisteredAgent;
  readonly stale2: RegisteredAgent;
  readonly live: RegisteredAgent;
  readonly live2: RegisteredAgent;
  readonly quiet: RegisteredAgent;
  readonly before: number;
}

/** Old activity, then a clock barrier, then recent activity by the live agents. */
async function seedScenario(api: TestAPI): Promise<Scenario> {
  const [stale1 = missingAgent('stale1'), stale2 = missingAgent('stale2'),
    live = missingAgent('live'), live2 = missingAgent('live2'), quiet = missingAgent('quiet')] =
    await registerAgents(['prune-stale1', 'prune-stale2', 'prune-live', 'prune-live2', 'prune-quiet']);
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
  await sendMessage(live, quiet.name, NEW_TO_QUIET);
  await waitForMessagesInTree(RECENT_MESSAGES);
  await waitForLockInTree(api, LIVE_LOCK);
  return { before: cutoff + 1, live, live2, quiet, stale1, stale2 };
}

function isConnected(api: TestAPI, name: string): boolean | undefined {
  return api.getAgentDetails().find((detail) => detail.agent.agentName === name)?.connected;
}

function assertConnection(api: TestAPI, name: string, connected: boolean, label: string): void {
  assertEqual(isConnected(api, name), connected, `${label}: ${name} connected=${String(connected)}`);
  assertEqual(api.findAgentInTree(name)?.icon, connected ? CONNECTED_AGENT_ICON : DISCONNECTED_AGENT_ICON, `${label}: ${name} icon`);
}

/** Prune at `before`, confirming, and wait for `name` to leave the tree. */
async function pruneConfirmed(api: TestAPI, before: number, name: string): Promise<void> {
  clearShownDialogMessages();
  mockWarningMessage(PRUNE_CONFIRM);
  await vscode.commands.executeCommand(PRUNE_COMMAND, before);
  await waitForAgentGone(api, name);
  assertShownInformationMessage(`Pruned ${ONE_AGENT_PRUNED}`);
}

function lastActiveOf(api: TestAPI, name: string): number {
  return api.getAgents().find((agent) => agent.agentName === name)?.lastActive ?? Number.NaN;
}

function assertUntouched(api: TestAPI, label: string): void {
  assertEqual(api.getAgentCount(), 5, `${label}: 5 agents`);
  assertEqual(api.getMessageCount(), OLD_MESSAGES.length + RECENT_MESSAGES.length, `${label}: 6 messages`);
  assertEqual(api.getLockCount(), 2, `${label}: 2 locks`);
  assertEqual(api.getPlans().length, 3, `${label}: 3 plans`);
}

suite('Prune Inactive — command E2E', () => {
  useLiveServerSuite();
  suiteSetup(() => { installDialogMocks(); });
  suiteTeardown(() => { restoreDialogMocks(); });

  test('prunes idle agents with their data and old messages, keeps recent activity, and every no-op path changes nothing', async () => {
    const api = await resetAndDrainAgents();
    clearShownDialogMessages();
    const { before, live, live2, quiet, stale1, stale2 } = await seedScenario(api);

    // BEFORE: store reflects the timeline on both sides of the cutoff.
    assertOk(lastActiveOf(api, stale1.name) < before, 'stale1 idle before cutoff');
    assertOk(lastActiveOf(api, stale2.name) < before, 'stale2 idle before cutoff');
    assertOk(lastActiveOf(api, quiet.name) < before, 'quiet idle before cutoff');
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
    await waitForCondition(() => api.getMessageCount() === RECENT_MESSAGES.length, 'old messages to drain');
    dumpAllTrees(api, 'after-prune');
    assertShownInformationMessage(`Pruned ${EXPECTED_COUNTS}`);
    assertAgentsInTree(api, [stale1.name, stale2.name], false);
    assertAgentsInTree(api, [live.name, live2.name, quiet.name], true);
    assertEqual(api.getAgentCount(), 3, 'after: 2 live agents + quiet (a newer message refers to it)');
    assertLocksInTree(api, [STALE_LOCK], false);
    assertLocksInTree(api, [LIVE_LOCK], true);
    assertEqual(api.getLockCount(), 1, 'after: only live2 lock');
    assertEqual(api.getPlans().length, 2, 'after: live plans only');
    assertOk(!api.getPlans().some((plan) => plan.agentName === stale1.name), 'stale1 plan gone');
    assertMessagesInTree(api, OLD_MESSAGES, false);
    assertMessagesInTree(api, RECENT_MESSAGES, true);
    const liveRow = requireTreeItem(api.findAgentInTree(live.name), 'live row');
    const liveMessages = requireTreeItem(findChildByLabel(liveRow, 'Messages') ?? null, 'live Messages node');
    assertEqual(liveMessages.children?.length, RECENT_MESSAGES.length, 'live Messages node lists only the surviving messages');
    for (const content of RECENT_MESSAGES) {
      assertOk(liveMessages.children?.some((row) => row.description?.includes(content) === true) === true, `surviving message row ${content}`);
    }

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
    assertEqual(api.getAgentCount(), 3, 'quick pick leaves the kept agents');
    assertEqual(api.getMessageCount(), RECENT_MESSAGES.length, 'quick pick leaves the recent messages');

    // Broadcast sentinel survived: broadcasting still works after the prune.
    await sendMessage(live2, '*', 'prune-post-broadcast');
    await waitForMessagesInTree(['prune-post-broadcast']);
    assertEqual(api.getMessageCount(), RECENT_MESSAGES.length + 1, 'post-prune broadcast lands');
  });

  test('a quiet agent with an open session is kept and shown connected; once its session closes it is pruned', async () => {
    const api = await resetAndDrainAgents();
    clearShownDialogMessages();
    const liveName = `prune-connected-${String(Date.now())}`;
    const liveSession = await initDirectMcpSession(TEST_BASE_URL, MCP_ENDPOINT, 'prune-connected-e2e');
    const registered = await directToolCall(TEST_BASE_URL, liveSession, 'register', { name: liveName });
    assertOk(registered.includes(liveName), `register on a kept session: ${registered}`);
    const locked = await directToolCall(TEST_BASE_URL, liveSession, 'lock', { action: 'acquire', file_path: CONNECTED_LOCK });
    assertOk(locked.includes(LOCK_ACQUIRED), `connected agent locks: ${locked}`);
    const [gone = missingAgent('gone')] = await registerAgents(['prune-disconnected']);
    await api.refreshStatus();
    await waitForAgentInTree(api, liveName);
    await waitForLockInTree(api, CONNECTED_LOCK);
    assertConnection(api, liveName, true, 'open session');
    assertConnection(api, gone.name, false, 'one-shot register session closed');

    // Both idle past the cutoff: the modal counts only the disconnected agent.
    const before = (await passMillisecond()) + 1;
    mockWarningMessage(undefined);
    await vscode.commands.executeCommand(PRUNE_COMMAND, before);
    assertShownWarningMessage(ONE_AGENT_PRUNED);
    await api.refreshStatus();
    assertEqual(api.getAgentCount(), 2, 'cancel removes nothing');

    // Confirm: the disconnected agent goes; the quiet, connected one keeps its identity and lock.
    await pruneConfirmed(api, before, gone.name);
    assertAgentsInTree(api, [liveName], true);
    assertLocksInTree(api, [CONNECTED_LOCK], true);
    assertConnection(api, liveName, true, 'after prune');
    const stillWorks = await directToolCall(TEST_BASE_URL, liveSession, 'plan', { action: 'update', current_task: 'still here', goal: 'kept' });
    assertOk(!stillWorks.includes('UNAUTHORIZED'), `kept agent still authenticates: ${stillWorks}`);

    // Its session closes: the pushed agent_deactivated ([CONN-LIFECYCLE]) alone flips it to
    // disconnected (no manual refresh), and the next prune removes it with its lock.
    await closeMcpSession(TEST_BASE_URL, MCP_ENDPOINT, liveSession);
    await waitForCondition(() => isConnected(api, liveName) === false, `${liveName} to show disconnected via push`);
    assertConnection(api, liveName, false, 'session closed');
    await pruneConfirmed(api, (await passMillisecond()) + 1, liveName);
    assertLocksInTree(api, [CONNECTED_LOCK], false);
    assertEqual(api.getAgentCount(), 0, 'nothing left');
  });
});
