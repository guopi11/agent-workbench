---
title: 轻加工 · 前端接口封装与本地 mock
type: module
summary: leApi：前端调用的全部轻加工接口清单，以及 localStorage 开关控制的本地 mock
files:
  - app/composables/light-edit/api.ts
  - app/composables/light-edit/mock-api.ts
keywords: [leApi, 接口封装, mock, lightedit-mock, withMock, 本地 mock, $fetch, flat, 接口清单, 前端调用的接口, 联调]
related: [lightedit/editor-overview.md, lightedit/ui-panels.md, lightedit/ui-confirm-storage.md, lightedit/editor-subtitle.md, lightedit/export-api.md, lightedit/export-tasks.md, lightedit/source-materials.md, lightedit/bgm.md, lightedit/font-templates.md, lightedit/subtitle-recognition.md, lightedit/vocal-separation.md, lightedit/dictionaries.md, lightedit/shared-contract.md, platform/media-storage.md]
owner: S2
updated: 2026-12-22
---

# 轻加工 · 前端接口封装与本地 mock

## 职责与边界
- `api.ts` 导出对象 `leApi`，把轻加工前端用到的接口包成带类型的函数（请求 / 响应类型来自 `shared/lightedit.ts`）；**接口本身的行为、校验和错误文案在后端接口文档里**，这里只列「前端调了哪个、谁在调、有没有 mock」。
- `mock-api.ts` 是后端接口没做完时的联调替身，现在默认关闭（`LIGHTEDIT_MOCK_MODE = 'off'`），但**代码和开关还在**，见排查。
- 全部是浏览器端 `$fetch`（不用 `useFetch`），错误用 `useAuth.ts` 的 `errorText(e)` 转文案（`data.statusMessage → data.message → statusMessage → message → '请求失败'`）。`errorText` 来自 `app/composables/useAuth.ts`，由 Nuxt 自动导入；而 `composables/light-edit/*` 子目录里的文件**不会**被自动导入，使用方一律显式 `import`。

## 文件地图
| 文件 | 职责 |
|---|---|
| `api.ts` | `leApi` 各函数；`withMock` 包装；`MediaUploadResp` 类型；`flat()`（把 Promise 转成 `{ data, error }`，字幕识别器用） |
| `mock-api.ts` | `mockMode()` 读开关、`isMissingRoute()` 判断「路由不存在」、`mock` 对象（localStorage 里的假库 `lightedit-mock-db`） |

## 接口清单（leApi → 接口 → 谁在调用）
| `leApi` 函数 | 接口 | 调用方 | mock |
|---|---|---|---|
| `projectVideos(projectId)` | `GET /api/recreate/light-edit/project-videos` | MaterialPanel | 无 |
| `sourceEpisodes(projectId)` | `GET /api/recreate/light-edit/source-episodes` | MaterialPanel | 有 |
| `placedMaterials(projectId)` | `GET /api/recreate/light-edit/placed-materials` | MaterialPanel | 有 |
| `mediaUpload(blob, filename)` | `POST /api/media/upload`（multipart `file`） | LightEditor（文字 PNG）、EffectPanel（图片） | 无 |
| `bgmGlobalList(req)` | `POST /api/bgm/global/list` | AudioPanel「全部」 | 有 |
| `bgmList(req)` | `POST /api/bgm/list` | AudioPanel「我的」 | 有 |
| `bgmUpload(file, name, category?)` | `POST /api/bgm/upload`（multipart） | AudioPanel | 无 |
| `bgmFavorite(id, on)` | `POST` / `DELETE /api/bgm/favorite/:id` | AudioPanel | 有 |
| `bgmReplace` / `bgmRename` / `bgmDelete` | `POST /api/bgm/replace/:id`、`PUT /api/bgm/rename/:id`、`DELETE /api/bgm/delete/:id` | **没有调用方** | 无 |
| `fontTemplatePage(req)` | `POST /api/font-template/page` | TemplatePanel | 有 |
| `fontTemplateSave(req)` | `POST /api/font-template/save` | TemplatePanel | 有 |
| `fontTemplateDelete(id)` | `DELETE /api/font-template/:id` | TemplatePanel | 有 |
| `fontTemplateGet(id)` | `GET /api/font-template/:id` | **没有调用方** | 有 |
| `fontFavoriteList()` / `fontFavorite(file, on)` | `GET /api/font-favorite/favorite/list`、`POST` / `DELETE /api/font-favorite/favorite` | **没有调用方**（字体收藏 UI 未做） | 有 |
| `subtitleSubmit(req, signal)` | `POST /api/subtitle/task/submit` | LightEditor（经识别器） | 有 |
| `subtitleGet(taskNo, signal)` | `GET /api/subtitle/task/get` | 同上 | 有 |
| `separationCreate(req)` | `POST /api/separation/task/create` | LightEditor.separate | 有 |
| `separationGet(taskId)` | `GET /api/separation/task/get` | 同上 | 有 |
| `exportCreate(req)` | `POST /api/recreate/export/create` | LightEditor.runExport | 有 |
| `exportPage(req)` | `POST /api/recreate/export/page` | ConfirmStorage | 有 |
| `exportDetail(id)` | `GET /api/recreate/export/detail/:id` | ConfirmDialog | 有 |
| `exportConfirm(req)` | `POST /api/recreate/export/confirm`（`actionType: 1`） | ConfirmDialog | 有 |
| `exportReturn(id)` | `POST /api/recreate/export/confirm`（`actionType: 2`） | ConfirmDialog | 有 |
| `exportCancelConfirm(id)` | `POST /api/recreate/export/cancel-confirm/:id` | ConfirmDialog | 有 |
| `languages()` | `GET /api/languages` | ConfirmStorage | 有 |
| `productLines()` | `GET /api/product-lines` | ConfirmStorage | 有 |

不在 `leApi` 里、直接 `$fetch` 的：`POST /api/recreate/export/batch-download-urls`（ConfirmStorage 批量下载）。

各组接口的后端文档：素材三个接口 → [source-materials.md](source-materials.md)；导出 / 确认入库 6 个接口 → [export-api.md](export-api.md)（状态机 [export-tasks.md](export-tasks.md)）；BGM → [bgm.md](bgm.md)；字体模板与收藏 → [font-templates.md](font-templates.md)；字幕识别 → [subtitle-recognition.md](subtitle-recognition.md)；人声分离 → [vocal-separation.md](vocal-separation.md)；语言与产品线 → [dictionaries.md](dictionaries.md)；上传 → [platform/media-storage.md](../platform/media-storage.md)；请求响应类型 → [shared-contract.md](shared-contract.md)。

另外还会用到的不在本模块的接口：画布与项目相关接口由页面和 `useRecreateProject` 调用；`/media/<key>` 是静态媒体地址（见 [platform/media-storage.md](../platform/media-storage.md)）。导出相关接口要求权限码 `putin:recreate:lightedit`（管理员绕过，见 [export-api.md](export-api.md)），项目页在没有该权限时不显示「轻加工」「确认入库」页签。

## mock 机制
- `withMock(real, fake)`：按 `mockMode()` 三种模式：
  - `off`（默认）：只走真实接口；
  - `on`：全部走 `fake`；
  - `auto`：先走真实接口，失败且 `isMissingRoute(e)`（HTTP 404 且消息匹配 `cannot find any path | page not found | not found:`）时才退回 `fake`，其他错误照常抛出。
- 开关优先级：浏览器 `localStorage['lightedit-mock']`（`on` / `auto` / `off`）> 代码常量 `LIGHTEDIT_MOCK_MODE`。
- mock 数据存在 `localStorage['lightedit-mock-db']`：任务、模板、字体收藏、BGM 收藏、字幕和分离任务；`sourceEpisodes` / `placedMaterials` 用 `/api/recreate/assets` 里的个人视频拼出来；导出任务的状态在 `exportPage` / `exportDetail` 读取时按时间推进。
- 注释里写明「联调完成后保持 `off`，集成阶段可整文件删除（`withMock` 退化为直接调用）」。

## 约束与坑
- **一旦浏览器里被设了 `lightedit-mock=on` 或 `auto`**，就会看到假数据：导出任务只存在本机 localStorage，确认入库列表里的任务在数据库里不存在。这个开关是浏览器级别的，换个浏览器 / 无痕窗口就恢复正常。
- 字幕识别器收到的是 `flat()` 包过的结果：任何异常都变成 `{ data: null, error }`，调用方只能看到「失败」，看不到原因，见 [editor-subtitle.md](editor-subtitle.md)。
- `exportConfirm` 的类型限定 `actionType: 1`，退回重做另有 `exportReturn`，两者打到同一个接口。
- `mediaUpload` 的第一个参数是 `Blob`，不是 `File` 时会被包成 `File`（保留 `type`），文件名决定后端按什么扩展名校验（文字 PNG 传 `text-<clipId>.png`）。
- BGM / 模板列表一次取 50 / 100 条，没有翻页参数传递（`pageNum` 恒为 1）。

## 与原版的差异
| 点 | 原版 | 这里 |
|---|---|---|
| 路径 | `/putin/...`（`@/service/request`，flat 模式 `{ data, error }`） | `/api/...`（`$fetch`，抛异常），`flat()` 仅给字幕识别器 |
| 请求拦截器 | 全局拦截器弹错误提示 | 没有，各调用点自己 `errorText` |
| 埋点 `batchReport` | 有 | 没有 |
| 视频代理 `/putin/video/proxy` | WebGL / Web Audio 读帧读声要走同源代理 | 没有；素材都是同源 `/media/...` |
| 阿里 OSS 上传 `/resource/oss/upload` | 文字 PNG、图片上传 | `POST /api/media/upload` |

## 排查
- 接口请求 404 且响应是 HTML 或 `Cannot find any path` → 路由没注册；先看后端服务是不是新代码，`mockMode` 为 `auto` 时前端会静默改用 mock，容易误判成「功能正常」。
- 轻加工里数据和数据库对不上（任务只在本机、素材名叫 `mock_placed_…`）→ `localStorage['lightedit-mock']` 不是 `off`，`localStorage.removeItem('lightedit-mock')` 并清掉 `lightedit-mock-db`。
- 403 → 账号没有 `putin:recreate:lightedit`（导出相关）或相应业务权限。
- 429 → 创建导出与确认入库各自 30 次 / 分钟（见 [export-api.md](export-api.md)），测试脚本跑之前要清计数。
- 上传文字 PNG 返回 400 → 后端校验扩展名与魔数是否一致，见 [platform/media-storage.md](../platform/media-storage.md)。
