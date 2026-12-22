---
title: 轻加工 · 参数面板与参数行组件
type: component
summary: 右侧参数面板：随选中对象切换，含数值行、dB 音量行与音量换算
files:
  - app/components/light-edit/ParamsPanel.vue
  - app/components/light-edit/params/
  - app/utils/light-edit/volume-db.ts
keywords: [参数面板, ParamsPanel, 音量, dB, 淡入淡出, 文字样式, 字号, 描边, 阴影, 背景, 动画时长, 数值行, ParamNumberRow, ParamVolumeRow, ParamAnimDurationRow, 多个值, 转场时长, 图片不透明度, 模糊强度]
related: [lightedit/editor-store.md, lightedit/editor-text-render.md, lightedit/ui-panels.md, lightedit/editor-playback.md, lightedit/editor-export.md]
owner: S2
updated: 2026-12-22
---

# 轻加工 · 参数面板与参数行组件

## 作用
`ParamsPanel.vue` 在剪辑器右侧（300px），只跟随时间线上的选中对象，不受左侧页签影响。所有修改都走 store 的 action（带撤销），连续调参用 `mergeKey` 合并成一步。

## 组件清单
| 组件 | 职责 | props / emits |
|---|---|---|
| `ParamsPanel.vue` | 按选中对象渲染对应的参数；emit `separate(segId)`（人声分离，由 LightEditor 执行） | — |
| `params/ParamNumberRow.vue` | 标签 + 滑杆 + 数值框；输入可带单位（「80」「80%」「0.5s」「90°」）；越界夹到上下限；`stepArrows` 时用上下箭头代替 `-/+` 按钮 | `label min max step unit sub disabled stepArrows`，`v-model:value` |
| `params/ParamVolumeRow.vue` | dB 音量行：滑杆 −60~+20 + 输入框 + 上下箭头；多选且不一致时显示「多个值」并按相对量调整 | `value`(dB) `mixed`；emit `set(db)` / `adjust(delta)` / `adjustEnd` |
| `params/ParamAnimDurationRow.vue` | 入场 / 出场共用的双滑块时长条（条长 = 片段时长） | **没有任何组件引用它**，见排查 |
| `utils/light-edit/volume-db.ts` | 音量百分比 ↔ dB、淡入淡出增益、预览音量 | 纯函数 |

## 显示规则
选中对象的优先级：**文字 > 视频片段 > BGM > 人声 > 图片 > 模糊 > 接缝（转场）**，没有选中时显示空状态。多选时按这个优先级只显示第一类，所以「视频 + BGM 混选」只能调视频参数。

| 对象 | 内容 |
|---|---|
| 文字（可多选） | 内容、字体、字号、不透明度、字间距、行间距、颜色、粗 / 斜 / 下划线、对齐、描边 / 阴影 / 背景（开关 + 子参数）、入场 / 出场动画与时长。样式修改同步到所有选中的文字，内容只改第一条 |
| 视频片段 | 起止时间信息、dB 音量、淡入、淡出、「分离人声与 BGM」（仅单选；原片已静音且音量 0 时显示「已静音（已分离人声）」并禁用） |
| BGM / 人声 | 名称、时长（素材时长）、dB 音量、淡入、淡出 |
| 图片 | 大小 5~100%、不透明度 |
| 模糊 | 模糊强度 0~20；区域在预览画面里拖 |
| 接缝 | 有转场时：转场名与时长（0.2 ~ 切点上限，步长 0.1）；没有转场时只提示去左侧选一个，**不能先定时长** |

## 状态与数据流
- 文字：`setText(patch, merge = true)` → `store.updateTexts(ids, patch, '修改文字', mergeKey)`，`mergeKey = text-<字段名>-<首条 ID>`，所以连续拖同一个滑杆合并，换字段就是新的一步。字体、粗斜、对齐传 `merge = false`，每次都是独立一步。
- 视频音量：绝对值走 `setSegVolume(db)`（所有选中片段改成同一值；音量 > 0 时 `muted = false`，= 0 时 `muted = true`）；多段不一致时走 `adjustSegVolume(delta)`，第一次调整时对各段原音量拍快照 `adjustBase`，增量加在快照上（静音的段仍静音），调整结束（松滑杆 / 点完箭头）清快照。
- 淡入淡出：每项上限 `min(10, 片段时长 − 另一侧)`（取 0.1 秒网格），写回时每段再按自己的时长夹紧。BGM / 人声用 `min(10, 导出时长)`。
- 转场时长走 `store.setTransition(id, type, duration)`，`mergeKey` 在 store 里。

## 音量换算（`volume-db.ts`）
- 内部存**百分比**：100 = 原音量 = 0dB，0 = 静音，上限 1000 = +20dB。导出的线性增益是 `百分比 / 100`（`volumePercentToGain`）。界面只显示 dB。
- `dbFromPercent`：`20·log10(p/100)`，保留 1 位小数；`p ≤ 0` 为 −∞dB。`percentFromDb`：反过来。
- 滑杆最左端（−60dB 及以下）= 静音（−∞dB）。注意这是**跳变**：−59.9dB 约 0.1% 音量，再往左一格直接是静音。
- 拖滑杆离 0dB 不到 0.5dB 时吸附到 0dB。
- 输入框：编辑中显示输入内容，回车或失焦才生效；支持 `3`、`+3dB`、`-6.5 db`、`-∞` / `-inf`；非法内容恢复原值。键盘上下键与点箭头一致（步长 0.1dB）。
- 预览：`toElementVolume(min(100, 百分比), 增益)`，元素 `volume` 上限 1；超过 0dB 的部分由 Web Audio 补，见 [editor-playback.md](editor-playback.md)。
- 百分比 → dB 经过四舍五入，往返不严格相等；只有用户编辑过才会写回，没改过的片段保持原百分比。

## 关键实现与约定
- `ParamNumberRow` 的小数位数跟随 `step`（0.1 → 1 位），箭头步进按步长精度取整，避免 `0.30000000000000004`。
- 文字动画选择：选「无」时 `inDuration / outDuration` 写 0，所以从「无」再选动画会回到默认 0.5 秒；动画之间互换保留已设的时长。**时长输入上限写死为 10 秒，不按片段时长限制**。
- 面板里文字的描边 / 阴影 / 背景的开关是 `NSwitch`，子参数展开；颜色用 `NColorPicker`，只取 `#RRGGBB`（`slice(0, 7)` + 大写）。
- 字体下拉：`fontOptionsFor(是否套了花字)`，套花字时范围收窄为内置 9 款 + 字幕字体。

## 与原版的差异
| 点 | 原版 | 这里 |
|---|---|---|
| 页签 | 文字参数分「基础 / 花字 / 动画」三个子页签 | 一个长面板，花字在左侧「文字」页签里选（`store.ui.paramTextTab` 保留了字段，没有使用） |
| 无选中时 | 显示草稿信息（剧名、分辨率、总时长、片段数） | 只有空状态提示 |
| 套花字后 | 基础页签里的不透明度、间距、颜色、粗斜下划线、描边、阴影、背景隐藏 | 控件仍显示，但**对花字文字不生效**（见排查） |
| 动画时长 | 双滑块时长条，自动按片段时长限制 | 下拉 + 数值行，上限 10 秒；导出前才压缩 |
| 字体 | 85 款业务字体 + 收藏星标 | 内置 9 款 + 15 个常用系统字体 + 字幕字体，无收藏，见 [editor-text-render.md](editor-text-render.md) |
| 人声淡入淡出 | 没有 | 面板里有，见排查 |

## 排查
- 套了花字后改描边 / 阴影 / 背景 / 字间距 / 行间距 / 颜色 / 下划线没效果 → 烘焙时 `resolveClipToStyle` 对花字文字忽略这些字段（颜色只对「基础文字」生效），面板没有隐藏它们。粗体、斜体、字号、对齐仍然生效。
- 人声片段设了淡入淡出，预览有渐变、成片没有 → 导出的 `buildBgmList` 只给 BGM 轨写 `fadeInDuration / fadeOutDuration`，人声轨忽略；面板对人声也显示了这两项（原版没有）。
- 文字动画设了 5 秒，片段只有 3 秒 → 面板不限制；预览按原值算（入场窗口优先），导出前 `buildAnimFields` 会压缩（先压出场再压入场），两边可能不一致。拉伸 / 分割 / 载入草稿时会自动压缩。
- 音量输入框里点了箭头值没更新 → `syncEditingText` 在下一个 tick 把编辑态文字换成父组件传下来的新值；如果父组件没有更新（例如已到上下限）则保持原样。
- 多选视频音量显示「多个值」 → 各段音量不一致，拖滑杆 / 点箭头是相对调整，直接输入则统一覆盖。
- `ParamAnimDurationRow.vue` 改了没效果 → 没有被引用；动画时长的规则函数在 `text-animation.ts`，见 [editor-text-render.md](editor-text-render.md)。
- 选中视频后看不到 BGM 参数 → 混选时只显示优先级最高的一类，单独选 BGM 即可。
- 旧草稿里的文字选中后报 `Cannot read properties of undefined` → 文字片段缺 `stroke` / `shadow` / `background` / `animation`，面板直接读它们的 `enabled` 等字段，没有默认值兜底。
