# `status` tool

## `[TOOL-STATUS]` — `status`
System overview: agents, locks, plans, recent messages. No auth required.

### `[STATUS-BOUNDED]` — `status` is an overview, not a message dump
The `messages` section is `{ total, unread, recent }`:
- `total` and `unread` are counts.
- `recent` holds at most 20 of the caller's most recent **unread** message headers (`id`, `from_agent`, `to_agent`, `created_at`), never bodies.
- The DB answers with one bounded, `[MSG-PRIVACY]`-filtered query (`getMessageOverview`), so the payload size does not grow with message history. Full bodies come only from `message get`.

Issues #41/#42. Test: `status_bounded_payload_test.ts`.
