# `status` tool

## `[TOOL-STATUS]` — `status`
Scoped, bounded system overview: agents, locks, plans, and recent unread messages. No auth required (anonymous callers see counts and public/broadcast messages only).

### `[STATUS-BOUNDED]` — `status` is an overview, not a message dump
The `messages` section is `{ total, unread, recent }`:
- `total` and `unread` are counts.
- `recent` holds at most 20 of the caller's most recent **unread** message headers (`id`, `from_agent`, `to_agent`, `created_at`), never bodies.
- The DB answers with one bounded, `[MSG-PRIVACY]`-filtered query (`getMessageOverview`), so the payload size does not grow with message history. Full bodies come only from `message get`.

### `[STATUS-SCOPED]` — Caller's own locks and plan in full; others as counts
- `locks` is `{ total, mine, others }`: `mine` lists the caller's own active locks in full; `others` counts other agents' locks; `total` is the workspace total. `lock list` stays available for the full workspace view.
- `plans` is `{ total, mine?, others }`: `mine` holds the caller's own plan in full (omitted when none); `others` counts other agents' plans; `total` is the workspace total. `plan list` stays available for the full workspace view.
- Payload byte size of `status` and `message get` stays flat as workspace history grows.

### `[TOOL-COMPACT]` — Drop null and empty fields from tool responses
Tool responses omit `null`, `undefined`, empty-string fields, and non-envelope empty arrays (such as `reason: null`, `error: null`, `lock: null`, `read_at: null`, `tags: []`) to keep token usage minimal.

Issues #41/#42. Tests: `status_bounded_payload_test.ts`, `minimal_tool_output_wire_test.ts`.
