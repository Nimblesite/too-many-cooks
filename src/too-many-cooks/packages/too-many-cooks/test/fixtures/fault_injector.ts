/// [SERVER-CRASH-LOG] [SERVER-STARTUP-FAULTS] Test-only fault injector, loaded
/// into the real server via NODE_OPTIONS (the server itself has no test hooks).
///
/// Always: on SIGUSR2 it raises, each on its own tick, an EPIPE thrown and an
/// EPIPE rejected (both must be swallowed, [SERVER-EPIPE]), an uncaught
/// exception and an unhandled rejection (both must be logged fatal).
///
/// TMC_TEST_FAULT picks one environment fault the server must survive or
/// refuse cleanly: see FAULTS below.

import fs from "node:fs";
import net from "node:net";
import process from "node:process";
import { syncBuiltinESMExports } from "node:module";
import { setImmediate } from "node:timers";

import Database from "better-sqlite3";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

import { DB_OPEN_FAULT_MESSAGE, FAULT_HEADER, LISTEN_FAULT_CODE, REQUEST_FAULT_MESSAGE } from "./fault_names.js";

const INJECT_SIGNAL = "SIGUSR2";
const EPIPE_MESSAGE = "injected-epipe";
const UNCAUGHT_MESSAGE = "injected-uncaught";
const REJECTION_MESSAGE = "injected-rejection";
const MIGRATOR_SUFFIXES: readonly string[] = ["/DataProviderMigrate", "/DataProviderMigrate.exe"];
const SCHEMA_SUFFIX = "schema/tmc-schema.yaml";
const FOREIGN_KEYS_PRAGMA = "foreign_keys = ON";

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

/** Make `existsSync` report false for paths ending in any of `suffixes`. */
const hidePaths = (suffixes: readonly string[]): void => {
  const real: typeof fs.existsSync = fs.existsSync;
  fs.existsSync = (path: fs.PathLike): boolean =>
    !suffixes.some((suffix: string): boolean => String(path).endsWith(suffix)) && real(path);
  syncBuiltinESMExports();
};

/** Calls the original prototype method `name` on a given receiver. */
type Original = (self: unknown, args: readonly unknown[]) => unknown;

const originalOf = (proto: object, name: string): Original => {
  const fn: unknown = Object.getOwnPropertyDescriptor(proto, name)?.value;
  if (typeof fn !== "function") { throw new Error(`fault_injector: no ${name} to wrap`); }
  return (self: unknown, args: readonly unknown[]): unknown => Reflect.apply(fn, self, args);
};

/** The DB file opens, then enabling foreign keys throws. */
const breakDbOpen = (): void => {
  const real: Original = originalOf(Database.prototype, "pragma");
  Database.prototype.pragma = function pragma(this: Database.Database, ...args: Parameters<Database.Database["pragma"]>): unknown {
    if (args[0] === FOREIGN_KEYS_PRAGMA) { throw new Error(DB_OPEN_FAULT_MESSAGE); }
    return real(this, args);
  };
};

/** Every bind fails with EACCES (a privileged port on Linux), never EADDRINUSE. */
const breakListen = (): void => {
  net.Server.prototype.listen = function listen(this: net.Server): net.Server {
    setImmediate((): void => { this.emit("error", Object.assign(new Error(LISTEN_FAULT_CODE), { code: LISTEN_FAULT_CODE })); });
    return this;
  };
};

/** MCP requests carrying FAULT_HEADER reject inside the route handler. */
const breakFlaggedRequests = (): void => {
  const real: Original = originalOf(StreamableHTTPServerTransport.prototype, "handleRequest");
  StreamableHTTPServerTransport.prototype.handleRequest = async function handleRequest(
    this: StreamableHTTPServerTransport,
    ...args: Parameters<StreamableHTTPServerTransport["handleRequest"]>
  ): Promise<void> {
    if (args[0].headers[FAULT_HEADER] !== undefined) { throw new Error(REQUEST_FAULT_MESSAGE); }
    await Promise.resolve(real(this, args));
  };
};

const FAULTS: Readonly<Record<string, () => void>> = {
  "db-open": breakDbOpen,
  "listen": breakListen,
  "no-migrator": (): void => { hidePaths(MIGRATOR_SUFFIXES); },
  "no-schema": (): void => { hidePaths([SCHEMA_SUFFIX]); },
  "request": breakFlaggedRequests,
};

FAULTS[process.env.TMC_TEST_FAULT ?? ""]?.();
