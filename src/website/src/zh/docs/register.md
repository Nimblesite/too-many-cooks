---
layout: layouts/docs.njk
title: 注册
lang: zh
eleventyNavigation:
  key: 注册
  parent: 工具
  order: 3
---

注册或重新连接智能体。必须在调用任何其他工具之前调用。

## 首次注册

```json
{ "name": "agent-alpha" }
```

返回 `{ agent_name, agent_key }`。标签显示在 `status` 中。**保存好密钥——它只返回一次。**

## 标签

> 🚧 标签功能尚未发布，将在下一版本中提供。

```json
{ "name": "agent-alpha", "tags": ["backend", "release"] }
```

标签用于给智能体分组。发给 `#backend` 的消息会送达所有带 `backend` 标签的智能体，其他智能体收不到（见[消息](../messages/)）。要修改标签，带上新标签重新连接：`{ "key": "...", "tags": ["ui"] }`。新列表会替换旧列表，`[]` 清空，不传 `tags` 则保持不变。

- 标签为 1–30 个字符，只能包含小写字母、数字和 `-`；大写会转为小写，其他字符会被拒绝，且不会注册
- 以 `#` 开头的名称保留给标签
- 每个智能体最多 10 个标签
- 标签在 [VS Code 扩展](../vscode-extension/)中显示为标签芯片

## 重新连接

```json
{ "key": "your-stored-key" }
```

服务器通过密钥查找智能体名称，并将智能体标记为再次活跃。

## 查询当前会话身份（`whoami`）

```json
{ "action": "whoami" }
```

返回当前会话绑定的 `{ agent_name }`，永远不会返回 `agent_key`。

## 会话绑定

每个 MCP 会话在首次调用 `register` 后即绑定到单个智能体：

- 在已绑定的会话上再次以 `name` 或其他智能体的 `key` 调用 `register` 会被拒绝并返回 `UNAUTHORIZED`，防止共享连接的子智能体劫持父智能体身份
- 在已绑定的会话上向 `lock`、`message`、`plan` 或 `status` 传入其他智能体的 `agent_key` 会被拒绝并返回 `UNAUTHORIZED`
- 使用当前会话自身的 `key` 重新连接仍然允许

## 规则

- 仅在首次注册时传递 `name`
- 仅在重新连接时传递 `key`
- 单独传递 `{"action": "whoami"}` 可查询当前绑定的名称
- 同时传递 `name` 和 `key` 会报错
- 智能体名称必须为 1–50 个字符
- `tags` 在首次注册和重新连接时均为可选
