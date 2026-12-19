// [VSIX-CONNECTION-SWITCHER] Reading agent MCP config files in tests: one
// implementation, shared by every suite that checks what the extension wrote.

import * as fs from 'fs';
import { isRecord } from '../../src/state/models-json.gen';

/** Read an MCP config file and return its mcpServers object. */
export function readMcpServers(filePath: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  if (!isRecord(parsed)) {
    throw new Error(`MCP config is not an object: ${filePath}`);
  }
  const servers = parsed['mcpServers'];
  if (!isRecord(servers)) {
    throw new Error(`MCP config mcpServers is not an object: ${filePath}`);
  }
  return servers;
}

/** Return a named MCP server entry, throwing when it is not an object. */
export function getServerEntry(servers: Record<string, unknown>, name: string): Record<string, unknown> {
  const entry = servers[name];
  if (!isRecord(entry)) {
    throw new Error(`MCP server "${name}" is not an object`);
  }
  return entry;
}
