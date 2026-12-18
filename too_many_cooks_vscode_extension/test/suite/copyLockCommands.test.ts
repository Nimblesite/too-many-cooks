// [VSIX-COPY-LOCK] Copy-lock context-menu commands E2E (issue #15).
//
// Drives tooManyCooks.copyLockPath / copyLockFileName / copyLockHolder through
// vscode.commands.executeCommand with real LockTreeItems, single and
// multi-select, and asserts the exact clipboard text. Rows without a lock
// (category rows, junk) must leave the clipboard untouched.

import { assertClipboardUnchanged, copyVia } from './clipboard';
import {
  assertEqual,
  installDialogMocks,
  makeLockTreeItem,
  restoreDialogMocks,
  waitForExtensionActivation,
} from './testHelpers';

const CMD_PATH = 'tooManyCooks.copyLockPath';
const CMD_FILE_NAME = 'tooManyCooks.copyLockFileName';
const CMD_HOLDER = 'tooManyCooks.copyLockHolder';
const COMMANDS: readonly string[] = [CMD_PATH, CMD_FILE_NAME, CMD_HOLDER];

const ALICE = 'alice';
const BOB = 'bob';
const PATH_A = '/repo/src/server.ts';
const PATH_B = '/repo/test/server_test.ts';
const PATH_C = '/repo/lib/server.ts';
const NAME_A = 'server.ts';
const NAME_B = 'server_test.ts';

suite('Copy Lock Commands', () => {
  suiteSetup(async () => {
    await waitForExtensionActivation();
    installDialogMocks();
  });

  suiteTeardown(() => {
    restoreDialogMocks();
  });

  test('single lock row copies its path, file name and holder', async () => {
    const item: unknown = makeLockTreeItem(PATH_A, ALICE);
    assertEqual(await copyVia(CMD_PATH, item), PATH_A, 'full path');
    assertEqual(await copyVia(CMD_FILE_NAME, item), NAME_A, 'file name only');
    assertEqual(await copyVia(CMD_HOLDER, item), ALICE, 'holder');
  });

  test('multi-select copies distinct values in selection order', async () => {
    const selection: readonly unknown[] = [
      makeLockTreeItem(PATH_A, ALICE),
      makeLockTreeItem(PATH_B, BOB),
      makeLockTreeItem(PATH_C, ALICE),
    ];
    assertEqual(await copyVia(CMD_PATH, undefined, selection), `${PATH_A}\n${PATH_B}\n${PATH_C}`, 'every path');
    assertEqual(await copyVia(CMD_FILE_NAME, undefined, selection), `${NAME_A}\n${NAME_B}`, 'distinct names');
    assertEqual(await copyVia(CMD_HOLDER, undefined, selection), `${ALICE}\n${BOB}`, 'distinct holders');
  });

  test('the selection wins over the clicked row', async () => {
    const copied: string = await copyVia(CMD_HOLDER, makeLockTreeItem(PATH_A, ALICE), [makeLockTreeItem(PATH_B, BOB)]);
    assertEqual(copied, BOB, 'selection holder');
  });

  test('rows without a lock leave the clipboard untouched', async () => {
    const cases: readonly (readonly [string, readonly unknown[]])[] = [
      ['no item', []],
      ['null item', [null]],
      ['category row (lock: null)', [{ lock: null }]],
      ['lock missing agentName', [{ lock: { filePath: PATH_A } }]],
      ['non-string filePath', [{ lock: { agentName: ALICE, filePath: 7 } }]],
    ];
    for (const command of COMMANDS) {
      for (const [label, args] of cases) {
        await assertClipboardUnchanged(`${command}: ${label}`, command, ...args);
      }
    }
  });
});
