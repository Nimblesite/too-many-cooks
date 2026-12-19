<!-- agent-pmo:0b21609 -->
# Too Many Cooks — Agent Instructions

An MCP server that keeps AI agents editing one codebase out of each other's way, using file locks, plans, messages and tags. The VS Code extension (VSIX) shows agent activity and runs admin tasks. It must start a server from a clean machine without failing on DB creation.

⛔ **CLOUD INTEGRATION IS ON PAUSE ([CLOUD-PAUSE]).** No work on cloud mode, encryption, the cloud DB client, cloud config or the VSIX cloud connection: no code, tests, specs, refactors, dedup or "fixes", even when an audit, coverage gap or hook points at it.
⛔ **NEVER kill (`pkill`) the VS Code process.**

## 🏗️ Layout ([REPO-ROOT-LAYOUT])
- `src/too-many-cooks/`: the MCP server (npm workspaces). `packages/core` holds types, tools and the server; `packages/too-many-cooks` is the entrypoint and SQLite backend, with `schema/` as the DB source of truth.
- `src/too_many_cooks_vscode_extension/`: the VSIX. `src/website/`: the Eleventy docs site.
- `scripts/`: build, release and codegen. `docs/specs/`: specs, one file per area, indexed in `README.md`. `docs/plans/`: checklists, indexed in `README.md` (**pick work here**).
- The root holds only standard files (README, LICENSE, Makefile, AGENTS.md, tool configs). ❌ new root files.

## 🛑 Hard rules
- ♻️ **Duplication = bug ([DEDUP-DESLOP]).** Run deslop MCP `find-similar` before writing and `duplicates` after. Move code, never copy it. No MCP? Run `deslop . --notext --nohtml --no-color` and read `.deslop/deslop-report.json`. The threshold only ratchets down.
- 🧬 **Models come from typeDiagram ([MODEL-TYPEDIAGRAM]).** `src/too-many-cooks/packages/core/src/models.td` → `scripts/generate-models.sh` → the core and VSIX `types.gen.ts` (❌ edit). JSON mappers live in `types-json.ts`. ❌ manual JSON (de)serialization.
- 🗄️ **The schema is DataProvider YAML only ([DB-MIGRATE]),** applied by the pinned `DataProviderMigrate` binary (`scripts/dataprovider-version`). ❌ Prisma, raw DDL, .NET, `npx` at runtime. FKs are enforced, and cascades are fine. ❌ legacy DB support: delete and recreate.
- 🔷 **TypeScript 7+, one version, strict.** Lint with `oxlint --type-aware` (root `.oxlintrc.json`). ❌ `any`, `!`, `as`, `.then()`, `@ts-ignore`, lint suppressions. Annotate every parameter and return type.
- ✅ Return `Result<T, E>` (`neverthrow`); ❌ throwing; ❌ placeholders (throw if incomplete). Use named constants (❌ literals), ternaries/switch over if/else, and ❌ global state.
- 📏 Functions < 20 lines, files < 500 LOC. Delete dead code and legacy paths now; ❌ back-compat.
- 📦 Minimize deps; fix vulnerabilities on sight.
- 🪵 Log with `pino` only (❌ `console.log`), using structured fields. The VSIX logs to `.too_many_cooks/` plus the Output Channel. ❌ secrets or PII: log `"key: present"`.

## 🧪 Testing
- E2E and black-box first: VSIX tests drive `vscode.commands.executeCommand`. Aim for 100% coverage. `coverage-thresholds.json` only ratchets up.
- Write long tests: many interactions, many specific assertions, many input permutations. ❌ `assert.ok(true)`; ❌ try/catch that swallows. Tests must be deterministic: ❌ sleeps or timing races. A flake is a bug.
- ❌ skipping, deleting or weakening tests or assertions. Failing tests are OK; silent failures are illegal. If the logs can't diagnose a failure, add logging.
- 🐛 **Bug → failing test first ([BUG-TEST-FIRST]).** Confirm it fails *because of* the bug, fix it, and never edit the test to pass.

## 📐 Specs, plans, docs
- Spec IDs are hierarchical and non-numeric (`[MSG-PRIVACY]`, never `[SPEC-001]`). Code and tests cite them so `grep "\[MSG-"` finds spec → code → tests.
- [docs/plans/README.md](docs/plans/README.md) is the ranked backlog. Tick items as they land; new issues get a plan item.
- Website: `/update-docs`. Read [Succeeding in AI Search](https://developers.google.com/search/blog/2025/05/succeeding-in-ai-search), the [SEO Starter Guide](https://developers.google.com/search/docs/fundamentals/seo-starter-guide) and [Using Gen AI Content](https://developers.google.com/search/docs/fundamentals/using-gen-ai-content) first.

## 🤖 Workflow
- 🚀 **Act autonomously ([AGENT-AUTONOMY]).** ❌ questions or confirmation prompts: pick the reasonable default, record it, finish. Auto-memory is off; persistent rules come through a PR to this file.
- 👩‍🍳 **Too Many Cooks:** register on arrival as repo + harness + number (`TmcClaude1`) and keep your key. Lock files before editing and respect other agents' locks; post your plan.
- 🔄 **[TMC-SYNC]:** read TMC every turn and every 5 minutes. Your `plan` = `<skill> <step>: <what> @ <SHA>`. Report each step to the captain (`STEP … PASS|FAIL|DONE @ <SHA>`) and move only on its `GO`. Joining mid-way: claim an `open:` job.
- 🚦 **[CI-PUSH-LOCK]:** only the holder of `captain:too-many-cooks` pushes. Everyone else commits locally and sends the SHA. CI runs in phases: build/analyze → parallel tests with coverage → coverage gate. A broken phase is fixed first; ❌ reruns.
- 🌿 **Git ([BRANCH-AGENT]):** one feature branch, ❌ worktrees, ❌ git hooks, ❌ pushing to `main` (PR → green → merge). Commit after each step. ❌ agent co-author trailers.
- 🤖 **[AGENT-DELEGATION]:** ❌ subagents. Hand legwork to pi agents (`zai/glm-5.4`, high reasoning); you own and review every line they write.
- 🧩 Skills live in `.agents/skills/`, and `.claude/skills/` holds git symlinks to them: `/factory`, `/choose-work-item`, `/fix-bug`, `/submit-pr`, `/ci-prep`, `/release`, `/release-review`, `/verify-release`, `/update-docs`.
- 🔎 Token discipline: check file size first, grep before read, smallest diff.

## ⚙️ Commands
`make build | test | lint | fmt | clean | ci | setup` are the 7 standard targets (plus `help`, `vsix`, `rebuild-install-vsix`, `website-dev`); ❌ new targets. `make test` is fail-fast and gates coverage from `coverage-thresholds.json`. To debug one test, run its runner directly.
