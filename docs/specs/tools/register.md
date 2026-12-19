# `register` tool and session identity

## `[TOOL-REGISTER]` — `register`
Register or reconnect an agent. Sets session identity for the connection.
- **First call**: `{ name }` (1-50 chars), optionally with `tags`. It creates the agent and returns the key ONLY once, so store it.
- **Reconnect**: `{ key }`, optionally with `tags`. The server looks up the agent name from the key. Specifying both `name` and `key` is an error.
- Output: `{ agent_name, agent_key, tags }`

### `[AGENT-TAGS]` — Agents carry tags
An agent holds zero or more tags, such as `backend`, `ui` or `release`.
- **Format:** a tag is 1–30 characters of `[a-z0-9-]`. Input is lowercased; anything else is rejected with the offending tag named. An agent holds at most 10 tags.
- **Setting tags:** `register` with `tags` sets the agent's tags, replacing any it had. Omitting `tags` leaves them unchanged, and `tags: []` clears them. The VSIX can set an agent's tags through `/admin/set-tags` (`[ADMIN-HTTP]`).
- **Storage:** tags live in their own table, keyed by agent with an `ON DELETE CASCADE` FK, so deleting or pruning an agent drops its tags.
- **Visibility:** tags appear on the agent in `status` and `/admin/status`.


## Session Identity `[SESSION-IDENTITY]`

After calling `register`, the server stores the agent's name and key in per-connection session state. Subsequent tool calls (lock, message, plan) use the session identity automatically — agents don't pass `agent_name`/`agent_key` on every call.
