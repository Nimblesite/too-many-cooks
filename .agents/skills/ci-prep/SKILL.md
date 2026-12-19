---
name: ci-prep
description: Runs this repo's full CI suite locally, alongside the PR's CI, fastest checks first, and fixes every failure at its root without ever holding a push. Use before pushing, while a PR's CI runs (/submit-pr), when CI is red, or when the user says "fix ci". Pass --failing to start from the GitHub logs.
---
# CI Prep 🚦

🔄 **[TMC-SYNC](../../../AGENTS.md)** for the whole run.

🛑 **Run it all, block nothing.** Every CI step runs locally alongside the PR's CI. ❌ holding a push until it finishes: send each fix to the captain at once.

1. 🔴 With `--failing`, run `gh run view <id> --log-failed` for EVERY failed job and list every failure (test, file, line, error). Fix them all, not just the first.
2. 📖 Re-read `.github/workflows/ci.yml` and the `Makefile` every time. ❌ assume the steps.
3. ⚡ **Fastest first:** `make lint` (oxlint plus the no-suppressions check), then `make build`. A red here is fixed and sent at once.
4. 🏃 **Then the tests, each under `time`:** `make test` runs the server, VSIX and website suites fail-fast and checks `coverage-thresholds.json`.
   - To debug one VSIX suite: `TMC_TEST_GREP='<title>' node scripts/runTests.js` (in `src/too_many_cooks_vscode_extension/`).
   - To debug one server test: `node --import tsx --test <file>` (in `src/too-many-cooks/packages/too-many-cooks/`).
   - The VSIX E2E server runs on port 4747. ❌ port 4040, where the live TMC server runs.
5. 🔧 **On a red:** run just that test, fix the root cause, rerun it, and send the SHA at once. The suite keeps running. ❌ suppressions, skipped tests, dropped assertions, weaker gates, raised timeouts, reruns.
6. 🪟 For a platform this machine can't run (the `vsix-platforms` Windows/Linux targets), read its CI log and run the nearest equivalent.
7. 📋 Post "<check> PASS|FAIL <SHA> <minutes>".
