---
title: 登录、会话与权限码
type: module
summary: Redis 会话 + HttpOnly Cookie 登录，scrypt 口令哈希，权限码清单与前后端校验方式
files:
  - server/utils/auth.ts
  - server/api/auth/
  - app/middleware/auth.global.ts
  - app/composables/useAuth.ts
  - app/pages/login.vue
routes: [/login]
apis:
  - POST /api/auth/login
  - POST /api/auth/logout
  - GET /api/auth/me
tables: [User, OptimizerGroup]
env: [REDIS_URL]
keywords: [登录, 登出, 会话, Session, Cookie, agent_session, scrypt, 权限码, 权限, 角色, putin:ai:chat, putin:recreate:assistant, putin:recreate:lightedit, putin:aivideo:use, content:patchLibrary, Sa-Token, 401, 403, requireUser, hasPermission]
related: [platform/platform-overview.md, platform/layout-and-menu.md, data/tables-users-and-orgs.md]
owner: 集成
updated: 2026-12-22
---

# 登录、会话与权限码

## 职责与边界
- 负责：口令校验、会话的创建 / 读取 / 销毁、`requireUser(event, 权限码?)`、前端登录页与路由守卫、权限码清单。
- 不负责：菜单显示（见 [布局与菜单](layout-and-menu.md)）、数据范围过滤（只有数据分析助手的报表查询做了，见 [工具与报表查询](../copilot/tools-and-report-query.md)）、各功能里「只能操作本人数据」的归属校验（各功能自己做）。
- 原版是 Sa-Token；这里改成 Redis 会话 + Cookie，口令用 Node 自带的 scrypt。

## 文件地图
| 文件 | 职责 |
|---|---|
| `server/utils/auth.ts` | `hashPassword` / `verifyPassword`、`createSession` / `destroySession` / `getSessionUser`、`requireUser`、`hasPermission` |
| `server/api/auth/login.post.ts` | 校验用户名口令，建会话，返回会话用户 |
| `server/api/auth/logout.post.ts` | 删会话与 Cookie |
| `server/api/auth/me.get.ts` | 当前用户；未登录返回 `null` |
| `app/composables/useAuth.ts` | `useAuth()`（`user`、`loaded`、`fetchMe`、`login`、`logout`、`can`）和全局可用的 `errorText(e)` |
| `app/middleware/auth.global.ts` | 全局路由守卫 |
| `app/pages/login.vue` | 登录页（`layout: false`） |

## 核心流程
1. `POST /api/auth/login`：先限流（10 次 / 分钟 / IP）→ zod 校验 → 按 `username` 查 `User` → `status === 'active'` 且 `verifyPassword` 通过 → 生成 32 字节随机令牌（64 位十六进制）→ `SET agent:session:<令牌> <会话 JSON> EX 604800` → 写 Cookie → 返回会话用户。
2. 之后每个接口调用 `requireUser`：读 Cookie → 令牌必须匹配 `^[a-f0-9]{64}$` 才去查 Redis（挡掉乱填的值）→ 解析成 `SessionUser` 放进 `event.context.user`（同一请求内只查一次，未登录缓存为 `null`）。
3. 前端首次进入任何路由：`auth.global.ts` 发现 `loaded` 为 false 就调 `GET /api/auth/me`；`/login` 且已登录跳 `/`；其他路由未登录跳 `/login`。

### 会话与 Cookie
| 项 | 值 |
|---|---|
| Cookie 名 | `agent_session` |
| 属性 | `HttpOnly`、`SameSite=Lax`、`Path=/`、`Max-Age` 7 天；`Secure` 仅在非开发模式且请求协议是 https 时加 |
| Redis 值 | `{ id, username, nickname, role, permissions, groupId, optimizerCode }` |
| 有效期 | 登录时一次性设 7 天，**活跃不续期** |
| 口令格式 | `scrypt$<盐 十六进制>$<哈希 十六进制>`，盐 16 字节，哈希 64 字节，比较用 `timingSafeEqual` |

## 接口
权限：登录、登出、`me` 都不要求登录。

### POST /api/auth/login
- 请求：`{ username: string(1~64), password: string(1~128) }`
- 响应：`SessionUser`（字段同上表「Redis 值」），同时下发 Cookie。**不含积分和分组名**，前端 `login()` 之后会再调一次 `me`。
- 错误：

| 条件 | 状态码 | 文案 |
|---|---|---|
| 1 分钟内同一 IP 超过 10 次 | 429 | 操作过于频繁，请稍后再试 |
| 字段缺失或超长 | 400 | zod 默认的校验错误 |
| 用户不存在、`status` 不是 `active`、口令错误 | 401 | 用户名或密码错误（三种情况同一文案，防枚举账号） |

### POST /api/auth/logout
删除 Redis 里的会话和 Cookie。不要求已登录，始终返回 `{ ok: true }`。

### GET /api/auth/me
- 未登录返回 `null`（HTTP 200）。这是故意的：登录页每次打开都会调它，返回 401 会在浏览器控制台留一条红色报错。
- 已登录返回会话里的字段，再加两项从数据库现读的值：`points`（二创积分）、`groupName`。所以**积分是实时的，权限码不是**。

## 权限码清单
`hasPermission(user, code)` 的规则：`role === 'admin'`，或 `permissions` 含 `*`，或含该码。前端 `can(code)` 逻辑相同。无权限时返回 403「缺少权限：<码>」。未登录返回 401「未登录或登录已过期」。

| 权限码 | 控制什么 | 种子账号里谁有 |
|---|---|---|
| `*` | 所有权限码 | `admin` |
| `putin:ai:chat` | 数据分析助手：`/api/ai/**` 全部接口、菜单「数据分析助手」、首页默认跳转 | 5 个优化师、`ops` |
| `putin:recreate:assistant` | 创作助手：`/api/recreate/assistant/**`、菜单「二创工作台」、二创页里的助手面板 | `designer`、`designer2` |
| `putin:recreate:lightedit` | 轻加工全部接口（导出、BGM、字体、字幕、人声分离、来源素材）、二创页的「轻加工」「确认入库」页签 | `designer`、`designer2` |
| `putin:aivideo:use` | AI 视频接口 `/api/ai-video/**`（Seedance 音色列表与试听只要求登录）、菜单「素材二创」 | `designer`、`designer2` |
| `content:patchLibrary:view` | 前贴库查看、前贴分析、菜单「前贴库」 | `ops`、`designer`、`designer2` |
| `content:patchLibrary:edit` | 前贴库新增 / 编辑 / 删除 / 标签 / AI 视频组；「保存到前贴库」还要同时有 `putin:aivideo:use` | 只有 `designer`（`designer2` 没有，用来测 403） |

只要求登录、不要求权限码的接口：`/api/media/upload`、`/api/languages`、`/api/product-lines`、`/api/auth/me`，以及二创的项目、画布、生成、资产、人物库、积分接口（`/api/recreate/projects/**`、`generate/**`、`assets`、`dramas`、`persons`、`points`）。这些接口靠「只查本人数据」保护，**`putin:recreate:assistant` 只管助手，不管二创工作台本身**。

### 角色
`User.role` 取值：`admin`（管理员）、`optimizer`（优化师，投放者）、`observer`（观察者）、`designer`（二创设计师）。角色除了 `admin` 的放行之外，只在这几处起作用：数据分析助手的数据范围和用户画像（`optimizer` 才限制到本组）、布局右上角的角色名、前贴库「仅本人或管理员可删」之类的归属判断。

## 与原版的差异
| 原版 | 现在 |
|---|---|
| Sa-Token，权限由 RuoYi 角色菜单下发 | 权限码直接存在 `User.permissions`（字符串数组），登录时拷进会话 |
| 数据权限注解 `@AppDataScope` | 只在数据分析助手的报表 SQL 里实现 |
| 无 | 管理员 `role === 'admin'` 和 `*` 两种写法都放行 |

## 坑与限制
- **会话里的权限是登录时的快照。** 改了 `User.permissions` 或 `status` 后，已登录的人在会话到期（最长 7 天）或重新登录前不受影响。要立刻生效：删对应的 `agent:session:*` key（目前没有按用户反查会话的索引，只能全删让所有人重登）。
- 路由守卫只检查是否登录，**不检查权限码**。没权限的人直接输入 `/copilot` 能看到页面骨架，接口会返回 403，页面里弹错误提示。菜单只是不显示入口。
- `app/pages/index.vue`（`/`）按权限决定跳 `/copilot` 或 `/recreate`，两个都没有就跳 `/login`；而 `/login` 对已登录用户又会跳回 `/`。**只有 `putin:aivideo:use` 或前贴库权限、没有前两个码的账号会在 `/` 与 `/login` 之间来回跳转。** 种子账号没有这种组合，新增这类账号时要先改 `index.vue`。
- `login.vue` 的表单预填了一个调试账号和调试口令（口令写在文件里），用 `demoAccounts` 列出另外几个账号。部署到非本机环境前要去掉。
- 用户不存在时直接返回 401，不做 scrypt 计算，响应时间比口令错误短，理论上可以用耗时区分账号是否存在。登录有 IP 限流，目前没处理。
- 口令哈希、种子账号的口令不写在文档里，见种子脚本 `prisma/seed-data.ts` 与 [种子数据](../data/seed-data.md)。

## 测试
`scripts/smoke-test.ts`「基础」一节覆盖：错误口令 401、未登录 401、设计师访问 `/api/ai/agent/conversations` 为 403、优化师访问 `/api/recreate/assistant/skills` 为 403。运行：`npm run smoke`（`SKIP_LLM=1` 跳过模型用例）。

## 排查
- 登录后马上又回到登录页 → 浏览器没带 Cookie：看 `Secure` 属性（http 访问生产构建、或反向代理没转发 `X-Forwarded-Proto: https` 时会判断错协议）；再看 Redis 里有没有 `agent:session:<令牌>`。
- 所有人突然都要重新登录 → Redis 被清库或换了库号；看 `REDIS_URL`。
- 登录一直 429 → 同一 IP 超过 10 次 / 分钟，等一分钟或清 `agent:rate:login:*`；测试脚本跑之前先清计数。
- 接口 403「缺少权限：xxx」→ 账号的 `User.permissions` 里没有该码，改库后让用户重新登录。
- `me` 返回的积分不对 → 积分每次现读 `User.points`；对账看 `PointsLedger`。
- 前端提示文案是 `请求失败` → `errorText` 依次取 `data.statusMessage`、`data.message`、`statusMessage`、`message`，都没有才用兜底，说明服务端没按约定返回错误体（比如上游代理返回了 HTML）。
