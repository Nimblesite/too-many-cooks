# Real-time agent notifications

## Real-Time Agent Notifications `[EVENTS-PUSH]` (CRITICAL)

**EVERY connected agent MUST receive real-time streamed notifications when state changes.** This is the entire point of the server. Agents do NOT poll — the server PUSHES events to them via MCP logging notifications over Streamable HTTP.

### `[EVENTS-CATALOGUE]` — What agents receive in real-time

When ANY of the following happen, the server IMMEDIATELY pushes an MCP `notifications/message` (logging notification) to EVERY connected agent's Streamable HTTP session:

| Event | Trigger | Why agents need it |
|-------|---------|-------------------|
| `message_sent` | Any agent sends a message (including broadcasts) | **Agents must know when they have new messages — they cannot poll** |
| `agent_registered` | A new agent registers | Agents must know who else is working on the codebase |
| `agent_activated` | An agent reconnects | Agents must know who is currently online |
| `agent_deactivated` | An agent disconnects | Agents must know who went offline |
| `lock_acquired` | Any agent acquires a file lock | Agents must know which files are locked before editing |
| `lock_released` | Any agent releases a file lock | Agents must know when files become available |
| `lock_renewed` | Any agent renews a lock | Agents must know lock state changes |
| `lock_expired` | Server expires a lock whose TTL elapsed (`[LOCK-EXPIRE]`) | Agents and VSIX drop stale locks without polling or `force_release` |
| `plan_updated` | Any agent updates their plan | Agents must coordinate work |

`agent_tags_changed` (`{agent_name, tags}`) is pushed to the VSIX only, never to agents, when `register` or `/admin/set-tags` sets an agent's tags (`[AGENT-TAGS]`). Agents read tags from `status` when they need them, which saves tokens.

### `[EVENTS-HUB]` — How it works (implementation)

The server maintains an **agent event hub** — a registry of all connected agent McpServer instances. When any tool handler modifies state, the notification emitter pushes a logging notification to EVERY registered agent server, fire-and-forget: a failed push is logged and never fails the tool call.

Wire format (MCP JSON-RPC notification over Streamable HTTP):
```json
{
  "jsonrpc": "2.0",
  "method": "notifications/message",
  "params": {
    "level": "info",
    "logger": "too-many-cooks",
    "data": {
      "event": "message_sent",
      "timestamp": 1700000000000,
      "payload": {
        "message_id": "msg123",
        "from_agent": "agent1",
        "to_agent": "agent2",
        "content": "Hello"
      }
    }
  }
}
```

### `[EVENTS-NO-POLL]` — NO POLLING. EVER.

Agents do NOT need to call `message get` on a timer. They do NOT need to call `status` repeatedly. The server pushes all state changes to them in real-time. If an agent is connected, it WILL receive every event.
