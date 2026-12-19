# Plan: agent identity and sessions

Specs: `[TOOL-REGISTER]`, `[SESSION-IDENTITY]`, `[SESSION-IDENTITY-BIND]`, `[TOOL-WHOAMI]`. Issues: #64, #9, #10.

## Problem
- Subagents share their parent's MCP connection. A second `register` on that connection rebinds the session identity and hijacks the parent (#64).
- An agent can pass another agent's key and act as that agent (#9).
- Agents lose their key or name, and they have no `whoami` to recover it (#10).

## Checklist
- [x] Spec `[SESSION-IDENTITY-BIND]`: a session already bound to agent A that calls `register` again is rejected (or gets a separate sub-session). The binding is never replaced silently. Write the failing wire test first. (#64)
- [x] Spec `[TOOL-WHOAMI]`: a `whoami` action (on `register` or `status`) returns the session's bound agent name and tags. It never returns the key. (#10) *(returns `agent_name`; tags will join once `[AGENT-TAGS]` lands)*
- [x] Each session binds to exactly one key. Calls that pass a different `agent_key` are rejected with `UNAUTHORIZED`. (#9)
- [x] Docs: `register.md` (en and zh) and the spec
- [ ] Verify #64, #9 and #10 on the released binaries, then close them (`/verify-release`)
