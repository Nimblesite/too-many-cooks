/// Tests for status tool handler (direct import, not via spawned server). [TOOL-STATUS]

import { describe, it } from "node:test";
import assert from "node:assert";
import {
  createStatusHandler,
} from "too-many-cooks-core";
import { bindTestDb, registerAgent } from "./support/db_fixture.js";
import {
  createTestLogger,
  parseToolJson,
  statusMessagesOverview,
} from "./support/handlers.js";
import { assertArrayFieldCount } from "./support/assertions.js";
import { getNumberField, getRecordArrayField, getRecordField } from "./support/json.js";

const TEST_DB_PATH = ".test_status_handler.db";

/** Expected agent/lock/plan counts plus message-overview counts. */
type StatusCounts = {
  readonly agents: number;
  readonly locksTotal: number;
  readonly locksMine: number;
  readonly locksOthers: number;
  readonly plansTotal: number;
  readonly hasMyPlan: boolean;
  readonly plansOthers: number;
  readonly total: number;
  readonly unread: number;
  readonly recent: number;
};

describe("status handler", () => {
  const testDb = bindTestDb(TEST_DB_PATH);

  /** Runs the status handler with `args` and asserts every count. */
  const assertStatusCounts = async (
    args: Record<string, unknown>,
    expected: StatusCounts,
  ): Promise<void> => {
    const handler = createStatusHandler(testDb.db(), createTestLogger());
    const result = await handler(args, {});
    assert.strictEqual(result.isError, false);
    const parsed = parseToolJson(result);
    assertArrayFieldCount(parsed, "agents", expected.agents);
    // [STATUS-SCOPED] Issue #42: caller's own locks/plan in full, others as counts.
    const locks = getRecordField(parsed, "locks");
    assert.strictEqual(getNumberField(locks, "total"), expected.locksTotal);
    assert.strictEqual(getRecordArrayField(locks, "mine").length, expected.locksMine);
    assert.strictEqual(getNumberField(locks, "others"), expected.locksOthers);
    const plans = getRecordField(parsed, "plans");
    assert.strictEqual(getNumberField(plans, "total"), expected.plansTotal);
    assert.strictEqual("mine" in plans, expected.hasMyPlan);
    assert.strictEqual(getNumberField(plans, "others"), expected.plansOthers);
    // [STATUS-BOUNDED] Issues #41/#42: messages is a bounded overview, not a flat array.
    const messages = statusMessagesOverview(result);
    assert.strictEqual(messages.total, expected.total);
    assert.strictEqual(messages.unread, expected.unread);
    assert.strictEqual(Array.isArray(messages.recent), true);
    assert.strictEqual(messages.recent.length, expected.recent);
  };

  it("returns empty status for fresh db", async () => {
    await assertStatusCounts({}, {
      agents: 0,
      locksTotal: 0,
      locksMine: 0,
      locksOthers: 0,
      plansTotal: 0,
      hasMyPlan: false,
      plansOthers: 0,
      total: 0,
      unread: 0,
      recent: 0,
    });
  });

  it("returns populated scoped status after registrations and actions", async () => {
    const db = testDb.db();
    // Register agents
    const agent1 = await registerAgent(db, "status-agent-1");
    const agent2 = await registerAgent(db, "status-agent-2");

    // Create some locks
    await db.acquireLock("/status/file.ts", agent1.agentName, agent1.agentKey, "testing", 60000);

    // Create plans
    await db.updatePlan(agent1.agentName, agent1.agentKey, "Goal 1", "Task 1");

    // Send messages
    await db.sendMessage(agent1.agentName, agent1.agentKey, agent2.agentName, "hello");

    // [MSG-PRIVACY] Issue #11 + [STATUS-SCOPED] Issue #42:
    // agent2 sees agent1's lock/plan as counts (`others: 1`) and sees its own unread message header.
    await assertStatusCounts(
      { agent_key: agent2.agentKey },
      {
        agents: 2,
        locksTotal: 1,
        locksMine: 0,
        locksOthers: 1,
        plansTotal: 1,
        hasMyPlan: false,
        plansOthers: 1,
        total: 1,
        unread: 1,
        recent: 1,
      },
    );
    // agent1 sees its own lock & plan in full (`mine`), 0 others.
    await assertStatusCounts(
      { agent_key: agent1.agentKey },
      {
        agents: 2,
        locksTotal: 1,
        locksMine: 1,
        locksOthers: 0,
        plansTotal: 1,
        hasMyPlan: true,
        plansOthers: 0,
        total: 1,
        unread: 0,
        recent: 0,
      },
    );
  });
});
