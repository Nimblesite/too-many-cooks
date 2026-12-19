// [VSIX-RESTORE] Activation calls restoreLastConnection with the extension's
// globalState. VS Code keeps storage in memory under the test harness, so a
// saved target cannot survive a relaunch; this suite runs the same call with
// the same real managers (bundled server, MCP config, StoreManager) over an
// in-memory Memento seeded the way the picker saves it.

import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { SPAWN_TIMEOUT_MS, STATUS_KEYS, serverStatus, until } from './localServer';
import { assertEqual, assertOk, waitForExtensionActivation } from './testHelpers';
import { getServerEntry, readMcpServers } from './mcpConfigFiles';
import type { ConnectionPickerDeps } from '../../src/ui/connectionPicker';
import type { ConnectionTarget, LocalTarget } from '../../src/services/connectionTypes';
import { StoreManager } from '../../src/services/storeManager';
import { createConnectionManager } from '../../src/services/connectionManager';
import { createMcpConfigManager } from '../../src/services/mcpConfigManager';
import { resolveServerLaunch } from '../../src/services/serverResolver';
import { restoreLastConnection } from '../../src/ui/connectionPicker';
import { setGlobalSetting } from './settings';
import { shipwrightVscodeApi } from '../../src/services/shipwrightVscodeApi';

/** A port of its own, clear of the suite server and the picker suite's 4143. */
const RESTORE_PORT: number = 4144;
const EXTENSION_ID: string = 'Nimblesite.too-many-cooks';
const STATE_KEY: string = 'tmc.lastConnectionTarget';
const SAVED: LocalTarget = { mode: 'local', port: RESTORE_PORT, transport: 'http-streamable' };
const RESTORING: string = '[ConnectionPicker] Restoring last connection: local/http-streamable';
const CONNECTED: string = '[ConnectionPicker] Local server started and connected';
const SERVER_NAME: string = 'too-many-cooks';
const AGENT: string = `restored-${String(Date.now())}`;

/** An in-memory Memento, as VS Code itself uses under the test harness. */
function memento(saved: ConnectionTarget | null): vscode.Memento {
  const values: Map<string, unknown> = new Map<string, unknown>(saved === null ? [] : [[STATE_KEY, saved]]);
  function get<T>(key: string): T | undefined;
  function get<T>(key: string, defaultValue: T): T;
  function get(key: string, defaultValue?: unknown): unknown {
    return values.has(key) ? values.get(key) : defaultValue;
  }
  return {
    get,
    keys: (): readonly string[] => [...values.keys()],
    update: async (key: string, value: unknown): Promise<void> => { values.set(key, value); },
  };
}

interface Harness {
  readonly deps: ConnectionPickerDeps;
  readonly lines: string[];
  readonly store: StoreManager;
}

/** Real managers on a scratch workspace, logging into `lines`. */
function harness(workspace: string, extensionPath: string, saved: ConnectionTarget | null): Harness {
  const lines: string[] = [];
  function log(message: string): void { lines.push(message); }
  const store: StoreManager = new StoreManager(workspace, log, RESTORE_PORT);
  const deps: ConnectionPickerDeps = {
    connectionManager: createConnectionManager(workspace, log, async () => await resolveServerLaunch(extensionPath, shipwrightVscodeApi)),
    globalState: memento(saved),
    log,
    mcpConfigManager: createMcpConfigManager(workspace, log),
    storeManager: store,
  };
  return { deps, lines, store };
}

/** Lines containing `fragment`. */
function matching(lines: readonly string[], fragment: string): readonly string[] {
  return lines.filter((line: string): boolean => line.includes(fragment));
}

suite('Restore last connection on activation', () => {
  const workspace: string = fs.mkdtempSync(path.join(os.tmpdir(), 'tmc-restore-'));
  const config: string = path.join(workspace, '.mcp.json');
  let extensionPath: string = '';
  let restored: Harness | null = null;

  suiteSetup(async function setUp (): Promise<void> {
    this.timeout(SPAWN_TIMEOUT_MS);
    await waitForExtensionActivation();
    extensionPath = vscode.extensions.getExtension(EXTENSION_ID)?.extensionPath ?? '';
    assertOk(extensionPath.length > 0, 'the extension under test is installed');
    // Claude Code is detected by its folder, so a restore writes its config.
    fs.mkdirSync(path.join(workspace, '.claude'));
    await setGlobalSetting('port', RESTORE_PORT);
  });

  suiteTeardown(async function tearDown (): Promise<void> {
    this.timeout(SPAWN_TIMEOUT_MS);
    restored?.store.disconnect();
    restored?.deps.connectionManager.disconnect();
    await until(async (): Promise<boolean> => (await serverStatus(RESTORE_PORT)) === null, 'the restored server never stopped');
    await setGlobalSetting('port', undefined);
    fs.rmSync(workspace, { force: true, recursive: true });
  });

  test('nothing saved: restores nothing, spawns nothing, writes nothing', async (): Promise<void> => {
    const { deps, lines, store }: Harness = harness(workspace, extensionPath, null);
    await restoreLastConnection(deps);
    assertEqual(lines.length, 0, `a fresh profile restores silently: ${lines.join(' | ')}`);
    assertEqual(store.isConnected, false, 'not connected');
    assertEqual(fs.existsSync(config), false, 'no agent config written');
    assertEqual(await serverStatus(RESTORE_PORT), null, 'no server spawned');
  });

  test('saved local target, port held by a foreign process: refused naming the occupant, logged not thrown', async function refused (): Promise<void> {
    this.timeout(SPAWN_TIMEOUT_MS);
    const squatter: http.Server = http.createServer((_req: http.IncomingMessage, res: http.ServerResponse): void => { res.end('not tmc'); });
    await new Promise<void>((resolve: () => void): void => { squatter.listen(RESTORE_PORT, resolve); });
    try {
      const { deps, lines, store }: Harness = harness(workspace, extensionPath, SAVED);
      await restoreLastConnection(deps);
      assertEqual(matching(lines, RESTORING).length, 1, 'the saved local target was restored once');
      const failure: string = matching(lines, '[ConnectionPicker] Restore failed: Error: Port')[0] ?? '';
      assertOk(failure.includes(`Port ${String(RESTORE_PORT)} is already in use by`), `refusal names the port: ${lines.join(' | ')}`);
      assertOk(failure.endsWith('Stop it or pick another port (tooManyCooks.port).'), `refusal says how to fix it: ${failure}`);
      assertEqual(failure.includes('answers as a Too Many Cooks server'), false, 'the squatter is not mistaken for a TMC server');
      assertEqual(matching(lines, CONNECTED).length, 0, 'no connection claimed');
      assertEqual(store.isConnected, false, 'not connected');
      assertEqual(fs.existsSync(config), false, 'no agent config written for a refused restore');
      assertEqual(deps.globalState.get<LocalTarget>(STATE_KEY)?.port, RESTORE_PORT, 'the saved target survives a refused restore');
    } finally {
      await new Promise<void>((resolve: () => void): void => { squatter.close((): void => { resolve(); }); });
    }
  });

  test('saved local target, port free: respawns the bundled server, rewrites the agent config, reconnects and carries traffic', async function restore (): Promise<void> {
    this.timeout(SPAWN_TIMEOUT_MS * 2);
    restored = harness(workspace, extensionPath, SAVED);
    const { deps, lines, store }: Harness = restored;
    await restoreLastConnection(deps);
    assertEqual(matching(lines, RESTORING).length, 1, 'the saved local target was restored once');
    assertEqual(matching(lines, 'Restore failed').length, 0, `the restore succeeded: ${lines.join(' | ')}`);
    assertEqual(matching(lines, CONNECTED).length, 1, 'the restore logged its connection');
    assertOk(store.isConnected, 'the store reconnected');
    assertEqual(deps.connectionManager.getMode(), 'local', 'the connection manager owns a local server');

    const status: Record<string, unknown> | null = await serverStatus(RESTORE_PORT);
    for (const key of STATUS_KEYS) { assertOk(Array.isArray(status?.[key]), `/admin/status has ${key}`); }
    const entry: Record<string, unknown> = getServerEntry(readMcpServers(config), SERVER_NAME);
    assertOk(JSON.stringify(entry).includes(`localhost:${String(RESTORE_PORT)}/mcp`), '.mcp.json points at the restored server');
    const saved: LocalTarget | undefined = deps.globalState.get<LocalTarget>(STATE_KEY);
    assertEqual(saved?.mode, 'local', 'the saved target is local');
    assertEqual(saved?.port, RESTORE_PORT, 'the saved target keeps its port');
    assertEqual(saved?.transport, 'http-streamable', 'the saved target keeps its transport');

    const registered: string = await store.callTool('register', { name: AGENT });
    assertOk(registered.includes('agent_key'), `the restored server registered the agent: ${registered}`);
    await until(async (): Promise<boolean> => {
      await store.refreshStatus();
      return store.state.agents.some((agent: { readonly agentName: string }): boolean => agent.agentName === AGENT);
    }, 'the agent never reached the store over the restored connection');
  });
});
