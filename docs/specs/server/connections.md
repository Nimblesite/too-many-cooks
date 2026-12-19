# Connection lifecycle and active agents

## Connection Lifecycle & Active Agents `[CONN-LIFECYCLE]`

There is **no subscribe tool**. Subscriptions are automatic — managed entirely by the server based on connection state.

**How it works:**

1. **First connection** — agent calls `register` with just `name` → server creates identity, returns key, binds the session to the agent (now **connected**), opens Streamable HTTP event stream. **The agent must store this key.**
2. **While connected** — server pushes all relevant events (lock changes, messages, plan updates, agent status changes) to the agent via Streamable HTTP automatically. **This is not optional — it is the core mechanism.**
3. **Connection drops** (agent disconnects, crashes, network loss) → when the agent's **last** bound session closes, the server emits `agent_deactivated` (`{agent_name}`) once to the remaining connections (agents + VSIX). Closing one of several sessions emits nothing. The identity and key are kept; the agent is now disconnected and prunable (`[ADMIN-PRUNE-CONNECTED]`).
4. **Reconnect** — agent calls `register` with `key` only → server looks up the agent name from the key, binds the new session (connected again), emits `agent_activated`. No new key is issued — the original key remains valid. Specifying `name` on reconnect is an error.

### `[CONN-ACTIVE]` — Connected agents

An agent is **connected** while at least one MCP session bound to it (by `register` or a key reconnect) is open. The server tracks this in memory (the agent hub's session map), because it is runtime state, not data. `/admin/status` reports the set as `connected`, and the VSIX reads it to show who is online (`[VSIX-PRUNE]` icons). The DB `identity.active` column is **not** a connection signal: it is set on register and never cleared. Its removal is a follow-up in `docs/plans/prune-and-admin.md`. Tests: `prune_connected_wire_test.ts`.
