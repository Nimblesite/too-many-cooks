// [VSIX-CONNECTION-SWITCHER] E2E: "Choose Connection Mode" → "Connect to TMC Cloud"
// walks five credential prompts. Cancelling the picker, or cancelling / leaving
// blank any prompt, changes nothing. Full credentials against an API that refuses
// them, or that cannot be reached, report "Connection failed" and leave the
// extension on its current server with no agent config written.

import * as http from 'http';
import * as vscode from 'vscode';
import { useLiveServerSuite } from './agentScenario';
import {
  assertEqual,
  assertOk,
  assertShownErrorMessage,
  clearShownDialogMessages,
  getShownErrorMessages,
  getTestAPI,
  installDialogMocks,
  mockInputBox,
  mockQuickPick,
  restoreDialogMocks,
} from './testHelpers';

const COMMAND = 'tooManyCooks.chooseConnection';
const LABEL_CLOUD = 'Connect to TMC Cloud';
const HTTP_UNAUTHORIZED = 401;
/** Discard port: nothing listens, so the connection is refused at once. */
const UNREACHABLE_API = 'http://127.0.0.1:9/functions/v1/tmc-api';
/** API key, tenant, workspace, passphrase — answered after the API URL. */
const SECRETS: readonly string[] = ['tmc_test_key', 'tenant-1', 'workspace-1', 'passphrase-1'];
/** Blank and cancelled answers both stop the flow. */
const STOPS: readonly (string | undefined)[] = [undefined, ''];

/** Run the picker answering `pick`, then each input in order; return the new log lines. */
async function runPicker(pick: string | undefined, inputs: readonly (string | undefined)[]): Promise<readonly string[]> {
  const api = getTestAPI();
  const before: number = api.getLogMessages().length;
  clearShownDialogMessages();
  mockQuickPick(pick);
  for (const input of inputs) { mockInputBox(input); }
  await vscode.commands.executeCommand(COMMAND);
  return api.getLogMessages().slice(before);
}

/** Assert a run changed nothing: no error, no cloud attempt, still connected. */
function assertNoAttempt(lines: readonly string[], label: string): void {
  assertEqual(getShownErrorMessages().length, 0, `${label}: no error shown`);
  assertOk(!lines.some((line) => line.includes('Connecting to cloud')), `${label}: no cloud attempt`);
  assertOk(getTestAPI().isConnected(), `${label}: still connected to the local server`);
}

/** Assert a refused cloud attempt: error shown, never connected, local server kept. */
function assertRefused(lines: readonly string[], fragment: string, label: string): void {
  assertShownErrorMessage('Connection failed:');
  assertOk(getShownErrorMessages().some((msg) => msg.includes(fragment)), `${label}: error mentions ${fragment}`);
  assertOk(lines.some((line) => line.includes('Connecting to cloud (stdio)...')), `${label}: cloud attempted`);
  assertOk(!lines.some((line) => line.includes('Cloud connected')), `${label}: never connected`);
  assertOk(getTestAPI().isConnected(), `${label}: still connected to the local server`);
}

/** A stand-in cloud API that refuses every credential check. */
async function startRefusingApi(): Promise<{ readonly url: string; readonly close: () => void }> {
  const server = http.createServer((_req, res) => { res.statusCode = HTTP_UNAUTHORIZED; res.end(); });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const address = server.address();
  const port: number = typeof address === 'object' && address !== null ? address.port : 0;
  return { close: () => { server.close(); }, url: `http://127.0.0.1:${String(port)}/functions/v1/tmc-api` };
}

suite('Connection picker — cloud credentials', () => {
  useLiveServerSuite();
  suiteSetup(() => { installDialogMocks(); });
  suiteTeardown(() => { restoreDialogMocks(); });

  test('cancel or blank at any step changes nothing; refused or unreachable credentials report the failure', async () => {
    // Picker dismissed.
    const dismissed = await runPicker(undefined, []);
    assertOk(dismissed.some((line) => line.includes('Picked: (cancelled)')), 'dismissal logged');
    assertNoAttempt(dismissed, 'picker dismissed');

    // Each of the five prompts, cancelled or left blank.
    const answers: readonly string[] = [UNREACHABLE_API, ...SECRETS];
    for (let answered = 0; answered < answers.length; answered++) {
      for (const stop of STOPS) {
        const lines = await runPicker(LABEL_CLOUD, [...answers.slice(0, answered), stop]);
        assertOk(lines.some((line) => line.includes(`Picked: ${LABEL_CLOUD}`)), `prompt ${String(answered)}: cloud picked`);
        assertNoAttempt(lines, `prompt ${String(answered)} stopped with ${JSON.stringify(stop)}`);
      }
    }

    // Unreachable API: the fetch fails.
    assertRefused(await runPicker(LABEL_CLOUD, answers), 'fetch failed', 'unreachable API');

    // Reachable API that refuses the credentials.
    const api = await startRefusingApi();
    try {
      assertRefused(await runPicker(LABEL_CLOUD, [api.url, ...SECRETS]), `HTTP ${String(HTTP_UNAUTHORIZED)}`, 'refused credentials');
    } finally {
      api.close();
    }
  });
});
