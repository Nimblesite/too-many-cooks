# Plan: prune and admin actions

Specs: `[ADMIN-PRUNE]`, `[VSIX-PRUNE]`, `[ADMIN-HTTP]`. Issue: #126.

## Problem
Prune removes an agent that is still connected but has merely been quiet.

## Checklist
- [x] Prune by idle window, with counts shown before confirming
- [ ] Owner decision on #126: skip connected agents, or make it a separate choice. Default if no answer: skip any agent with an open session (`identity.active`).
- [ ] Expose `active` in `AgentIdentity` (`models.td`) so the VSIX can show connected agents
- [ ] Tests: prune keeps a connected quiet agent and removes a disconnected one (server and VSIX E2E)
