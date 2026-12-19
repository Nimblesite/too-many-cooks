// [VSIX-CONNECTION-SWITCHER] E2E: an agent MCP config that is not valid JSON is
// treated as empty: a write replaces it with a valid config holding only our
// server, and a remove rewrites it as valid empty JSON.

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { assertEqual } from './testHelpers';
import { createMcpConfigManager } from '../../src/services/mcpConfigManager';
import { isRecord } from '../../src/services/httpClient';

const PORT = 4747;
const MALFORMED = '{ "mcpServers": { not json';

function readServers(file: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf-8'));
  const servers: unknown = isRecord(parsed) ? parsed['mcpServers'] : undefined;
  if (!isRecord(servers)) { throw new Error(`no mcpServers in ${file}`); }
  return servers;
}

suite('MCP config — malformed file', () => {
  test('a malformed config is replaced on write and stays valid on remove', () => {
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'tmc-mcp-malformed-'));
    try {
      fs.mkdirSync(path.join(ws, '.claude'));
      fs.mkdirSync(path.join(ws, '.cursor'));
      const logs: string[] = [];
      const mgr = createMcpConfigManager(ws, (line: string) => { logs.push(line); });
      const agents = mgr.detectAgents();
      assertEqual(JSON.stringify(agents), JSON.stringify(['claude-code', 'cursor']), 'markers detected');
      fs.writeFileSync(mgr.getConfigPath('claude-code'), MALFORMED);

      mgr.writeHttpStreamableConfig(agents, PORT);
      for (const agent of agents) {
        const servers = readServers(mgr.getConfigPath(agent));
        assertEqual(JSON.stringify(servers), JSON.stringify({ 'too-many-cooks': { url: `http://localhost:${String(PORT)}/mcp` } }), `${agent}: only our server`);
      }

      fs.writeFileSync(mgr.getConfigPath('cursor'), MALFORMED);
      mgr.removeConfig(agents);
      assertEqual(JSON.stringify(readServers(mgr.getConfigPath('claude-code'))), '{}', 'valid config: our entry removed, record kept');
      const cursorAfter: unknown = JSON.parse(fs.readFileSync(mgr.getConfigPath('cursor'), 'utf-8'));
      assertEqual(JSON.stringify(cursorAfter), '{}', 'malformed config: rewritten as valid empty JSON');
      assertEqual(logs.filter((line: string) => line.includes('Removed config for')).length, 2, 'both removals logged');
    } finally {
      fs.rmSync(ws, { recursive: true, force: true });
    }
  });
});
