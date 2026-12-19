# `lock` tool

## `[TOOL-LOCK]` — `lock`
Advisory file locks.
- Actions: `acquire`, `release`, `force_release`, `renew`, `query`, `list`
- `acquire/release/renew`: uses session identity + file_path
- `force_release`: admin/manual release of an expired lock if not yet swept
- `query/list`: no auth required

## `[LOCK-EXPIRE]` — Automatic server-side lock expiry
An expired lock disappears automatically without any agent intervention. Issue #16.
- **Timer sweep:** the server sweeps expired locks (`expires_at <= now`) on a 1-second background timer (`LOCK_EXPIRY_SWEEP_MS`), deleting them from SQLite atomically.
- **Read eviction:** every lock read (`lock query`, `lock list`, `GET /admin/status`, `db.queryLock`, `db.listLocks`) also evicts expired locks before returning, and `renewLock` refuses to revive an already-expired lock (`NOT_FOUND`).
- **Push notifications:** each expired lock removed by a sweep emits a `lock_expired` event (`{ file_path, agent_name }`) to both the admin event stream (`/admin/events`, so the VSIX updates immediately without polling) and connected agents (`[EVENTS-PUSH]`).
- **VSIX UI:** the File Locks tree shows only active locks (no "Expired" section); expired locks vanish automatically when `lock_expired` arrives.
- **No agent cleanup:** no agent ever needs `force_release` for an expired lock; `force_release` stays available for admins.
