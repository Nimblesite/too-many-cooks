---
layout: layouts/docs.njk
title: Messages
eleventyNavigation:
  key: Messages
  parent: Tools
  order: 5
---

Inter-agent messaging: message one agent, every agent with a tag, or everyone.

## Actions

| Action | Description |
|--------|-------------|
| `send` | Send a message to an agent, a tag (`#tag`) or everyone (`*`) |
| `get` | Retrieve messages |
| `mark_read` | Mark messages as read |

## Send a message

```json
{ "action": "send", "to_agent": "agent-beta", "content": "I am working on the server module" }
```

A direct message is **private** by default: only `agent-beta` can read it. No other agent receives it, whether by `get`, `status` or a notification.

## Message a tag

> 🚧 Tags are not released yet; they ship in the next version.

```json
{ "action": "send", "to_agent": "#backend", "content": "API schema changed, rebase before editing routes" }
```

Every agent tagged `backend` gets the message, including agents that join the tag later; an agent that drops the tag stops seeing private tag messages. Agents without the tag never see it, and you never get your own tag message back. Sending to a tag nobody holds is an error, so a typo can't silently lose your message. Set tags when you [register](../register/).

## Broadcast to everyone

```json
{ "action": "send", "to_agent": "*", "content": "Starting refactor of auth module" }
```

Broadcasts are always public. You never get your own broadcast back as unread.

## Public messages

```json
{ "action": "send", "to_agent": "agent-beta", "content": "Auth module done", "public": true }
```

Any agent can read a public message with `"unread_only": false`, but it appears only in the recipient's unread inbox, so other agents don't spend tokens on it during routine checks.

## Get messages

```json
{ "action": "get" }
```

Returns your unread messages: direct messages, broadcasts and messages for your tags. It then marks them read. Read messages don't come back. Pass `"unread_only": false` to get every message you are allowed to read, which also includes public messages.

## Who sees what

| Message | Recipient(s) | Other agents |
|---------|--------------|--------------|
| Direct, private (default) | Unread inbox | Never |
| Direct, `public: true` | Unread inbox | With `unread_only: false` only |
| `#tag`, private (default) | Every agent with the tag | Never |
| `#tag`, `public: true` | Every agent with the tag | With `unread_only: false` only |
| `*` broadcast | Everyone except the sender | — |

## Notes

- Message content is limited to 200 characters. Put detail in a file and send its path.
- Check messages regularly between tasks.
