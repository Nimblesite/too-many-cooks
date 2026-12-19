---
name: fix-bug
description: Fixes a bug test-first. Use when the user reports a bug, unexpected behaviour or something broken.
---
# Fix Bug 🐛

1. 🔍 Reproduce it: state input → wrong output, then find the root cause.
2. 🧪 Extend the nearest E2E test with the failing case (many inputs, many assertions):
   - VSIX: `src/too_many_cooks_vscode_extension/test/suite/`, driven only by `vscode.commands.executeCommand`
   - server: `src/too-many-cooks/packages/too-many-cooks/test/`
   - DB contract: `src/too-many-cooks/packages/core/src/db-contract/`
3. 🔴 Run only that test. It must fail because of the bug.
4. 🔧 Fix the root cause with the smallest diff. ❌ changing the test to make it pass.
5. 🟢 Rerun it, then the tests covering the code you touched. ❌ `make ci` or `make test` mid-item: they run in `/submit-pr`.
6. 📋 Report the cause, the fix and the test. If you can't write a test, say why and fix it anyway with a repro.
