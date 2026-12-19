# Plan: lock expiry

Specs: `[TOOL-LOCK]`, `[LOCK-EXPIRE]`. Issue: #16.

## Problem
An expired lock lingers until someone force-releases it, and nothing tells the VSIX or the agents when a lock expires.

## Checklist
- [x] Spec `[LOCK-EXPIRE]`: the server deletes expired locks itself, on a timer and on every lock read, and pushes `lock_expired` to the admin stream and to the holder.
- [x] No agent ever needs `force_release` for an expired lock; `force_release` stays for admins.
- [x] Tests: a lock expires with no client action; the event reaches the VSIX; the VSIX trees drop the lock (E2E)
- [x] Docs: `lock.md` (en and zh)
- [ ] Verify #16 on the released binaries
