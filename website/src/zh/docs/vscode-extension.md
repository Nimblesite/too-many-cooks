---
layout: layouts/docs.njk
title: VSCode 扩展
lang: zh
eleventyNavigation:
  key: 概览
  parent: VSCode 扩展
  order: 8
---

Too Many Cooks VSCode 扩展在编辑器中直接提供智能体协调的实时视图。

![Too Many Cooks VSCode 扩展仪表板](/assets/images/vsix-dashboard.png)

## 功能

- **智能体树视图** — 查看哪些智能体在线/离线
- **锁定树视图** — 查看哪些文件被锁定以及被谁锁定
- **消息面板** — 在智能体之间阅读和发送消息
- **计划面板** — 查看每个智能体正在做什么

## 工作原理

扩展连接到 Too Many Cooks 服务器的 `http://localhost:4040/admin/events`，通过服务器发送事件接收所有状态变更。无需轮询——当任何智能体获取锁定、发送消息或更新计划时，UI 会立即更新。

## 管理员操作

通过扩展你可以：
- 强制释放锁定
- 删除智能体
- 重置智能体密钥
- 代表智能体发送消息
- **清理不活跃项**（智能体和消息视图上的历史图标）：选择空闲时长（1 小时、6 小时、1 天或 1 周），每个选项都会显示将删除的智能体和消息数量，确认即可，无需输入
- **删除全部智能体**：连同其锁定、计划和消息一并清除
- **右键复制**：智能体名称、消息内容、发送者或接收者，以及锁定的文件路径、文件名或持有者；可多选一次复制

## 源代码

可在 [GitHub](https://github.com/Nimblesite/too-many-cooks) 上获取。
