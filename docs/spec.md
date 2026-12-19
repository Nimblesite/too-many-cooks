# Too Many Cooks - Multi-Agent Coordination MCP Server

CRITICAL: THERE IS ONLY ONE SERVER **PER WORKSPACE FOLDER**. IT SERVES BOTH MCP and ADMIN ROUTES. One folder → exactly one server. Two folders → two independent servers that **never** touch each other's port, process, database, or logs. See [Server Lifecycle & Process Isolation](#server-lifecycle--process-isolation).

## Overview

MCP server enabling multiple AI agents to safely edit a git repository simultaneously. Provides advisory file locking, agent identity, inter-agent messaging, plan visibility, and real-time event notifications.

**Location**: `too-many-cooks/` (server monorepo), `too_many_cooks_vscode_extension/` (VSIX), `website/` (docs).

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

## Server Lifecycle & Process Isolation

> **The cardinal rule: a Too Many Cooks process NEVER interferes with another process.** It does not kill it, signal it, or take its port. Isolation is by **workspace folder**. This section is non-negotiable and is enforced by tests. Spec IDs below are referenced from the code and tests (`grep [SERVER-`).

The server's workspace folder is `TMC_WORKSPACE` (falling back to `process.cwd()`), and its port is `TMC_PORT` (falling back to `4040`). Everything that follows is keyed off that one folder.

### `[SERVER-NO-KILL]` — Never kill another process

The server **MUST NOT** run `lsof`, `kill`, `kill -9`, `taskkill`, `process.kill(pid, <signal>)`, or any other mechanism that terminates or signals a process it did not itself spawn. There is no "port takeover". If a port is occupied, the owner is left **completely untouched** — it may belong to a different project, a different tool, or nothing to do with Too Many Cooks at all. Killing it is data loss for someone else.

> The only permitted use of `process.kill` is the **signal-0 liveness probe** (`process.kill(pid, 0)`), which sends no signal and only asks "does this PID exist?". It is used by `[SERVER-LOCKFILE]` to detect stale locks and never to terminate anything.

### `[SERVER-SINGLE-INSTANCE]` — One server per folder; refuse a second

Before binding its port, the server checks the per-folder lock file (`[SERVER-LOCKFILE]`). If a **live** Too Many Cooks process already holds the lock for this workspace folder, the new process **immediately exits with a non-zero code** and logs a clear error:

> `Too Many Cooks is already running in this folder — refusing to start a second instance.` (including the existing PID and port).

This is the single source of truth for "is TMC already running here". It does not depend on the port, so it catches the case where a second instance is told to use a *different* port in the *same* folder — that is still forbidden, because both would write to the same `.too_many_cooks/data.db` and the same logs.

### `[SERVER-PORT-CONFLICT]` — Step aside cleanly on `EADDRINUSE`

`app.listen(port)` MUST have an `'error'` handler. If binding fails with `EADDRINUSE`, the server logs a clear error and **exits cleanly with a non-zero code** — it never tries to free the port by force (`[SERVER-NO-KILL]`):

> `Port <port> is already in use by another process — stepping aside. Too Many Cooks never kills the process holding a port. Set TMC_PORT to run on a different port.`

The server logs `Server listening` only once the port is actually bound. Express 5 also calls the `listen` callback with the bind error, and that path must never claim to be listening.

To run Too Many Cooks for two folders at once, give each folder its own port via `TMC_PORT` (or the `tooManyCooks.port` VS Code setting). The default `4040` is shared, so the second folder on the default port will step aside until it is given a distinct port.

### `[SERVER-STATE-ISOLATION]` — All state lives in `.too_many_cooks/`

**Every** byte of per-workspace state lives under `${workspaceFolder}/.too_many_cooks/` and nowhere else:

| State | Path |
|-------|------|
| Database | `${workspaceFolder}/.too_many_cooks/data.db` |
| Logs | `${workspaceFolder}/.too_many_cooks/logs/mcp-server-<timestamp>.log` |
| Single-instance lock | `${workspaceFolder}/.too_many_cooks/server.lock` |

Because the folder *is* the isolation boundary, no other instance can read or corrupt this state — a second instance is refused before it ever opens the database (`[SERVER-SINGLE-INSTANCE]`). State is **never** written to `~/`, `/tmp`, the package directory, or a bare `logs/` folder.

### `[SERVER-LOCKFILE]` — The single-instance lock file

`server.lock` is JSON: `{ "pid": <number>, "port": <number>, "startedAt": <epoch-ms> }`.

- **On startup**: read `server.lock`. If it exists and its `pid` is alive (signal-0 probe), the folder is busy → refuse (`[SERVER-SINGLE-INSTANCE]`). If it is missing, unparseable, or its `pid` is dead (a **stale** lock left by a crash / `kill -9`), overwrite it with our own `{pid, port, startedAt}` and continue.
- **On shutdown** (`SIGTERM`, `SIGINT`, or normal `exit`): delete `server.lock`, but **only if it still records our own PID** — never remove a lock another instance has since taken.

Stale-lock recovery is mandatory: a server that was `SIGKILL`ed leaves a lock behind, and the next start in that folder must reclaim it.

### `[SERVER-CLI]` — The binary's command-line contract

`too-many-cooks --version` (or `-V`) prints exactly `too-many-cooks <semver>` on stdout and exits `0`. `--version --json` prints the Shipwright version manifest. Neither starts a server. If the backend cannot be created, the binary exits non-zero with a fatal log. `SIGINT`/`SIGTERM` shut it down cleanly. Test: `server_bin_cli_test.ts`.

### `[SERVER-DEFAULTS]` — Zero-argument construction

`createTooManyCooksServer()` with no arguments uses `defaultConfig` and a silent logger. Test: `server_defaults_test.ts`.

### `[SERVER-ROUTE-SESSIONS]` — One session plumbing for `/mcp` and `/admin/events`

Both Streamable HTTP endpoints share one implementation (`too-many-cooks/packages/too-many-cooks/bin/session_routes.ts`). Each `initialize` creates a transport keyed by its session ID. Later requests must carry a known `mcp-session-id`. Closing a transport removes it from its session map.

### `[SESSION-LIFECYCLE]` — Session edge cases on the wire

These rules apply to the real spawned binary:
- A request without a session ID, or with an unknown one, gets an exact JSON-RPC error body.
- `DELETE` with a session ID terminates that session and frees its transport.

Test: `server_bin_session_lifecycle_test.ts`.

### `[SERVER-EPIPE]` — A broken pipe must never loop into the logger

A dead `stdout`/`stderr` pipe (e.g. the parent editor went away) is **unrecoverable, not fatal-loopable**. The server MUST:

- attach an `'error'` listener to `process.stdout` and `process.stderr` that swallows `EPIPE` (without a listener, an `EPIPE` becomes an `uncaughtException`);
- in the `uncaughtException`/`unhandledRejection` handlers, **not** re-enter the logger for an `EPIPE` error (writing the "fatal" line to the same broken stream is what produced the multi-gigabyte log in issue #33).

Defense in depth: even one un-guarded write to a dead pipe must not be able to start an unbounded `EPIPE → log.fatal → EPIPE` loop.

---

## Database Schema (DataProvider — SQLite) [DB-MIGRATE]

Schema defined in `too-many-cooks/packages/too-many-cooks/schema/tmc-schema.yaml` — the single source of truth. **No hand-written DDL.** On startup the server runs the bundled [DataProviderMigrate](https://dataprovider.tech/docs/migrations/) CLI (pinned in `scripts/dataprovider-version`, fetched and SHA256-verified by `scripts/fetch-dataprovider.mjs`, shipped in the npm package under `dataprovider/<platform>-<arch>/`). It diffs the live DB against the YAML and applies only the difference, so a fresh DB is created and drift is repaired in place. The binary is spawned by absolute path — no npx, no PATH lookup. If migration still fails, the DB file is deleted and recreated (no legacy DB support).

> The same schema runs on SQLite and PostgreSQL.

```mermaid
erDiagram
    Identity ||--o{ Lock : holds
    Identity ||--o{ Message : sends
    Identity ||--o| Plan : has

    Identity {
        string agent_name PK
        string agent_key UK
        int active
        int registered_at
        int last_active
    }

    Lock {
        string file_path PK
        string agent_name FK
        int acquired_at
        int expires_at
        string reason
        int version
    }

    Message {
        string id PK
        string from_agent FK
        string to_agent
        string content
        int created_at
        int read_at
    }

    Plan {
        string agent_name PK "FK to Identity"
        string goal
        string current_task
        int updated_at
    }
```

---

## MCP Tools

### `[TOOL-REGISTER]` — `register`
Register or reconnect an agent. Sets session identity for the connection.
- **First call**: `{ name }` only (1-50 chars) — creates agent, returns key ONLY once — store it!
- **Reconnect**: `{ key }` only — server looks up the agent name from the key. Specifying both `name` and `key` is an error.
- Output: `{ agent_name, agent_key }`

### `[TOOL-LOCK]` — `lock`
Advisory file locks.
- Actions: `acquire`, `release`, `force_release`, `renew`, `query`, `list`
- `acquire/release/renew`: uses session identity + file_path
- `force_release`: only works on expired locks
- `query/list`: no auth required

### `[TOOL-MESSAGE]` — `message`
Inter-agent messaging.
- Actions: `send`, `get`, `mark_read`
- `send`: requires to_agent, content (`maxLength: 200`). Use `*` for broadcast.
- `get`: returns messages (unread_only defaults true)

#### `[MSG-PRIVACY]` — An agent sees only its own messages and broadcasts
Every read path (`get`, `status`) returns only messages sent to the caller, sent by the caller, or broadcast (`*`). Visibility is a SQL `WHERE` clause, never an in-memory filter over every row. Issue #11.

#### `[MSG-AUTO-READ]` — Fetching marks messages read
`get` returns the caller's unread direct messages plus the broadcasts it has not yet read, newest first, then marks every returned message read. A direct message records `read_at`. A broadcast inserts a per-agent row into `message_reads`, so one agent reading a broadcast never marks it read for the others. A failure to mark is logged, never thrown.

#### `[MCP-TOOL-LIMITS]` — Length limits are impossible to miss
The `message` content limit and the `plan` goal/current_task limits come from the server's configuration, never hard-coded literals. Each limit appears in three places:
- the tool description, as its first line
- the JSON Schema `maxLength`
- the rejection message, which states the actual length and the limit (`content is 201 characters; the limit is 200. Shorten it and resend.`)

Test: `tool_limits_wire_test.ts`.

### `[TOOL-PLAN]` — `plan`
Agent plans (what you're doing and why).
- Actions: `update`, `get`, `list`
- `update`: uses session identity + goal, current_task (`maxLength: 100` each)
- `get/list`: no auth required

### `[TOOL-STATUS]` — `status`
System overview: agents, locks, plans, recent messages. No auth required.

#### `[STATUS-BOUNDED]` — `status` is an overview, not a message dump
The `messages` section is `{ total, unread, recent }`:
- `total` and `unread` are counts.
- `recent` holds at most 20 of the caller's most recent **unread** message headers (`id`, `from_agent`, `to_agent`, `created_at`), never bodies.
- The DB answers with one bounded, `[MSG-PRIVACY]`-filtered query (`getMessageOverview`), so the payload size does not grow with message history. Full bodies come only from `message get`.

Issues #41/#42. Test: `status_bounded_payload_test.ts`.

---

## Real-Time Agent Notifications `[EVENTS-PUSH]` (CRITICAL)

**EVERY connected agent MUST receive real-time streamed notifications when state changes.** This is the entire point of the server. Agents do NOT poll — the server PUSHES events to them via MCP logging notifications over Streamable HTTP.

### What agents receive in real-time

When ANY of the following happen, the server IMMEDIATELY pushes an MCP `notifications/message` (logging notification) to EVERY connected agent's Streamable HTTP session:

| Event | Trigger | Why agents need it |
|-------|---------|-------------------|
| `message_sent` | Any agent sends a message (including broadcasts) | **Agents must know when they have new messages — they cannot poll** |
| `agent_registered` | A new agent registers | Agents must know who else is working on the codebase |
| `agent_activated` | An agent reconnects | Agents must know who is currently online |
| `agent_deactivated` | An agent disconnects | Agents must know who went offline |
| `lock_acquired` | Any agent acquires a file lock | Agents must know which files are locked before editing |
| `lock_released` | Any agent releases a file lock | Agents must know when files become available |
| `lock_renewed` | Any agent renews a lock | Agents must know lock state changes |
| `plan_updated` | Any agent updates their plan | Agents must coordinate work |

### How it works (implementation)

The server maintains an **agent event hub** — a registry of all connected agent McpServer instances. When any tool handler modifies state, the notification emitter pushes a logging notification to EVERY registered agent server, fire-and-forget: a failed push is logged and never fails the tool call.

Wire format (MCP JSON-RPC notification over Streamable HTTP):
```json
{
  "jsonrpc": "2.0",
  "method": "notifications/message",
  "params": {
    "level": "info",
    "logger": "too-many-cooks",
    "data": {
      "event": "message_sent",
      "timestamp": 1700000000000,
      "payload": {
        "message_id": "msg123",
        "from_agent": "agent1",
        "to_agent": "agent2",
        "content": "Hello"
      }
    }
  }
}
```

### `[EVENTS-NO-POLL]` — NO POLLING. EVER.

Agents do NOT need to call `message get` on a timer. They do NOT need to call `status` repeatedly. The server pushes all state changes to them in real-time. If an agent is connected, it WILL receive every event.

---

## Connection Lifecycle & Active Agents `[CONN-LIFECYCLE]`

There is **no subscribe tool**. Subscriptions are automatic — managed entirely by the server based on connection state.

### How it works

1. **First connection** — agent calls `register` with just `name` → server creates identity, returns key, marks agent **active**, opens Streamable HTTP event stream. **The agent must store this key.**
2. **While connected** — server pushes all relevant events (lock changes, messages, plan updates, agent status changes) to the agent via Streamable HTTP automatically. **This is not optional — it is the core mechanism.**
3. **Connection drops** (agent disconnects, crashes, network loss) → server immediately marks agent as **deactivated** in the DB and emits `agent_deactivated` to all remaining connections (agents + VSIX)
4. **Reconnect** — agent calls `register` with `key` only → server looks up the agent name from the key, marks agent **active** again, emits `agent_activated`. No new key is issued — the original key remains valid. Specifying `name` on reconnect is an error.

### `[CONN-ACTIVE]` — Active agents in the DB

The `identity` table tracks connection state via an `active` column. The set of active agents **always matches** the set of agents with live Streamable HTTP connections. This is the single source of truth — the VSIX reads it to show which agents are online.

### VSIX behavior

The VSIX connects to `/admin/events` (Streamable HTTP) on startup and receives the same event stream as agents. When an `agent_deactivated` event arrives, the VSIX immediately reflects this in the tree view (greyed out, offline indicator, etc.). No polling — the VSIX is purely reactive to push events.

#### `[VSIX-SORT]` — Tree views are sorted; default order is defined and user-selectable

Every tree view renders in a **defined, deterministic order** — never raw insertion/registration order. Each view has a default sort key and a user-selectable sort, chosen via a `view/title` command and persisted (so a re-render driven by a push event never resets the user's choice). Ties are always broken by a stable secondary key so refreshes don't reorder equal rows. Defaults in **bold**:

| View | Default sort | Other selectable keys | Tie-breaker |
|------|--------------|-----------------------|-------------|
| Agents | **`lastActive` descending** (most recently active first) | name, lock count, message count | `agentName` ascending |
| Messages | **`createdAt` descending** (newest first) | oldest first, unread first, sender, recipient | `id` |
| Locks / files | **`expiresAt` ascending** (soonest to expire first) | file path, holder (Active and Expired stay separate sections) | `filePath` ascending |

Sort comparators are shared across providers (no per-view duplication) in `too_many_cooks_vscode_extension/src/ui/tree/treeSort.ts`. The `Sort…` title-bar commands (`tooManyCooks.sortAgents`, `sortMessages`, `sortLocks`) open a quick pick with the current order checked; a key argument applies it directly and an unknown key changes nothing. The choice is stored in workspace state, so it survives reactive refreshes (`[VSIX behavior]`) and reloads. An agent's Messages node always lists newest first.

#### `[VSIX-AGENT-MESSAGES]` — An agent's Messages node expands to its messages

Under each agent, the `Messages` summary node (`N sent, M received (K unread)`) is collapsible. Expanding it lists every message that agent sent or received (including broadcasts), newest first, rendered exactly like rows in the Messages view (same label, content description, tooltip, unread marker and copy context menu).

#### `[VSIX-COPY-LOCK]` — Copy from lock rows

Right-clicking a lock row (File Locks view or under an agent) offers **Copy File Path**, **Copy File Name** and **Copy Lock Holder**. With several rows selected, each command copies the distinct values in selection order, one per line. A row without a lock copies nothing and shows "Nothing to copy". Issue #15.

#### `[VSIX-RESET-KEY]` — Give a lost key back without exposing stored keys

Right-clicking an agent offers **Reset Agent Key (copy new key)…**. A modal confirm warns that the current key stops working. On confirm, the VSIX calls `/admin/reset-key`, copies the new key to the clipboard and logs `key: present` (never the key). The VSIX never reads or shows stored keys. Cancelling, or a row without an agent, changes nothing. If the server refuses (for example, the agent was deleted after the tree rendered), the VSIX shows the error, copies nothing and claims no success; every admin POST that gets a non-2xx reply fails this way. Issue #13.

#### `[VSIX-PRUNE]` — One-click prune of inactive agents and old messages

The Agents view title bar has a **Prune Inactive** button (`tooManyCooks.pruneInactive`). It needs no typing:

1. A quick pick offers fixed idle windows (1 hour, 6 hours, 1 day, 1 week). Each option shows how many agents and messages it would remove, using the same rule as `[ADMIN-PRUNE]`. Disconnected agents are not listed in `/admin/status`, so they are removed without being counted.
2. A modal confirm repeats the counts. Cancelling either step changes nothing.
3. On confirm the VSIX calls `/admin/prune` (`[ADMIN-PRUNE]`) with `before = now - window` and reports the result.

When nothing is older than the chosen window, it shows "Nothing to prune" and skips the server call. Callers may pass an absolute `before` timestamp (ms) as the command argument to skip the quick pick.

"Inactive" means no tool call since `before` (`last_active`). Connection state is not consulted, because the `identity.active` flag is not exposed in the models or `/admin/status`. A connected agent that has been quiet for longer than the window is removed and must register again. Follow-up: #126.

---

### `[VSIX-REFRESH-SURFACE]` — A failed refresh is never silent
A non-ok `/admin/status` response throws from `refreshStatus`. The UI then reports the failure instead of keeping stale, pre-delete data on screen. Issue #43.

### `[VSIX-REMOVE-AGENT]` — The store mirrors the DB cascade
Removing an agent drops it from the store along with every lock, plan, and message it sent or received. That matches the schema's `ON DELETE CASCADE`. A DB whose `messages` table predates the `to_agent` cascade is repaired on open. Issue #43.

### `[VSIX-CONNECTION-SWITCHER]` — Choose Connection Mode
**Choose Connection Mode** offers three choices:
- **Start Local Server** spawns the bundled server on the configured port (`tooManyCooks.port`, default 4040), writes HTTP Streamable MCP config for every detected agent, and connects.
- **Connect to TMC Cloud** asks for API URL, API key, tenant ID, workspace ID and passphrase. Cancelling any prompt aborts with no change. Agents get stdio MCP config carrying the cloud credentials; key and passphrase live in the OS keychain.
- **Disconnect** stops the server, disconnects the store and removes the agent MCP configs.

The chosen target is saved and restored on activation. A failure shows an error and leaves the previous state in place.

### `[VSIX-RESTORE]` — Restore the last connection on activation
The picker saves the chosen target in `globalState`, and **Disconnect** clears it. On activation, `restoreLastConnection` replays the saved target before auto-connect runs:
- Nothing saved: nothing is spawned, written or logged.
- A saved local target re-runs Start Local Server on the configured port.
- A failed restore, such as a port held by another process (`[CONN-LOCAL-PORT-IN-USE]`), is logged rather than thrown. The saved target is kept, and auto-connect still runs.

Test: `restoreLastConnection.test.ts`.

### `[CONN-LOCAL-SPAWN]` — Start Local Server from a clean machine
**Choose Connection Mode → Start Local Server** spawns the server binary bundled in the VSIX. That server creates its own database. The extension then writes the agent MCP config and connects. Nothing else may have started a server first. Test: `startLocalServerPicker.test.ts`.

### `[CONN-LOCAL-PORT-IN-USE]` — Name the port occupant
If the configured port is already held, Start Local Server fails loudly. The error names the port and the occupying process, and says whether that process answers as a Too Many Cooks server. Only a TMC status payload (`agents` list) counts as TMC; any other server answering 200 does not. The extension never spawns a doomed server or latches onto the occupant. Test: `connectionManagerPortInUse.test.ts`.

### `[SWITCHER-CLOUD-DECRYPT]` — Cloud status is decrypted before display
In cloud mode, `/admin/status` locks, messages and plans pass through the workspace decryptor injected with `StoreManager.setDecryptor` before reaching the store. Lock reasons, message content and plan goals and tasks are decrypted; names, ids and timestamps are never touched. Each of the three decryptor methods shares one contract: a collection that fails to decrypt keeps its original rows rather than dropping them, and the other collections still decrypt. With no decryptor, rows are stored as served. Test: `too_many_cooks_vscode_extension/test/pure/connectionSwitcherCloud.test.ts`.

## Session Identity `[SESSION-IDENTITY]`

After calling `register`, the server stores the agent's name and key in per-connection session state. Subsequent tool calls (lock, message, plan) use the session identity automatically — agents don't pass `agent_name`/`agent_key` on every call.

---

## Admin REST Endpoints `[ADMIN-HTTP]`

Admin operations are exposed as REST endpoints on the server, **not** as MCP tools. Only the VSCode extension hits these. Agents cannot access them.

| Endpoint | Method | Body | Description |
|----------|--------|------|-------------|
| `/admin/delete-lock` | POST | `{ filePath }` | Force-delete a lock |
| `/admin/delete-agent` | POST | `{ agentName }` | Delete agent and all associated data |
| `/admin/reset-key` | POST | `{ agentName }` | Generate new key for agent |
| `/admin/send-message` | POST | `{ fromAgent, toAgent, content }` | Send message on behalf of agent (no auth) |
| `/admin/prune` | POST | `{ before }` | Prune inactive agents and old messages (`[ADMIN-PRUNE]`) |
| `/admin/reset` | POST | — | Clear agents, locks, plans and messages; push `state_reset` |
| `/admin/status` | GET | — | Full status (agents, locks, messages, plans) |
| `/admin/events` | GET (Streamable HTTP) | — | Streamable HTTP stream pushing all state changes to the VSIX in real-time |

Replies:
- **Success:** 200 with a small JSON body: `{ "deleted": true }`, `{ "reset": true }`, `{ "pruned": true }`, `{ "sent": true, "message_id" }`, or the new `{ agent_name, agent_key }` for reset-key.
- **Missing or mistyped field:** 400 with the plain text `<field> required` (`fromAgent, toAgent, content required` for send-message). A body that is not a JSON object counts as empty.
- **DB refusal:** 400 with the DbError JSON `{ "code", "message" }`, for example `NOT_FOUND` for an unknown agent or lock, or `VALIDATION` for an over-length message. The VSIX surfaces every non-2xx reply ([VSIX-RESET-KEY]).

### `[ADMIN-PRUNE]` — Prune inactive agents and old messages

`before` is an epoch-ms cutoff. In one transaction the server:

1. Deletes every identity whose `last_active < before`, except the `*` broadcast sentinel and any agent that a message with `created_at >= before` was sent by or to. A prune therefore never loses a message newer than the cutoff; an idle agent that a recent message refers to is kept. The schema's `ON DELETE CASCADE` foreign keys remove that agent's locks, plans, message reads and every message it sent or received. Nothing is deleted by hand, so a dropped FK breaks the contract tests.
2. Deletes every remaining message whose `created_at < before`, even between agents that are still active.

A non-numeric `before` is a 400. On success it pushes `state_pruned` and returns `{ "pruned": true }`.

---

## Package Structure

| Package | Role |
|---------|------|
| `too-many-cooks/packages/core/` | Shared types (`models.td` → `types.gen.ts`), MCP tools, server wiring, DB contract tests. Published as `too-many-cooks-core`. |
| `too-many-cooks/packages/too-many-cooks/` | Server entrypoint: SQLite and encrypted cloud backends, DataProvider schema. Published as `too-many-cooks`. |
| `too_many_cooks_vscode_extension/` | VSCode extension. Talks to server via `/admin/*` REST endpoints. Receives all state changes via Streamable HTTP push. Tree views for agents, locks, messages, plans. |

---

## Key Behaviors

Each links to its section: `[TOOL-REGISTER]`, `[TOOL-LOCK]`, `[TOOL-MESSAGE]`, `[EVENTS-PUSH]`.

1. **Session auth**: Register (name only) or reconnect (key only) per connection, session identity used for all subsequent calls
2. **Lock expiry**: Any agent can force_release expired locks
3. **Optimistic concurrency**: Version column on locks prevents races
4. **Retry policy**: 3 attempts, exponential backoff for transient database errors
5. **Broadcast messages**: Use `*` as to_agent
6. **Real-time events**: Server pushes notifications to all connected agents and the VSIX via Streamable HTTP — no polling

---

## Defaults

| Setting | Value |
|---------|-------|
| Server port (`TMC_PORT`) | 4040 (one port per folder; never taken by force — see `[SERVER-PORT-CONFLICT]`) |
| Workspace folder (`TMC_WORKSPACE`) | `process.cwd()` |
| State directory | `${workspaceFolder}/.too_many_cooks/` (db, logs, lock — see `[SERVER-STATE-ISOLATION]`) |
| Lock timeout | 600000ms (10 min) |
| Max message length | 200 chars |
| Max plan field length | 100 chars |
| Retry attempts | 3 |
| Base retry delay | 50ms |

---

## Testing

Black-box, end-to-end tests. Interact via MCP protocol (HTTP) or VSCode UI, verify results. No mocking internals.

**Backend contracts:**
- `[DB-ERROR-PATHS]`: every public SQLite DB method returns an exact `DbError` on validation failures, misses, corrupt rows, an unwritable path, or use after `close()`. It never throws. Test: `db_sqlite_error_paths_test.ts`.
- `[CLOUD-API-CONTRACT]`: the cloud DB client (`db-cloud.ts`) sends each `TooManyCooksDb` call to its endpoint with the exact body, and maps each response or error envelope back exactly. Tests: `db_cloud_api_contract_test.ts`, `db_cloud_messages_plans_test.ts`.
- `[BACKEND-E2E]`: through `createBackend` in cloud mode, everything the cloud receives is ciphertext, everything read back is plaintext, and an undecryptable payload surfaces as `DECRYPTION_FAILED`. Test: `backend_cloud_e2e_test.ts`.

**Shared test helpers** (one implementation each, never copied):
- `[TEST-HTTP-SERVER]`: the throwaway HTTP server for pure VSIX suites.
- `[TEST-MESSAGE-ROW]`: the messages-tree row contract.
- `[TEST-RECONNECT-RESTORE]`: rehydrating server state after a reconnect.
- `[TEST-SUITE-SESSION]`: the suite-scoped agent's setup and teardown.
- `[TEST-WAIT-EACH]`: waiting for every row.
- `[MODEL-PARSE-RECORD]`: the parser-module record contract.
- `[TEST-SUPPORT]`: website test support.

**External IDs.** `[SWR-*]` IDs are defined by the [Shipwright](https://github.com/Nimblesite/Shipwright) deployment contract. `[MAKE-*]`, `[GITHUB-*]`, `[GITIGNORE-RULES]`, `[TEST-RULES]` and `[COVERAGE-THRESHOLDS-JSON]` are defined by the AgentPMO repo standards. Bracketed log prefixes such as `[TEST-SUITE]`, `[UNIT-*]` and `[AGENT-PUSH]` are log tags, not spec IDs.

| Test suite | Location |
|------------|----------|
| Data layer | `too-many-cooks/test/` |
| MCP server (integration) | `too-many-cooks/test/` |
| MCP tools `[TOOL-REGISTER]` / `[TOOL-LOCK]` | `too-many-cooks/packages/too-many-cooks/test/integration_register_test.ts`, `too-many-cooks/packages/too-many-cooks/test/integration_locks_test.ts` |
| MCP tools `[TOOL-MESSAGE]` / `[TOOL-PLAN]` / `[TOOL-STATUS]` | `too-many-cooks/packages/too-many-cooks/test/message_handler_test.ts`, `too-many-cooks/packages/too-many-cooks/test/plan_handler_test.ts`, `too-many-cooks/packages/too-many-cooks/test/status_handler_test.ts` |
| Pushed events `[EVENTS-PUSH]` / `[EVENTS-NO-POLL]` | `too-many-cooks/packages/too-many-cooks/test/agent_streaming_e2e_test.ts`, `too-many-cooks/packages/too-many-cooks/test/notifications_test.ts` |
| Active agents `[CONN-LIFECYCLE]` / `[CONN-ACTIVE]` | `too-many-cooks/packages/too-many-cooks/test/active_state_test.ts` |
| Session identity `[SESSION-IDENTITY]` | `too-many-cooks/packages/too-many-cooks/test/authentication_test.ts` |
| Tool schemas | `too-many-cooks/packages/too-many-cooks/test/tool_schemas_test.ts` |
| VSCode extension | `too_many_cooks_vscode_extension/test/suite/` |
| Process isolation `[SERVER-NO-KILL]` / `[SERVER-PORT-CONFLICT]` | `too-many-cooks/packages/too-many-cooks/test/server_no_cross_kill_test.ts` |
| Single instance per folder `[SERVER-SINGLE-INSTANCE]` | `too-many-cooks/packages/too-many-cooks/test/server_single_instance_test.ts` |
| Tree-view sort order `[VSIX-SORT]` | `too_many_cooks_vscode_extension/test/suite/agentsTreeSort.test.ts` |
| Connection picker cloud prompts `[VSIX-CONNECTION-SWITCHER]` | `too_many_cooks_vscode_extension/test/suite/connectionPickerCloud.test.ts` |
| Admin REST routes `[ADMIN-HTTP]` | `too-many-cooks/packages/too-many-cooks/test/admin_http_e2e_test.ts` |
| Prune inactive `[ADMIN-PRUNE]` / `[VSIX-PRUNE]` | `too-many-cooks/packages/core/src/db-contract/prune.test.ts`, `too_many_cooks_vscode_extension/test/suite/pruneInactive.test.ts` |
| Agent Messages node `[VSIX-AGENT-MESSAGES]` | `too_many_cooks_vscode_extension/test/suite/agentMessagesNode.test.ts` |
| Locks tree sort `[VSIX-SORT]` | `too_many_cooks_vscode_extension/test/suite/locksTreeSort.test.ts` |
| Selectable sort `[VSIX-SORT]` | `too_many_cooks_vscode_extension/test/suite/sortCommands.test.ts` |
| Copy from lock rows `[VSIX-COPY-LOCK]` | `too_many_cooks_vscode_extension/test/suite/copyLockCommands.test.ts` |
| Reset agent key `[VSIX-RESET-KEY]` | `too_many_cooks_vscode_extension/test/suite/resetAgentKey.test.ts` |
| Homepage film `[WEB-VIDEO]` | `website/tests/home-video.spec.js` |
