---
name: factory
description: Runs unattended for a set number of hours, looping choose-work-item to pick, fix, test and commit one issue after another, synchronized with every other factory agent on Too Many Cooks, then all agents ship one release together. Use when the user says "factory", "run the factory", "work for N hours", or "grind through issues".
argument-hint: "<hours> easy | hard [#<n> #<n> ...]"
---

# Factory 🏭

`/factory 4 hard` or `/factory 3 hard #120 #121`. Defaults: 2 hours, `hard`. Listed issues go first; when they run out, use `/choose-work-item <mode>`.

```
one branch → join (shared deadline) → loop { choose → do → check → commit } → deadline
   → every agent DONE → /release (one captain), the rest assist
```

## 🛑 Rules

- 🔄 **[TMC-SYNC](../../../AGENTS.md)**: follow it for the whole run.
- **Never stop, never ask.** Park a failed item and move on; only the deadline ends the loop. If you are physically blocked, iMessage the user and keep going.
- **One pusher.** During the loop only the factory captain (holder of `factory:<F>`) pushes. During a PR or release only the holder of `captain:too-many-cooks` pushes.
- **No full suite mid-loop.** ❌ `make ci`, `make test`: they run in `/submit-pr`, alongside CI.
- **One factory ID.** `<F>` = `printf '%s@%s' "$(git rev-parse --show-toplevel)" "$(git branch --show-current)" | shasum | cut -c1-8`. Start every factory message with `FACTORY[<F>]` and send it only to agents named `*-<F>`. ❌ `*` broadcasts.
- **Clean machine:** after each item, kill your own stray processes and delete your scratch files. ❌ touching another agent's. ❌ killing VS Code.
- **Pi:** see [AGENT-DELEGATION](../../../AGENTS.md). You own every line it writes.

## 1. Join

1. Merge to one branch: [choose-work-item step 0](../choose-work-item/SKILL.md#0-one-branch-first), once.
2. `register` as `Tmc<Harness><N>-<F>`, then `plan update` with "Factory <F> until <HH:MM>".
3. `lock query factory:<F>`:
   - **Held:** the lock's reason is the deadline epoch and its holder is the captain.
   - **Free:** `lock acquire` it with reason `<now + hours*3600>`. You are the captain.
   - Either way, run `echo <epoch> > .factory/deadline`.
4. The captain sends each `*-<F>` agent "FACTORY[<F>] DEADLINE <epoch> captain <name>" and an issue nobody holds. Other agents reply "FACTORY[<F>] ACK <name> <epoch> <mode>" and wait for "AGREED". The deadline never moves.
5. The captain renews `factory:<F>` every turn. If the lock goes free, the first agent to see it re-acquires it with the SAME epoch.

## 2. Loop

1. Read TMC. Past the deadline → step 3.
2. Choose and claim the next item ([choose-work-item](../choose-work-item/SKILL.md)). Reproduce it on HEAD first. If it is already fixed, comment the evidence and move on.
3. Do it; bugs go through `/fix-bug`. Run only the item's own tests, then `make lint`. Commit locally. ❌ weakened, skipped or deleted tests.
4. Comment the SHA on the issue. A bug you find on the way becomes a new issue.
5. Non-captains send the captain "FACTORY[<F>] SHA <sha>". The captain pushes between items.
6. Log `item, SHA, done | parked: <why>` in `.factory/log.md`.

Park an item that won't finish in about 2 hours, needs a user decision, or needs the private cloud repo. Commit what passes, comment on the issue, and unclaim it.

## 3. Deadline, then release

- **Everyone:** finish the current item if you are 30 minutes or less from done, else park it. Release your locks and send the captain "FACTORY[<F>] DONE <name> <SHA | none>".
- **Captain:** wait for every DONE. A silent agent gets one message, then 15 more minutes, then is marked absent.
  - Nothing committed → send "FACTORY[<F>] END no release".
  - Otherwise release `factory:<F>` and run **`/release`**. Everyone else follows it as non-captains.

Report in two sentences: items done and parked, then the release tag and URL.
