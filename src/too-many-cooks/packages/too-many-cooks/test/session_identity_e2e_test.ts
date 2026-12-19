/// [SESSION-IDENTITY-BIND] [TOOL-WHOAMI] Issues #64, #9, #10:
/// Wire E2E tests over real MCP Streamable HTTP verifying:
/// 1. A bound session rejects a second `register` for another agent or name reset (#64).
/// 2. A bound session rejects a conflicting `agent_key` across lock/message/plan/status (#9).
/// 3. `register { action: "whoami" }` returns the bound agent name without ever leaking the key (#10).

import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert";

import {
  type SpawnedServer,
  buildBaseUrl,
  resetServerViaAdmin,
  spawnServer,
  stopAndRemove,
  waitForServer,
} from "./support/server_process.js";
import { type ClientInfo, type McpHttpClient, clientFactory } from "./support/mcp_http.js";
import { assertDefined } from "./support/assertions.js";
import {
  getRecordArrayField,
  getRecordField,
  getStringField,
  parseJsonRecord,
} from "./support/json.js";
import { firstContentText } from "./support/integration_server.js";

const TEST_PORT: number = 4069;
const BASE_URL: string = buildBaseUrl(TEST_PORT);
const TMP_PREFIX: string = "/tmp/tmc-session-identity-e2e-";
const CLIENT_INFO: ClientInfo = { name: "session-identity-e2e", version: "1.0.0" };

const PARENT_NAME: string = "parent-A";
const CHILD_NAME: string = "child-B";
const PEER_NAME: string = "agent-B";
const AGENT_C: string = "agent-C";
const AGENT_D: string = "agent-D";
const UNAUTHORIZED_CODE: string = "UNAUTHORIZED";
const PARENT_LOCK_FILE: string = "/w/parent.ts";
const HIJACK_LOCK_FILE: string = "/w/hijack.ts";
const OWN_LOCK_FILE: string = "/w/own.ts";

type RegisteredSession = {
  readonly client: McpHttpClient;
  readonly name: string;
  readonly key: string;
};

describe("[SESSION-IDENTITY-BIND] [TOOL-WHOAMI] wire E2E (#64, #9, #10)", () => {
  let spawned: SpawnedServer | undefined;
  const newClient = clientFactory(BASE_URL, CLIENT_INFO);

  before(async () => {
    spawned = spawnServer({ port: TEST_PORT, tmpPrefix: TMP_PREFIX });
    await waitForServer(BASE_URL);
  });

  after(async () => {
    if (spawned !== undefined) {
      await stopAndRemove({ proc: spawned.proc, workspace: spawned.workspace });
    }
  });

  beforeEach(async () => {
    await resetServerViaAdmin(BASE_URL);
  });

  const openBoundSession = async (name: string): Promise<RegisteredSession> => {
    const client: McpHttpClient = newClient();
    await client.initSession();
    const reg: Record<string, unknown> = parseJsonRecord(await client.callTool("register", { name }));
    return { client, name, key: getStringField(reg, "agent_key") };
  };

  const expectToolError = async (
    client: McpHttpClient,
    tool: string,
    args: Record<string, unknown>,
    label: string,
  ): Promise<Record<string, unknown>> => {
    const raw: Record<string, unknown> = await client.callToolRaw(tool, args);
    assert.strictEqual(raw.isError, true, `${label}: expected isError=true`);
    return parseJsonRecord(firstContentText(raw));
  };

  it("#64: bound session rejects second register and preserves parent identity", async () => {
    const parent = await openBoundSession(PARENT_NAME);
    const peer = await openBoundSession(PEER_NAME);

    // Sub-agent sharing parent's MCP session tries to register as child-B -> REJECTED.
    const childErr = await expectToolError(
      parent.client,
      "register",
      { name: CHILD_NAME },
      "sub-agent register with new name",
    );
    assert.strictEqual(childErr.code, UNAUTHORIZED_CODE, "rebind rejection uses UNAUTHORIZED");

    // Re-registering the parent's own name on the same bound session -> REJECTED (would reset key).
    const sameNameErr = await expectToolError(
      parent.client,
      "register",
      { name: PARENT_NAME },
      "re-register same name on bound session",
    );
    assert.strictEqual(sameNameErr.code, UNAUTHORIZED_CODE, "same-name reset on bound session rejected");

    // Attempting to reconnect with peer's key on parent's session -> REJECTED.
    const foreignKeyErr = await expectToolError(
      parent.client,
      "register",
      { key: peer.key },
      "reconnect with foreign key on bound session",
    );
    assert.strictEqual(foreignKeyErr.code, UNAUTHORIZED_CODE, "foreign key reconnect rejected");

    // Parent acquires a lock with no agent_key -> MUST still be owned by parent-A!
    const lockRes = parseJsonRecord(
      await parent.client.callTool("lock", { action: "acquire", file_path: PARENT_LOCK_FILE }),
    );
    assert.strictEqual(lockRes.acquired, true, "parent acquires lock");
    const lock = getRecordField(lockRes, "lock");
    assert.strictEqual(lock.agent_name, PARENT_NAME, "lock stays attributed to parent-A");

    // Parent sends a message with no agent_key -> peer receives it from parent-A!
    const sendRes = parseJsonRecord(
      await parent.client.callTool("message", {
        action: "send",
        to_agent: PEER_NAME,
        content: "from parent",
      }),
    );
    assert.strictEqual(sendRes.sent, true, "parent sends message");
    const peerInbox = parseJsonRecord(
      await peer.client.callTool("message", { action: "get" }),
    );
    const msgs = getRecordArrayField(peerInbox, "messages");
    assert.strictEqual(msgs.length, 1, "peer receives one message");
    assert.strictEqual(msgs[0]?.from_agent, PARENT_NAME, "message from_agent is parent-A");

    // Idempotent reconnect with the SAME bound key on the same session stays allowed.
    const sameKeyRes = parseJsonRecord(
      await parent.client.callTool("register", { key: parent.key }),
    );
    assert.strictEqual(sameKeyRes.agent_name, PARENT_NAME, "same-key reconnect keeps parent-A");
  });

  it("#9: bound session rejects a conflicting agent_key on lock, message, plan, and status", async () => {
    const sessionC = await openBoundSession(AGENT_C);
    const sessionD = await openBoundSession(AGENT_D);

    // Session C passes D's key to lock acquire -> UNAUTHORIZED, lock NOT acquired.
    const lockErr = await expectToolError(
      sessionC.client,
      "lock",
      { action: "acquire", file_path: HIJACK_LOCK_FILE, agent_key: sessionD.key },
      "lock with foreign key",
    );
    assert.strictEqual(lockErr.code, UNAUTHORIZED_CODE);
    const queryHijack = parseJsonRecord(
      await sessionC.client.callTool("lock", { action: "query", file_path: HIJACK_LOCK_FILE }),
    );
    assert.strictEqual(queryHijack.locked, false, "rejected foreign-key lock must not be created");

    // Session C passes D's key to message send -> UNAUTHORIZED, no message created.
    const msgErr = await expectToolError(
      sessionC.client,
      "message",
      { action: "send", to_agent: AGENT_C, content: "spoofed", agent_key: sessionD.key },
      "message with foreign key",
    );
    assert.strictEqual(msgErr.code, UNAUTHORIZED_CODE);
    const inboxC = parseJsonRecord(await sessionC.client.callTool("message", { action: "get" }));
    assert.strictEqual(getRecordArrayField(inboxC, "messages").length, 0, "spoofed message must not exist");

    // Session C passes D's key to plan update -> UNAUTHORIZED, D has no plan.
    const planErr = await expectToolError(
      sessionC.client,
      "plan",
      { action: "update", goal: "spoof", current_task: "spoof", agent_key: sessionD.key },
      "plan with foreign key",
    );
    assert.strictEqual(planErr.code, UNAUTHORIZED_CODE);
    const planD = parseJsonRecord(
      await sessionD.client.callTool("plan", { action: "get", agent_name: AGENT_D }),
    );
    assert.strictEqual(planD.plan, null, "spoofed plan must not be stored");

    // Session C passes D's key to status -> UNAUTHORIZED.
    const statusErr = await expectToolError(
      sessionC.client,
      "status",
      { agent_key: sessionD.key },
      "status with foreign key",
    );
    assert.strictEqual(statusErr.code, UNAUTHORIZED_CODE);

    // Passing own key explicitly on Session C succeeds.
    const ownLock = parseJsonRecord(
      await sessionC.client.callTool("lock", {
        action: "acquire",
        file_path: OWN_LOCK_FILE,
        agent_key: sessionC.key,
      }),
    );
    assert.strictEqual(ownLock.acquired, true, "own key accepted on bound session");
    assert.strictEqual(getRecordField(ownLock, "lock").agent_name, AGENT_C);

    const ownStatus = parseJsonRecord(
      await sessionC.client.callTool("status", { agent_key: sessionC.key }),
    );
    assertDefined(ownStatus.messages, "own key accepted on status");
  });

  it("#10: register action=whoami returns bound identity and never leaks the key", async () => {
    // Unbound session -> error (not_registered).
    const unbound = newClient();
    await unbound.initSession();
    const unboundErr = await expectToolError(
      unbound,
      "register",
      { action: "whoami" },
      "whoami on unbound session",
    );
    assert.ok(
      getStringField(unboundErr, "error").includes("not_registered"),
      `unbound whoami must report not_registered, got ${JSON.stringify(unboundErr)}`,
    );

    // Bound session -> returns agent_name, NEVER agent_key.
    const sessionC = await openBoundSession(AGENT_C);
    const rawWhoami: string = await sessionC.client.callTool("register", { action: "whoami" });
    assert.strictEqual(rawWhoami.includes(sessionC.key), false, "whoami must NEVER leak the key");
    const parsedWhoami = parseJsonRecord(rawWhoami);
    assert.strictEqual(parsedWhoami.agent_name, AGENT_C);
    assert.strictEqual("agent_key" in parsedWhoami, false, "whoami payload must omit agent_key");

    // whoami combined with name or key is rejected.
    await expectToolError(
      sessionC.client,
      "register",
      { action: "whoami", name: AGENT_D },
      "whoami with name",
    );
    await expectToolError(
      sessionC.client,
      "register",
      { action: "whoami", key: sessionC.key },
      "whoami with key",
    );

    // Fresh session that reconnects with key -> whoami returns the reconnected agent name, no key.
    const reconnected = newClient();
    await reconnected.initSession();
    const reconJson = parseJsonRecord(
      await reconnected.callTool("register", { key: sessionC.key }),
    );
    assert.strictEqual(reconJson.agent_name, AGENT_C);
    const reconWhoamiRaw: string = await reconnected.callTool("register", { action: "whoami" });
    assert.strictEqual(reconWhoamiRaw.includes(sessionC.key), false, "reconnected whoami never leaks key");
    assert.strictEqual(parseJsonRecord(reconWhoamiRaw).agent_name, AGENT_C);
  });
});
