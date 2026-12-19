# VSIX views and commands

## `[VSIX-VIEWS]` — VSIX behavior

The VSIX connects to `/admin/events` (Streamable HTTP) on startup and receives the same event stream as agents. When an `agent_deactivated` event arrives, the VSIX refreshes and the agent's row switches to the disconnected (unplugged) icon (`[CONN-ACTIVE]`, `[VSIX-PRUNE]`). No polling — the VSIX is purely reactive to push events.

### `[VSIX-SORT]` — Tree views are sorted; default order is defined and user-selectable

Every tree view renders in a **defined, deterministic order** — never raw insertion/registration order. Each view has a default sort key and a user-selectable sort, chosen via a `view/title` command and persisted (so a re-render driven by a push event never resets the user's choice). Ties are always broken by a stable secondary key so refreshes don't reorder equal rows. Defaults in **bold**:

| View | Default sort | Other selectable keys | Tie-breaker |
|------|--------------|-----------------------|-------------|
| Agents | **`lastActive` descending** (most recently active first) | name, lock count, message count | `agentName` ascending |
| Messages | **`createdAt` descending** (newest first) | oldest first, unread first, sender, recipient | `id` |
| Locks / files | **`expiresAt` ascending** (soonest to expire first) | file path, holder (expired locks are auto-removed by `[LOCK-EXPIRE]`) | `filePath` ascending |

Sort comparators are shared across providers (no per-view duplication) in `src/too_many_cooks_vscode_extension/src/ui/tree/treeSort.ts`. The `Sort…` title-bar commands (`tooManyCooks.sortAgents`, `sortMessages`, `sortLocks`) open a quick pick with the current order checked; a key argument applies it directly and an unknown key changes nothing. The choice is stored in workspace state, so it survives reactive refreshes (`[VSIX behavior]`) and reloads. An agent's Messages node always lists newest first.

### `[VSIX-AGENT-MESSAGES]` — An agent's Messages node expands to its messages

Under each agent, the `Messages` summary node (`N sent, M received (K unread)`) is collapsible. Expanding it lists every message that agent sent or received (including broadcasts), newest first, rendered exactly like rows in the Messages view (same label, content description, tooltip, unread marker and copy context menu).

### `[VSIX-COPY-LOCK]` — Copy from lock rows

Right-clicking a lock row (File Locks view or under an agent) offers **Copy File Path**, **Copy File Name** and **Copy Lock Holder**. With several rows selected, each command copies the distinct values in selection order, one per line. A row without a lock copies nothing and shows "Nothing to copy". Issue #15.

### `[VSIX-RESET-KEY]` — Give a lost key back without exposing stored keys

Right-clicking an agent offers **Reset Agent Key (copy new key)…**. A modal confirm warns that the current key stops working. On confirm, the VSIX calls `/admin/reset-key`, copies the new key to the clipboard and logs `key: present` (never the key). The VSIX never reads or shows stored keys. Cancelling, or a row without an agent, changes nothing. If the server refuses (for example, the agent was deleted after the tree rendered), the VSIX shows the error, copies nothing and claims no success; every admin POST that gets a non-2xx reply fails this way. Issue #13.

### `[VSIX-PRUNE]` — One-click prune of inactive agents and old messages

The Agents view title bar has a **Prune Inactive** button (`tooManyCooks.pruneInactive`). It needs no typing:

1. A quick pick offers fixed idle windows (1 hour, 6 hours, 1 day, 1 week). Each option shows how many agents and messages it would remove, using the same rules as `[ADMIN-PRUNE]` and `[ADMIN-PRUNE-CONNECTED]` (connected agents are never counted).
2. A modal confirm repeats the counts. Cancelling either step changes nothing.
3. On confirm the VSIX calls `/admin/prune` (`[ADMIN-PRUNE]`) with `before = now - window` and reports the result.

When nothing is older than the chosen window, it shows "Nothing to prune" and skips the server call. Callers may pass an absolute `before` timestamp (ms) as the command argument to skip the quick pick.

"Inactive" means no tool call since `before` (`last_active`) **and** no open MCP session. A quiet agent whose session is still open is kept (`[ADMIN-PRUNE-CONNECTED]`, #126). The Agents view marks it: connected agents get a green person icon, disconnected ones an unplugged icon, and the tooltip says `Connected: yes|no`.

---

## `[VSIX-REFRESH-SURFACE]` — A failed refresh is never silent
A non-ok `/admin/status` response throws from `refreshStatus`. The UI then reports the failure instead of keeping stale, pre-delete data on screen. Issue #43.

## `[VSIX-REMOVE-AGENT]` — The store mirrors the DB cascade
Removing an agent drops it from the store along with every lock, plan, and message it sent or received. That matches the schema's `ON DELETE CASCADE`. A DB whose `messages` table predates the `to_agent` cascade is repaired on open. Issue #43.

## `[VSIX-TAG-CHIPS]` — Tags show as chips
Every agent's tags and every tag message's tag render as chips. Chips are colour-coded per tag, and the same tag always gets the same colour.
- **Dashboard:** chips sit beside the agent name and on each tag message.
- **Trees:** the Agents and Messages trees show the tags as `#tag` in the item description.
- **Editing:** an agent's context menu has **Edit Tags…**, a single input prefilled with the current tags (space- or comma-separated). It saves through `/admin/set-tags`.
- **Visibility markers:** a private message shows a lock icon and a public one shows a globe.
