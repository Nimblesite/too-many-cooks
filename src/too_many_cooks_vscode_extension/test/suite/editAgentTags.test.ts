// [VSIX-TAG-CHIPS] [AGENT-TAGS] [MSG-TAGS] E2E: "Edit Tags…" on an agent row sets
// the agent's tags through /admin/set-tags (prefilled with the current tags;
// cancel changes nothing; bad tags are refused with an error; empty clears),
// tags lead the Agents-tree description, and a #tag message shows its tag and a
// lock (private) or globe (public) icon in the Messages tree once read.

import * as vscode from 'vscode';
import { registerAgents, sendMessage, missingAgent, useLiveServerSuite } from './agentScenario';
import {
  assertEqual,
  assertOk,
  assertShownErrorMessage,
  callToolString,
  getTestAPI,
  installDialogMocks,
  makeAgentTreeItem,
  mockInputBox,
  restoreDialogMocks,
  waitForCondition,
} from './testHelpers';
import type { TestAPI, TreeItemSnapshot } from '../../src/testApi';

const EDIT_TAGS = 'tooManyCooks.editAgentTags';
const TAG_SEPARATOR = ' · ';
/** Read message rows and the icon each must show. */
const READ_ICONS: ReadonlyArray<readonly [string, string]> = [['dm-private', 'lock'], ['dm-public', 'globe']];

/** The agent row's description, or '' when the row is missing. */
function agentDescription(api: TestAPI, name: string): string {
  return api.findAgentInTree(name)?.description ?? '';
}

/** The `#tag` part of the agent row's description ('' when it has no tags). */
function shownTags(api: TestAPI, name: string): string {
  const desc: string = agentDescription(api, name);
  return desc.includes(TAG_SEPARATOR) ? desc.split(TAG_SEPARATOR)[0] ?? '' : '';
}

/** Wait until the agent's tags (from its description) are exactly `tags`. */
async function expectTags(api: TestAPI, name: string, tags: readonly string[]): Promise<void> {
  const want: string = tags.map((tag) => `#${tag}`).join(' ');
  await waitForCondition(() => shownTags(api, name) === want, `${name} tags "${want}" (description "${agentDescription(api, name)}")`);
  assertEqual(shownTags(api, name), want, `${name} tags shown`);
  const stored = api.getAgents().find((agent) => agent.agentName === name)?.tags ?? [];
  assertEqual(JSON.stringify(stored), JSON.stringify(tags), `${name} tags in the store`);
}

/** Run Edit Tags on `name`'s row, answering the input box with `answer`. */
async function editTags(name: string, answer: string | undefined): Promise<void> {
  mockInputBox(answer);
  await vscode.commands.executeCommand(EDIT_TAGS, makeAgentTreeItem(name));
}

/** The Messages-tree row whose description holds `content`. */
function messageRow(api: TestAPI, content: string): TreeItemSnapshot | undefined {
  return api.getMessagesTreeSnapshot().find((row) => row.description?.includes(content) ?? false);
}

suite('Edit agent tags', () => {
  useLiveServerSuite();
  suiteSetup(() => { installDialogMocks(); });
  suiteTeardown(() => { restoreDialogMocks(); });

  test('edit, cancel, refuse and clear tags; tag messages show their tag and visibility icon', async () => {
    const api = getTestAPI();
    const [alice = missingAgent('alice'), bob = missingAgent('bob')] = await registerAgents(['tags-alice', 'tags-bob']);
    assertOk(!agentDescription(api, alice.name).includes('#'), 'a new agent has no tags');

    await editTags(alice.name, 'Backend, #ui  qa');
    await expectTags(api, alice.name, ['backend', 'qa', 'ui']);

    await editTags(alice.name, undefined);
    await expectTags(api, alice.name, ['backend', 'qa', 'ui']);

    await editTags(alice.name, 'no_underscores');
    assertShownErrorMessage(`Failed to set tags for ${alice.name}`);
    await expectTags(api, alice.name, ['backend', 'qa', 'ui']);

    await vscode.commands.executeCommand(EDIT_TAGS, undefined);
    assertShownErrorMessage('No agent selected');

    await editTags(bob.name, 'backend');
    await expectTags(api, bob.name, ['backend']);

    // A #backend message names its tag in the Messages tree.
    await sendMessage(alice, '#backend', 'tag-msg');
    await waitForCondition(() => messageRow(api, 'tag-msg') !== undefined, 'tag message row');
    const tagRow = messageRow(api, 'tag-msg');
    assertOk(tagRow?.label.includes(`${alice.name} \u2192 #backend`) ?? false, `tag row names the tag: ${tagRow?.label ?? 'missing'}`);

    // Once read, a private message shows a lock and a public one a globe.
    await sendMessage(alice, bob.name, 'dm-private');
    const publicRaw = await callToolString(api, 'message', {
      action: 'send', agent_key: alice.key, agent_name: alice.name, content: 'dm-public', public: true, to_agent: bob.name,
    });
    assertOk(publicRaw.includes('"sent":true'), `public send: ${publicRaw}`);
    const bobInbox = await callToolString(api, 'message', { action: 'get', agent_key: bob.key, agent_name: bob.name });
    for (const content of ['tag-msg', 'dm-private', 'dm-public']) {
      assertOk(bobInbox.includes(content), `bob reads ${content}: ${bobInbox}`);
    }
    await api.refreshStatus();
    for (const [content, icon] of READ_ICONS) {
      await waitForCondition(() => messageRow(api, content)?.icon === icon, `${content} row with ${icon} icon`);
    }

    await editTags(alice.name, '');
    await waitForCondition(() => !agentDescription(api, alice.name).includes('#'), 'alice tags cleared');
    assertEqual(api.getAgents().find((agent) => agent.agentName === alice.name)?.tags.length, 0, 'store has no tags for alice');
  });
});
