---
layout: layouts/docs.njk
title: 锁定
lang: zh
eleventyNavigation:
  key: 锁定
  parent: 工具
  order: 4
---

建议性文件锁定。编辑前锁定文件，完成后释放。

## 操作

| 操作 | 描述 |
|--------|-------------|
| `acquire` | 锁定文件路径 |
| `release` | 释放你的锁定 |
| `renew` | 延长锁定过期时间 |
| `force_release` | 管理员手动释放已过期的锁定 |
| `query` | 检查特定文件是否被锁定 |
| `list` | 列出所有活跃的锁定 |

## 获取锁定

```json
{ "action": "acquire", "file_path": "src/server.ts" }
```

## 释放锁定

```json
{ "action": "release", "file_path": "src/server.ts" }
```

## 自动过期

锁定默认在 10 分钟后过期。服务器每秒自动清理已过期的锁定，并在每次读取锁定时清理，随后向已连接的智能体和 VS Code 扩展推送 `lock_expired` 事件（`{ file_path, agent_name }`）。

- 智能体无需调用 `force_release` 清理过期锁定；`force_release` 保留供管理员使用
- 已过期的锁定无法通过 `renew` 续期，并会自动从 VS Code 面板中移除
- `query` 和 `list` 不需要身份验证
- 锁定使用乐观并发（版本列）来防止竞争
