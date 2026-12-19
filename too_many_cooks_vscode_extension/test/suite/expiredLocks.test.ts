// E2E: a lock whose expiry has passed is shown as EXPIRED in both trees, under
// its own "Expired" category, while live locks keep their countdown. A lock
// acquired without a reason shows the bare countdown.
//
// The server never hands out an already-expired lock, so the test ages one in
// the suite server's own DB (TMC_TEST_SERVER_WORKSPACE, set by runTests.js).

import { execFileSync } from 'node:child_process';
import * as path from 'node:path';
import type { TreeItemSnapshot } from '../../src/testApi';
import { acquireLock, freshPair, useLiveServerSuite } from './agentScenario';
import { assertEqual, assertOk, callToolString, waitForCondition } from './testHelpers';

const EXPIRED_FILE = '/expiry/old.ts';
const LIVE_FILE = '/expiry/live.ts';
const BARE_FILE = '/expiry/no-reason.ts';
const PAST_EXPIRY = 1;
/** Node with the MCP package's better-sqlite3 (the extension host is Electron). */
const NODE = 'node';
const SQLITE_MODULE = path.resolve(__dirname, '..', '..', '..', '..', 'too-many-cooks', 'node_modules', 'better-sqlite3');
const AGE_LOCK_SCRIPT = [
  'const [mod, db, file, at] = process.argv.slice(1);',
  'const Database = require(mod);',
  'const conn = new Database(db);',
  'const r = conn.prepare("UPDATE locks SET expires_at = ? WHERE file_path = ?").run(Number(at), file);',
  'conn.close();',
  'if (r.changes !== 1) { throw new Error("lock row not found: " + file); }',
].join('\n');

/** Move one lock's expiry into the past in the suite server's DB. */
function ageLock(filePath: string): void {
  const workspace = process.env.TMC_TEST_SERVER_WORKSPACE;
  if (workspace === undefined || workspace === '') {
    throw new Error('TMC_TEST_SERVER_WORKSPACE unset: runTests.js must start the suite server');
  }
  const dbPath = path.join(workspace, '.too_many_cooks', 'data.db');
  execFileSync(NODE, ['-e', AGE_LOCK_SCRIPT, SQLITE_MODULE, dbPath, filePath, String(PAST_EXPIRY)]);
}

function child(rows: readonly TreeItemSnapshot[], label: string): TreeItemSnapshot {
  const found = rows.find((row: TreeItemSnapshot) => row.label === label);
  if (found === undefined) { throw new Error(`No tree row "${label}" in ${JSON.stringify(rows.map((r) => r.label))}`); }
  return found;
}

function categoryLabels(rows: readonly TreeItemSnapshot[]): readonly string[] {
  return rows.map((row: TreeItemSnapshot) => row.label);
}

suite('Expired locks', () => {
  useLiveServerSuite();

  test('an expired lock moves to Expired in both trees; live and reason-less locks keep their countdown', async () => {
    const { api, agents: [owner] } = await freshPair(['expiry-owner', 'expiry-peer']);
    await acquireLock(owner, EXPIRED_FILE);
    await acquireLock(owner, LIVE_FILE);
    const bare = await callToolString(api, 'lock', { action: 'acquire', agent_key: owner.key, agent_name: owner.name, file_path: BARE_FILE });
    assertOk(bare.includes('"acquired":true'), `reason-less acquire accepted: ${bare}`);

    ageLock(EXPIRED_FILE);
    await api.refreshStatus();
    await waitForCondition(
      () => categoryLabels(api.getLocksTreeSnapshot()).includes('Expired (1)'),
      'Expired (1) category in the Locks tree',
    );

    const locksTree = api.getLocksTreeSnapshot();
    assertEqual(JSON.stringify(categoryLabels(locksTree)), JSON.stringify(['Active (2)', 'Expired (1)']), 'one category per state');
    const expiredRows = child(locksTree, 'Expired (1)').children ?? [];
    assertEqual(expiredRows.length, 1, 'one expired lock');
    assertEqual(child(expiredRows, EXPIRED_FILE).description, `${owner.name} - EXPIRED`, 'expired row says EXPIRED');
    const activeRows = child(locksTree, 'Active (2)').children ?? [];
    assertEqual(JSON.stringify(activeRows.map((r) => r.label).sort()), JSON.stringify([BARE_FILE, LIVE_FILE].sort()), 'live locks stay active');
    for (const row of activeRows) {
      assertOk(/^.+ - \d+s$/u.test(row.description ?? ''), `active row counts down: ${String(row.description)}`);
    }

    const agentRow = child(api.getAgentsTreeSnapshot(), owner.name);
    const agentChildren = agentRow.children ?? [];
    assertEqual(child(agentChildren, EXPIRED_FILE).description, 'EXPIRED', 'agent tree marks the expired lock');
    assertOk(/^\d+s \(edit-\/expiry\/live\.ts\)$/u.test(child(agentChildren, LIVE_FILE).description ?? ''), 'live lock: countdown and reason');
    assertOk(/^\d+s$/u.test(child(agentChildren, BARE_FILE).description ?? ''), 'reason-less lock: bare countdown');
    assertEqual(api.getLocks().length, 3, 'store still holds all three locks');
  });
});
