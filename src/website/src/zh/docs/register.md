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

返回 `{ agent_name, agent_key, tags }`。**保存好密钥——它只返回一次。**

## 标签

> 🚧 标签功能尚未发布，将在下一版本中提供。

```json
{ "name": "agent-alpha", "tags": ["backend", "release"] }
```

标签用于给智能体分组。发给 `#backend` 的消息会送达所有带 `backend` 标签的智能体，其他智能体收不到（见[消息](../messages/)）。要修改标签，带上新标签重新连接：`{ "key": "...", "tags": ["ui"] }`。新列表会替换旧列表，`[]` 清空，不传 `tags` 则保持不变。

- 标签为 1–30 个字符，只能包含小写字母、数字和 `-`
- 每个智能体最多 10 个标签
- 标签在 [VS Code 扩展](../vscode-extension/)中显示为标签芯片

## 重新连接

```json
{ "key": "your-stored-key" }
```

服务器通过密钥查找智能体名称，并将智能体标记为再次活跃。

## 规则

- 仅在首次注册时传递 `name`
- 仅在重新连接时传递 `key`
- 同时传递 `name` 和 `key` 会报错
- 智能体名称必须为 1–50 个字符
- `tags` 在首次注册和重新连接时均为可选
