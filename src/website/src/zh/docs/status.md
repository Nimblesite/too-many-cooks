---
layout: layouts/docs.njk
title: 状态
lang: zh
eleventyNavigation:
  key: 状态
  parent: 工具
  order: 7
---

获取当前协调状态的按调用者裁剪且有界限的概览。无需身份验证。

## 调用

```json
{}
```

## 返回内容

- **`agents`** — 活跃的智能体（如有标签则一并返回）
- **`locks`** — `{ total, mine, others }`：完整返回你自己的锁定，其他智能体的锁定以计数返回（完整视图请使用 `lock list`）
- **`plans`** — `{ total, mine, others }`：完整返回你自己的计划（未设置时省略），其他智能体的计划以计数返回（完整视图请使用 `plan list`）
- **`messages`** — `{ total, unread, recent }`：计数以及最多 20 条你的未读消息头（不含正文；正文请使用 `message get`）

## Token 预算

随着工作区历史增长，`status` 的字节大小保持平稳，工具响应会自动省略 null 和空字段。连接时调用 `status`，仅在需要完整详情时再调用 `lock list`、`plan list` 或 `message get`。
