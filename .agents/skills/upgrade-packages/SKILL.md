---
name: upgrade-packages
description: Upgrade all npm dependencies to their latest versions. Use when the user says "upgrade packages", "update dependencies", "bump versions", "update packages", or "upgrade deps".
argument-hint: "[--check-only] [--major] [package-name]"
---

# Upgrade Packages 📦

`--check-only` stops after listing. `--major` takes breaking bumps. A package name upgrades just that package.

Manifests:
- `src/too-many-cooks/package.json` (workspaces `packages/core` and `packages/too-many-cooks`)
- `src/too_many_cooks_vscode_extension/package.json`
- `src/website/package.json`

In each: `npm outdated` to list, `npm update` to upgrade (with `--major`: `npx npm-check-updates -u && npm install`).

1. List outdated packages in every manifest first. With `--check-only`, report and stop.
2. Read each major bump's changelog or migration guide. Run `npm audit` and upgrade anything with a vulnerability.
3. Upgrade. ❌ hand-edited lockfiles. ❌ downgrades, except to roll back a broken bump.
4. ⚠️ Keep `@types/vscode` at or below `engines.vscode` ([docs/specs/release.md](../../../docs/specs/release.md)). Keep TypeScript at 7+, with one version only.
5. Delete unused dependencies (`npx depcheck`) and merge overlapping ones.
6. Run `make lint` and the touched package's tests. Fix breaking changes in the code. ❌ `make ci` here: it runs in `/submit-pr`.
7. Commit with explicit paths. Report old → new versions, any skipped packages and why, and the check results.
