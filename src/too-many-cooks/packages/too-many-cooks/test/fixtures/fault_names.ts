/// Names shared by fault_injector.ts (inside the server) and the tests that
/// assert on its faults, kept apart so tests never load the injector itself.

import { join } from "node:path";

/** Requests carrying this header have their MCP handler reject. */
export const FAULT_HEADER = "x-tmc-test-fault";
export const REQUEST_FAULT_MESSAGE = "injected-request-failure";
export const DB_OPEN_FAULT_MESSAGE = "injected-db-open-failure";
export const LISTEN_FAULT_CODE = "EACCES";

const INJECTOR: string = join(import.meta.dirname, "fault_injector.ts");

/** Environment for a spawned server with the injector loaded and `fault` (if any) armed. */
export const faultInjectorEnv = (fault?: string): NodeJS.ProcessEnv => ({
  ...process.env,
  NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import tsx --import ${INJECTOR}`,
  ...(fault === undefined ? {} : { TMC_TEST_FAULT: fault }),
});
