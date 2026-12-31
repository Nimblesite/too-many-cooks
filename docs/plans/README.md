# Plans index

Plans are grouped by area of functionality. Each plan links its spec IDs ([specs index](../specs/README.md)) and GitHub issues, and has a checklist. **Tick items as they land.**

Delete plans after completion and update this doc when the plans change

## How to pick work
1. Take the first plan below that has unticked items and is not ⛔ paused.
2. Claim it on Too Many Cooks: `lock acquire plan:<file>`, then tell the captain.
3. Work test-first, tick items in the plan, and commit after each step.
4. An item that needs a user decision gets its default recorded in the plan; move on.

## Priority order

| # | Plan | Area | Issues | Status |
|---|------|------|--------|--------|
| 1 | [message-visibility-and-tags.md](message-visibility-and-tags.md) | Private/public messages, agent and message tags, VSIX tag chips | #133, #42 | 🟡 in progress: visibility done, tags next |
| 2 | [identity-and-sessions.md](identity-and-sessions.md) | Session binding, `whoami`, key misuse | #64, #9, #10 | 🔴 open |
| 3 | [lock-expiry.md](lock-expiry.md) | The server expires locks and pushes events | #16 | 🟢 done, awaiting release verify |
| 4 | [minimal-tool-output.md](minimal-tool-output.md) | Token budget for tool responses | #42 | 🟡 partial |
| 5 | [prune-and-admin.md](prune-and-admin.md) | Prune safety for connected agents | #126 | ✅ released in v0.19.0 |
| 6 | [test-coverage.md](test-coverage.md) | Coverage gaps (server) | — | 🟡 ongoing |
| — | [cloud-integration.md](cloud-integration.md) | Cloud mode | — | ⛔ paused (`[CLOUD-PAUSE]`) |
