// Lock expiry timing shared by the agents view and the locks view. [LOCK-EXPIRE]

import type { FileLock } from '../../state/types';
import { MS_PER_SECOND } from './relativeTime';

/** Remaining lifetime in seconds for `lock` at `now`. */
export function getLockExpiresIn(lock: Readonly<FileLock>, now: number): number {
  return Math.max(0, Math.round((lock.expiresAt - now) / MS_PER_SECOND));
}
