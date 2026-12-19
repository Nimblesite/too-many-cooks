/// [SERVER-CRASH-LOG] Loaded into the real server via NODE_OPTIONS by
/// server_crash_handlers_test. On SIGUSR2 it raises, each on its own tick: an
/// EPIPE thrown and an EPIPE rejected (both must be swallowed, [SERVER-EPIPE]),
/// an uncaught exception and an unhandled rejection (both must be logged fatal).

import process from "node:process";
import { setImmediate } from "node:timers";

const INJECT_SIGNAL = "SIGUSR2";
const EPIPE_MESSAGE = "injected-epipe";
const UNCAUGHT_MESSAGE = "injected-uncaught";
const REJECTION_MESSAGE = "injected-rejection";

const epipe = (): Error => Object.assign(new Error(EPIPE_MESSAGE), { code: "EPIPE" });

/** Rejected promises nobody handles: the server's unhandledRejection handler must log each. */
const unhandled: Array<Promise<never>> = [];

const rejectUnhandled = (): void => {
  unhandled.push(Promise.reject(new Error(REJECTION_MESSAGE)));
};

const rejectEpipe = (): void => {
  unhandled.push(Promise.reject(epipe()));
};

process.on(INJECT_SIGNAL, (): void => {
  setImmediate((): void => { throw epipe(); });
  setImmediate((): void => { throw new Error(UNCAUGHT_MESSAGE); });
  setImmediate(rejectEpipe);
  setImmediate(rejectUnhandled);
});
