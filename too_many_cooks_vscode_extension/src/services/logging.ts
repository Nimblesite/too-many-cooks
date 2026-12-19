// Shared logger signature used by services and command handlers.

/** Structured logger signature: one already-formatted message per call. */
export type LogFn = (msg: string) => void;

/** Run `work` without awaiting it; a rejection is logged under `label`, never lost. */
export function runDetached(work: PromiseLike<unknown>, log: LogFn, label: string): void {
  Promise.resolve(work).catch((err: unknown): void => { log(`${label}: ${String(err)}`); });
}
