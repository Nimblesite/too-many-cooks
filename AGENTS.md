<!-- agent-pmo:0b21609 -->
# 🧑‍🍳 Too Many Cooks — Agent Instructions

An MCP server that keeps AI agents editing one codebase out of each other's way, using locks, plans, messages and tags. The VSIX shows agent activity and runs admin tasks, and it must start a server on a clean machine.

⛔ **[CLOUD-PAUSE]** No work of any kind on cloud mode, encryption, the cloud DB client, cloud config or the VSIX cloud connection, even when an audit or hook points there.
⛔ ❌ `pkill` VS Code. Ever.
🪙 **Tokens are money.** Agents see only messages meant for them; messages are terse (shorthand, clear emojis, a file path for detail); tool descriptions stay within the `[MCP-TOOL-CONCISE]` budget.

## 🏗️ Layout [REPO-ROOT-LAYOUT]
- 📦 `src/too-many-cooks/`: the MCP server. `packages/core` is types, tools and server; `packages/too-many-cooks` is the entrypoint and SQLite, with `schema/` as the DB source of truth.
- 🧩 `src/too_many_cooks_vscode_extension/`: the VSIX. 🌐 `src/website/`: the docs site. 🛠️ `scripts/`: build, release and codegen.
- 📐 `docs/specs/` (index: `README.md`) · 📋 `docs/plans/` (ranked backlog: **pick work here**).
- 📁 Keep the root lean: a file goes there only when a tool requires it, like the agent pointers `CLAUDE.md`, `.cursorrules`, `.windsurfrules` and `opencode.json`.

## 🛑 Hard rules
- ♻️ **Duplication = bug [DEDUP-DESLOP].** Move code, never copy; the `.deslop.toml` budget only ratchets down. See 🧹 Deslop.
- 🧬 **Models come from typeDiagram [MODEL-TYPEDIAGRAM]:** `core/src/models.td` → `scripts/generate-models.sh` → `*.gen.ts` (❌ edit). Mappers live in `types-json.ts`. ❌ hand-written JSON.
- 🗄️ **Schema = DataProvider YAML [DB-MIGRATE]** via the pinned binary. ❌ Prisma, DDL, .NET, runtime `npx`. FKs and cascades on. ❌ legacy DBs: delete and recreate.
- 🔷 **TypeScript 7+, strict,** linted with `oxlint --type-aware`. ❌ `any`, `!`, `as`, `.then()`, `@ts-ignore`, suppressions. Type every parameter and return.
- ✅ Return `Result<T, E>`. ❌ throwing, placeholders, literals (name them), global state. Prefer ternaries and switch.
- 📏 Functions < 20 lines, files < 500 LOC. 🗑️ Delete dead code and legacy now; ❌ back-compat.
- 📦 Minimal deps; fix vulnerabilities on sight. 🪵 `pino` only, structured. ❌ secrets in logs (`"key: present"`).

## 🧹 Deslop
Follow [deslop for AI](https://deslop.live/docs/for-ai/). MCP: `session {}` → `duplicates` → `find-similar` before writing. CLI: `deslop . --notext --nohtml --no-color` (exit 3 = over budget).

## 🧪 Testing
- 🖥️ E2E and black-box first (VSIX via `executeCommand`). 🎯 100% coverage; `coverage-thresholds.json` only ratchets up.
- 🙈 **[VSIX-E2E-CI]** VSIX E2E runs only in CI (headless xvfb). ❌ running it locally (it opens VS Code windows), ❌ containers/colima for it. If ever run locally, `scripts/windowPlacement.js` puts the window on a monitor you are not using.
- 💪 Long tests: many interactions, specific assertions, input permutations. ❌ `assert.ok(true)`, swallowing try/catch, sleeps. 🎲 A flake is a bug.
- 🔒 ❌ skipping, deleting or weakening tests. Red is fine; silent is illegal. Logs can't explain a failure → add logging.
- 🐛 **[BUG-TEST-FIRST]** Write a test that fails *because of* the bug → fix → ❌ editing the test.

## 📐 Specs · plans · docs
- 🏷️ Spec IDs are hierarchical and non-numeric (`[MSG-PRIVACY]`). Code and tests cite them so grep finds spec → code → tests.
- 📋 Tick plan items as they land. A new issue gets a plan item.
- 🌐 Website changes go through `/update-docs` (Google AI-search and SEO guidance).

## 🤖 Workflow
- 🚀 **[AGENT-AUTONOMY]** ❌ questions: decide, record the assumption, finish. Auto-memory is off; rules change by PR to this file.
- 👩‍🍳 **TMC:** register as repo + harness + number (`TmcClaude1`) and keep your key. 🔐 Lock before editing; respect others' locks.
- 🔄 **[TMC-SYNC]** Read TMC every turn and every 5 min. Plan = `<skill> <step>: <what> @ <SHA>`. Report `STEP … PASS|FAIL|DONE @ <SHA>` and move on `GO`.
- 🚦 **[CI-PUSH-LOCK]** Only the `captain:too-many-cooks` holder pushes; others send SHAs. CI phases: build → parallel tests with coverage → gate. ❌ reruns.
- 🌿 **[BRANCH-AGENT]** One branch. ❌ worktrees, hooks, pushing to `main`, agent co-authors. ✍️ Commit after each step.
- 🤝 **[AGENT-DELEGATION]** ❌ subagents. Hand legwork to pi (`zai/glm-5.4`, high reasoning); you review every line.
- 🧰 Skills live in `.agents/skills/` (git symlinked into `.claude/skills/`): `/factory` `/choose-work-item` `/fix-bug` `/submit-pr` `/ci-prep` `/release` `/release-review` `/verify-release` `/update-docs` `/code-dedup` `/spec-check`.
- 🔎 Check file size, grep before read, smallest diff.

## ⚙️ Commands
`make build | test | lint | fmt | clean | ci | setup` (+ `help`, `vsix`, `rebuild-install-vsix`, `website-dev`). ❌ new targets. `make test` is fail-fast and gates coverage. To debug one test, run its runner directly.
