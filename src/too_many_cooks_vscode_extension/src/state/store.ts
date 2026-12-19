// Simple Redux-style store with EventEmitter pattern.

import type { AppAction, AppState, FileLock, Message } from './types';
import { initialState } from './types';

/** Key extractors shared by the immutable list helpers below. */
/** Actions the lock and data reducers receive. */
type LockOrDataAction = Exclude<AppAction, { readonly type: 'AddAgent' | 'RemoveAgent' | 'ResetState' | 'SetAgents' | 'SetConnectedAgents' | 'SetConnectionStatus' }>;
/** Actions the message and plan reducer receives. */
type DataAction = Exclude<LockOrDataAction, { readonly type: 'RemoveLock' | 'RenewLock' | 'SetLocks' | 'UpsertLock' }>;

function agentNameKey(item: Readonly<{ agentName: string }>): string {
  return item.agentName;
}

function filePathKey(item: Readonly<{ filePath: string }>): string {
  return item.filePath;
}

/** Drop every item whose key equals `key`. */
function withoutKey<T>(items: readonly T[], keyOf: (item: Readonly<T>) => string, key: string): T[] {
  return items.filter((item: Readonly<T>): boolean => { return keyOf(item) !== key; });
}

/** Replace the item holding the same key as `value`, or append `value` when absent. */
function upsertByKey<T>(items: readonly T[], keyOf: (item: Readonly<T>) => string, value: T): T[] {
  return [...withoutKey(items, keyOf, keyOf(value)), value];
}

/** [VSIX-REMOVE-AGENT] Issue #43: mirror the DB cascade — drop the agent and
 *  every lock, plan, AND message (sent OR received) that references it, so the
 *  UI never shows rows orphaned against a deleted agent. */
function removeAgent(state: Readonly<AppState>, agentName: string): AppState {
  return {
    ...state,
    agents: withoutKey(state.agents, agentNameKey, agentName),
    connectedAgents: state.connectedAgents.filter((name: string): boolean => { return name !== agentName; }),
    locks: withoutKey(state.locks, agentNameKey, agentName),
    messages: state.messages.filter((message: Readonly<Message>): boolean => {
      return message.fromAgent !== agentName && message.toAgent !== agentName;
    }),
    plans: withoutKey(state.plans, agentNameKey, agentName),
  };
}

/** Move one lock's expiry. */
function renewLock(locks: readonly FileLock[], filePath: string, expiresAt: number): FileLock[] {
  return locks.map((lock: Readonly<FileLock>): FileLock => {
    return lock.filePath === filePath ? { ...lock, expiresAt } : lock;
  });
}

// Reducers: each `default` is the last action left after narrowing, so every
// Every case is reachable and the action union stays exhaustive.
function reduceData(state: Readonly<AppState>, action: Readonly<DataAction>): AppState {
  switch (action.type) {
    case 'SetMessages': return { ...state, messages: action.messages };
    case 'AddMessage': return { ...state, messages: [...state.messages, action.message] };
    case 'SetPlans': return { ...state, plans: action.plans };
    default: return { ...state, plans: upsertByKey(state.plans, agentNameKey, action.plan) };
  }
}

function reduceLocksAndData(state: Readonly<AppState>, action: Readonly<LockOrDataAction>): AppState {
  switch (action.type) {
    case 'SetLocks': return { ...state, locks: action.locks };
    case 'UpsertLock': return { ...state, locks: upsertByKey(state.locks, filePathKey, action.lock) };
    case 'RemoveLock': return { ...state, locks: withoutKey(state.locks, filePathKey, action.filePath) };
    case 'RenewLock': return { ...state, locks: renewLock(state.locks, action.filePath, action.expiresAt) };
    default: return reduceData(state, action);
  }
}

function appReducer(state: Readonly<AppState>, action: Readonly<AppAction>): AppState {
  switch (action.type) {
    case 'SetConnectionStatus': return { ...state, connectionStatus: action.status };
    case 'ResetState': return initialState;
    case 'SetAgents': return { ...state, agents: action.agents };
    case 'SetConnectedAgents': return { ...state, connectedAgents: action.names };
    case 'AddAgent': return { ...state, agents: [...state.agents, action.agent] };
    case 'RemoveAgent': return removeAgent(state, action.agentName);
    default: return reduceLocksAndData(state, action);
  }
}

export class Store {
  private state: AppState = initialState;
  private readonly listeners: Set<() => void> = new Set<() => void>();

  public getState(): AppState {
    return this.state;
  }

  public dispatch(action: Readonly<AppAction>): void {
    this.state = appReducer(this.state, action);
    this.listeners.forEach((fn: () => void): void => { fn(); });
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return (): void => { this.listeners.delete(listener); };
  }
}
