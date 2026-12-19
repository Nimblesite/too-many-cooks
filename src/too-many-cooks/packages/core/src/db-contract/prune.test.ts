/// [ADMIN-PRUNE] contract tests: adminPrune deletes idle agents (FK cascade
/// takes their locks, plans and messages) and every message older than the cutoff.

import { it } from "node:test";
import assert from "node:assert/strict";

import type { AgentRegistration, Message } from "../types.gen.js";
import {
  BROADCAST_RECIPIENT,
  DEFAULT_LOCK_TIMEOUT_MS,
  acquireLockAs,
  assertError,
  assertOk,
  cleanupInstance,
  describeSuite,
  freshInstance,
  registerAgent,
  unwrap,
} from "./setup.test.js";
import type { DbFactory, DbInstance } from "./setup.test.js";

/** Messages created before the cutoff; every one must be pruned. */
const OLD_MESSAGES: readonly string[] = ["stale-to-live", "live-to-stale", "old-live-chatter", "old-broadcast"];

/** Message created after the cutoff between live agents; must survive. */
const NEW_MESSAGE: string = "new-live-chatter";

/** [ADMIN-PRUNE-CONNECTED] No agent has an open session. */
const NO_KEEP: readonly string[] = [];

/** Unregistered recipient: auto-created by its first (old) admin message, never active. */
const GHOST_PEER: string = "ghost-peer";

/** Messages created after the cutoff to idle recipients; both must survive. */
const NEW_TO_STALE: string = "new-to-stale";
const NEW_TO_GHOST: string = "new-to-ghost";

/** Broadcast sent after the prune proves the `*` sentinel survived. */
const POST_PRUNE_BROADCAST: string = "post-prune-broadcast";

/** Cutoff that predates every row, so pruning with it removes nothing. */
const EPOCH_CUTOFF: number = 0;

/** Agents seeded by the scenario. */
type PruneAgents = {
  readonly stale: AgentRegistration;
  readonly live: AgentRegistration;
  readonly live2: AgentRegistration;
};

/** Yield to the event loop until the wall clock has moved past `cutoff`. */
const passCutoff = async (cutoff: number): Promise<void> => {
  while (Date.now() <= cutoff) {
    await new Promise<void>((resolve: () => void): void => { setImmediate(resolve); });
  }
};

/** Send a message and fail the test on error. */
const send = async (inst: DbInstance, from: AgentRegistration, to: string, content: string): Promise<void> => {
  unwrap(await inst.db.sendMessage(from.agentName, from.agentKey, to, content));
};

/** Seed stale activity, return the cutoff, then seed live activity after it. */
const seedScenario = async (inst: DbInstance): Promise<{ readonly agents: PruneAgents; readonly cutoff: number }> => {
  const agents: PruneAgents = {
    stale: await registerAgent(inst, "stale"),
    live: await registerAgent(inst, "live"),
    live2: await registerAgent(inst, "live2"),
  };
  await acquireLockAs(inst, agents.stale, "stale.ts", DEFAULT_LOCK_TIMEOUT_MS);
  unwrap(await inst.db.updatePlan(agents.stale.agentName, agents.stale.agentKey, "stale goal", "stale task"));
  await send(inst, agents.stale, agents.live.agentName, "stale-to-live");
  await send(inst, agents.live, agents.stale.agentName, "live-to-stale");
  await send(inst, agents.live, agents.live2.agentName, "old-live-chatter");
  await send(inst, agents.live, BROADCAST_RECIPIENT, "old-broadcast");
  const cutoff: number = Date.now();
  await passCutoff(cutoff);
  unwrap(await inst.db.updatePlan(agents.live.agentName, agents.live.agentKey, "live goal", "live task"));
  unwrap(await inst.db.updatePlan(agents.live2.agentName, agents.live2.agentKey, "live2 goal", "live2 task"));
  await send(inst, agents.live, agents.live2.agentName, NEW_MESSAGE);
  return { agents, cutoff: cutoff + 1 };
};

/** Every message's content, sorted for order-independent comparison. */
const messageContents = async (inst: DbInstance): Promise<readonly string[]> =>
  unwrap(await inst.db.listAllMessages()).map((msg: Message): string => msg.content).sort();

/** Sorted agent names currently listed. */
const agentNames = async (inst: DbInstance): Promise<readonly string[]> =>
  unwrap(await inst.db.listAgents()).map((agent: { readonly agentName: string }): string => agent.agentName).sort();

/** Assert the stale agent and everything it owned are gone. */
const assertStaleGone = async (inst: DbInstance, stale: AgentRegistration): Promise<void> => {
  assertError(await inst.db.authenticate(stale.agentName, stale.agentKey), "UNAUTHORIZED");
  assert.strictEqual(unwrap(await inst.db.queryLock("stale.ts")), null);
  assert.strictEqual(unwrap(await inst.db.listLocks()).length, 0);
  assert.strictEqual(unwrap(await inst.db.getPlan(stale.agentName)), null);
};

/** Assert live agents keep their identity and plans. */
const assertLiveKept = async (inst: DbInstance, agents: PruneAgents): Promise<void> => {
  assertOk(await inst.db.authenticate(agents.live.agentName, agents.live.agentKey));
  assertOk(await inst.db.authenticate(agents.live2.agentName, agents.live2.agentKey));
  assert.strictEqual(unwrap(await inst.db.getPlan(agents.live.agentName))?.goal, "live goal");
  assert.strictEqual(unwrap(await inst.db.getPlan(agents.live2.agentName))?.goal, "live2 goal");
};

/** Run prune contract tests. */
export const runPruneTests = (createTestDb: DbFactory): void => {
  describeSuite(createTestDb, "TooManyCooksDb contract: adminPrune", freshInstance, cleanupInstance, (getInst: () => DbInstance): void => {
    it("adminPrune removes idle agents with their data and old messages only", async (): Promise<void> => {
      const inst: DbInstance = getInst();
      const { agents, cutoff } = await seedScenario(inst);
      assert.deepStrictEqual(await agentNames(inst), ["live", "live2", "stale"]);
      assert.deepStrictEqual(await messageContents(inst), [...OLD_MESSAGES, NEW_MESSAGE].sort());

      assertOk(await inst.db.adminPrune(cutoff, NO_KEEP));

      assert.deepStrictEqual(await agentNames(inst), ["live", "live2"]);
      assert.deepStrictEqual(await messageContents(inst), [NEW_MESSAGE]);
      await assertStaleGone(inst, agents.stale);
      await assertLiveKept(inst, agents);
      await send(inst, agents.live2, BROADCAST_RECIPIENT, POST_PRUNE_BROADCAST);
      assert.deepStrictEqual(await messageContents(inst), [NEW_MESSAGE, POST_PRUNE_BROADCAST]);
    });

    it("adminPrune is idempotent and a cutoff before every row removes nothing", async (): Promise<void> => {
      const inst: DbInstance = getInst();
      const { agents, cutoff } = await seedScenario(inst);

      assertOk(await inst.db.adminPrune(EPOCH_CUTOFF, NO_KEEP));
      assert.deepStrictEqual(await agentNames(inst), ["live", "live2", "stale"]);
      assert.strictEqual((await messageContents(inst)).length, OLD_MESSAGES.length + 1);
      assert.strictEqual(unwrap(await inst.db.listLocks()).length, 1);

      assertOk(await inst.db.adminPrune(cutoff, NO_KEEP));
      assertOk(await inst.db.adminPrune(cutoff, NO_KEEP));
      assert.deepStrictEqual(await agentNames(inst), ["live", "live2"]);
      assert.deepStrictEqual(await messageContents(inst), [NEW_MESSAGE]);
      await assertLiveKept(inst, agents);
    });

    it("[ADMIN-PRUNE-CONNECTED] adminPrune spares agents named in keep, however idle", async (): Promise<void> => {
      const inst: DbInstance = getInst();
      const { agents, cutoff } = await seedScenario(inst);

      assertOk(await inst.db.adminPrune(cutoff, [agents.stale.agentName, "never-registered"]));
      assert.deepStrictEqual(await agentNames(inst), ["live", "live2", "stale"], "the connected idle agent stays");
      assert.deepStrictEqual(await messageContents(inst), [NEW_MESSAGE], "old messages still go");
      assert.strictEqual(unwrap(await inst.db.listLocks()).length, 1, "its lock stays");

      assertOk(await inst.db.adminPrune(cutoff, NO_KEEP));
      assert.deepStrictEqual(await agentNames(inst), ["live", "live2"], "disconnected, it goes");
      await assertStaleGone(inst, agents.stale);
      await assertLiveKept(inst, agents);
    });

    it("adminPrune never cascades away a message newer than the cutoff", async (): Promise<void> => {
      const inst: DbInstance = getInst();
      const idle: AgentRegistration = await registerAgent(inst, "idle");
      const active: AgentRegistration = await registerAgent(inst, "active");
      unwrap(await inst.db.adminSendMessage(active.agentName, GHOST_PEER, "old-to-ghost"));
      const cutoff: number = Date.now();
      await passCutoff(cutoff);
      await send(inst, active, idle.agentName, NEW_TO_STALE);
      unwrap(await inst.db.adminSendMessage(active.agentName, GHOST_PEER, NEW_TO_GHOST));

      assertOk(await inst.db.adminPrune(cutoff + 1, NO_KEEP));

      assert.deepStrictEqual(await messageContents(inst), [NEW_TO_GHOST, NEW_TO_STALE]);
      assertOk(await inst.db.authenticate(idle.agentName, idle.agentKey));
      assertOk(await inst.db.authenticate(active.agentName, active.agentKey));
    });
  });
};
