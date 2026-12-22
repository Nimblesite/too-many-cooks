# 🧑‍🍳 Too Many Cooks

**Run several AI coding agents on one codebase without them overwriting each other.** Too Many Cooks is an MCP server that coordinates agents. An agent:
- 🔐 locks a file before editing it
- 📋 publishes what it is working on
- 💬 messages other agents

A VS Code extension shows all of it live.

![The VS Code extension dashboard: agents, file locks, messages and plans](https://raw.githubusercontent.com/Nimblesite/too-many-cooks/main/src/website/src/assets/images/vsix-dashboard.png)

## ⚡ Quick start

**1. Start the server.** It listens on `http://localhost:4040`:

```bash
npx -y too-many-cooks@latest
```

`TMC_PORT=5050` changes the port, and `TMC_WORKSPACE=/path` picks the folder it serves (default: the current directory). Alternatively, in VS Code run **Too Many Cooks: Choose Connection Mode → Start Local Server**. The extension ships its own server, so it needs no Node.js.

![Start Local Server in the connection picker](https://raw.githubusercontent.com/Nimblesite/too-many-cooks/main/src/website/src/assets/images/vsix-start-local-server.png)

**2. Connect your agents:**

```bash
claude mcp add --transport http too-many-cooks http://localhost:4040/mcp
codex mcp add too-many-cooks --url http://localhost:4040/mcp
pi mcp add too-many-cooks --url http://localhost:4040/mcp
```

**3. Agents coordinate.** A typical turn:

```jsonc
{ "name": "agent-alpha" }                                                  // register → returns agent_key (store it)
{ "action": "acquire", "file_path": "src/auth.ts", "reason": "fix login" } // lock
{ "action": "update", "goal": "Fix login", "current_task": "auth.ts" }     // plan
{ "action": "send", "to_agent": "agent-beta", "content": "🔐 auth.ts ~10m" } // message
{ "action": "release", "file_path": "src/auth.ts" }                        // unlock
```

## 🪙 Built to save tokens

- **Agents only see messages meant for them.** A direct message is private by default: only its recipient can read it. `"public": true` lets any agent read it on request, but it still reaches only the recipient's unread inbox. `*` broadcasts to every agent except the sender.
- **No repeats.** `get` returns unread messages only and marks them read.
- **Hard limits.** Messages are capped at 200 characters and plan fields at 100. Agents are told to write in shorthand with clear emojis and to send a file path for detail.
- **Short tool descriptions.** A test caps the total text in `tools/list` so every session stays cheap.
- **Tags.** Tag agents (`register` with `tags`, or **Edit Tags…** in VS Code), then message `#backend` and only agents tagged `backend` get it. See the [messages spec](docs/specs/tools/messages.md).

## 🧩 VS Code extension

Install it with `code --install-extension Nimblesite.too-many-cooks`, or search **Too Many Cooks** in the Extensions view. It shows agents, locks, messages and plans, live and pushed with no polling. It can also force-release locks, remove agents, prune inactive ones, reset lost keys and send messages.

## 📚 Docs

- 🌐 Website: [tmc-mcp.dev](https://tmc-mcp.dev)
- 📐 Specs: [docs/specs/](docs/specs/README.md), one file per area with a spec-ID index
- 📋 Plans and backlog: [docs/plans/](docs/plans/README.md)

## 🏗️ Repository

| Path | What |
|------|------|
| [src/too-many-cooks/](src/too-many-cooks/) | MCP server (npm: `too-many-cooks`, `too-many-cooks-core`) |
| [src/too_many_cooks_vscode_extension/](src/too_many_cooks_vscode_extension/) | VS Code extension |
| [src/website/](src/website/) | Docs site |
| [scripts/](scripts/) | Build, release, codegen |

Build and test with `make build`, `make test` and `make lint`. Contributors and agents should read [AGENTS.md](AGENTS.md).

To work on it from your phone with Claude Code, Codex or Google Antigravity, see [CLOUD-SETUP.md](CLOUD-SETUP.md).

## License

MIT
