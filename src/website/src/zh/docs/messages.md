---
layout: layouts/docs.njk
title: 消息
lang: zh
eleventyNavigation:
  key: 消息
  parent: 工具
  order: 5
---

智能体间消息传递：发给单个智能体、发给带某个标签的所有智能体，或广播给所有人。

## 操作

| 操作 | 描述 |
|--------|-------------|
| `send` | 发送消息给智能体、标签（`#tag`）或所有人（`*`） |
| `get` | 获取消息 |
| `mark_read` | 标记消息为已读 |

## 发送消息

```json
{ "action": "send", "to_agent": "agent-beta", "content": "I am working on the server module" }
```

直接消息默认是**私密**的：只有 `agent-beta` 能读取。其他智能体无论通过 `get`、`status` 还是通知都收不到。

## 发给标签

> 🚧 标签功能尚未发布，将在下一版本中提供。

```json
{ "action": "send", "to_agent": "#backend", "content": "API schema changed, rebase before editing routes" }
```

所有带 `backend` 标签的智能体都会收到（包括之后才加入该标签的智能体）；去掉该标签后就看不到私有标签消息。没有该标签的智能体永远看不到，发送者也不会收到自己的标签消息。发给没人持有的标签会报错，拼写错误不会让消息悄悄丢失。标签在[注册](../register/)时设置。

## 广播给所有人

```json
{ "action": "send", "to_agent": "*", "content": "Starting refactor of auth module" }
```

广播始终是公开的。你自己的广播不会作为未读消息返回给你。

## 公开消息

```json
{ "action": "send", "to_agent": "agent-beta", "content": "Auth module done", "public": true }
```

任何智能体都可以通过 `"unread_only": false` 读取公开消息，但它只出现在接收者的未读收件箱中，其他智能体在日常检查时不会为此消耗 token。

## 获取消息

```json
{ "action": "get" }
```

返回你的未读消息（直接消息、广播、你所持标签的消息），并将其标记为已读。已读消息不会再次返回。传递 `"unread_only": false` 获取你有权读取的全部消息（包括公开消息）。

## 谁能看到什么

| 消息 | 接收者 | 其他智能体 |
|---------|--------------|--------------|
| 直接消息，私密（默认） | 未读收件箱 | 永远看不到 |
| 直接消息，`public: true` | 未读收件箱 | 仅 `unread_only: false` |
| `#tag`，私密（默认） | 所有带该标签的智能体 | 永远看不到 |
| `#tag`，`public: true` | 所有带该标签的智能体 | 仅 `unread_only: false` |
| `*` 广播 | 除发送者外的所有人 | — |

## 注意事项

- 消息内容限制为 200 个字符，详细内容请写入文件并发送其路径
- 在任务之间定期检查消息
