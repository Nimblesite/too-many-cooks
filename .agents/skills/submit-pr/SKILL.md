---
name: submit-pr
description: Takes the push captaincy, pushes the branch, opens or updates its PR, then races the PR's CI with the same checks run locally and fixes every red at its root, until the PR is green. Use when the user asks to submit, create or open a PR, and from /release.
---
# Submit PR 🚀

🔄 **[TMC-SYNC](../../../AGENTS.md)** for the whole run.

## 0. Captain or assist

Run `lock query captain:too-many-cooks`.

- **Held:** you are not captain. Send the holder "ACK <name>: <uncommitted files or none>" and take only its assignments. ❌ pushing.
- **Free:** `lock acquire` it with reason `<branch> <PR>`. Renew it at least every 5 minutes, including while you watch CI. Broadcast "PR[<branch>] captain <name>. FREEZE. Only I push. Commit locally, send SHAs."

## 1. Push and open the PR

- Never push from `main`; branch first.
- Push, then `gh pr create --body-file` from [the template](../../../.github/pull_request_template.md). If the PR exists, update its body.
- Source the body only from `git diff origin/main...HEAD`: what changed, why, the named tests and what each asserts, and spec IDs.
- Refer to issues by number. ❌ closing keywords: issues close only after `/verify-release`.
- ❌ anything about the SaaS product: this repo is public.

## 2. Race it

1. Run `/ci-prep` locally WHILE CI runs. ❌ holding a push for it.
2. Fix **every red, not just the first.** Run `gh run view <id> --log-failed` for every failed job, and add every local red. Fix the root cause of each (`/fix-bug`). The captain pushes the moment every known red is fixed.
3. If a remote red slipped past the local run, teach `/ci-prep` or the `make` target to catch it.
4. A flake is a bug: remove the nondeterminism. ❌ `gh run rerun`.

❌ skipped or weakened tests, raised thresholds or timeouts, lint suppressions, `continue-on-error`, new `if:` skips.

## 3. Green

The PR is done when every check on the last push is green (`gh pr checks <pr>`: nothing failing, pending or skipped). ❌ merging here: that is the user's call, or `/release`'s next step. Outside a release, release the lock and broadcast "PR[<branch>] green. Pushes open."
