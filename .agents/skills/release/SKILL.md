---
name: release
description: Drives the current branch to a live too-many-cooks release — one captain, PR, local CI racing remote CI, root-cause fixes, squash merge, adversarial release review — looping until the review finds no regressions, then tags and verifies the published release. Use when the user says "release", "ship a release", "get a release live", or "cut a release".
---

# Release 📦

```
/submit-pr (captain, FREEZE, push, PR, race CI to green) → squash merge
   → /release-review → regressions? → fix → back to /submit-pr
                     → clean?      → tag → /verify-release
```

🛑 **Don't stop until the release is live and verified.** Red CI, a failed review or a broken publish is the next fix.

🛑 **ILLEGAL release:** one that ships a known regression, or one whose `/release-review` was skipped, partial, or run on any commit but the one tagged.

## Rules

1. **One captain:** whoever holds the TMC lock `captain:too-many-cooks` ([submit-pr](../submit-pr/SKILL.md) step 0).
2. **Only the captain pushes.** FREEZE holds until the tag is out.
3. **CI phases first** ([PR CI phases](../../../AGENTS.md)). A broken phase, or a run over 20 minutes, gets fixed first.
4. **[TMC-SYNC](../../../AGENTS.md)** for the whole release.

## Steps

1. **`/submit-pr`** to green.
2. **Squash merge:** `gh pr merge <pr> --squash --delete-branch`, then `git checkout main && git pull`. ❌ merging with red, pending or skipped checks. ❌ admin overrides.
3. **`/release-review`** of `main` HEAD against the last tag.
4. **Loop or tag:**
   - Regressions → branch off `main`, fix each with a pinning test, back to step 1.
   - Clean on the exact HEAD → find the last tag with `gh release view --json tagName -q .tagName`. Bump minor for features, patch for fixes, then `git tag vX.Y.Z && git push origin vX.Y.Z`. Watch `release.yml` and fix reds at the root.
   - 📦 **Every channel ships or the release failed** ([docs/specs/release.md](../../../docs/specs/release.md)): npm (`too-many-cooks`, `too-many-cooks-core`), VS Code Marketplace (4 platform VSIXs), Open VSX, the GitHub release, and the website. Before tagging an unusual change, run the spec's **Dry run before tagging**.
5. **Unlock:** release `captain:too-many-cooks` and broadcast "RELEASE vX.Y.Z live. Pushes open, branch off main."
6. **`/verify-release`**

Report: captain, PR, merge commit, review verdict, tag, release URL, issues verified.
