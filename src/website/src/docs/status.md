---
layout: layouts/docs.njk
title: Status
eleventyNavigation:
  key: Status
  parent: Tools
  order: 7
---

Get a scoped, bounded overview of the current coordination state. No authentication required.

## Call

```json
{}
```

## Returns

- **`agents`** — active agents (with tags when present)
- **`locks`** — `{ total, mine, others }`: your own locks in full, other agents' locks as a count (use `lock list` for the full workspace view)
- **`plans`** — `{ total, mine, others }`: your own plan in full (omitted if unset), other agents' plans as a count (use `plan list` for the full workspace view)
- **`messages`** — `{ total, unread, recent }`: counts plus at most 20 of your unread message headers (never bodies; use `message get` for bodies)

## Token budget

`status` stays flat in byte size as workspace history grows, and tool responses omit null and empty fields. Call `status` when you connect, then fetch `lock list`, `plan list`, or `message get` only when you need the full details.
