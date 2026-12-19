// Tag display ([VSIX-TAG-CHIPS]) shared by the trees and the dashboard: `#tag`
// Labels, a stable colour per tag, and where a message went.

import type { Message } from '../state/types';

/** Prefix shown before a tag, and used to address a tag ([MSG-TAGS]). */
export const TAG_PREFIX: string = '#';

/** The broadcast recipient. */
const BROADCAST: string = '*';

/** Degrees in the colour wheel. */
const HUE_RANGE: number = 360;

/** Multiplier for the string hash (a small prime keeps tags spread apart). */
const HASH_MULTIPLIER: number = 31;

/** `#tag` labels for a tag list, space-separated. */
export function tagLabels(tags: readonly string[]): string {
  return tags.map((tag: string): string => { return `${TAG_PREFIX}${tag}`; }).join(' ');
}

/** A stable hue (0-359) for a tag, so a tag keeps its colour everywhere. */
export function tagHue(tag: string): number {
  let hash: number = 0;
  for (const char of tag) {
    hash = (hash * HASH_MULTIPLIER + (char.codePointAt(0) ?? 0)) % HUE_RANGE;
  }
  return hash;
}

/** Where a message went: `#tag`, `all`, or the agent's name. */
export function messageTarget(msg: Readonly<Message>): string {
  if (msg.toTag !== null) {
    return `${TAG_PREFIX}${msg.toTag}`;
  }
  return msg.toAgent === BROADCAST ? 'all' : msg.toAgent;
}

/** Tooltip wording for where a message went. */
export function messageTargetLong(msg: Readonly<Message>): string {
  if (msg.toTag !== null) {
    return `${messageTarget(msg)} (agents with this tag)`;
  }
  return msg.toAgent === BROADCAST ? 'Everyone (broadcast)' : msg.toAgent;
}

/** Parse comma- or space-separated tags typed by the user; `#` prefixes are dropped. */
export function parseTagInput(input: string): readonly string[] {
  return input
    .split(/[\s,]+/u)
    .map((tag: string): string => { return tag.startsWith(TAG_PREFIX) ? tag.slice(TAG_PREFIX.length) : tag; })
    .filter((tag: string): boolean => { return tag.length > 0; });
}
