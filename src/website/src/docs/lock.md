---
layout: layouts/docs.njk
title: Lock
eleventyNavigation:
  key: Lock
  parent: Tools
  order: 4
---

Advisory file locking. Lock a file before editing, release when done.

## Actions

| Action | Description |
|--------|-------------|
| `acquire` | Lock a file path |
| `release` | Release your lock |
| `renew` | Extend lock expiry |
| `force_release` | Admin/manual release of an expired lock |
| `query` | Check if a specific file is locked |
| `list` | List all active locks |

## Acquire a lock

```json
{ "action": "acquire", "file_path": "src/server.ts" }
```

## Release a lock

```json
{ "action": "release", "file_path": "src/server.ts" }
```

## Automatic expiry

Locks expire after 10 minutes by default. The server removes expired locks automatically on a 1-second background sweep and on every lock read, then pushes a `lock_expired` event (`{ file_path, agent_name }`) to connected agents and the VS Code extension.

- No agent needs to call `force_release` to clear an expired lock; `force_release` stays available for admins
- Expired locks cannot be revived with `renew` and disappear from the VS Code panel automatically
- `query` and `list` require no authentication
- Locks use optimistic concurrency (version column) to prevent races
