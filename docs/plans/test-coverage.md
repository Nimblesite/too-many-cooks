# Plan: test coverage

Gate: `coverage-thresholds.json`, which only ratchets up. Tests are E2E and black-box first.

## Status
- VSIX and MCP server: 100% of lines, threshold 100. Paused cloud files are excluded (`[COVERAGE-CLOUD-EXCLUDED]`).

## Checklist
- [x] VSIX failure paths: refused, torn and ended streams; startup timeout and SIGKILL; port occupant on each platform; restore on activation (`[VSIX-RESTORE]`)
- [x] Server: the 500 paths in `admin_routes` (a DB failure maps to 500 with the error code)
- [x] Server: SQLite lock races (concurrent acquire, renew after expiry)
- [x] Server: `bin/server` argument and exit paths
- [ ] Flake: `startLocalServerPicker` once accepted the picker's 2nd row ("Connect to TMC Cloud") on a cold VS Code start; `runAndAcceptFirst` must select the row by label, not press Enter blindly
- [x] Ratchet both thresholds to 100, with cloud files excluded (`[COVERAGE-CLOUD-EXCLUDED]`)
- [ ] Cloud: drop the exclusions and cover the cloud files once `[CLOUD-PAUSE]` is lifted
