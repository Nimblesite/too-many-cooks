# Server lifecycle and process isolation

## `[SERVER-LIFECYCLE]` — Server lifecycle and process isolation

> **The cardinal rule: a Too Many Cooks process NEVER interferes with another process.** It does not kill it, signal it, or take its port. Isolation is by **workspace folder**. This section is non-negotiable and is enforced by tests. Spec IDs below are referenced from the code and tests (`grep [SERVER-`).

The server's workspace folder is `TMC_WORKSPACE` (falling back to `process.cwd()`), and its port is `TMC_PORT` (falling back to `4040`). Everything that follows is keyed off that one folder.

### `[SERVER-PORT-VALID]` — A bad TMC_PORT refuses to start

`TMC_PORT` must be a whole number from 1 to 65535 (digits only). Anything else (`abc`, `40x`, `0`, `-5`, `65536`, `1e3`, empty) exits non-zero with `TMC_PORT must be a whole number from 1 to 65535 (got "…")` on stderr, **before** the folder lock is taken. It never falls back silently to 4040 or binds a truncated port.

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

Both Streamable HTTP endpoints share one implementation (`src/too-many-cooks/packages/too-many-cooks/bin/session_routes.ts`). Each `initialize` creates a transport keyed by its session ID. Later requests must carry a known `mcp-session-id`. Closing a transport removes it from its session map.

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

### `[SERVER-CRASH-LOG]` — A stray throw or rejection is logged, not fatal to the server

An `uncaughtException` or `unhandledRejection` that is not `EPIPE` is logged at `fatal` with its cause (`"error":"Error: …"`, plus the stack for exceptions) to the log file and stderr. The server keeps serving and still exits 0 on `SIGTERM`. Each fault is logged once.

### `[SERVER-STARTUP-FAULTS]` — A server that cannot start says why and frees the folder

If the bundled `DataProviderMigrate` is missing for this platform, the schema YAML cannot be found, the DB will not open, or the port cannot be bound for any reason other than `EADDRINUSE` (e.g. `EACCES`), the server exits 1. The cause is logged at `fatal`, and the console says `Server failed to start; see .too_many_cooks/ logs` (or names the bind error). It never logs `Server listening`, and it releases `.too_many_cooks/server.lock` on exit, so the next start is not refused.

### `[SERVER-REQUEST-FAULT]` — A failed request handler answers 500, never hangs

If an MCP or admin-events route handler fails before answering, the server logs `Request error` with the cause and replies `500` with a JSON-RPC `-32603 Internal error` body (the cause is never echoed). Other requests keep being served.
