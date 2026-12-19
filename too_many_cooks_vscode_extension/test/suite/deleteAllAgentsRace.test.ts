// E2E: two "Remove All Agents" runs racing over the same agent list. Both read
// the list before either finishes; whichever deletes an agent second is refused
// by the server (400 NOT_FOUND). That refusal is reported as "Failed to remove all
// agents" — never a false "All N agents removed" — and the store still ends
// empty because the winning run removed everyone.

import * as vscode from 'vscode';
import { freshPair, useLiveServerSuite } from './agentScenario';
import {
  assertEqual,
  assertOk,
  clearShownDialogMessages,
  getShownErrorMessages,
  getShownInformationMessages,
  installDialogMocks,
  mockWarningMessage,
  restoreDialogMocks,
  waitForCondition,
} from './testHelpers';

const DELETE_ALL = 'tooManyCooks.deleteAllAgents';
const CONFIRM = 'Remove All';
const FAILURE = 'Failed to remove all agents';

suite('Remove all agents — racing runs', () => {
  useLiveServerSuite();
  suiteSetup(() => { installDialogMocks(); });
  suiteTeardown(() => { restoreDialogMocks(); });

  test('the losing run reports the server refusal; the winner removes everyone', async () => {
    const { api, agents: [first, second] } = await freshPair(['race-all-a', 'race-all-b']);
    assertEqual(api.getAgentCount(), 2, 'two agents before');
    clearShownDialogMessages();
    mockWarningMessage(CONFIRM);
    mockWarningMessage(CONFIRM);

    await Promise.all([
      vscode.commands.executeCommand(DELETE_ALL),
      vscode.commands.executeCommand(DELETE_ALL),
    ]);

    const errors = getShownErrorMessages().filter((msg: string) => msg.includes(FAILURE));
    assertEqual(errors.length, 1, `exactly one run fails: ${JSON.stringify(getShownErrorMessages())}`);
    assertOk((errors[0] ?? '').includes('Server refused (400)') && (errors[0] ?? '').includes('NOT_FOUND'), `the failure names the refusal: ${errors[0] ?? ''}`);
    const successes = getShownInformationMessages().filter((msg: string) => msg === 'All 2 agents removed');
    assertEqual(successes.length, 1, 'exactly one run succeeds');
    await waitForCondition(() => api.getAgentCount() === 0, 'store to drain');
    assertEqual(api.findAgentInTree(first.name), null, 'first agent gone from the tree');
    assertEqual(api.findAgentInTree(second.name), null, 'second agent gone from the tree');
  });
});
