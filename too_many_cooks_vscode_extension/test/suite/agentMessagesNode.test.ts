// [VSIX-AGENT-MESSAGES] E2E: each agent's "Messages" node in the Agents view
// expands to that agent's sent + received messages (broadcasts included, each
// message once), newest first, and updates live as new messages arrive.

import {
  type RegisteredAgent,
  missingAgent,
  registerAgents,
  sendMessageLater,
  waitForMessagesInTree,
} from './agentScenario';
import {
  assertEqual,
  assertOk,
  dumpAllTrees,
  ensureServerReady,
  findChildByLabel,
  requireTreeItem,
  resetAndDrainAgents,
  safeDisconnect,
  waitForCondition,
} from './testHelpers';
import type { TestAPI, TreeItemSnapshot } from '../../src/testApi';

const A_TO_B = 'node-a-to-b';
const B_TO_A = 'node-b-to-a';
const C_BROADCAST = 'node-c-broadcast';
const B_TO_C = 'node-b-to-c';
const A_TO_C_LATE = 'node-a-to-c-late';

function messagesNode(api: TestAPI, agent: RegisteredAgent): TreeItemSnapshot {
  const row = requireTreeItem(api.findAgentInTree(agent.name), `${agent.name} row`);
  return requireTreeItem(findChildByLabel(row, 'Messages') ?? null, `${agent.name} Messages node`);
}

function rowContents(node: TreeItemSnapshot): readonly string[] {
  return (node.children ?? []).map((child) => child.description ?? '');
}

function assertRows(node: TreeItemSnapshot, expected: readonly string[], label: string): void {
  assertEqual(JSON.stringify(rowContents(node)), JSON.stringify(expected), `${label}: rows newest first`);
}

suite('Agents view — Messages node expands', () => {
  suiteSetup(async () => {
    const api = await ensureServerReady();
    await api.refreshStatus();
  });

  suiteTeardown(async () => { await safeDisconnect(); });

  test('each agent Messages node lists exactly its own messages, newest first, and updates live', async () => {
    const api = await resetAndDrainAgents();
    const [a = missingAgent('a'), b = missingAgent('b'), c = missingAgent('c')] =
      await registerAgents(['node-a', 'node-b', 'node-c']);
    await sendMessageLater(a, b.name, A_TO_B);
    await sendMessageLater(b, a.name, B_TO_A);
    await sendMessageLater(c, '*', C_BROADCAST);
    await sendMessageLater(b, c.name, B_TO_C);
    await waitForMessagesInTree([A_TO_B, B_TO_A, C_BROADCAST, B_TO_C]);
    dumpAllTrees(api, 'agent-messages-node');

    // a: sent 1, received 1 direct + 1 broadcast; never sees b→c.
    const nodeA = messagesNode(api, a);
    assertOk(nodeA.description?.startsWith('1 sent, 2 received') === true, `a summary: ${nodeA.description ?? ''}`);
    assertRows(nodeA, [C_BROADCAST, B_TO_A, A_TO_B], 'a');
    const firstA = nodeA.children?.[0];
    assertOk(firstA?.label.startsWith(`${c.name} \u2192 all`) === true, `a broadcast row label: ${firstA?.label ?? ''}`);

    // b: sent 2, received 1 direct + 1 broadcast.
    const nodeB = messagesNode(api, b);
    assertOk(nodeB.description?.startsWith('2 sent, 2 received') === true, `b summary: ${nodeB.description ?? ''}`);
    assertRows(nodeB, [B_TO_C, C_BROADCAST, B_TO_A, A_TO_B], 'b');

    // c: its own broadcast is both sent and received but listed once.
    const nodeC = messagesNode(api, c);
    assertOk(nodeC.description?.startsWith('1 sent, 2 received') === true, `c summary: ${nodeC.description ?? ''}`);
    assertRows(nodeC, [B_TO_C, C_BROADCAST], 'c');
    assertEqual(nodeC.children?.filter((row) => row.description === C_BROADCAST).length, 1, 'c broadcast listed once');

    // Live update: a new message appears at the top of both participants' nodes.
    await sendMessageLater(a, c.name, A_TO_C_LATE);
    await waitForCondition(() => rowContents(messagesNode(api, a))[0] === A_TO_C_LATE, 'late message atop a');
    await waitForCondition(() => rowContents(messagesNode(api, c))[0] === A_TO_C_LATE, 'late message atop c');
    assertRows(messagesNode(api, a), [A_TO_C_LATE, C_BROADCAST, B_TO_A, A_TO_B], 'a after late');
    assertRows(messagesNode(api, c), [A_TO_C_LATE, B_TO_C, C_BROADCAST], 'c after late');
    assertRows(messagesNode(api, b), [B_TO_C, C_BROADCAST, B_TO_A, A_TO_B], 'b unaffected by a→c');
  });
});
