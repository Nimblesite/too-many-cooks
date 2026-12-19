# `message` tool

## `[TOOL-MESSAGE]` — `message`
Inter-agent messaging.
- Actions: `send`, `get`, `mark_read`
- `send`: requires `to_agent` and `content` (`maxLength: 200`), with an optional `public` flag. `to_agent` is one of:
  - an agent name, for a direct message
  - `*`, to broadcast to every agent
  - `#tag`, to message every agent holding that tag (`[MSG-TAGS]`)
- `get`: returns messages (`unread_only` defaults to true)

### `[MSG-PRIVACY]` — An agent sees only what it is allowed to read
Every read path (`get`, `status`, and the `message_sent` notification) returns only these messages:
- messages sent to the caller
- messages sent by the caller
- broadcasts (`*`)
- tag messages for a tag the caller holds
- public messages (`[MSG-VISIBILITY]`)

A private message between two agents never reaches a third agent by any path. Visibility is a SQL `WHERE` clause, never an in-memory filter over every row. Issue #11.

### `[MSG-VISIBILITY]` — Private by default, public on request
`send` takes `public` (default `false`).
- **Private** (the default): only the recipient can read the message. For a tag message, the recipients are the agents holding the tag.
- **Public:** any agent can read it with `get unread_only:false`, but it lands in the **unread** inbox of its recipients only. Other agents never pay tokens for it on routine polls.
- **Broadcasts** (`*`) are always public.

Every message carries `is_public`. The VSIX and `/admin/status` see all messages regardless (`[ADMIN-HTTP]`).

### `[MSG-TAGS]` — Messages to a tag
`to_agent: "#backend"` addresses every agent that holds the `backend` tag **when it reads**, so an agent that gains the tag later also sees earlier tag messages.
- Agents without the tag never receive the message: not in `get`, not in `status`, not as a notification. The one exception is a public tag message, which they can read with `get unread_only:false`.
- The sender never gets its own tag message back as unread.
- Read state is tracked per agent, as for broadcasts, so one member reading a tag message does not mark it read for the others.
- Sending to a tag nobody holds is rejected with `NOT_FOUND`, so a typo cannot silently drop a message.
- The message records its tag, and `status` and `/admin/status` report it.

### `[MSG-AUTO-READ]` — Fetching marks messages read
`get` returns, newest first, the caller's unread direct messages plus the broadcasts and tag messages (for its tags) it has not yet read. It then marks every returned message read. A sender's own broadcast or tag message is never unread for it (#133). A direct message records `read_at`. A broadcast inserts a per-agent row into `message_reads`, so one agent reading a broadcast never marks it read for the others. A failure to mark is logged, never thrown.

### `[MCP-TOOL-LIMITS]` — Length limits are impossible to miss
The `message` content limit and the `plan` goal/current_task limits come from the server's configuration, never hard-coded literals. Each limit appears in three places:
- the tool description, as its first line
- the JSON Schema `maxLength`
- the rejection message, which states the actual length and the limit (`content is 201 characters; the limit is 200. Shorten it and resend.`)

Test: `tool_limits_wire_test.ts`.
