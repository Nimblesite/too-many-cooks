---
name: code-dedup
description: Finds duplicated and dead code with deslop and merges or deletes the worst, with judgement, then ratchets the duplication budget down. Use when the user says "deduplicate", "remove dead code", "DRY up" or "code dedup".
---
# Code Dedup 🧹

[DEDUP-DESLOP](../../../AGENTS.md) · [deslop for AI](https://deslop.live/docs/for-ai/)

1. 📏 Measure: `deslop . --notext --nohtml --no-color` (exit 3 = over budget). Read `.deslop/deslop-report.json`: `metrics.duplication_percent` and `clusters`. Only `identical` and `nearly_identical` count toward the budget.
2. 🔍 Find with the deslop MCP: `duplicates`, then `compare-pair` on the exact ranges. Run `find-similar` before writing any new helper.
3. ⚖️ Merge real copy-paste (>10 shared lines, or 3+ copies):
   - Server ↔ VSIX logic: one source in core, copied by `scripts/generate-models.sh` (like `models-json.gen.ts`) with a drift-guard test.
   - Test helpers: `test/support/` (server), `test/pure/testSupport.ts` (VSIX, also imported by suite tests), the core contract scaffold `db-contract/setup.test.ts` (shared with server tests).
   - Repeated test blocks → a table of permutations in one test.
   - Leave data tables, coincidental shapes and `[CLOUD-PAUSE]` code. A wrong merge is worse than a duplicate.
4. 🗑️ Delete dead code, unused imports and stale comments. Prefer deleting an unreachable branch over testing it. ❌ shims.
5. 🟢 `make lint` plus the touched tests. Then set `max_duplication_percent` in `.deslop.toml` to the new figure, rounded up to 0.01. ❌ raising it.
6. 🤖 Pi (`zai/glm-5.4`) edits only its assigned clusters: ❌ tests, builds, commits. You verify every line.
