# Plan: test coverage

Gate: `coverage-thresholds.json`, which only ratchets up. Tests are E2E and black-box first.

## Status
- VSIX: 99.57% of lines. The only uncovered lines are the paused cloud connection paths.
- MCP server: threshold 98.

## Checklist
- [x] VSIX failure paths: refused, torn and ended streams; startup timeout and SIGKILL; port occupant on each platform; restore on activation (`[VSIX-RESTORE]`)
- [ ] Server: the 500 paths in `admin_routes` (a DB failure maps to 500 with the error code)
- [ ] Server: SQLite lock races (concurrent acquire, renew after expiry)
- [ ] Server: `bin/server` argument and exit paths
- [ ] Flake: `startLocalServerPicker` once accepted the picker's 2nd row ("Connect to TMC Cloud") on a cold VS Code start; `runAndAcceptFirst` must select the row by label, not press Enter blindly
- [ ] Ratchet the MCP threshold to the measured value
- [ ] VSIX: cloud lines, but only once `[CLOUD-PAUSE]` is lifted
