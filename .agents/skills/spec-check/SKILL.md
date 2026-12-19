---
name: spec-check
description: Audits docs/specs against the code: every spec section has a well-formed ID, implementing code, tests, and logic that matches the text. Use when the user says "check specs", "spec audit" or "verify specs", and before a release that changes behaviour.
argument-hint: "[optional spec ID or file filter]"
---
# Spec Check 📐

Specs live in `docs/specs/` (index: `docs/specs/README.md`). Be pedantic; report the first violation, fix it, re-run.

1. 🏷️ **IDs.** Every `##`/`###` heading in a spec file carries a backticked `` `[GROUP-TOPIC]` `` ID: hierarchical, uppercase, hyphenated, ❌ numbers (`[SPEC-001]`, `[AUTH-01]`), ❌ single words. One group's sections sit together. Every ID is in the README index, and the index lists no ID the specs lack.
   ```sh
   grep -rhoE '\[[A-Z][A-Z0-9]*(-[A-Z0-9]+)+\]' docs/specs --include='*.md' | sort -u
   ```
2. 🔗 **Code.** Each ID appears in a code comment outside `docs/` and `*.md` (`src/`, `scripts/`, `.github/workflows/`). None → add the citation where it is implemented, or delete the section if nothing implements it.
3. 🧪 **Tests.** Each behavioural ID appears in a test file or test name (server `test/`, core `db-contract/`, VSIX `test/suite` + `test/pure`, website tests). `docs/specs/testing.md` maps IDs to test files; keep it current.
4. ⚖️ **Logic.** Read the section, then the cited code. Flag ordering, conditions, defaults, limits and counts that differ (e.g. "exponential backoff" where the code retries immediately). Fix whichever side is wrong — usually the spec — in the same PR.
5. 📋 Report: `spec-check PASSED (N IDs)` with a table `ID | code | tests | logic`, or the first violation quoted from both spec and code with `file:line`.
