---
title: 应用外壳、布局与菜单
type: page
summary: app.vue 全局 Provider、默认布局顶栏菜单（按权限码过滤）、首页 / 的按权限跳转
files:
  - app/app.vue
  - app/layouts/default.vue
  - app/pages/index.vue
routes: [/]
tables: []
keywords: [布局, 菜单, 顶栏, 导航, 首页, 跳转, NConfigProvider, useMessage, Provider, 主题色, layout, default.vue, app.vue]
related: [platform/auth-and-permissions.md, platform/platform-overview.md]
owner: 集成
updated: 2026-12-22
---

# 应用外壳、布局与菜单

## 一句话
所有登录后的页面共用的壳：顶栏（品牌、菜单、当前用户、退出）加一个撑满剩余高度的内容区。菜单项按权限码显示，没有权限的人看不到入口，但路由本身不拦（见 [登录与权限](auth-and-permissions.md)）。

## 页面结构
| 区域 | 文件 | 说明 |
|---|---|---|
| 全局 Provider | `app/app.vue` | `NConfigProvider`（中文 locale、主题色 `#3370ff`、圆角 6px）包住 `NMessageProvider` → `NDialogProvider` → `NNotificationProvider` → `NuxtLayout` → `NuxtPage` |
| 顶栏 + 内容区 | `app/layouts/default.vue` | 高度 52px 的顶栏；`<main class="main">` 用 `flex: 1; min-height: 0` 占满余下高度 |
| 首页 `/` | `app/pages/index.vue` | 没有界面，进入即跳转 |
| 登录页 | `app/pages/login.vue` | `definePageMeta({ layout: false })`，不使用默认布局，见 [登录与权限](auth-and-permissions.md) |

### 菜单
菜单项在 `default.vue` 里写死，用 `can(权限码)` 过滤：

| 菜单 | 路径 | 权限码 |
|---|---|---|
| 数据分析助手 | `/copilot` | `putin:ai:chat` |
| 二创工作台 | `/recreate` | `putin:recreate:assistant` |
| 素材二创 | `/material-recreation` | `putin:aivideo:use` |
| 前贴库 | `/patch-library` | `content:patchLibrary:view` |

- 高亮规则是 `route.path.startsWith(菜单路径)`，所以 `/recreate/12` 也高亮「二创工作台」。新增菜单时路径前缀不能互相包含，否则会同时高亮两个。
- 轻加工、确认入库是二创工作台里的页签，**没有独立菜单和路由**。
- 右上角显示昵称、角色名（`admin` 管理员、`optimizer` 优化师、`observer` 观察者、`designer` 设计师，其他角色原样显示）和「退出」。退出调 `POST /api/auth/logout` 后跳 `/login`。

## 数据与状态
- 当前用户来自 `useAuth()` 的 `useState('current-user')`，全应用共享，首次进入由路由守卫加载。
- 没有持久化状态；刷新页面后重新调 `GET /api/auth/me`。

## 交互与规则
- **`/` 的跳转**：有 `putin:ai:chat` → `/copilot`；否则有 `putin:recreate:assistant` → `/recreate`；否则 `/login`。用 `navigateTo(..., { replace: true })`，所以浏览器后退不会回到空白的 `/`。
- 只有前贴库或素材二创权限的账号会在 `/` 与 `/login` 之间循环跳转，原因见 [登录与权限](auth-and-permissions.md) 的「坑与限制」。
- `NConfigProvider` 加了 `abstract`：不额外渲染一层 `div`。页面根元素是 `height: 100%`，多一层没有高度的容器会让整个页面塌掉。`main.css` 里 `html, body, #__nuxt, .n-config-provider` 都设了 `height: 100%`，也是为了这个。
- 为什么 Provider 放在 `app.vue`：Naive UI 的 `useMessage()`、`useDialog()` 只能在对应 Provider 的后代组件里调用。放在根上，任何页面和组合式函数里都能直接用。
- 全局样式类（`app/assets/main.css`）：`.md`（Markdown 渲染样式）、`.scroll-y`（纵向滚动）、`.muted`（灰色小字）。页面自己负责滚动，布局不给内容区加滚动条。

## 与其他页面和模块的关系
- 上游：浏览器进入任意路由，先经 [路由守卫](auth-and-permissions.md)。
- 下游：各功能页面是 `NuxtPage` 的内容，如 [数据分析助手页面](../copilot/copilot-page.md)。

## 与原版的差异
原版是 Soybean Admin（左侧菜单 + 多标签页）。这里简化成顶栏单行菜单，没有标签页和面包屑。

## 排查
- 页面一片空白、高度为 0 → 看 `NConfigProvider` 是否丢了 `abstract`，或页面根元素没用 `height: 100%`。
- 调用 `useMessage()` 报 `No outer <n-message-provider />` → 组件挂在 `app.vue` 之外（如在 `app.config`、插件里调用）。
- 菜单少了某一项 → 当前账号的 `permissions` 里没有对应码；会话是登录时的快照，改库后要重新登录。
- 登录后一直停在空白页 → 看浏览器地址是不是在 `/` 和 `/login` 之间反复跳，是上面说的权限组合问题。
