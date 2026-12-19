# Plan: minimal tool output (token budget)

Specs: `[STATUS-BOUNDED]`, `[STATUS-SCOPED]`, `[TOOL-COMPACT]`, `[MSG-PRIVACY]`, `[MSG-AUTO-READ]`. Issues: #42, #133.

## Problem
Agents pay tokens for data they don't need. Message privacy and status bounding are fixed, but the plan and lock lists are still workspace-wide, and a sender's own broadcasts came back as unread (#133).

## Checklist
- [x] A sender's own broadcast is never unread for it (#133)
- [x] `status` messages are counts plus at most 20 unread headers (`[STATUS-BOUNDED]`)
- [x] Spec `[STATUS-SCOPED]`: `status` returns the caller's own locks and plan in full, and other agents' locks and plans as counts. `lock list` and `plan list` stay available for the full view.
- [x] Every tool response drops null and empty fields
- [x] Wire test: the byte size of `status` and `message get` stays flat as history grows
- [ ] Verify #42 on the released binaries
