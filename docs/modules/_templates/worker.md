---
title: （后台任务名，如：渲染 worker）
type: worker
summary: （它定时或按事件做什么，60 字以内）
files:
  - server/plugins/xxx-worker.ts
  - server/xxx/worker.ts
tables: [XxxTable]
env: []
keywords: []
related: []
owner: S?
updated: YYYY-MM-DD
---

# （后台任务名）

## 触发方式
（Nitro 插件定时、事件触发、启动时补扫。间隔多少。防叠加怎么做。）

## 领取与租约
（SQL 条件、`FOR UPDATE SKIP LOCKED`、租约时长、崩溃后如何恢复。）

## 处理步骤
（按顺序列出，写清每一步失败时怎么办。）

## 状态迁移
| 从 | 到 | 条件 | 写入 |
|---|---|---|---|

## 重试、超时与清理
（次数、退避、硬超时、临时文件清理。）

## 并发与资源
（默认并发、占用的 CPU / 内存 / GPU、与别的 worker 的关系。）

## 配置
| 环境变量 | 默认值 | 作用 |
|---|---|---|

## 观测
（日志前缀、进度字段、Redis key、怎么看它卡在哪。）

## 排查
- 现象 → 先看哪里
