---
title: 轻加工 · 文字渲染、花字与动画
type: module
summary: 文字如何变成预览 CSS 和导出 PNG：样式换算、Canvas 烘焙、花字、字体、动画规则
files:
  - app/utils/light-edit/text-style.ts
  - app/utils/light-edit/apng-encoder.ts
  - app/utils/light-edit/word-art.ts
  - app/utils/light-edit/text-animation.ts
  - app/utils/light-edit/text-anim-frame.ts
  - app/utils/light-edit/fonts.ts
keywords: [文字, 烘焙, PNG, apng-encoder, 花字, word-art, 字体, 字幕字体, 描边, 阴影, 背景, 字间距, 行间距, 文字动画, 入场, 出场, 渐显, 弹入, 擦开, 动画时长, text-style, resolveClipToStyle, bakeTextClip, 480 基准]
related: [lightedit/editor-export.md, lightedit/editor-playback.md, lightedit/ui-params-panel.md, lightedit/editor-store.md, lightedit/editor-subtitle.md, lightedit/render-pipeline.md]
owner: S2
updated: 2026-12-22
---

# 轻加工 · 文字渲染、花字与动画

## 职责与边界
同一份 `TextClip` 要在三个地方显示，这组文件保证它们用同一套换算：
1. **预览**：`OverlayLayer` 用 `textContentCss` / `textBackgroundCss` 画 HTML 文字；
2. **导出**：`bakeTextClip` 在浏览器里把每条文字（含字幕、花字）画成透明 PNG，上传后作为 `pictures[]` 提交，**后端只做叠图和动画，不渲染用户文字**；
3. **花字预览**：`flowerPreview` 用同一个烘焙函数出一张大图，给预览当贴图。

不做：转场、音频；文字的增删改在 store；导出请求里的坐标换算在 [editor-export.md](editor-export.md)。

## 文件地图
| 文件 | 职责 |
|---|---|
| `text-style.ts` | `TextClip` → 预览 CSS、→ 烘焙样式 `ResolvedTextStyle`；`bakeTextClip`；花字预览缓存 `flowerPreview` |
| `apng-encoder.ts` | Canvas 2D 绘制文字成静态 PNG（名字里的 APNG 是历史遗留，只输出静态 PNG）；折行、字间距、描边、阴影、背景、花字分层绘制 |
| `word-art.ts` | 26 个花字资源包（`word-arts/*.json` + 4 张纹理 `maps/*.png`）解析成分层样式，构建时用 `import.meta.glob` 打进包 |
| `text-animation.ts` | 入场 / 出场时长规则（0.1 秒网格） |
| `text-anim-frame.ts` | 动画预设在某一时刻的画面状态（opacity / transform / clip-path / mask） |
| `fonts.ts` | 字体 key → CSS `font-family`，下拉选项 |

## 单位与换算
- 像素值（字号、字间距、行间距、描边宽、阴影距离 / 模糊、背景圆角 / 高度）以 **480px 画面高**为基准（`TEXT_BASE_HEIGHT`），实际 `scale = 目标画面高 / 480`。预览里目标画面高 = 舞台高；烘焙时 = **输出分辨率的高**（1920 或 1280）。
- 文字框 `region` 是画面百分比，烘焙的 PNG 宽 = `输出宽 × region.w%`，高 = `max(输出高 × region.h%, 文字实际高度)`，再加四周留白。
- 行高 = `1 + 行间距 / 字号`；套花字时行间距、字间距一律按 0。
- 粗体 = 700，**不粗 = 500**（不是 400）；字体没有 500 字重时浏览器取最近的，预览和烘焙一致。
- 颜色透明度：`fontOpacity` 乘进文字颜色的 alpha；花字文字不透明度固定 1。
- 阴影：`buildTextShadowCss` 生成 CSS `text-shadow` 字符串（`dx = cos(角度)·距离, dy = sin(角度)·距离`，0° 向右、90° 向下）。**烘焙时再把这个字符串解析回 Canvas 的 shadow 参数**，所以字符串是预览和成片的共同来源，改它的格式要同时改 `parseShadowCss`。
- 描边：CSS `-webkit-text-stroke` + `paint-order: stroke fill`；Canvas 里先 `strokeText` 再 `fillText`，线宽是 CSS 值（居中描边，露在外面的是一半）。

## 烘焙流程（`encodeTextClipToStaticPng`）
1. 等字体：`document.fonts.load` 按「字重 + 字号 + family」和斜体各加载一次，再等 `document.fonts.ready`。失败忽略。
2. 折行：`wrapTextByWord` 模拟 CSS `pre-wrap + overflow-wrap: break-word`：优先在空格处折，折行处的空格不留；单个词比整行宽才在词内断开；没有空格的中日韩文字逐字断。**行宽容差 0.5px**——编辑器已按 DOM 排版插过换行，Canvas 与 DOM 字宽差零点几像素，不留容差会多折一行。
3. 纵向排版按 CSS 行盒：每行高 `lineHeight`，字体 ascent + descent 在行盒内居中（半行距），首行 baseline = 半行距 + ascent。
4. 四周留白：斜体右倾（0.2 个字号）、描边外扩、阴影位移 + 模糊、字形超出行盒、花字的描边 / 投影 / 泛光外扩，取最大值。留白量作为 `offsetX / offsetY` 返回，导出时用它把 PNG 对齐回 `region`。
5. 2 倍超采样画布绘制，再用 `imageSmoothingQuality = 'high'` 降采样输出，边缘更平滑。
6. 绘制顺序：背景（宽 = 框宽 × `widthPercent`，框内垂直居中，按对齐定水平位置）→ 每行：普通文字依次 阴影 → 描边 → 填充；花字走 `drawWordArtRun` → 下划线（`fillRect`，避免端点抗锯齿）。
7. 字间距：浏览器支持 Canvas `letterSpacing` 时整行绘制（保留 kerning）；否则逐字绘制，位置按整段前缀宽度加 `index × 字间距`。

## 花字
- 资源包文件名就是花字 key（`FLOWER_TEXTS` 的 `key`，也是后端识别的 key）。原版按 JSON 里的 `name` 对应 key，但很多 `name` 是内部名（`bloomBlue`、`yellowCube`…），对不上，所以改按文件名。
- 分层（自下而上）：投影 3 → 2 → 1 → 描边 3 → 2 → 1 → 填充。填充可以是纯色、2~3 段渐变（每个字号大小的格子重复一次）、纹理（每 2 倍字号平铺）；没有启用填充层的是镂空字。
- **只有「基础文字」（`basic`，对应资源包 `basicWord`）的填充色取文字颜色**，其余花字忽略文字颜色。
- 泛光：投影的 `blurSize > 0` 时改为原位泛光（忽略位移和外扩），模糊半径按 shader 的 bloom 参数折算成「/ 字号」的比例。
- 文件头写明两处是从 shader 推断、**未对照成片逐像素验证**：投影位移的屏幕方向（按「纹理 y 轴朝上」取 `(-offset.x, +offset.y)`）；泛光半径是否随字号等比缩放。后端渲染叠图时不再重新渲染花字，所以这里画成什么样成片就是什么样。
- 解析不了的花字配置只在开发环境 `console.warn('[word-art] …')`。
- `word-art.ts` 里还有一组把花字转成 CSS 叠层的函数（`getWordArtFillStyle`、`getWordArtLayerStyles`，原版预览用），**现在没有调用方**，预览花字用的是 Canvas 贴图。

## 字体（`fonts.ts`）
- 内置 9 款（`BUILTIN_FONTS`，key 沿用火山：`SY_Black`、`ALi_PuHui`…）+ 15 个常用系统字体（黑体、宋体、Arial、Impact…）+ 字幕字体 `ARIALBD`。每个 key 映射到一串**本机字体栈**，预览（CSS）和烘焙（Canvas）用同一个 `font-family`。
- **没有引入任何字体文件**，也没有原版从腾讯云 COS 按需加载的 85 款业务字体。文件头提到的 `public/light-edit/fonts/` 和 `FONT_FILES` 登记机制**在代码里不存在**，需要时要自己实现 `FontFace` 加载。
- 后果：烘焙发生在**用户自己的浏览器**里，成片里的字形 = 用户机器上装了什么字体。没装「思源黑体」就落到微软雅黑 / 苹方 / Noto；两台电脑导出同一份时间线，文字外观可能不同。预览与成片在同一台机器上是一致的。
- 未知 key 当字体名本身用，再兜底中文无衬线；`fontOptionsFor(true)`（套花字时）收窄为内置 9 款 + 字幕字体。

## 文字动画
**时长规则（`text-animation.ts`，全部换算成 0.1 秒整数计算，避免浮点误差）**
- 入场 + 出场 ≤ 片段时长（向下取到 0.1 秒网格）；每侧通常 ≥ 0.1 秒；首次选择默认 0.5 秒。
- `clampTextAnimation(anim, 片段时长)`：本来就放得下的**原样返回**（不修正旧草稿里不在 0.1 网格上的值）；放不下时先压出场、再压入场，两侧各至少留 0.1 秒，片段不足 0.2 秒时出场可能被压到 0（导出时不下发）。
- `splitTextAnimation`：分割后左段只留入场、右段只留出场，再各自压缩。
- 调用点：Timeline 拉伸 / 松手、store 分割、`loadContent`、导出前 `buildAnimFields`。**参数面板改时长时不调用**，见 [ui-params-panel.md](ui-params-panel.md)。
- 文件里另有 `applyTextAnimPreset`、`setTextAnimDuration`、`getTextAnimRange`（给 `ParamAnimDurationRow` 用），目前只有 `getTextAnimRange` 被那个未被引用的组件用到，前两个没有调用方。

**预览求值（`text-anim-frame.ts`）**
- `textAnimFrameAt(animation, 片段内秒数, 片段时长)`：入场从起点算（`local < inDuration`），出场从终点倒推（`local > 片段时长 − outDuration`）。两者重叠时**入场优先**。
- 关键帧与原版 CSS keyframes 一致：滑入 / 滑出平移自身尺寸的 100%；放大 / 缩小 0↔1；擦开 / 擦除用 `clip-path: inset`；圆形用 `circle(0%~75%)`；羽化 = 擦除 + 方向渐变 `mask-image`；渐入 / 渐出线性，淡入 / 淡出 ease；`popIn` 三段（0.3→1.12→0.96→1）。
- 界面卡片只给 渐显 `gradualIn`、弹入 `popIn`、渐隐 `gradualOut`，其余预设（旧草稿里可能出现）都还能渲染，参数面板的下拉列出了完整预设。
- 预览用函数按时间求值，原版用「暂停的 CSS 动画 + 负 `animation-delay`」；好处是暂停、拖播放头、逐帧都对。成片的动画由后端 `server/lightedit/render/anim.ts` 实现（见 [render-pipeline.md](render-pipeline.md)），两边的曲线需要分别对齐：后端有 20 个预设是近似实现，只给预设没给时长时缺省 1.0 秒，入场 + 出场 ≥ 展示时长时按 0.9 倍等比压缩。

## 与原版的差异
| 点 | 原版 | 这里 |
|---|---|---|
| 烘焙分辨率 | 原片分辨率（探测失败要回退并提示） | 输出分辨率，不探测 |
| 花字 | 火山 VEVEditor SDK 离屏出图 + CSS 近似 | 资源包解析 + Canvas 分层绘制，预览和成片同源 |
| 字体 | 85 款业务字体按需从 COS 加载 + 9 款火山内置 + 收藏 | 本机字体栈，无收藏，无字体文件 |
| `titles[]` 原生文字 | 不烘焙的简单文字走火山 text | 全部烘焙，没有分流判断 |
| 动画预览 | CSS keyframes | 函数求值 |

## 排查
- 成片文字字体与预期不符 → 先在**导出的那台电脑**的浏览器里看预览是不是同样字体；缺字体时落到 `fonts.ts` 里的回退栈。
- 成片文字比预览多折了一行 / 少折了一行 → 折行在 Canvas 里重算（容差 0.5px）；字体回退会改变字宽。预览框宽或字体变了之后以烘焙为准。
- 成片文字被裁 → 看 `encodeTextClipToStaticPng` 的留白计算（斜体 0.2 个字号、描边、阴影、花字外扩）；超出留白的特殊字形会被裁。
- 花字导出后是普通文字 → `getWordArtStyle(key)` 返回 `undefined`（资源包没打进来或 JSON 格式不对，开发环境看控制台 `[word-art]`）；带纹理的花字（galaxy / rainbow / sunset / texture）贴图加载失败时只缺纹理。
- 花字的描边 / 阴影 / 背景设置无效 → 套花字时这些字段被忽略，见 [ui-params-panel.md](ui-params-panel.md)。
- 动画在预览里和成片不一样 → 先确认时长没超过片段时长（参数面板不限制，导出时才压缩）；曲线差异看后端 `render/anim.ts`。
- 烘焙很慢或页面卡 → 3 路并发，每条是 2 倍画布；`region.h` 拉得很高的文字会生成很大的画布。
- 字幕字体显示成 Arial Bold 以外的字体 → 字幕默认字体 key 是 `ARIALBD`，映射到 `Arial, Helvetica Neue, sans-serif`，机器上没有 Arial 时回退到系统无衬线。
