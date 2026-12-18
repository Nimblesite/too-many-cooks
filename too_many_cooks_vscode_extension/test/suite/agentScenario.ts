// Shared E2E scenario helpers: register agents and drive locks, plans and
// messages through the live VSIX → MCP path, failing loudly on any tool error.

import {
  acquireLockToolCall,
  assertEqual,
  assertOk,
  callToolString,
  ensureServerReady,
  extractKeyFromResult,
  getTestAPI,
  resetAndDrainAgents,
  safeDisconnect,
  sendMessageToolCall,
  uniqueName,
  updatePlanToolCall,
  waitForAgentInTree,
  waitForCondition,
  waitForMessageInTree,
} from './testHelpers';
import type { TestAPI, TreeItemSnapshot } from '../../src/testApi';

/** A tool result is accepted when it carries neither an `error` nor a DB error `code`. */
export function accepted(raw: string): boolean {
  return !raw.includes('"error"') && !raw.includes('"code"');
}

export interface RegisteredAgent {
  readonly name: string;
  readonly key: string;
}

export async function register(label: string): Promise<RegisteredAgent> {
  const api = getTestAPI();
  const name = uniqueName(label);
  const raw = await callToolString(api, 'register', { name });
  assertOk(accepted(raw), `Register ${name} failed: ${raw}`);
  const key = extractKeyFromResult(raw);
  assertOk(key.length > 0, `Register ${name} returned empty key`);
  return { key, name };
}


/** Destructuring default that aborts the test if an agent is unexpectedly missing. */
export function missingAgent(label: string): RegisteredAgent {
  throw new Error(`Registered agent missing: ${label}`);
}

/** Register several agents and wait until every one appears in the tree. */
/** The agent registered at `index`, or a thrown "missing" error naming it. */
function nth(agents: readonly RegisteredAgent[], index: number, label: string): RegisteredAgent {
  return agents[index] ?? missingAgent(label);
}

/** Reset the server, then register exactly two agents ([DEDUP-DESLOP]). */
export async function freshPair(names: readonly [string, string]): Promise<{ readonly api: TestAPI; readonly agents: readonly [RegisteredAgent, RegisteredAgent] }> {
  const api: TestAPI = await resetAndDrainAgents();
  const registered: readonly RegisteredAgent[] = await registerAgents(names);
  const agents: readonly [RegisteredAgent, RegisteredAgent] = [nth(registered, 0, names[0]), nth(registered, 1, names[1])];
  return { agents, api };
}

/** Reset the server, then register exactly three agents ([DEDUP-DESLOP]). */
export async function freshTrio(names: readonly [string, string, string]): Promise<{ readonly api: TestAPI; readonly agents: readonly [RegisteredAgent, RegisteredAgent, RegisteredAgent] }> {
  const { api, agents: [first, second] } = await freshPair([names[0], names[1]]);
  const [third = missingAgent(names[2])] = await registerAgents([names[2]]);
  return { agents: [first, second, third], api };
}

export async function registerAgents(names: readonly string[]): Promise<readonly RegisteredAgent[]> {
  const agents: RegisteredAgent[] = [];
  for (const label of names) {
    agents.push(await register(label));
  }
  const api = getTestAPI();
  for (const agent of agents) {
    await waitForAgentInTree(api, agent.name);
  }
  return agents;
}

/** Wait until every content snippet appears as a message in the tree. */
export async function waitForMessagesInTree(contents: readonly string[]): Promise<void> {
  const api = getTestAPI();
  for (const content of contents) {
    await waitForMessageInTree(api, content);
  }
}
export async function acquireLock(agent: RegisteredAgent, filePath: string): Promise<void> {
  const api = getTestAPI();
  const raw = await acquireLockToolCall(api, filePath, agent.name, agent.key, `edit-${filePath}`);
  assertOk(accepted(raw), `Acquire ${filePath} by ${agent.name} failed: ${raw}`);
}

/** Renew a lock the agent holds, pushing its expiry out by the full timeout. */
export async function renewLock(agent: RegisteredAgent, filePath: string): Promise<void> {
  const raw = await callToolString(getTestAPI(), 'lock', { action: 'renew', agent_key: agent.key, agent_name: agent.name, file_path: filePath });
  assertOk(accepted(raw), `Renew ${filePath} by ${agent.name} failed: ${raw}`);
}

export async function sendMessage(
  from: RegisteredAgent,
  toAgentName: string,
  content: string,
): Promise<void> {
  const api = getTestAPI();
  const raw = await sendMessageToolCall(api, from.name, from.key, toAgentName, content);
  assertOk(accepted(raw), `Send "${content}" from ${from.name} to ${toAgentName} failed: ${raw}`);
}

export async function updatePlan(
  agent: RegisteredAgent,
  goal: string,
  currentTask: string,
): Promise<void> {
  const api = getTestAPI();
  const raw = await updatePlanToolCall(api, agent.name, agent.key, goal, currentTask);
  assertOk(accepted(raw), `Plan for ${agent.name} failed: ${raw}`);
}

/** Clock barrier: resolve once the wall clock has moved past `after` (ms). */
export async function passMillisecond(after: number = Date.now()): Promise<number> {
  await waitForCondition(() => Date.now() > after, `wall clock to pass ${String(after)}`);
  return after;
}

/** Send a message stamped strictly later than every earlier one. */
export async function sendMessageLater(from: RegisteredAgent, toAgentName: string, content: string): Promise<void> {
  await passMillisecond();
  await sendMessage(from, toAgentName, content);
}

/** Suite hooks: connect to the live test server before, disconnect after. */
export function useLiveServerSuite(): void {
  suiteSetup(async () => {
    const api = await ensureServerReady();
    await api.refreshStatus();
  });
  suiteTeardown(async () => { await safeDisconnect(); });
}

/** Agent rows in Agents-tree order (labels only). */
export function agentRows(api: TestAPI): readonly string[] {
  return api.getAgentsTreeSnapshot().map((row: TreeItemSnapshot) => row.label);
}

/** Lock rows in File-Locks-tree order (file paths, across categories). */
export function lockRows(api: TestAPI): readonly string[] {
  return api.getLocksTreeSnapshot().flatMap((category: TreeItemSnapshot) => (category.children ?? []).map((row: TreeItemSnapshot) => row.label));
}

/** Wait until `rows()` is exactly `expected`, top to bottom, then assert it. */
export async function expectRows(rows: () => readonly string[], expected: readonly string[], label: string): Promise<void> {
  const want = JSON.stringify(expected);
  await waitForCondition(() => JSON.stringify(rows()) === want, `${label}: ${want} (got ${JSON.stringify(rows())})`);
  assertEqual(JSON.stringify(rows()), want, label);
}
