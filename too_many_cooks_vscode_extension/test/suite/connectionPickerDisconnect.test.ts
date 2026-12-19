// [VSIX-CONNECTION-SWITCHER] E2E: "Disconnect" in the connection picker stops
// the store, removes Too Many Cooks from every detected agent's MCP config
// (other servers are kept), and a reconnect brings the same state back.

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { freshPair, useLiveServerSuite } from './agentScenario';
import {
  assertEqual,
  assertOk,
  installDialogMocks,
  mockQuickPick,
  restoreDialogMocks,
  waitForAgentInTree,
  waitForCondition,
} from './testHelpers';
import { isRecord } from '../../src/services/httpClient';

const CHOOSE_CONNECTION = 'tooManyCooks.chooseConnection';
const DISCONNECT = 'Disconnect';
const TMC_SERVER = 'too-many-cooks';
const OTHER_SERVER = 'other-mcp';
const OTHER_URL = 'http://other:9999';
const DISCONNECTED_LOG = '[ConnectionPicker] Disconnected and agent configs removed';

/** The mcpServers record of a config file. */
function mcpServers(file: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf-8'));
  const servers: unknown = isRecord(parsed) ? parsed['mcpServers'] : undefined;
  if (!isRecord(servers)) { throw new Error(`no mcpServers in ${file}`); }
  return servers;
}

suite('Connection picker — Disconnect', () => {
  useLiveServerSuite();
  suiteSetup(() => { installDialogMocks(); });
  suiteTeardown(() => { restoreDialogMocks(); });

  test('Disconnect clears the store and our MCP entry; reconnect restores the agents', async () => {
    const { api, agents: [first, second] } = await freshPair(['picker-disc-a', 'picker-disc-b']);
    const wsFolder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '.';
    const claudeDir = path.join(wsFolder, '.claude');
    const mcpConfig = path.join(wsFolder, '.mcp.json');
    const createdClaudeDir = !fs.existsSync(claudeDir);
    let original: string | null = null;
    try { original = fs.readFileSync(mcpConfig, 'utf-8'); } catch { original = null; }
    if (createdClaudeDir) { fs.mkdirSync(claudeDir, { recursive: true }); }
    fs.writeFileSync(mcpConfig, JSON.stringify({ mcpServers: { [OTHER_SERVER]: { url: OTHER_URL }, [TMC_SERVER]: { url: 'http://localhost:1/mcp' } } }));
    try {
      assertEqual(api.isConnected(), true, 'connected before');
      mockQuickPick(DISCONNECT);
      await vscode.commands.executeCommand(CHOOSE_CONNECTION);

      assertEqual(api.isConnected(), false, 'store disconnected');
      assertEqual(api.getConnectionStatus(), 'disconnected', 'status bar state');
      assertEqual(api.getAgentCount(), 0, 'store emptied');
      assertEqual(api.findAgentInTree(first.name), null, 'tree emptied');
      assertOk(api.getLogMessages().some((line: string) => line.includes(DISCONNECTED_LOG)), 'disconnect logged');
      const servers = mcpServers(mcpConfig);
      assertEqual(servers[TMC_SERVER], undefined, 'our MCP entry removed');
      const other: unknown = servers[OTHER_SERVER];
      assertEqual(isRecord(other) ? other['url'] : null, OTHER_URL, 'other MCP server kept');

      await api.connect();
      await waitForAgentInTree(api, first.name);
      await waitForAgentInTree(api, second.name);
      await waitForCondition(() => api.getAgentCount() === 2, 'both agents back after reconnect');
      assertEqual(api.isConnected(), true, 'connected again');
    } finally {
      if (original === null) { fs.rmSync(mcpConfig, { force: true }); } else { fs.writeFileSync(mcpConfig, original, 'utf-8'); }
      if (createdClaudeDir) { fs.rmSync(claudeDir, { recursive: true, force: true }); }
    }
  });
});
