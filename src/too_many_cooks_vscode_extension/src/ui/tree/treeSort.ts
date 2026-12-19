// [VSIX-SORT] Shared, user-selectable sort orders for the Agents, Messages and File Locks views.
// Every comparator ends in a stable tie-breaker, so refreshes never reorder equal rows.
// The chosen key per view persists in workspace state.

import type * as vscode from 'vscode';
import type { AgentDetails, FileLock, Message } from '../../state/types';

export type Comparator<T> = (left: Readonly<T>, right: Readonly<T>) => number;

/** One selectable order; the first entry of each list is the view's default. */
export interface SortOption<T> {
  readonly compare: Comparator<T>;
  readonly key: string;
  readonly label: string;
}

export type SortedView = 'agents' | 'locks' | 'messages';

function byName(left: Readonly<AgentDetails>, right: Readonly<AgentDetails>): number { return left.agent.agentName.localeCompare(right.agent.agentName); }
function messageCount(detail: Readonly<AgentDetails>): number { return detail.sentMessages.length + detail.receivedMessages.length; }
function newestFirst(left: Readonly<Message>, right: Readonly<Message>): number { return right.createdAt - left.createdAt || left.id.localeCompare(right.id); }
function byPath(left: Readonly<FileLock>, right: Readonly<FileLock>): number { return left.filePath.localeCompare(right.filePath); }
function isUnread(msg: Readonly<Message>): number { return msg.readAt === null ? 1 : 0; }

/** Highest `metric` first, then `tie`. */
function mostFirst<T>(
  metric: (item: Readonly<T>) => number,
  tie: (left: Readonly<T>, right: Readonly<T>) => number,
): (left: Readonly<T>, right: Readonly<T>) => number {
  return (left: Readonly<T>, right: Readonly<T>): number => { return metric(right) - metric(left) || tie(left, right); };
}

export const AGENT_SORTS: ReadonlyArray<SortOption<AgentDetails>> = [
  { compare: mostFirst((detail) => { return detail.agent.lastActive; }, byName), key: 'lastActive', label: 'Last active (newest first)' },
  { compare: byName, key: 'name', label: 'Name' },
  { compare: mostFirst((detail) => { return detail.locks.length; }, byName), key: 'locks', label: 'Lock count (most first)' },
  { compare: mostFirst(messageCount, byName), key: 'messages', label: 'Message count (most first)' },
];

function byField<T>(
  field: (item: Readonly<T>) => string,
  tie: (left: Readonly<T>, right: Readonly<T>) => number,
): (left: Readonly<T>, right: Readonly<T>) => number {
  return (left: Readonly<T>, right: Readonly<T>): number => {
    return field(left).localeCompare(field(right)) || tie(left, right);
  };
}

export const MESSAGE_SORTS: ReadonlyArray<SortOption<Message>> = [
  { compare: newestFirst, key: 'newest', label: 'Newest first' },
  { compare: (left, right): number => { return -newestFirst(left, right); }, key: 'oldest', label: 'Oldest first' },
  { compare: mostFirst(isUnread, newestFirst), key: 'unread', label: 'Unread first' },
  { compare: byField((m) => { return m.fromAgent; }, newestFirst), key: 'sender', label: 'Sender' },
  { compare: byField((m) => { return m.toAgent; }, newestFirst), key: 'recipient', label: 'Recipient' },
];

export const LOCK_SORTS: ReadonlyArray<SortOption<FileLock>> = [
  { compare: (left, right): number => { return left.expiresAt - right.expiresAt || byPath(left, right); }, key: 'expiry', label: 'Expiry (soonest first)' },
  { compare: byPath, key: 'path', label: 'File path' },
  { compare: byField((lock) => { return lock.agentName; }, byPath), key: 'holder', label: 'Holder' },
];

const STATE_KEY_PREFIX: string = 'tooManyCooks.sort.';

/** Find the option for `key`, falling back to the view default (first entry). */
export function sortOption<T>(options: ReadonlyArray<SortOption<T>>, key: string | null): SortOption<T> {
  const [fallback] = options;
  if (typeof fallback === 'undefined') { throw new Error('A sort list needs at least one option'); }
  return options.find((option: SortOption<T>): boolean => { return option.key === key; }) ?? fallback;
}

/** Persisted sort key per view; null means the view default. */
export interface TreeSorts {
  readonly get: (view: SortedView) => string | null;
  readonly set: (view: SortedView, key: string) => Thenable<void>;
}

export function createTreeSorts(memento: vscode.Memento): TreeSorts {
  return {
    get: (view: SortedView): string | null => { return memento.get<string>(`${STATE_KEY_PREFIX}${view}`) ?? null; },
    set: (view: SortedView, key: string): Thenable<void> => { return memento.update(`${STATE_KEY_PREFIX}${view}`, key); },
  };
}
