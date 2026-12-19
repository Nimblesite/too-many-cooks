# Connection lifecycle and active agents

## Connection Lifecycle & Active Agents `[CONN-LIFECYCLE]`

There is **no subscribe tool**. Subscriptions are automatic — managed entirely by the server based on connection state.

### How it works

1. **First connection** — agent calls `register` with just `name` → server creates identity, returns key, marks agent **active**, opens Streamable HTTP event stream. **The agent must store this key.**
2. **While connected** — server pushes all relevant events (lock changes, messages, plan updates, agent status changes) to the agent via Streamable HTTP automatically. **This is not optional — it is the core mechanism.**
3. **Connection drops** (agent disconnects, crashes, network loss) → server immediately marks agent as **deactivated** in the DB and emits `agent_deactivated` to all remaining connections (agents + VSIX)
4. **Reconnect** — agent calls `register` with `key` only → server looks up the agent name from the key, marks agent **active** again, emits `agent_activated`. No new key is issued — the original key remains valid. Specifying `name` on reconnect is an error.

### `[CONN-ACTIVE]` — Active agents in the DB

The `identity` table tracks connection state via an `active` column. The set of active agents **always matches** the set of agents with live Streamable HTTP connections. This is the single source of truth — the VSIX reads it to show which agents are online.
