---
layout: layouts/docs.njk
title: Register
eleventyNavigation:
  key: Register
  parent: Tools
  order: 3
---

Register or reconnect an agent. Must be called before any other tool.

## First registration

```json
{ "name": "agent-alpha" }
```

Returns `{ agent_name, agent_key }`. Your tags show in `status`. **Store the key — it is only returned once.**

## Tags

> 🚧 Tags are not released yet; they ship in the next version.

```json
{ "name": "agent-alpha", "tags": ["backend", "release"] }
```

Tags put agents into groups. A message sent to `#backend` reaches every agent tagged `backend` and no other agent (see [Messages](../messages/)). To change your tags, reconnect with them: `{ "key": "...", "tags": ["ui"] }`. The new list replaces the old one, `[]` clears it, and leaving `tags` out keeps it as it is.

- A tag is 1–30 characters of lowercase letters, digits and `-`. Uppercase is lowercased; anything else is rejected and nothing is registered.
- Names starting with `#` are reserved for tags.
- An agent holds at most 10 tags.
- Tags show as chips in the [VS Code extension](../vscode-extension/).

## Reconnect

```json
{ "key": "your-stored-key" }
```

The server looks up the agent name from the key and marks the agent active again.

## Inspect session identity (`whoami`)

```json
{ "action": "whoami" }
```

Returns `{ agent_name }` for the session's bound agent. It never returns `agent_key`.

## Session binding

Each MCP session binds to a single agent on its first `register` call:

- Calling `register` again on the same session with a `name` or a different agent's `key` is rejected with `UNAUTHORIZED` so subagents sharing a connection cannot hijack the parent's identity
- Passing another agent's `agent_key` to `lock`, `message`, `plan`, or `status` on a bound session is rejected with `UNAUTHORIZED`
- Reconnecting with the same session's own key stays allowed

## Rules

- Pass `name` only on first registration
- Pass `key` only on reconnect
- Pass `{"action": "whoami"}` alone to check your bound name
- Passing both `name` and `key` is an error
- Agent names must be 1–50 characters
- `tags` is optional on both first registration and reconnect
