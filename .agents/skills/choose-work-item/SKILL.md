---
name: choose-work-item
description: Picks and claims the next too-many-cooks work item from GitHub issues. `easy` takes low-hanging fruit (small community issues, docs, small bugs); `hard` takes the highest-impact work others wait on (blockers, DB/server/VSIX bugs, refactors). Use when the user says "choose work item", "what next", "pick an issue", "next task", or from the factory skill.
argument-hint: "easy | hard"
---

# Choose work item 🎯

`/choose-work-item easy` or `/choose-work-item hard`. Default: `hard`. 🛑 **Choose, don't ask.** Pick one item, claim it, and report it in one line.

## 0. One branch first

Skip this if a factory run already did it this session.

1. Find loose work: `git status --short`, `git stash list`, `git branch --no-merged HEAD`, `git branch -r --no-merged HEAD`, `gh pr list --author @me`.
2. Use the current feature branch. If you are on `main`, run `git switch -c <topic>`.
3. Merge everything into it: commit loose files (explicit paths), pop and commit each stash, and `git merge` each unmerged branch. Build after each merge.
4. The captain pushes. Then delete every merged branch, local and remote, and close superseded PRs with a comment that names the carrying branch.

## 1. Candidates

```sh
gh issue list --repo Nimblesite/too-many-cooks --state open --limit 200 \
  --json number,title,labels,author,createdAt,comments,reactionGroups,body
```

Check TMC `status` and drop anything another agent has locked or named. Quality work also counts: duplicate or dead code (deslop), spec drift against `docs/specs/README.md`, stale packages, coverage gaps, and VSIX UX defects.

## 2. Filters

- **Safety first:** a data-loss, security, or broken-install issue (clean machine can't start the server) beats everything.
- ❌ work that needs the private cloud repo to change first. ❌ anything about the SaaS product in this public repo.
- ❌ items already fixed. Reproduce on `main` HEAD first. If it is fixed but still open, comment the evidence and leave it for `/verify-release`.

## 3. Score

**`easy`**, highest first:
1. Community issues (author is not the owner or a bot) with a clear repro and a small, local fix
2. Docs or website pages that are wrong or stale
3. Small bugs with a one-file repro

Tie-break: the oldest community issue, then the most 👍.

**`hard`**, highest first:
1. Blockers that other issues, agents or users wait on
2. Bugs in DB, locking, messaging, or the VSIX connection
3. Wide reach: every agent or every VSIX user

Tie-break: the item that unblocks the most others.

## 4. Claim

Run `gh issue edit <n> --add-assignee @me` and comment "Working on this." Lock the files you expect to touch on TMC and message active agents "Taking #<n>."

## 5. Report and start

Report in one line: the issue, the mode, and why it won. Bugs go through `/fix-bug`.

Done means tested, committed, and the SHA commented on the issue. ❌ closing issues: only `/verify-release` closes them.
