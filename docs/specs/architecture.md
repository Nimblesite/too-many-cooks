# Architecture

CRITICAL: THERE IS ONLY ONE SERVER **PER WORKSPACE FOLDER**. IT SERVES BOTH MCP and ADMIN ROUTES. One folder → exactly one server. Two folders → two independent servers that **never** touch each other's port, process, database, or logs. See [Server Lifecycle & Process Isolation](server/lifecycle.md).

## `[ARCH-OVERVIEW]` — Overview

MCP server enabling multiple AI agents to safely edit a git repository simultaneously. Provides advisory file locking, agent identity, inter-agent messaging, plan visibility, and real-time event notifications.

**Location**: `src/too-many-cooks/` (server monorepo), `src/too_many_cooks_vscode_extension/` (VSIX), `src/website/` (docs).

**Tech Stack**: TypeScript 7 on Node.js, SQLite (better-sqlite3) with DataProvider migrations, express, @modelcontextprotocol/sdk

---

## Architecture `[ARCH-ONE-SERVER]`

Single HTTP server per workspace. **Everything** talks to the server — agents via MCP Streamable HTTP, VSCode extension via admin REST + Streamable HTTP. Nothing touches the DB directly except the server.

```mermaid
graph TD
    CC[Claude Code<br>MCP client] -->|MCP Streamable HTTP| MCP
    CL[Cline<br>MCP client] -->|MCP Streamable HTTP| MCP
    VSIX[VSCode Extension] -->|REST /admin/*| MCP

    MCP[Too Many Cooks Server<br>http://localhost:4040] -->|read/write| DB
    MCP -->|push events via SSE| CC
    MCP -->|push events via SSE| CL
    MCP -->|push events via SSE| VSIX

    DB[(SQLite<br>.too_many_cooks/data.db)]
```

ONE HTTP server:
- **`/mcp`** — MCP Streamable HTTP endpoint for agents. Tool calls via POST, event stream via GET Streamable HTTP.
- **`/admin/*`** — REST endpoints + Streamable HTTP event stream for the VSCode extension. Not exposed to MCP clients. VSIX receives all state changes via Streamable HTTP push — no polling.

**Database path**: `${workspaceFolder}/.too_many_cooks/data.db` 

**Transport**: MCP Streamable HTTP. Server pushes events (new messages, lock changes, etc.) to all connected clients (agents + VSIX) in real-time. No polling anywhere.

**Why HTTP, not stdio**: Stdio spawns an isolated process per agent — agents can't see each other's events. HTTP gives one shared process where the notification emitter actually works across all connected agents.

**Cloud mode**: In cloud mode (TMC Cloud), agents connect via **stdio** instead. Each agent launches its own server process against the remote backend, so there is no shared local state. The VSIX manages MCP config for all major agents (Claude Code, Codex, Cline, etc.) and switches between local and cloud ([VSIX-CONNECTION-SWITCHER]).

---


## `[ARCH-PACKAGES]` — Package structure

| Package | Role |
|---------|------|
| `src/too-many-cooks/packages/core/` | Shared types (`models.td` → `types.gen.ts`), MCP tools, server wiring, DB contract tests. Published as `too-many-cooks-core`. |
| `src/too-many-cooks/packages/too-many-cooks/` | Server entrypoint: SQLite and encrypted cloud backends, DataProvider schema. Published as `too-many-cooks`. |
| `src/too_many_cooks_vscode_extension/` | VSCode extension. Talks to server via `/admin/*` REST endpoints. Receives all state changes via Streamable HTTP push. Tree views for agents, locks, messages, plans. |

---

## `[ARCH-BEHAVIORS]` — Key behaviors

Each links to its section: `[TOOL-REGISTER]`, `[TOOL-LOCK]`, `[TOOL-MESSAGE]`, `[EVENTS-PUSH]`.

1. **Session auth**: Register (name only) or reconnect (key only) per connection, session identity used for all subsequent calls
2. **Lock expiry**: Any agent can force_release expired locks
3. **Optimistic concurrency**: Version column on locks prevents races
4. **Opening the DB** (`createDb`): SQLite's busy timeout (better-sqlite3's 5 s default) waits out a locked database. A database that will not open or migrate is deleted and recreated once (`[DB-MIGRATE]`, no legacy DBs). There is no retry loop
5. **Broadcast messages**: Use `*` as to_agent
6. **Real-time events**: Server pushes notifications to all connected agents and the VSIX via Streamable HTTP — no polling

---

## `[ARCH-DEFAULTS]` — Defaults

| Setting | Value |
|---------|-------|
| Server port (`TMC_PORT`) | 4040 (whole number 1-65535, else refuse — `[SERVER-PORT-VALID]`; never taken by force — `[SERVER-PORT-CONFLICT]`) |
| Workspace folder (`TMC_WORKSPACE`) | `process.cwd()` |
| State directory | `${workspaceFolder}/.too_many_cooks/` (db, logs, lock — see `[SERVER-STATE-ISOLATION]`) |
| Lock timeout | 600000ms (10 min) |
| Max message length | 200 chars |
| Max plan field length | 100 chars |
| Retry attempts | 3 |
| Base retry delay | 50ms |
