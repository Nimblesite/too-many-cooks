/// [CONN-LOCAL-PORT-IN-USE] Naming the process that holds a port, on every
/// platform: Windows (netstat + tasklist) and POSIX (lsof). Real command output
/// is fed through an injected runner so each platform runs on any CI host; the
/// exact commands run are asserted too.

import { describe, it } from 'node:test';
import assert from 'node:assert';
import { type CommandRunner, describeOccupant } from '../../src/services/portOccupant';

const PORT: number = 4040;
const UNKNOWN: string = 'an unknown process';
const NETSTAT_ARGS: readonly string[] = ['-ano', '-p', 'TCP'];
const LSOF_ARGS: readonly string[] = ['-nP', '-iTCP:4040', '-sTCP:LISTEN', '-Fpc'];
const NETSTAT_OUTPUT: string = [
  '',
  'Active Connections',
  '',
  '  Proto  Local Address          Foreign Address        State           PID',
  '  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1000',
  '  TCP    127.0.0.1:40400        0.0.0.0:0              LISTENING       2222',
  '  TCP    127.0.0.1:4040         127.0.0.1:50000        ESTABLISHED     3333',
  '  TCP    0.0.0.0:4040           0.0.0.0:0              LISTENING       4321',
].join('\r\n');
const TASKLIST_OUTPUT: string = '"too-many-cooks.exe","4321","Console","1","45,000 K"\r\n';

/** A runner that answers from a table and records every call. */
function scripted(answers: Readonly<Record<string, string>>): { readonly calls: string[][]; readonly run: CommandRunner } {
  const calls: string[][] = [];
  async function run(file: string, args: readonly string[]): Promise<{ readonly stdout: string }> {
    calls.push([file, ...args]);
    const stdout: string | undefined = answers[file];
    if (stdout === undefined) { throw new Error(`spawn ${file} ENOENT`); }
    return await Promise.resolve({ stdout });
  }
  return { calls, run };
}

describe('describeOccupant on Windows', () => {
  it('finds the LISTENING row for the exact port, then names the PID via tasklist', async () => {
    const { calls, run } = scripted({ netstat: NETSTAT_OUTPUT, tasklist: TASKLIST_OUTPUT });
    assert.strictEqual(await describeOccupant(PORT, { platform: 'win32', run }), 'too-many-cooks.exe (PID 4321)');
    assert.deepStrictEqual(calls, [['netstat', ...NETSTAT_ARGS], ['tasklist', '/FI', 'PID eq 4321', '/FO', 'CSV', '/NH']]);
  });

  it('a port nobody listens on is unknown, without asking tasklist', async () => {
    const { calls, run } = scripted({ netstat: NETSTAT_OUTPUT, tasklist: TASKLIST_OUTPUT });
    assert.strictEqual(await describeOccupant(PORT + 1, { platform: 'win32', run }), UNKNOWN);
    assert.deepStrictEqual(calls, [['netstat', ...NETSTAT_ARGS]]);
  });

  it('tasklist output without a CSV name keeps the PID and an unknown name', async () => {
    const { run } = scripted({ netstat: NETSTAT_OUTPUT, tasklist: 'INFO: No tasks are running which match the specified criteria.' });
    assert.strictEqual(await describeOccupant(PORT, { platform: 'win32', run }), `${UNKNOWN} (PID 4321)`);
  });

  it('a missing netstat is unknown, never thrown', async () => {
    const { run } = scripted({});
    assert.strictEqual(await describeOccupant(PORT, { platform: 'win32', run }), UNKNOWN);
  });
});

describe('describeOccupant on POSIX', () => {
  it('names the command and PID from lsof field output', async () => {
    const { calls, run } = scripted({ lsof: 'p987\ncnode\nf12\n' });
    assert.strictEqual(await describeOccupant(PORT, { platform: 'linux', run }), 'node (PID 987)');
    assert.deepStrictEqual(calls, [['lsof', ...LSOF_ARGS]]);
  });

  it('lsof with a PID but no command keeps the PID', async () => {
    const { run } = scripted({ lsof: 'p55\n' });
    assert.strictEqual(await describeOccupant(PORT, { platform: 'darwin', run }), `${UNKNOWN} (PID 55)`);
  });

  it('empty lsof output and a missing lsof are both unknown', async () => {
    assert.strictEqual(await describeOccupant(PORT, { platform: 'linux', run: scripted({ lsof: '' }).run }), UNKNOWN);
    assert.strictEqual(await describeOccupant(PORT, { platform: 'linux', run: scripted({}).run }), UNKNOWN);
  });
});
