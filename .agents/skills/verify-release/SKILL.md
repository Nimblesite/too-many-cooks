---
name: verify-release
description: After a too-many-cooks release, tests every open issue the release may have fixed against the RELEASED VSIX and npm package, logs the evidence on each issue, and closes only the ones that pass. Use after a release goes live, or when the user says "verify the release", "close fixed issues", or "check tickets against the release".
---

# Verify Release ✅

Issues close only on evidence from the **released** artifacts. A dev build, local `out/` or sideloaded VSIX proves nothing: the issue stays open.

## 1. Install the release

```sh
V=$(gh release view --json tagName -q .tagName | sed 's/^v//')
code --install-extension nimblesite.too-many-cooks@$V --force
EXT=$(ls -d ~/.vscode/extensions/nimblesite.too-many-cooks-$V-*)
"$EXT"/bin/*/too-many-cooks --version     # must print $V
npx --yes too-many-cooks@$V --version     # npm channel, must print $V
```

On a version mismatch, 🛑 stop and report. Use those absolute paths for every run.

## 2. Candidates

Open issues referenced in PRs or commits between the two tags (`git log v<prev>..v$V`), plus any open issue whose area the diff touched.

## 3. Test each issue

- Reproduce it with the issue's own steps, exactly, on the released VSIX and server. Use a clean workspace for install or DB issues.
- The pinning test named in the fix must exist on the tag (`git show v$V:<path>`). If there is none, write one, land it through `/release`, and leave the issue open.
- Repeat with permutations: other inputs, sizes and platforms where they apply.

## 4. Log evidence on the issue (pass or fail)

Post it with `gh issue comment <n> --body-file <file>`. Include:
- **Version tested:** the step 1 output, the OS and the channel
- **Steps**, **Inputs** and **Observed** output (not "works")
- **Verdict:** ✅ fixed in X.Y.Z / 🔴 still reproduces in X.Y.Z

## 5. Close or keep

- ✅ Close only when every step passed: `gh issue close <n> --reason completed`.
- 🔴 Otherwise keep it open, add `regression` if it was claimed fixed, and feed it into the next `/release`.
- ❌ closing via PR keywords, without the evidence comment, or on a dev build.

Report: the version tested, the issues closed, and the issues still open with the reason.
