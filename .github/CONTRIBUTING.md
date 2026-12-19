# Contributing

🐛 Every change starts with a [GitHub issue](https://github.com/Nimblesite/too-many-cooks/issues/new?template=issue.yml). A bug with exact repro steps and the `too-many-cooks --version` output is the most useful report.

🏆 The most welcome pull requests fix a confirmed bug, or tick an item in the [plans](../docs/plans/README.md), and come with end-to-end tests that fail without the fix ([BUG-TEST-FIRST](../AGENTS.md)).

🧪 A pull request merges only when every CI check is green. Run `make ci` first (`make help` lists the targets). Agents follow [AGENTS.md](../AGENTS.md).
