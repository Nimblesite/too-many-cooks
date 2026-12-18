// [VSIX-SORT] E2E: the File Locks tree lists active locks soonest-to-expire
// first (tie: filePath), and re-sorts live when a renew pushes a lock's expiry out.

import {
  acquireLock,
  missingAgent,
  passMillisecond,
  registerAgents,
  renewLock,
  useLiveServerSuite,
} from './agentScenario';
import { assertEqual, resetAndDrainAgents, waitForCondition } from './testHelpers';
import type { TestAPI } from '../../src/testApi';

const LOCK_EARLY = '/sort/zeta-early.ts';
const LOCK_MIDDLE = '/sort/alpha-middle.ts';
const LOCK_LATE = '/sort/mid-late.ts';

/** Active lock rows in tree order (file paths only). */
function lockOrder(api: TestAPI): readonly string[] {
  return api.getLocksTreeSnapshot().flatMap((category) => (category.children ?? []).map((row) => row.label));
}

/** Wait until the Locks tree shows exactly `expected`, top to bottom. */
async function expectLockOrder(api: TestAPI, expected: readonly string[], label: string): Promise<void> {
  const want = JSON.stringify(expected);
  await waitForCondition(() => JSON.stringify(lockOrder(api)) === want, `${label}: ${want}`);
  assertEqual(JSON.stringify(lockOrder(api)), want, label);
}

suite('Locks tree — sorted by expiry', () => {
  useLiveServerSuite();

  test('soonest-to-expire lock is first and a renew moves it to the end', async () => {
    const api = await resetAndDrainAgents();
    const [owner = missingAgent('owner'), other = missingAgent('other')] = await registerAgents(['lock-sort-a', 'lock-sort-b']);

    // Acquired in expiry order; paths deliberately NOT alphabetical, so a path sort would fail.
    await acquireLock(owner, LOCK_EARLY);
    await passMillisecond();
    await acquireLock(other, LOCK_MIDDLE);
    await passMillisecond();
    await acquireLock(owner, LOCK_LATE);
    await expectLockOrder(api, [LOCK_EARLY, LOCK_MIDDLE, LOCK_LATE], 'acquisition = expiry order');

    // Renewing the earliest lock pushes its expiry past the others.
    await passMillisecond();
    await renewLock(owner, LOCK_EARLY);
    await expectLockOrder(api, [LOCK_MIDDLE, LOCK_LATE, LOCK_EARLY], 'renewed lock moves last');

    // Renewing the middle one moves it after the renewed early lock.
    await passMillisecond();
    await renewLock(other, LOCK_MIDDLE);
    await expectLockOrder(api, [LOCK_LATE, LOCK_EARLY, LOCK_MIDDLE], 'second renew moves last');

    const expiries = lockOrder(api).map((path) => api.getLocks().find((lock) => lock.filePath === path)?.expiresAt ?? 0);
    assertEqual(JSON.stringify(expiries), JSON.stringify([...expiries].sort((left, right) => left - right)), 'rows ascend by expiresAt');
    assertEqual(api.getLocks().length, 3, 'store still holds three locks');
  });
});
