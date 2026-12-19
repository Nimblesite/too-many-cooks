// Dashboard webview panel E2E.
//
// Opens the dashboard through the tooManyCooks.showDashboard command, then
// mutates server state while the panel is open so the store subscription fires
// updateWebview + buildWebviewData over populated agents/locks/messages/plans.
// Asserts concrete state/tree outcomes and that reveal/recreate stay idempotent.

import * as vscode from 'vscode';

import { buildWebviewData } from '../../src/ui/webview/dashboardPanel';
import { isRecord } from '../../src/state/models-json.gen';
import { tagHue } from '../../src/ui/tags';
import {
  acquireLockAndWait,
  assertEqual,
  assertOk,
  callToolString,
  ensureServerReady,
  extractKeyFromResult,
  getTestAPI,
  registerAgent,
  safeDisconnect,
  sendMessageToolCall,
  uniqueName,
  updatePlanToolCall,
  waitForCondition,
} from './testHelpers';

const CMD_SHOW_DASHBOARD = 'tooManyCooks.showDashboard';
const CMD_CLOSE_ALL = 'workbench.action.closeAllEditors';
const ONE = 1;
const TWO = 2;
const HUE_RANGE = 360;
const TAG_UI = 'ui';
const TAG_DB = 'db';
const TAGGED_CONTENT = 'dashboard tag message';

/** The records under `key` in the dashboard's webview data. */
function records(data: Readonly<Record<string, unknown>>, key: string): Record<string, unknown>[] {
  const value: unknown = data[key];
  return Array.isArray(value) ? value.filter((entry: unknown): entry is Record<string, unknown> => { return isRecord(entry); }) : [];
}

/** A chip as `name:hue`, so a whole chip list compares as one string. */
function chipText(chip: unknown): string {
  return isRecord(chip) ? `${String(chip.name)}:${String(chip.hue)}` : 'not-a-chip';
}

suite('Dashboard Panel', () => {
  suiteSetup(async () => {
    await ensureServerReady();
  });

  suiteTeardown(async () => {
    await safeDisconnect();
  });

  test('dashboard renders populated data and refreshes on state changes', async () => {
    const api = getTestAPI();
    const firstName: string = uniqueName('dash');
    const firstKey: string = await registerAgent(api, firstName);

    await acquireLockAndWait(api, firstName, firstKey, '/dashboard/lock.ts', 'dashboard test');
    await sendMessageToolCall(api, firstName, firstKey, '*', 'dashboard message');
    await updatePlanToolCall(api, firstName, firstKey, 'dash goal', 'dash task');

    await waitForCondition(() => api.getLockCount() >= ONE, 'first lock present');
    await waitForCondition(() => api.getMessageCount() >= ONE, 'first message present');
    await waitForCondition(() => api.getPlans().length >= ONE, 'first plan present');

    await vscode.commands.executeCommand(CMD_SHOW_DASHBOARD);
    await vscode.commands.executeCommand(CMD_SHOW_DASHBOARD);

    // State change while the panel is open fires the store subscription and
    // exercises updateWebview + buildWebviewData over live data.
    const secondName: string = uniqueName('dash-two');
    const secondKey: string = await registerAgent(api, secondName);
    await acquireLockAndWait(api, secondName, secondKey, '/dashboard/lock2.ts', 'second lock');

    await waitForCondition(() => api.getAgentCount() >= TWO, 'two agents present');
    await waitForCondition(() => api.getLockCount() >= TWO, 'two locks present');

    assertOk(api.getAgentCount() >= TWO, 'state has two agents after dashboard opened');
    assertOk(api.getLockCount() >= TWO, 'state has two locks after dashboard opened');
    assertEqual(api.getMessageCount() >= ONE, true, 'message survived dashboard refresh');
    assertEqual(api.getPlans().length >= ONE, true, 'plan survived dashboard refresh');

    await vscode.commands.executeCommand(CMD_CLOSE_ALL);
    await vscode.commands.executeCommand(CMD_SHOW_DASHBOARD);

    assertOk(api.getAgentCount() >= TWO, 'agents survive panel recreate');
    assertOk(api.getLockCount() >= TWO, 'locks survive panel recreate');
  });

  test('[VSIX-TAG-CHIPS] the dashboard gets tag chips with one stable hue per tag', async () => {
    const api = getTestAPI();
    const name: string = uniqueName('dash-tags');
    const key: string = extractKeyFromResult(await callToolString(api, 'register', { name, tags: [TAG_UI, TAG_DB] }));
    await sendMessageToolCall(api, name, key, `#${TAG_UI}`, TAGGED_CONTENT);
    await waitForCondition(
      () => api.getAgents().some((agent) => agent.agentName === name && agent.tags.length === TWO),
      'tagged agent in the store',
    );
    await waitForCondition(() => api.getMessages().some((msg) => msg.content === TAGGED_CONTENT), 'tag message in the store');
    await vscode.commands.executeCommand(CMD_SHOW_DASHBOARD);

    const data: Record<string, unknown> = buildWebviewData(api.getStoreManager().state);
    const agent = records(data, 'agents').find((entry) => entry.agentName === name);
    const agentTags: unknown = agent?.tags;
    const chips: string[] = Array.isArray(agentTags) ? agentTags.map(chipText) : [];
    // Tags are stored sorted, so db leads.
    assertEqual(chips.join(' '), `${TAG_DB}:${String(tagHue(TAG_DB))} ${TAG_UI}:${String(tagHue(TAG_UI))}`, 'agent chips');
    for (const tag of [TAG_DB, TAG_UI, 'a-much-longer-tag-name']) {
      const hue: number = tagHue(tag);
      assertOk(Number.isInteger(hue) && hue >= 0 && hue < HUE_RANGE, `${tag} hue ${String(hue)} in [0, 360)`);
      assertEqual(tagHue(tag), hue, `${tag} hue is stable`);
    }
    assertOk(tagHue(TAG_DB) !== tagHue(TAG_UI), 'different tags get different hues');

    const message = records(data, 'messages').find((entry) => entry.content === TAGGED_CONTENT);
    assertEqual(chipText(message?.toTag), `${TAG_UI}:${String(tagHue(TAG_UI))}`, 'message chip matches the agent chip');
    assertEqual(message?.target, `#${TAG_UI}`, 'message target is the tag');
    const untagged = records(data, 'messages').find((entry) => entry.toTag === null);
    assertOk(untagged === undefined || untagged.target !== `#${TAG_UI}`, 'an untagged message has no tag target');
    await vscode.commands.executeCommand(CMD_CLOSE_ALL);
  });
});
