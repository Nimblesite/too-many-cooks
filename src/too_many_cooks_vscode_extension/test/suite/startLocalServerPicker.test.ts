// [CONN-LOCAL-SPAWN] The documented path, end to end through the UI: run
// "Choose Connection Mode", pick "Start Local Server" in the real Quick Pick,
// and the extension spawns its bundled server, which creates its database, and
// the extension writes the agent config and connects. Nothing here starts a
// server for the extension: if the VSIX cannot create one, this fails. Stopping
// the spawned server is proven in connectionSwitcherStartServer.test.ts.

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { setGlobalSetting } from './settings';
import {
  assertEqual,
  assertOk,
  getTestAPI,
  reconnectToTestServer,
  safeDisconnect,
  waitForExtensionActivation,
} from './testHelpers';
import { getServerEntry, readMcpServers } from './mcpConfigFiles';
import { SPAWN_TIMEOUT_MS, STATUS_KEYS, pickStartLocalServer, serverStatus, until } from './localServer';

/** A port of its own, clear of the suite's shared 4040 server. */
const PICKER_PORT: number = 4143;
const PORT_SETTING: string = 'port';
const SERVER_NAME: string = 'too-many-cooks';

suite('Start Local Server from the connection picker', () => {
  const root: string = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
  const marker: string = path.join(root, '.claude');
  const config: string = path.join(root, '.mcp.json');
  const hadMarker: boolean = fs.existsSync(marker);
  const hadConfig: boolean = fs.existsSync(config);

  suiteSetup(async function setUp (): Promise<void> {
    this.timeout(SPAWN_TIMEOUT_MS);
    assertOk(root.length > 0, 'the suite runs on a workspace folder');
    await waitForExtensionActivation();
    await safeDisconnect();
    // Claude Code is detected by its folder, so the picker writes its config.
    fs.mkdirSync(marker, { recursive: true });
    await setGlobalSetting(PORT_SETTING, PICKER_PORT);
  });

  suiteTeardown(async function tearDown (): Promise<void> {
    this.timeout(SPAWN_TIMEOUT_MS);
    await setGlobalSetting(PORT_SETTING, undefined);
    if (!hadMarker) { fs.rmSync(marker, { recursive: true, force: true }); }
    if (!hadConfig) { fs.rmSync(config, { force: true }); }
    // A full disconnect first: switching targets while connected would let the next suite
    // see "connected" before its event stream to the suite server is up.
    await safeDisconnect();
    await reconnectToTestServer(getTestAPI());
  });

  test('spawns the bundled server, which creates its database; writes the agent config; connects', async function startFromPicker (): Promise<void> {
    this.timeout(SPAWN_TIMEOUT_MS * 2);
    assertEqual(await serverStatus(PICKER_PORT), null, 'nothing listens on the picker port before the pick');

    await pickStartLocalServer();
    await until(async (): Promise<boolean> => (await serverStatus(PICKER_PORT)) !== null, 'the spawned server never answered');
    const status: Record<string, unknown> | null = await serverStatus(PICKER_PORT);
    for (const key of STATUS_KEYS) { assertOk(Array.isArray(status?.[key]), `/admin/status has ${key}`); }

    const api = getTestAPI();
    assertOk(api.isConnected(), 'the extension connected to the server it spawned');
    assertEqual(api.getConnectionStatus(), 'connected', 'connection status');

    const entry: Record<string, unknown> = getServerEntry(readMcpServers(config), SERVER_NAME);
    assertOk(JSON.stringify(entry).includes(`localhost:${String(PICKER_PORT)}/mcp`), '.mcp.json points at the spawned server');
    assertOk(api.getLogMessages().some((line: string): boolean => line.includes('Database created')), 'the spawned server created its database');
  });
});
