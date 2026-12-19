/// [AGENT-TAGS] SQLite agent tags: read them onto identities, replace an agent's set.

import type Database from "better-sqlite3";

import {
  type AgentIdentity,
  type DbError,
  ERR_NOT_FOUND,
  type Logger,
  type Result,
  type TooManyCooksDb,
  normalizeTags,
  success,
  error,
} from "too-many-cooks-core";

import { asyncDbOp, attempt, toRow, toRows } from "./shared.js";

/** Every tag, alphabetical. */
const SQL_ALL_TAGS: string = "SELECT agent_name, tag FROM agent_tags ORDER BY tag";

/** Does the agent exist (active or not)? */
const SQL_AGENT_EXISTS: string = "SELECT 1 AS found FROM identity WHERE agent_name = ? AND agent_name <> '*'";

/** Drop an agent's tags. */
const SQL_CLEAR_TAGS: string = "DELETE FROM agent_tags WHERE agent_name = ?";

/** Add one tag to an agent. */
const SQL_INSERT_TAG: string = "INSERT INTO agent_tags (agent_name, tag) VALUES (?, ?)";

/** Each agent's tags, alphabetical. */
const tagsByAgent = (db: Database.Database): ReadonlyMap<string, readonly string[]> => {
  const byAgent: Map<string, string[]> = new Map<string, string[]>();
  for (const row of toRows(db.prepare(SQL_ALL_TAGS).all())) {
    const name: string = String(row.agent_name);
    byAgent.set(name, [...(byAgent.get(name) ?? []), String(row.tag)]);
  }
  return byAgent;
};

/** Fills an identity's tags from a tags-by-agent map. */
const tagged = (byAgent: ReadonlyMap<string, readonly string[]>): ((agent: AgentIdentity) => AgentIdentity) =>
  (agent: AgentIdentity): AgentIdentity => ({ ...agent, tags: byAgent.get(agent.agentName) ?? [] });

/** The identities with their tags filled in from `agent_tags`. */
export const withTags = (db: Database.Database, agents: readonly AgentIdentity[]): readonly AgentIdentity[] =>
  agents.map(tagged(tagsByAgent(db)));

/** One identity with its tags filled in from `agent_tags`. */
export const withAgentTags = (db: Database.Database, agent: AgentIdentity): AgentIdentity => tagged(tagsByAgent(db))(agent);

/** Replace the agent's tags in one transaction. */
const replaceTags = (db: Database.Database, agentName: string, tags: readonly string[]): void => {
  db.transaction((): void => {
    db.prepare(SQL_CLEAR_TAGS).run(agentName);
    const insert: Database.Statement = db.prepare(SQL_INSERT_TAG);
    for (const tag of tags) {
      insert.run(agentName, tag);
    }
  })();
};

/** Validate, then replace an agent's tags; returns the stored set. `[]` clears them. */
const setAgentTags = (
  db: Database.Database,
  log: Logger,
  agentName: string,
  raw: readonly unknown[]
): Result<readonly string[], DbError> => {
  const tags: Result<readonly string[], DbError> = normalizeTags(raw);
  if (!tags.ok) {
    return tags;
  }
  return attempt((): Result<readonly string[], DbError> => {
    if (toRow(db.prepare(SQL_AGENT_EXISTS).get(agentName)) === undefined) {
      return error({ code: ERR_NOT_FOUND, message: "Agent not found" });
    }
    replaceTags(db, agentName, tags.value);
    log.info(`Tags set for ${agentName}: ${tags.value.join(",")}`);
    return success(tags.value);
  });
};

/** Build tag operations. */
export const createTagOps = (db: Database.Database, log: Logger): Pick<TooManyCooksDb, "setAgentTags"> => ({
  setAgentTags: asyncDbOp(setAgentTags, db, log),
});
