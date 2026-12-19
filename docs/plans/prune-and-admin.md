# Plan: prune and admin actions

Specs: `[ADMIN-PRUNE]`, `[ADMIN-PRUNE-CONNECTED]`, `[VSIX-PRUNE]`, `[ADMIN-HTTP]`. Issue: #126.

## Problem
Prune removes an agent that is still connected but has merely been quiet.

## Checklist
- [x] Prune by idle window, with counts shown before confirming
- [x] Decision on #126 ([AGENT-AUTONOMY], the recorded default): prune skips any agent bound to an open MCP session. `identity.active` is never cleared, so it can't serve as the signal. The live session map (`sessionAgentNames`, exact since `[SESSION-IDENTITY-BIND]`) is used instead.
- [x] `/admin/status` reports `connected` (sorted, registered agents only). The VSIX counts and shows it (green person or unplugged icon, tooltip). This is not part of `AgentIdentity`, because it is runtime state, not a DB field.
- [x] Tests: `prune_connected_wire_test.ts` (kept while open, survives reconnect-and-close-old, removed after its last session closes), the `db-contract/prune.test.ts` keep case, `admin_http_e2e_test.ts` (an admin-deleted agent leaves `connected`), and the VSIX E2E `pruneInactive.test.ts` (counts, icons, kept, then removed)
- [x] The VSIX's one-shot `register` session is now closed after the call. Before, it stayed open forever and marked every test-registered agent connected.
- [x] Release; verify #126 on the released binaries (v0.19.0: npm and VSIX server verified, #126 closed)
- [ ] Follow-up: delete the dead `identity.active` flag, `deactivate`/`deactivateAll` and `EVENT_AGENT_DEACTIVATED` (nothing calls them; the cloud client is paused under [CLOUD-PAUSE])
