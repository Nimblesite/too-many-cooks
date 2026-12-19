// [SWR-IDE-RESOLUTION] A tooManyCooks.serverPath binary whose --version does
// not match the extension is refused: resolution throws the user-facing reason
// and shipwright shows it as a modal error through our VS Code adapter.

import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { resolveServerLaunch } from '../../src/services/serverResolver';
import { shipwrightVscodeApi } from '../../src/services/shipwrightVscodeApi';

const EXTENSION_ROOT: string = path.resolve(__dirname, '..', '..', '..');
const SECTION: string = 'tooManyCooks';
const SETTING: string = 'serverPath';
const WRONG_VERSION: string = '9.9.9';
const FAKE_SERVER: string = `#!/bin/sh\necho "too-many-cooks ${WRONG_VERSION}"\n`;
const EXECUTABLE: number = 0o755;

/** A shown dialog: which kind, its message and modality. */
interface ShownDialog { readonly kind: string; readonly message: string; readonly modal: boolean }

suite('tooManyCooks.serverPath with a mismatched version', () => {
  const dir: string = fs.mkdtempSync(path.join(os.tmpdir(), 'tmc-mismatch-'));
  const fake: string = path.join(dir, 'too-many-cooks');
  const shown: ShownDialog[] = [];
  const realError = vscode.window.showErrorMessage;
  const realWarning = vscode.window.showWarningMessage;

  /** A stand-in dialog that records what it was asked to show. */
  function recorder(kind: string): (message: string, options: unknown) => Promise<undefined> {
    async function show(message: string, options: unknown): Promise<undefined> {
      shown.push({ kind, message, modal: typeof options === 'object' && options !== null && 'modal' in options && options.modal === true });
      await Promise.resolve();
      return undefined;
    }
    return show;
  }

  suiteSetup(async () => {
    fs.writeFileSync(fake, FAKE_SERVER, { mode: EXECUTABLE });
    await vscode.workspace.getConfiguration(SECTION).update(SETTING, fake, vscode.ConfigurationTarget.Global);
    Object.assign(vscode.window, { showErrorMessage: recorder('error'), showWarningMessage: recorder('warning') });
  });

  suiteTeardown(async () => {
    Object.assign(vscode.window, { showErrorMessage: realError, showWarningMessage: realWarning });
    await vscode.workspace.getConfiguration(SECTION).update(SETTING, undefined, vscode.ConfigurationTarget.Global);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('resolution refuses the binary and shows the reason as a modal error', async () => {
    await assert.rejects(resolveServerLaunch(EXTENSION_ROOT, shipwrightVscodeApi), (err: unknown): boolean => {
      assert.ok(err instanceof Error);
      assert.ok(err.message.includes(WRONG_VERSION), `reason names the wrong version: ${err.message}`);
      return true;
    });
    assert.strictEqual(shown.length, 1, `one dialog: ${JSON.stringify(shown)}`);
    const [dialog] = shown;
    assert.strictEqual(dialog?.kind, 'error');
    assert.strictEqual(dialog.modal, true);
    assert.ok(dialog.message.includes(WRONG_VERSION), `dialog names the wrong version: ${dialog.message}`);
  });

  test('the adapter forwards warnings as modal warnings with their actions', async () => {
    shown.length = 0;
    const picked = await shipwrightVscodeApi.window.showWarningMessage('update needed', { modal: true }, 'Update');
    assert.strictEqual(picked, undefined);
    assert.deepStrictEqual(shown, [{ kind: 'warning', message: 'update needed', modal: true }]);
  });
});
