// Dialog mocks, shown-dialog assertions and failure-path connection helpers.

import type { TestAPI } from '../../src/testApi';
import { getDialogService, resetDialogService, setDialogService } from '../../src/services/dialogService';
import type { DialogService } from '../../src/services/dialogService';
import {
  TEST_PORT,
  waitForConnection,
} from './testCore';

// ============================================================================
// Dialog mocking via DialogService (not monkey-patching vscode.window)
// ============================================================================


let mocksInstalled = false;

const warningMessageResponses: (string | undefined)[] = [];
const quickPickResponses: (string | undefined)[] = [];
const inputBoxResponses: (string | undefined)[] = [];
const shownErrorMessages: string[] = [];
const shownInformationMessages: string[] = [];
const shownWarningMessages: string[] = [];

/** Push one canned dialog answer onto its queue. */
function queueAnswer(queue: (string | undefined)[], response: string | undefined): void {
  queue.push(response);
}

export function mockWarningMessage(response: string | undefined): void { queueAnswer(warningMessageResponses, response); }

export function mockQuickPick(response: string | undefined): void { queueAnswer(quickPickResponses, response); }

export function mockInputBox(response: string | undefined): void { queueAnswer(inputBoxResponses, response); }

/** Mock that records the shown message and answers from `answers` (or nothing). */
function recordShown(
  name: string,
  shown: string[],
  answers: (string | undefined)[] | null,
): (message: string) => Promise<string | undefined> {
  return async (message: string): Promise<string | undefined> => {
    shown.push(message);
    const val = answers?.shift();
    console.log(`[MOCK] ${name}: ${message} -> ${String(val)}`);
    return val;
  };
}

/** Mock that answers from a queue of canned responses. */
function answerFrom(name: string, answers: (string | undefined)[]): () => Promise<string | undefined> {
  return async (): Promise<string | undefined> => {
    const val = answers.shift();
    console.log(`[MOCK] ${name} returning: ${String(val)}`);
    return val;
  };
}

export function installDialogMocks(): void {
  if (mocksInstalled) { return; }

  setDialogService({
    showErrorMessage: recordShown('showErrorMessage', shownErrorMessages, null),
    showInformationMessage: recordShown('showInformationMessage', shownInformationMessages, null),
    showInputBox: answerFrom('showInputBox', inputBoxResponses),
    showQuickPick: answerFrom('showQuickPick', quickPickResponses),
    showQuickPickItems: answerFrom('showQuickPickItems', quickPickResponses),
    showWarningMessage: recordShown('showWarningMessage', shownWarningMessages, warningMessageResponses),
  });

  mocksInstalled = true;
  console.log('[TEST HELPER] Dialog mocks installed');
}

export function restoreDialogMocks(): void {
  if (!mocksInstalled) { return; }

  resetDialogService();

  shownErrorMessages.length = 0;
  shownInformationMessages.length = 0;
  shownWarningMessages.length = 0;
  warningMessageResponses.length = 0;
  quickPickResponses.length = 0;
  inputBoxResponses.length = 0;
  mocksInstalled = false;
  console.log('[TEST HELPER] Dialog mocks restored');
}

// ============================================================================
// Shown-dialog assertions (recorded by the installed mocks)
// ============================================================================

export function getShownErrorMessages(): readonly string[] {
  return [...shownErrorMessages];
}

export function getShownInformationMessages(): readonly string[] {
  return [...shownInformationMessages];
}

export function getShownWarningMessages(): readonly string[] {
  return [...shownWarningMessages];
}

export function clearShownDialogMessages(): void {
  shownErrorMessages.length = 0;
  shownInformationMessages.length = 0;
  shownWarningMessages.length = 0;
}

function assertMessageListed(
  messages: readonly string[],
  fragment: string,
  kind: string,
): void {
  if (!messages.some((msg: string): boolean => msg.includes(fragment))) {
    throw new Error(
      `Expected ${kind} containing "${fragment}", shown: ${JSON.stringify(messages)}`,
    );
  }
}

export function assertShownErrorMessage(fragment: string): void {
  assertMessageListed(shownErrorMessages, fragment, 'error message');
}

export function assertShownInformationMessage(fragment: string): void {
  assertMessageListed(shownInformationMessages, fragment, 'information message');
}

export function assertShownWarningMessage(fragment: string): void {
  assertMessageListed(shownWarningMessages, fragment, 'warning message');
}

export function resetToDefaultDialogService(): void {
  resetDialogService();
}

export function getActiveDialogService(): DialogService {
  return getDialogService();
}

// ============================================================================
// Failure-path connection helpers
// ============================================================================

const UNREACHABLE_PORT = 1;

/** Disconnect and point the store manager at an unreachable local port. */
export async function pointAtUnreachablePort(api: TestAPI): Promise<void> {
  await api.disconnect();
  api.getStoreManager().setTarget({
    mode: 'local',
    port: UNREACHABLE_PORT,
    transport: 'http-streamable',
  });
}

/** Point back at the test server and reconnect. */
export async function reconnectToTestServer(api: TestAPI): Promise<void> {
  api.getStoreManager().setTarget({
    mode: 'local',
    port: Number(TEST_PORT),
    transport: 'http-streamable',
  });
  await api.connect();
  await waitForConnection();
}
