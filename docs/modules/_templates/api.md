---
title: （接口组名，如：导出任务接口）
type: api
summary: （这组接口做什么，60 字以内）
files:
  - server/api/xxx/
apis:
  - POST /api/xxx/create
  - GET /api/xxx/page
tables: [XxxTable]
env: []
keywords: []
related: [（实现它的模块文档）]
owner: S?
updated: YYYY-MM-DD
---

# （接口组名）

权限：`xxx:xxx`。实现见 [（模块文档）](xxx.md)。

## 接口一览
| 方法 | 路径 | 用途 |
|---|---|---|

## POST /api/xxx/create
- 请求：字段表（名称、类型、必填、取值范围、默认值）
- 响应：字段表
- 校验与错误：

| 条件 | 状态码 | 文案 |
|---|---|---|

- 幂等、并发、副作用（写了哪些表、发了什么事件、入了什么队列）
- 调用示例（curl 或 TypeScript，一两行）

（每个接口一节。）

## 排查
- 现象 → 先看哪里
