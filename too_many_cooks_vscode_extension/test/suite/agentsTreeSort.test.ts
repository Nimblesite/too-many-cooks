// [VSIX-SORT] #35 E2E: the Agents tree lists agents most-recently-active first,
// and re-sorts live as agents act, whatever order they registered in.

import {
  agentRows,
  expectRows,
  missingAgent,
  passMillisecond,
  registerAgents,
  sendMessage,
  updatePlan,
  useLiveServerSuite,
} from './agentScenario';
import { assertEqual, resetAndDrainAgents } from './testHelpers';

suite('Agents tree — sorted by last active', () => {
  useLiveServerSuite();

  test('most recently active agent is first and the order follows activity live', async () => {
    const api = await resetAndDrainAgents();
    const [first = missingAgent('first'), second = missingAgent('second'), third = missingAgent('third')] =
      await registerAgents(['sort-first', 'sort-second', 'sort-third']);

    // Registration order alone: newest registration is most recently active.
    await expectRows(() => agentRows(api), [third.name, second.name, first.name], 'newest registration first');

    // The oldest agent acts → it jumps to the top.
    await passMillisecond();
    await updatePlan(first, 'sort goal', 'sort task');
    await expectRows(() => agentRows(api), [first.name, third.name, second.name], 'after first acts');

    // The middle agent acts → it leads, the rest keep their relative order.
    await passMillisecond();
    await sendMessage(second, first.name, 'sort-ping');
    await expectRows(() => agentRows(api), [second.name, first.name, third.name], 'after second acts');

    // Store order is untouched: sorting is a view concern.
    assertEqual(api.getAgents().length, 3, 'store still holds three agents');
    const lastActive = api.getAgentsTreeSnapshot().map((row) => api.getAgents().find((agent) => agent.agentName === row.label)?.lastActive ?? 0);
    assertEqual(JSON.stringify(lastActive), JSON.stringify([...lastActive].sort((left, right) => right - left)), 'tree rows are in descending lastActive');
  });
});
