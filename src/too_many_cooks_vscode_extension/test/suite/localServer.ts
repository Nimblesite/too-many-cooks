// Shared by the E2E tests that drive a server the extension spawns itself:
// poll its /admin/status and wait on conditions slower than the event timeout.

import { isRecord } from '../../src/state/models-json.gen';
import { runAndAcceptFirst } from './quickPick';

/** A cold bundled binary creates its database before it answers. */
export const SPAWN_TIMEOUT_MS: number = 60000;
const POLL_MS: number = 200;
const CHOOSE_CONNECTION: string = 'tooManyCooks.chooseConnection';
/** The collections every /admin/status payload carries. */
export const STATUS_KEYS: readonly string[] = ['agents', 'locks', 'plans', 'messages'];

/** Poll `check` until it holds or SPAWN_TIMEOUT_MS passes. */
export async function until(check: () => Promise<boolean>, message: string): Promise<void> {
  const deadline: number = Date.now() + SPAWN_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (await check()) { return; }
    await new Promise<void>((resolve: () => void): void => { setTimeout(resolve, POLL_MS); });
  }
  throw new Error(`Timed out: ${message}`);
}

/** The status payload of the server on `port`, or null while nothing answers as one. */
export async function serverStatus(port: number): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await (await fetch(`http://localhost:${String(port)}/admin/status`)).json();
    return isRecord(body) ? body : null;
  } catch {
    return null;
  }
}

/** Run "Choose Connection Mode" and press Enter on its first row, Start Local Server. */
export async function pickStartLocalServer(): Promise<void> {
  await runAndAcceptFirst(CHOOSE_CONNECTION, SPAWN_TIMEOUT_MS);
}
