/// SQLite runner for the TooManyCooksDb contract test suite.
///
/// Every TooManyCooksDb backend runs this same contract suite. If these
/// pass, the SQLite implementation conforms to the interface contract.

import { runDbContractTests } from "too-many-cooks-core";
import { freshTestDb } from "./support/db_fixture.js";
import { deleteIfExists } from "./support/fs_helpers.js";

const TEST_DB_PATH = ".test_contract.db";

runDbContractTests(async () => {
  const { db } = freshTestDb(TEST_DB_PATH);
  return await Promise.resolve({
    db,
    cleanup: async () => {
      await db.close();
      deleteIfExists(TEST_DB_PATH);
    },
  });
});
