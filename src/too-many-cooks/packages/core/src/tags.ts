/// [AGENT-TAGS] Tag format and limits: the one source shared by the register
/// tool, the admin route and the DB.

import type { TooManyCooksDb } from "./db-interface.js";
import { type Result, error, success } from "./result.js";
import { type DbError, ERR_VALIDATION } from "./types.js";

/** Longest tag, in characters. */
export const MAX_TAG_LENGTH: number = 30;

/** Most tags one agent may hold. */
export const MAX_TAGS_PER_AGENT: number = 10;

/** A tag is lowercase letters, digits and hyphens, 1 to MAX_TAG_LENGTH long. */
const TAG_PATTERN: RegExp = new RegExp(`^[a-z0-9-]{1,${String(MAX_TAG_LENGTH)}}$`, "u");

/** Prefix that addresses a message to a tag ([MSG-TAGS]). */
export const TAG_ADDRESS_PREFIX: string = "#";

/** A validation failure naming what was wrong. */
const invalid = (message: string): Result<readonly string[], DbError> => error({ code: ERR_VALIDATION, message });

/** Index of the first entry that is not a string matching the tag format after lowercasing; -1 if none. */
const firstBadTag = (raw: readonly unknown[]): number =>
  raw.findIndex((tag: unknown): boolean => typeof tag !== "string" || !TAG_PATTERN.test(tag.toLowerCase()));

/** Lowercased, de-duplicated, sorted tags from entries already known to be strings. */
const canonical = (raw: readonly unknown[]): readonly string[] =>
  [...new Set(raw.map((tag: unknown): string => String(tag).toLowerCase()))].sort();

/** Validate and canonicalise a tag list: an array of 1-30 char `[a-z0-9-]` tags (any case), at most 10. */
export const normalizeTags = (raw: unknown): Result<readonly string[], DbError> => {
  if (!Array.isArray(raw)) {
    return invalid("tags must be an array of strings");
  }
  const entries: readonly unknown[] = raw;
  const bad: number = firstBadTag(entries);
  if (bad >= 0) {
    return invalid(`invalid tag ${String(entries[bad])}: use 1-${String(MAX_TAG_LENGTH)} chars of a-z, 0-9, -`);
  }
  const tags: readonly string[] = canonical(entries);
  return tags.length > MAX_TAGS_PER_AGENT
    ? invalid(`at most ${String(MAX_TAGS_PER_AGENT)} tags per agent`)
    : success(tags);
};

/** Error when the backend cannot store tags (cloud is paused, [CLOUD-PAUSE]). */
const TAGS_UNSUPPORTED: DbError = { code: ERR_VALIDATION, message: "tags are not supported by this backend" };

/** Set an agent's tags through the backend, or fail when it has no tag support. */
export const applyAgentTags = async (
  db: TooManyCooksDb,
  agentName: string,
  tags: readonly unknown[],
): Promise<Result<readonly string[], DbError>> =>
  db.setAgentTags === undefined ? error(TAGS_UNSUPPORTED) : await db.setAgentTags(agentName, tags);

/** Push payload for `agent_tags_changed`. */
export const agentTagsChangedPayload = (agentName: string, tags: readonly string[]): Record<string, unknown> => ({
  agent_name: agentName,
  tags,
});
