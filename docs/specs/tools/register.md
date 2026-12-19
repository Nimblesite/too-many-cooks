# `register` tool and session identity

## `[TOOL-REGISTER]` — `register`
Register or reconnect an agent, or inspect the session's bound identity. Sets session identity for the connection.
- **First call**: `{ name }` (1-50 chars), optionally with `tags`. It creates the agent and returns the key ONLY once, so store it.
- **Reconnect**: `{ key }`, optionally with `tags`. The server looks up the agent name from the key. Specifying both `name` and `key` is an error.
- **Whoami** (`[TOOL-WHOAMI]`): `{ action: "whoami" }` returns the session's bound agent name (and tags once available) without ever returning the key.
- Output: `{ agent_name, agent_key, tags }` (for register/reconnect) or `{ agent_name }` (for `whoami`).

### `[AGENT-TAGS]` — Agents carry tags
An agent holds zero or more tags, such as `backend`, `ui` or `release`.
- **Format:** a tag is 1–30 characters of `[a-z0-9-]`. Input is lowercased; anything else is rejected with the offending tag named. An agent holds at most 10 tags.
- **Setting tags:** `register` with `tags` sets the agent's tags, replacing any it had. Omitting `tags` leaves them unchanged, and `tags: []` clears them. The VSIX can set an agent's tags through `/admin/set-tags` (`[ADMIN-HTTP]`).
- **Storage:** tags live in their own table, keyed by agent with an `ON DELETE CASCADE` FK, so deleting or pruning an agent drops its tags.
- **Visibility:** tags appear on the agent in `status` and `/admin/status`.

## Session Identity `[SESSION-IDENTITY]`

After calling `register`, the server stores the agent's name and key in per-connection session state. Subsequent tool calls (lock, message, plan, status) use the session identity automatically — agents don't pass `agent_name`/`agent_key` on every call.

### `[SESSION-IDENTITY-BIND]` — One immutable identity per MCP session
Each MCP session binds to at most one agent identity. Issues #64 and #9.
- **No silent rebind (#64):** once a session is bound to agent A, calling `register` with `{ name }` or with a different agent's `{ key }` is rejected with `UNAUTHORIZED`. The session's binding never changes silently. Calling `register { key }` with the session's own bound key remains an idempotent reconnect.
- **No cross-agent key override (#9):** on a bound session, passing a different `agent_key` to `lock`, `message`, `plan`, or `status` is rejected with `UNAUTHORIZED`. Passing the session's own key or omitting `agent_key` succeeds as the bound agent.

### `[TOOL-WHOAMI]` — Recover bound name without exposing the key
Issue #10.
- Calling `register` with `{ action: "whoami" }` returns `{ agent_name }` for the session's bound identity.
- It **never** returns `agent_key` in the payload.
- On an unbound session, `whoami` returns a `not_registered` error. Passing `name` or `key` alongside `action: "whoami"` is rejected as a validation error.
