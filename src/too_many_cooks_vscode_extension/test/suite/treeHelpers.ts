// Tree snapshot, assertion and test-construction helpers.

import * as vscode from 'vscode';
import type { TestAPI, TreeItemSnapshot } from '../../src/testApi';
import type { FileLock } from '../../src/state/types';
import { AgentTreeItem } from '../../src/ui/tree/agentTreeItem';
import { LockTreeItem } from '../../src/ui/tree/lockTreeItem';
import { makeFileLock } from '../pure/testSupport';
import { MessagesTreeProvider } from '../../src/ui/tree/messagesTreeProvider';
import type { TreeSorts } from '../../src/ui/tree/treeSort';
import {
  acquireLockToolCall,
  assertEqual,
  assertOk,
  callToolString,
  ensureServerReady,
  extractKeyFromResult,
  getTestAPI,
  reconnectFresh,
  registerAgent,
  resetServerState,
  safeDisconnect,
  sendMessageToolCall,
  updatePlanToolCall,
  waitForAgentInTree,
  waitForCondition,
  waitForMessageInTree,
} from './testCore';
import { installDialogMocks, restoreDialogMocks } from './dialogMocks';

// ============================================================================
// TreeItemSnapshot helpers
// ============================================================================

/** Narrow a found tree item to non-null, throwing when missing. */
export function requireTreeItem(
  item: TreeItemSnapshot | null | undefined,
  label: string,
): TreeItemSnapshot {
  if (typeof item === 'undefined' || item === null) {
    throw new Error(`Tree item not found: ${label}`);
  }
  return item;
}

export function getLabel(item: TreeItemSnapshot): string {
  return item.label ?? '';
}

const MESSAGE_ITEM_REQUIRED = 'msgItem must exist';

/** Find the tree row for a message content snippet, throwing when missing. */
export function requireMessageItem(api: TestAPI, content: string, missingMessage: string): TreeItemSnapshot {
  const item = api.findMessageInTree(content);
  assertOk(item, missingMessage);
  return requireTreeItem(item, MESSAGE_ITEM_REQUIRED);
}

/** Find the tree row for a message content snippet and return its label. */
export function requireMessageLabel(api: TestAPI, content: string, missingMessage: string): string {
  return getLabel(requireMessageItem(api, content, missingMessage));
}

/**
 * Assert a message row's label carries every fragment and its description the
 * given preview text, returning the row.
 * [TEST-MESSAGE-ROW] The messages tree contract every suite checks.
 */
export function assertMessageRow(
  api: TestAPI,
  snippet: string,
  labelFragments: readonly string[],
  descriptionFragment: string,
): TreeItemSnapshot {
  const item = requireMessageItem(api, snippet, `${snippet} MUST appear in tree`);
  const label = getLabel(item);
  for (const fragment of labelFragments) {
    assertOk(label.includes(fragment), `Label MUST contain "${fragment}", got: ${label}`);
  }
  const description = getDescription(item);
  assertOk(
    description.includes(descriptionFragment),
    `Description MUST contain "${descriptionFragment}", got: ${description}`,
  );
  return item;
}

/** Assert the agent row's plan child carries the goal label and task text. */
export function assertPlanChild(api: TestAPI, agentName: string, goalLabel: string, task: string): TreeItemSnapshot {
  const agentItem = api.findAgentInTree(agentName);
  assertOk(agentItem, `${agentName} MUST be in tree`);
  const row = requireTreeItem(agentItem, 'agentItem must exist');
  assertOk(getChildren(row), 'Agent should have children');

  const planChild = findChildByLabel(row, goalLabel);
  assertOk(planChild, `Plan goal "${goalLabel}" MUST appear in agent children`);

  const planRow = requireTreeItem(planChild, 'planChild must exist');
  const planDesc = getDescription(planRow);
  assertOk(planDesc.includes(task), `Plan description should contain task, got: ${planDesc}`);
  return planRow;
}

/** Send a broadcast message from an agent and wait for it in the messages tree. */
export async function sendBroadcastAndWait(
  api: TestAPI,
  agentName: string,
  agentKey: string,
  content: string,
  snippet: string,
): Promise<void> {
  await sendMessageToolCall(api, agentName, agentKey, '*', content);
  await waitForMessageInTree(api, snippet);
}

/** Assert a tree lookup found the item (present) or returned null (absent). */
export function assertTreePresence(
  found: TreeItemSnapshot | null,
  present: boolean,
  label: string,
): void {
  if (present) {
    assertOk(found, `${label} MUST be in tree`);
    return;
  }
  assertEqual(found, null, `${label} MUST NOT be in tree`);
}

/** Assert every item is found by `find` (present) or not found (absent). */
function assertRowsInTree<T>(
  items: readonly T[],
  find: (item: T) => TreeItemSnapshot | null,
  label: (item: T) => string,
  present: boolean,
): void {
  for (const item of items) {
    assertTreePresence(find(item), present, label(item));
  }
}

/** Assert every named agent is present in (or absent from) the agents tree. */
export function assertAgentsInTree(api: TestAPI, names: readonly string[], present: boolean): void {
  assertRowsInTree(names, (name: string): TreeItemSnapshot | null => api.findAgentInTree(name), (name: string): string => name, present);
}

/** Assert every file path is present in (or absent from) the locks tree. */
export function assertLocksInTree(api: TestAPI, filePaths: readonly string[], present: boolean): void {
  assertRowsInTree(filePaths, (filePath: string): TreeItemSnapshot | null => api.findLockInTree(filePath), (filePath: string): string => filePath, present);
}

/** Assert every content snippet is present in (or absent from) the messages tree. */
export function assertMessagesInTree(api: TestAPI, contents: readonly string[], present: boolean): void {
  assertRowsInTree(contents, (content: string): TreeItemSnapshot | null => api.findMessageInTree(content), (content: string): string => content, present);
}

/** Find the agent's tree row and assert its children carry the given text. */
export function requireAgentChild(api: TestAPI, agentName: string, text: string): TreeItemSnapshot {
  const item = api.findAgentInTree(agentName);
  assertOk(item, `${agentName} MUST be in tree`);
  const row = requireTreeItem(item, 'agentItem must exist');
  assertOk(hasChildWithLabel(row, text), `${agentName} children MUST include ${text}`);
  return row;
}

/** Wait until the agent's tree row has a child whose label contains `text`. */
export async function waitForAgentChild(
  api: TestAPI,
  agentName: string,
  text: string,
  message: string,
): Promise<void> {
  await waitForCondition(() => {
    const item = api.findAgentInTree(agentName);
    return typeof item === 'undefined' || item === null ? false : hasChildWithLabel(item, text);
  }, message);
}

/**
 * Run one async wait per item, sequentially.
 * [TEST-WAIT-EACH] Single implementation of the "wait for every row" loops.
 */
export async function waitForEach<T>(items: readonly T[], wait: (item: T) => Promise<void>): Promise<void> {
  for (const item of items) {
    await wait(item);
  }
}

export function getDescription(item: TreeItemSnapshot): string {
  return item.description ?? '';
}

export function getChildren(item: TreeItemSnapshot): readonly TreeItemSnapshot[] | undefined {
  return item.children;
}

export function hasChildWithLabel(item: TreeItemSnapshot, text: string): boolean {
  return item.children?.some(c => c.label.includes(text)) ?? false;
}

export function findChildByLabel(item: TreeItemSnapshot, text: string): TreeItemSnapshot | undefined {
  return item.children?.find(c => c.label.includes(text));
}

export function countChildrenMatching(
  item: TreeItemSnapshot,
  predicate: (child: TreeItemSnapshot) => boolean,
): number {
  return item.children?.filter(predicate).length ?? 0;
}

// ============================================================================
// Misc helpers
// ============================================================================

export async function openTooManyCooksPanel(): Promise<void> {
  await vscode.commands.executeCommand('workbench.view.extension.tooManyCooks');
}


/** Dump the agents, locks, and messages trees under a shared label suffix. */
export function dumpAllTrees(api: TestAPI, label: string): void {
  dumpTree(`AGENTS-${label}`, api.getAgentsTreeSnapshot());
  dumpTree(`LOCKS-${label}`, api.getLocksTreeSnapshot());
  dumpTree(`MESSAGES-${label}`, api.getMessagesTreeSnapshot());
}

export function dumpTree(name: string, items: readonly TreeItemSnapshot[]): void {
  console.log(`\n=== ${name} TREE ===`);
  function dump(list: readonly TreeItemSnapshot[], indent: number): void {
    for (const item of list) {
      const prefix = '  '.repeat(indent);
      const desc = item.description ? ` [${item.description}]` : '';
      console.log(`${prefix}- ${item.label}${desc}`);
      if (item.children) { dump(item.children, indent + 1); }
    }
  }
  dump(items, 0);
  console.log('=== END ===\n');
}

// ============================================================================
// Messages tree leaf access (bridge for the black-box messagesTreeLeaf suite)
// ============================================================================


/** Default sort for every view: nothing persisted. */
const DEFAULT_SORTS: TreeSorts = { get: (): null => { return null; }, set: async (): Promise<void> => { await Promise.resolve(); } };

/** Root count plus first-item child count for the messages tree. */
export function messagesTreeLeafStats(api: TestAPI): readonly [number, number] {
  const provider: MessagesTreeProvider = new MessagesTreeProvider(api.getStoreManager(), DEFAULT_SORTS);
  const root = provider.getChildren();
  const first = root[0];
  const rootCount: number = root.length;
  const firstChildCount: number = typeof first === 'undefined'
    ? -1
    : provider.getChildren(first).length;
  provider.dispose();
  return [rootCount, firstChildCount];
}

// ============================================================================
// Shared test-construction helpers
// ============================================================================

const UNIQUE_NAME_RANDOM_BOUND = 100000;

const AGENT_KEY_MISSING = 'Agent key unavailable - suite setup did not register an agent';

/** Obtains a connected TestAPI during suite setup. */
export type SuiteConnector = () => Promise<TestAPI>;

/** Suite-scoped agent identity with a key captured during suite setup. */
export interface AgentSuite {
  readonly agentName: string;
  readonly requireKey: () => string;
}

/**
 * Register a suite-scoped agent and disconnect it on suite teardown.
 * [TEST-SUITE-SESSION] Single implementation of the setup/teardown block that
 * agent-backed suites used to copy-paste.
 */
export function startAgentSuite(prefix: string, connect: SuiteConnector): AgentSuite {
  const agentName = uniqueName(prefix);
  let captured: string | undefined;
  suiteSetup(async () => {
    captured = await registerAgent(await connect(), agentName);
  });
  suiteTeardown(async () => { await safeDisconnect(); });
  return {
    agentName,
    requireKey: (): string => {
      if (!captured) { throw new Error(AGENT_KEY_MISSING); }
      return captured;
    },
  };
}

/** Reconnect from scratch and wipe server state. */
export async function reconnectFreshAndReset(): Promise<TestAPI> {
  const api = await reconnectFresh();
  await resetServerState();
  return api;
}

const SEEDED_MIN_AGENTS = 2;
const SEEDED_MIN_LOCKS = 2;
const SEEDED_MIN_PLANS = 1;
const SEEDED_MIN_MESSAGES = 4;
const AGENTS_DRAINED = 'agents to drain after reset';
const NO_AGENTS = 0;

/** Assert the store holds the full seeded agent/lock/plan/message graph. */
export function assertSeededStore(api: TestAPI): void {
  const agents = api.getAgentCount();
  const locks = api.getLockCount();
  const plans = api.getPlans().length;
  const messages = api.getMessages().length;
  assertOk(agents >= SEEDED_MIN_AGENTS, `At least ${SEEDED_MIN_AGENTS} agents, got ${agents}`);
  assertOk(locks >= SEEDED_MIN_LOCKS, `At least ${SEEDED_MIN_LOCKS} locks, got ${locks}`);
  assertOk(plans >= SEEDED_MIN_PLANS, `At least ${SEEDED_MIN_PLANS} plan, got ${plans}`);
  assertOk(messages >= SEEDED_MIN_MESSAGES, `At least ${SEEDED_MIN_MESSAGES} messages, got ${messages}`);
}

/** Reset server state and wait until the store reports no agents. */
export async function resetAndDrainAgents(): Promise<TestAPI> {
  const api = getTestAPI();
  await resetServerState();
  await api.refreshStatus();
  await waitForCondition(() => api.getAgentCount() === NO_AGENTS, AGENTS_DRAINED);
  return api;
}

/** Build a run-unique name from a prefix plus timestamp/random suffix. */
export function uniqueName(prefix: string): string {
  return `${prefix}-${String(Date.now())}-${String(Math.floor(Math.random() * UNIQUE_NAME_RANDOM_BOUND))}`;
}

/** Duck-typed tree item carrying only an agentName, as used by VSIX commands. */
export function makeAgentItem(agentName: string): unknown {
  return { agentName };
}

const LOCK_TTL_MS = 60000;
const TEST_LOCK_REASON = 'test';

/** File lock fixture with a live expiry window. */
export function makeLiveLock(filePath: string, agentName: string): FileLock {
  return makeFileLock({
    filePath,
    agentName,
    acquiredAt: Date.now(),
    expiresAt: Date.now() + LOCK_TTL_MS,
    reason: TEST_LOCK_REASON,
  });
}

/** Lock tree item backed by a real lock, for command-handler tests. */
export function makeLockTreeItem(filePath: string, agentName: string): LockTreeItem {
  return new LockTreeItem({
    collapsibleState: vscode.TreeItemCollapsibleState.None,
    isCategory: false,
    label: filePath,
    lock: makeLiveLock(filePath, agentName),
  });
}

/** Agent row tree item, as the agents tree renders one agent. */
export function makeAgentTreeItem(agentName: string): AgentTreeItem {
  return new AgentTreeItem({
    agentName,
    collapsibleState: vscode.TreeItemCollapsibleState.Collapsed,
    itemType: 'agent',
    label: agentName,
  });
}

/** Agent child row that points at a lock file. */
export function makeAgentLockItem(filePath: string, agentName: string): AgentTreeItem {
  return new AgentTreeItem({
    agentName,
    collapsibleState: vscode.TreeItemCollapsibleState.None,
    filePath,
    itemType: 'lock',
    label: filePath,
  });
}

const PLAN_CHILD_PREFIX = 'Goal:';

/**
 * Re-create an agent when the server lost it (e.g. WAL not checkpointed) and
 * return a key that is valid against the current server state.
 * [TEST-RECONNECT-RESTORE] Reused by every suite that rehydrates server state.
 */
export async function ensureAgentRegistered(
  api: TestAPI,
  name: string,
  currentKey: string,
): Promise<string> {
  if (api.findAgentInTree(name)) { return currentKey; }
  return extractKeyFromResult(await callToolString(api, 'register', { name }));
}

/** Re-acquire a lock when the server lost it. */
export async function ensureLockHeld(
  api: TestAPI,
  filePath: string,
  agentName: string,
  agentKey: string,
  reason: string,
): Promise<void> {
  if (api.findLockInTree(filePath)) { return; }
  await acquireLockToolCall(api, filePath, agentName, agentKey, reason);
}

/** Re-send a message when the server lost it. */
export async function ensureMessageSent(
  api: TestAPI,
  fromAgent: string,
  agentKey: string,
  toAgent: string,
  snippet: string,
  content: string,
): Promise<void> {
  if (api.findMessageInTree(snippet)) { return; }
  await sendMessageToolCall(api, fromAgent, agentKey, toAgent, content);
}

/** Re-apply a plan when the server lost it. */
export async function ensurePlanUpdated(
  api: TestAPI,
  agentName: string,
  agentKey: string,
  goal: string,
  currentTask: string,
): Promise<void> {
  const item = api.findAgentInTree(agentName);
  if (item && hasChildWithLabel(item, PLAN_CHILD_PREFIX)) { return; }
  await updatePlanToolCall(api, agentName, agentKey, goal, currentTask);
}

/** Register an agent and wait for it to appear in the agents tree. */
export async function registerAgentAndWait(api: TestAPI, name: string): Promise<string> {
  const key = await registerAgent(api, name);
  await waitForAgentInTree(api, name);
  return key;
}

/** Suite setup for dialog-mocked command suites. */
export async function setupDialogMockedSuite(): Promise<void> {
  await ensureServerReady();
  installDialogMocks();
}

/** Suite teardown for dialog-mocked command suites. */
export async function teardownDialogMockedSuite(): Promise<void> {
  restoreDialogMocks();
  await safeDisconnect();
}

/** Send a message via the MCP tool and return the raw result text. */
