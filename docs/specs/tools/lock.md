# `lock` tool

## `[TOOL-LOCK]` — `lock`
Advisory file locks.
- Actions: `acquire`, `release`, `force_release`, `renew`, `query`, `list`
- `acquire/release/renew`: uses session identity + file_path
- `force_release`: only works on expired locks
- `query/list`: no auth required
