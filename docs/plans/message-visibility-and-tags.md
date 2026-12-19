# Plan: private/public messages and tags

Specs: [`[MSG-PRIVACY]`, `[MSG-VISIBILITY]`, `[MSG-TAGS]`](../specs/tools/messages.md), [`[AGENT-TAGS]`](../specs/tools/register.md), [`[VSIX-TAG-CHIPS]`](../specs/vsix/views.md). Related issues: #133 (own broadcasts echoed back to the sender), #42 (agents get only their own and unread messages).

## Rules
- A private message (the default) between two agents never reaches a third agent, by any path.
- A public message can be read by anyone, but it is unread only for its recipients.
- A tag message reaches every agent that holds the tag, and no other agent.
- Tags show as chips in the VSIX.
- Cloud mode is paused (`[CLOUD-PAUSE]`). The cloud client is not touched, so cloud ignores visibility and tags until the pause lifts.

## Checklist

### Fix #133
- [x] A sender's own broadcast is never unread for the sender, in either `get` or `status`. Test: `messages_test.ts`.

### `[MSG-VISIBILITY]`
- [x] Schema: `messages.is_public` Boolean, default false (DataProvider YAML)
- [x] Model: `Message.isPublic` in `models.td`; regenerate types; JSON mappers
- [x] DB: `sendMessage(..., { isPublic })`; broadcasts are forced public; `get unread_only:false` and the `status` total include public messages; unread stays recipient-only
- [x] Tool: optional `public` flag on `message send`, described in the tool description
- [x] Test: `message_visibility_test.ts`
- [x] Wire test (MCP): a third agent never sees a private message through MCP `get` or `status` (`message_visibility_wire_test.ts`); notifications: `message_filtering_test.ts`

### `[AGENT-TAGS]`
- [x] Schema: `agent_tags (agent_name FK → identity ON DELETE CASCADE, tag)`, primary key `(agent_name, tag)`
- [x] Model: `AgentIdentity.tags: List<String>`; regenerate types (`readonly string[]`); VSIX parser reads `tags`
- [x] `register` accepts `tags` on the first call and on reconnect: replace, omit = unchanged, `[]` = clear. Validates the format and the limit of 10, before anything is registered.
- [x] `/admin/set-tags` plus the `agent_tags_changed` event (VSIX only, never pushed to agents). Test: `agent_tags_wire_test.ts`
- [x] DB `setAgentTags` (validation in core `tags.ts`) + tests: validation permutations, replace/clear, cascade on delete and prune (`agent_tags_test.ts`)

### `[MSG-TAGS]`
- [x] Schema: `messages.to_tag` (nullable). Tag messages keep the FK-valid broadcast sentinel in `to_agent`; `Message.toTag` in the model
- [x] `send` (and `/admin/send-message`) with `to_agent: "#tag"`: `NOT_FOUND` when no agent holds the tag; `#` names reserved at register
- [x] Visibility and unread checks are membership-based at read time; read receipts go to `message_reads`
- [x] Notifications go to tag members only (`emitToAgents`), never the sender
- [x] Tests: a member and a non-member each read (unread and all); a late joiner sees earlier messages; the sender is excluded; public tag messages (`message_tags_test.ts`, `message_tags_wire_test.ts`)
- [x] `status` recent headers carry `to_tag`

### `[VSIX-TAG-CHIPS]`
- [x] Parse `tags`, `is_public` and `to_tag`
- [x] Chips in the dashboard, with a stable colour per tag (`src/ui/tags.ts` `tagHue`)
- [x] `#tag` descriptions in the Agents and Messages trees; lock and globe icons
- [x] An **Edit Tags…** context command that calls `/admin/set-tags`
- [x] E2E: `editAgentTags.test.ts` (edit/cancel/refuse/clear, tag message row, lock/globe icons) passes

### Docs and ship
- [x] Spec sections
- [x] Website: `messages.md`, `register.md`, `vscode-extension.md` (en and zh)
- [x] Release; verify on the released binaries (v0.18.1: #133 #16 #64 #9 #10 #42 verified and closed. v0.18.0 missed npm because of a stale SBOM path, now pinned by `workflow_paths_test.ts`)
