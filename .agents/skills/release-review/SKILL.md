---
name: release-review
description: Hostile review of the current branch (or main HEAD) against the last too-many-cooks release tag, hunting regressions, data-integrity and security holes, weakened tests and gates, and breaking each change by attack. Files each confirmed released bug as a GitHub issue. Use when the user says "release review", "adversarial review", "regression review", "review against the release", and at every step of a release.
---

# Release Review 🕵️

🔄 **[TMC-SYNC](../../../AGENTS.md)** for the whole review.

Assume the release is broken and prove where. A clean verdict needs evidence for every file, not just an absence of findings.

1. 📊 Run `git fetch --tags && git diff <last tag>...HEAD --stat`. Read **every** changed file beside its old version (`git show <tag>:<path>`), riskiest first:
   - DataProvider schema and migrations
   - SQLite and cloud DB ops, encryption middleware
   - admin routes and MCP tools
   - server lifecycle ([SERVER-*])
   - VSIX connection, store and commands
   - release and CI workflows, SEA/VSIX bundling scripts

   ❌ sampling.
2. 🔒 **Data integrity and security:**
   - FK cascades still enforced
   - no raw DDL
   - no secret or key logged
   - admin routes validate input
   - edge cases: lock expiry and races, broadcast `*` sentinel, message length limits
3. 🚨 Every removed guard, error path, `Result` or validation is guilty until proven safe. A server that can't start from a clean machine is a finding.
4. 🧪 **Weakened proof is a regression:**
   - deleted or skipped tests (`--diff-filter=D`)
   - dropped assertions
   - lowered `coverage-thresholds.json`
   - lint suppressions, raised timeouts, new `if:` skips
5. ⚔️ **Attack every behaviour change.** Write a failing test or repro (empty, huge, unicode, concurrent, malformed) and run only that test. Where behaviour should match, run the released VSIX's bundled server beside HEAD. ❌ full CI.
6. ✅ Confirm each finding as input → wrong output, with the command. If you can't prove it, keep attacking or drop it.
7. 📋 **File what you find:**
   - Bug in the released tag → check `gh issue list --search` for duplicates, then `gh issue create --label bug`.
   - Branch-only bug → failing test, then fix it.
   - Report severity first, with repros and the full list of files reviewed. Any confirmed regression blocks the release.
8. 🤖 **Pi** ([AGENT-DELEGATION](../../../AGENTS.md)): one bounded file set each. Confirm every claim yourself.
