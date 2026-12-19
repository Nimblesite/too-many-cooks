// [CONN-LOCAL-SPAWN] A local server that never answers is reported after the
// startup timeout, and one that ignores SIGTERM is SIGKILLed after the grace
// period on disconnect — the extension never leaves it running.

import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import { type ConnectionManager, type LocalLaunchSpec, createConnectionManager } from '../../src/services/connectionManager';
import { assertEqual, assertOk, waitForCondition } from './testHelpers';

const TEST_TIMEOUT_MS: number = 40000;
const STARTUP_TIMEOUT_TEXT: string = 'Local server did not start within 15000ms';
/** Answers nothing, ignores SIGTERM: only SIGKILL stops it. Reports its PID. */
const STUBBORN_SERVER: string = '#!/bin/sh\necho $$ > "$TMC_WORKSPACE/pid"\ntrap \'\' TERM\nwhile :; do sleep 1; done\n';
const EXECUTABLE: number = 0o755;
/** Longer than the extension's 3 s SIGTERM grace period. */
const KILL_WAIT_MS: number = 10000;

/** A port nothing listens on right now. */
async function freePort(): Promise<number> {
  return await new Promise<number>((resolve: (port: number) => void, reject: (err: Error) => void): void => {
    const probe: net.Server = net.createServer();
    probe.once('error', reject);
    probe.listen(0, (): void => {
      const address: string | net.AddressInfo | null = probe.address();
      const port: number = typeof address === 'object' && address !== null ? address.port : 0;
      probe.close((): void => { resolve(port); });
    });
  });
}

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

suite('Local server that never starts', () => {
  test('startup times out, then disconnect escalates SIGTERM to SIGKILL', async function stubbornServer(): Promise<void> {
    this.timeout(TEST_TIMEOUT_MS);
    const ws: string = fs.mkdtempSync(path.join(os.tmpdir(), 'tmc-stubborn-'));
    const script: string = path.join(ws, 'stubborn-server');
    fs.writeFileSync(script, STUBBORN_SERVER, { mode: EXECUTABLE });
    const logs: string[] = [];
    const manager: ConnectionManager = createConnectionManager(ws, (line: string): void => { logs.push(line); }, async (): Promise<LocalLaunchSpec> => {
      return await Promise.resolve({ args: [], command: script });
    });
    try {
      let failure: string = '';
      try { await manager.startLocal(await freePort()); } catch (err: unknown) { failure = String(err); }
      assertOk(failure.includes(STARTUP_TIMEOUT_TEXT), `startup timeout reported: ${failure}`);
      assertEqual(manager.getMode(), 'disconnected', 'never marked local');
      const pid: number = Number(fs.readFileSync(path.join(ws, 'pid'), 'utf-8').trim());
      assertOk(alive(pid), 'the stubborn server is still running after the timeout');

      manager.disconnect();
      await waitForCondition(() => logs.some((line: string) => line.includes('Grace period expired, sending SIGKILL')), 'SIGKILL escalation', KILL_WAIT_MS);
      await waitForCondition(() => !alive(pid), 'stubborn server gone', KILL_WAIT_MS);
      assertOk(logs.some((line: string) => line.includes('Sending SIGTERM to local server')), 'SIGTERM tried first');
      await waitForCondition(() => logs.some((line: string) => line.includes('Local server exited')), 'exit logged', KILL_WAIT_MS);
    } finally {
      fs.rmSync(ws, { recursive: true, force: true });
    }
  });
});
