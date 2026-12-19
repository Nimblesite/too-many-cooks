# Admin REST endpoints

## Admin REST Endpoints `[ADMIN-HTTP]`

Admin operations are exposed as REST endpoints on the server, **not** as MCP tools. Only the VSCode extension hits these. Agents cannot access them.

| Endpoint | Method | Body | Description |
|----------|--------|------|-------------|
| `/admin/delete-lock` | POST | `{ filePath }` | Force-delete a lock |
| `/admin/delete-agent` | POST | `{ agentName }` | Delete agent and all associated data |
| `/admin/reset-key` | POST | `{ agentName }` | Generate new key for agent |
| `/admin/send-message` | POST | `{ fromAgent, toAgent, content }` | Send message on behalf of agent (no auth) |
| `/admin/prune` | POST | `{ before }` | Prune inactive agents and old messages (`[ADMIN-PRUNE]`) |
| `/admin/reset` | POST | — | Clear agents, locks, plans and messages; push `state_reset` |
| `/admin/set-tags` | POST | `{ agentName, tags }` | Replace an agent's tags (`[AGENT-TAGS]`); push `agent_tags_changed` |
| `/admin/status` | GET | — | Full status (agents, locks, messages, plans, `connected`). Agents carry `tags`; messages carry `is_public` and `to_tag`; `connected` lists, sorted, the registered agents bound to an open MCP session (`[ADMIN-PRUNE-CONNECTED]`) |
| `/admin/events` | GET (Streamable HTTP) | — | Streamable HTTP stream pushing all state changes to the VSIX in real-time |

Replies:
- **Success:** 200 with a small JSON body: `{ "deleted": true }`, `{ "reset": true }`, `{ "pruned": true }`, `{ "sent": true, "message_id" }`, or the new `{ agent_name, agent_key }` for reset-key.
- **Missing or mistyped field:** 400 with the plain text `<field> required` (`fromAgent, toAgent, content required` for send-message). A body that is not a JSON object counts as empty.
- **DB refusal:** 400 with the DbError JSON `{ "code", "message" }`, for example `NOT_FOUND` for an unknown agent or lock, or `VALIDATION` for an over-length message. The VSIX surfaces every non-2xx reply ([VSIX-RESET-KEY]).

### `[ADMIN-PRUNE]` — Prune inactive agents and old messages

`before` is an epoch-ms cutoff. In one transaction the server:

1. Deletes every identity whose `last_active < before`, except the `*` broadcast sentinel, any agent bound to an open MCP session (`[ADMIN-PRUNE-CONNECTED]`), and any agent that a message with `created_at >= before` was sent by or to. A prune therefore never loses a message newer than the cutoff; an idle agent that a recent message refers to is kept. The schema's `ON DELETE CASCADE` foreign keys remove that agent's locks, plans, message reads and every message it sent or received. Nothing is deleted by hand, so a dropped FK breaks the contract tests.
2. Deletes every remaining message whose `created_at < before`, even between agents that are still active.

A non-numeric `before` is a 400. On success it pushes `state_pruned` and returns `{ "pruned": true }`.

### `[ADMIN-PRUNE-CONNECTED]` — Prune never removes a connected agent

An agent is **connected** while at least one MCP session that registered or reconnected as it is still open. The server tracks this in memory, from `register` until the transport closes (`DELETE /mcp`, a dropped connection, or a restart). Prune passes these names to `adminPrune(before, keep)`, which never deletes them, however long they have been quiet. When the last session closes, the agent stops being connected, and the next prune can remove it. `/admin/status` reports the same set as `connected`, minus agents that are no longer registered, so the VSIX counts exactly what prune will remove. Issue #126. Tests: `prune_connected_wire_test.ts`, `db-contract/prune.test.ts`, `pruneInactive.test.ts`.
