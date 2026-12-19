# Specs

The behaviour of Too Many Cooks, one file per area. Every rule has a hierarchical spec ID (for example `[MSG-PRIVACY]`). Code and tests cite these IDs, so `grep -rn "\[MSG-"` takes you from the spec to the code to the tests.

CRITICAL: THERE IS ONLY ONE SERVER **PER WORKSPACE FOLDER**. IT SERVES BOTH MCP and ADMIN ROUTES. One folder → exactly one server. Two folders → two independent servers that **never** touch each other's port, process, database, or logs. See [Server Lifecycle & Process Isolation](server/lifecycle.md).

## Areas

| Area | File |
|------|------|
| Architecture, packages, defaults | [architecture.md](architecture.md) |
| Server lifecycle and process isolation | [server/lifecycle.md](server/lifecycle.md) |
| Database schema and migrations | [server/database.md](server/database.md) |
| Real-time notifications | [server/events.md](server/events.md) |
| Connections and active agents | [server/connections.md](server/connections.md) |
| Admin REST endpoints | [server/admin-http.md](server/admin-http.md) |
| `register` tool, tags and session identity | [tools/register.md](tools/register.md) |
| `lock` tool | [tools/lock.md](tools/lock.md) |
| `message` tool: privacy, visibility, tags | [tools/messages.md](tools/messages.md) |
| `plan` tool | [tools/plan.md](tools/plan.md) |
| `status` tool | [tools/status.md](tools/status.md) |
| VSIX views and commands | [vsix/views.md](vsix/views.md) |
| VSIX connection | [vsix/connection.md](vsix/connection.md) |
| Testing | [testing.md](testing.md) |
| Release | [release.md](release.md) |

Work still to do lives in the [plans index](../plans/README.md).

## Spec ID index

| ID | File |
|----|------|
| `[ADMIN-HTTP]` | [server/admin-http.md](server/admin-http.md) |
| `[ADMIN-PRUNE]` | [server/admin-http.md](server/admin-http.md) |
| `[ADMIN-PRUNE-CONNECTED]` | [server/admin-http.md](server/admin-http.md) |
| `[AGENT-TAGS]` | [tools/register.md](tools/register.md) |
| `[ARCH-BEHAVIORS]` | [architecture.md](architecture.md) |
| `[ARCH-DEFAULTS]` | [architecture.md](architecture.md) |
| `[ARCH-ONE-SERVER]` | [architecture.md](architecture.md) |
| `[ARCH-OVERVIEW]` | [architecture.md](architecture.md) |
| `[ARCH-PACKAGES]` | [architecture.md](architecture.md) |
| `[CONN-ACTIVE]` | [server/connections.md](server/connections.md) |
| `[CONN-LIFECYCLE]` | [server/connections.md](server/connections.md) |
| `[CONN-LOCAL-PORT-IN-USE]` | [vsix/connection.md](vsix/connection.md) |
| `[CONN-LOCAL-SPAWN]` | [vsix/connection.md](vsix/connection.md) |
| `[EVENTS-CATALOGUE]` | [server/events.md](server/events.md) |
| `[EVENTS-HUB]` | [server/events.md](server/events.md) |
| `[EVENTS-NO-POLL]` | [server/events.md](server/events.md) |
| `[EVENTS-PUSH]` | [server/events.md](server/events.md) |
| `[LOCK-EXPIRE]` | [tools/lock.md](tools/lock.md) |
| `[MCP-TOOL-LIMITS]` | [tools/messages.md](tools/messages.md) |
| `[MSG-AUTO-READ]` | [tools/messages.md](tools/messages.md) |
| `[MSG-PRIVACY]` | [tools/messages.md](tools/messages.md) |
| `[MSG-TAGS]` | [tools/messages.md](tools/messages.md) |
| `[MSG-VISIBILITY]` | [tools/messages.md](tools/messages.md) |
| `[RELEASE-CHANNELS]` | [release.md](release.md) |
| `[RELEASE-DRY-RUN]` | [release.md](release.md) |
| `[RELEASE-GATES]` | [release.md](release.md) |
| `[RELEASE-PUBLISH-GUARD]` | [release.md](release.md) |
| `[RELEASE-READINESS]` | [release.md](release.md) |
| `[RELEASE-TYPES-VSCODE]` | [release.md](release.md) |
| `[SERVER-CLI]` | [server/lifecycle.md](server/lifecycle.md) |
| `[SERVER-DEFAULTS]` | [server/lifecycle.md](server/lifecycle.md) |
| `[SERVER-CRASH-LOG]` | [server/lifecycle.md](server/lifecycle.md) |
| `[SERVER-EPIPE]` | [server/lifecycle.md](server/lifecycle.md) |
| `[SERVER-LIFECYCLE]` | [server/lifecycle.md](server/lifecycle.md) |
| `[SERVER-LOCKFILE]` | [server/lifecycle.md](server/lifecycle.md) |
| `[SERVER-NO-KILL]` | [server/lifecycle.md](server/lifecycle.md) |
| `[SERVER-PORT-CONFLICT]` | [server/lifecycle.md](server/lifecycle.md) |
| `[SERVER-ROUTE-SESSIONS]` | [server/lifecycle.md](server/lifecycle.md) |
| `[SERVER-PORT-VALID]` | [server/lifecycle.md](server/lifecycle.md) |
| `[SERVER-REQUEST-FAULT]` | [server/lifecycle.md](server/lifecycle.md) |
| `[SERVER-SINGLE-INSTANCE]` | [server/lifecycle.md](server/lifecycle.md) |
| `[SERVER-STARTUP-FAULTS]` | [server/lifecycle.md](server/lifecycle.md) |
| `[SERVER-STATE-ISOLATION]` | [server/lifecycle.md](server/lifecycle.md) |
| `[SESSION-IDENTITY]` | [tools/register.md](tools/register.md) |
| `[SESSION-IDENTITY-BIND]` | [tools/register.md](tools/register.md) |
| `[SESSION-LIFECYCLE]` | [server/lifecycle.md](server/lifecycle.md) |
| `[STATUS-BOUNDED]` | [tools/status.md](tools/status.md) |
| `[STATUS-SCOPED]` | [tools/status.md](tools/status.md) |
| `[SWITCHER-CLOUD-DECRYPT]` | [vsix/connection.md](vsix/connection.md) |
| `[SWR-VSIX-BUNDLE]` | [release.md](release.md) |
| `[SWR-VSIX-PACKAGE]` | [release.md](release.md) |
| `[SWR-VSIX-PUBLISH-OIDC]` | [release.md](release.md) |
| `[TOOL-COMPACT]` | [tools/status.md](tools/status.md) |
| `[TOOL-LOCK]` | [tools/lock.md](tools/lock.md) |
| `[TOOL-MESSAGE]` | [tools/messages.md](tools/messages.md) |
| `[TOOL-PLAN]` | [tools/plan.md](tools/plan.md) |
| `[TOOL-REGISTER]` | [tools/register.md](tools/register.md) |
| `[TOOL-STATUS]` | [tools/status.md](tools/status.md) |
| `[TOOL-WHOAMI]` | [tools/register.md](tools/register.md) |
| `[VSIX-AGENT-MESSAGES]` | [vsix/views.md](vsix/views.md) |
| `[VSIX-CONNECTION-SWITCHER]` | [vsix/connection.md](vsix/connection.md) |
| `[VSIX-COPY-LOCK]` | [vsix/views.md](vsix/views.md) |
| `[VSIX-PRUNE]` | [vsix/views.md](vsix/views.md) |
| `[VSIX-REFRESH-SURFACE]` | [vsix/views.md](vsix/views.md) |
| `[VSIX-REMOVE-AGENT]` | [vsix/views.md](vsix/views.md) |
| `[VSIX-RESET-KEY]` | [vsix/views.md](vsix/views.md) |
| `[VSIX-RESTORE]` | [vsix/connection.md](vsix/connection.md) |
| `[VSIX-SORT]` | [vsix/views.md](vsix/views.md) |
| `[VSIX-TAG-CHIPS]` | [vsix/views.md](vsix/views.md) |
| `[VSIX-VIEWS]` | [vsix/views.md](vsix/views.md) |
