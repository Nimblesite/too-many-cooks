---
name: update-docs
description: Brings the too-many-cooks docs (src/website/src/docs, zh mirror, READMEs, docs/specs) in line with the code. Fixes factual errors and stale info first, cuts fluff, structures every page concept → examples → screenshots, verifies every documented step by running it, and runs a light /website-audit. Use when the user says "update docs", "fix the docs", "docs are wrong", after a feature lands, or before a release.
---

# Update Docs 📝

🎯 **Accuracy first.** Docs that are wrong or out of date are bugs. Fluff is second. Style is last.

## 0. Scope
Gather every change since the docs were last touched: `git log --oneline -- src/website docs README.md`. Diff it against the code changes since then (`git log --stat`), the specs in `docs/specs/` and open issues.

In scope:
- `src/website/src/docs/*.md` and the `zh/` mirror (keep both in sync)
- `README.md`, the package READMEs and `docs/specs/`

## 1. 🔎 Fix facts (most important)
For every page, check each claim against the code, not against memory:
- **Tool names, actions, arguments and defaults** come from the zod shapes in `src/too-many-cooks/packages/core/src/tools/*.ts`.
- **Limits** (200 and 100 characters) come from `config.ts`.
- **Ports, env vars and paths** come from `config.ts` and `Makefile`.
- **VSIX commands and settings** come from the VSIX `package.json` `contributes`.
- **Versions:** run `gh release view --json tagName`.

Wrong → fix it. Removed → delete it. Not shipped yet → mark it `🚧 not released yet` or remove it. ❌ documenting a feature as working before it ships.

## 2. ✅ Verify every step by running it
Run each instruction on this machine, exactly as written, against the **released** artifacts:
- `npx -y too-many-cooks@latest`
- `claude mcp add …`, `codex mcp add …`, `pi mcp add …`
- every JSON tool call (send it through MCP)
- every VSIX command (follow `/verify-release` to install the VSIX)

A step that fails or differs is either a doc bug (fix the doc) or a product bug (`/fix-bug` and file an issue). ❌ instructions nobody ran.

## 3. ✂️ Cut fluff
- Delete weasel words and AI filler: "seamlessly", "robust", "powerful", "leverage", "effortlessly", "simply", "in today's world", "it's worth noting", "comprehensive", "cutting-edge", "unlock", "elevate", "streamline", "game-changer".
- Delete hedges and throat-clearing. Use short sentences in the active voice, with numbers instead of adjectives.
- 🪙 Keep the token theme: say what agents see and how to keep messages short, and cut anything that costs a reader time without informing them.

## 4. 🧱 Page structure (every docs page)
1. **The core concept**, in 1–3 sentences: what it is and why an agent uses it.
2. **Concrete examples:** real JSON calls and real output, copy-pasteable.
3. **Screenshots** of the VSIX where the UI is involved. Images live in `src/website/src/assets/images/`, with descriptive `alt` text. Retake stale screenshots with Playwright against the current VSIX build.
4. Rules and limits last, as a short list or table.

## 5. 🌐 Light website audit
Run `/website-audit` in **light** mode on the changed pages and the homepage.

## 6. 🏁 Finish
- `cd src/website && npm run build && npm test`. `make lint` must pass.
- Commit, and report: facts fixed, steps verified (command → result), fluff cut, audit findings.
