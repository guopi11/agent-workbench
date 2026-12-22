/**
 * 轻加工（二创工作台「轻加工」剪辑器 + 「确认入库」）前后端共用契约。
 *
 * 来源：docs/analysis/lightedit-frontend.md §2~§5、lightedit-backend.md §1~§7、§10；设计说明见 docs/design/lightedit-aivideo.md。
 * 二期 S1（后端）、S2（前端）都按这里开发；要改字段先在设计文档「待办」里登记，由集成阶段统一改。
 *
 * 通用约定：
 * - 视频片段用「秒」（源视频内入点 / 出点）；覆盖层（文字 / 图片 / 模糊）与音频轨用「占成片总时长的百分比」（startPercent / widthPercent，0~100）。
 *   成片总时长 = Σ 视频片段 duration（转场不缩短总时长，见 TRANSITION_TIMELINE）。
 * - 画面位置一律是「相对画面的百分比，左上角为原点」。
 * - 字号、描边宽、阴影距离、背景高度等像素值以 480px 画面高为基准（TEXT_BASE_HEIGHT），渲染时按输出高度缩放。
 * - 音量存百分比：100 = 0dB，0 = 静音，最大 1000 = +20dB；提交给后端时换成线性增益（volume / 100）。
 * - 媒体地址：本站媒体是 `/media/...` 相对地址（后端用 resolveMediaPath 还原本地文件），外部地址必须 http(s)。
 * - 接口错误：HTTP 4xx + statusMessage（中文文案），前端用 errorText() 展示；分页接口返回 { rows, total }。
 */

// ============================================================ 数值范围与常量

/** 文字像素值的基准画面高 */
export const TEXT_BASE_HEIGHT = 480

export const LIGHTEDIT_LIMITS = {
  /** 字号（px@480） */
  fontSize: { min: 8, max: 120, default: 20 },
  /** 字间距（px@480） */
  letterSpacing: { min: -20, max: 80, default: 0 },
  /** 附加行距（px@480），行高 = 1 + 行间距 / 字号 */
  lineSpacing: { min: 0, max: 80, default: 0 },
  /** 不透明度（%） */
  opacity: { min: 0, max: 100, default: 100 },
  stroke: { widthMin: 0, widthMax: 8, widthStep: 0.1, defaultWidth: 0.8 },
  shadow: { distanceMax: 40, blurMax: 40, angleMax: 360, defaultOpacity: 70, defaultDistance: 4, defaultAngle: 90, defaultBlur: 8 },
  background: { radiusMax: 40, heightMax: 240, defaultOpacity: 40, defaultWidthPercent: 100, defaultHeightPx: 60 },
  /** 音量：dB 显示范围 -60（视为静音）~ +20，步长 0.1；内部百分比 0~1000 */
  volumeDb: { min: -60, max: 20, step: 0.1 },
  volumePercent: { min: 0, max: 1000, default: 100, separatedBgmDefault: 80, vocalsDefault: 100 },
  /** 淡入 / 淡出（秒），每项 ≤ min(10, 片段时长)，且淡入 + 淡出 ≤ 片段时长 */
  fade: { max: 10, step: 0.1 },
  /** 视频片段裁剪后最短（秒） */
  clipMinDuration: 0.5,
  /** 分割点离片段首尾最小距离（秒） */
  splitMinGap: 0.1,
  /** 时间线缩放（px/s） */
  timelineZoom: { min: 2, max: 200, default: 8, stepFactor: 1.25 },
  /** 转场时长（秒），单个切点上限 = min(3, 左片段时长, 右片段时长) */
  transition: { min: 0.2, max: 3, default: 0.5, step: 0.1 },
  /** 文字动画（秒）：步长 0.1，每侧 ≥ 0.1，入场 + 出场 ≤ 片段时长；首次选择默认 0.5 */
  textAnimation: { step: 0.1, minSide: 0.1, default: 0.5 },
  /** 图片：宽度占画面 % */
  image: { sizeMin: 5, sizeMax: 100, defaultSize: 30, maxUploadBytes: 5 * 1024 * 1024, accept: ['.png', '.jpg', '.jpeg', '.gif', '.webp'] },
  /** 模糊：强度 0~20（默认 5），区域宽高 ≥ 5% */
  mosaic: { strengthMin: 0, strengthMax: 20, defaultStrength: 5, minSizePercent: 5, defaultDurationSec: 2 },
  /** 文字片段在时间线上的最小宽度（%） */
  textClipMinWidthPercent: 2,
  /** 撤销栈上限 */
  undoLimit: 50,
  /** 时间线刻度帧率 */
  rulerFps: 30,
  /** 已投放素材默认截取前 60 秒 */
  placedDefaultMaxSec: 60,
  /** 已投放素材列表：近 7 天、按消耗降序取 50 条、前 20 标名次 */
  placedQuery: { days: 7, pageSize: 50, rankTop: 20 }
} as const

/** 输出分辨率（9:16 竖屏两档，默认 1080） */
export const OUTPUT_RESOLUTIONS = [
  { value: 1080, label: '1080×1920', width: 1080, height: 1920 },
  { value: 720, label: '720×1280', width: 720, height: 1280 }
] as const
export type OutputResolution = 1080 | 720

/**
 * 转场时间轴约定（新项目定下，对应 lightedit-frontend.md §9.4-1、lightedit-backend.md §8.4）：
 * 非交叠布局，转场不改变成片总时长。切点 k 的转场时长 d：左段末尾多取 d/2、右段开头多取 d/2（源里没有更多帧时 tpad 补帧），
 * xfade 的 offset = 切点时间 − d/2；音频不交叉，按未展宽的 [start, end] 拼接。预览按同一口径画。
 */
export const TRANSITION_TIMELINE = 'non-overlap-centered' as const

// ============================================================ 转场（11 种，提交值 = key）

export type TransitionType = 'alternateExit' | 'rotateZoom' | 'spreadOpen' | 'hexagon' | 'glitchTransition'
  | 'flyingEye' | 'dreamZoom' | 'cubeTransition' | 'lensTransition' | 'sunsetTransition' | 'circleAlternate'

export interface TransitionMeta {
  key: TransitionType
  name: string
  /** 预览近似着色器（gl-transitions） */
  previewShader: string
  /** FFmpeg xfade 近似，按优先级排列；渲染时取当前构建支持的第一个（listXfadeTransitions），都不支持用 fade */
  xfade: string[]
}

/** 面板顺序即此顺序 */
export const TRANSITIONS: readonly TransitionMeta[] = [
  { key: 'alternateExit', name: '交替出场', previewShader: 'swap', xfade: ['hlslice', 'hrslice', 'slideleft'] },
  { key: 'rotateZoom', name: '旋转放大', previewShader: 'rotate_scale_fade', xfade: ['zoomin', 'fade'] },
  { key: 'spreadOpen', name: '泛开', previewShader: 'Radial', xfade: ['radial', 'fadewhite', 'distance'] },
  { key: 'hexagon', name: '六角形', previewShader: 'hexagonalize', xfade: ['pixelize', 'dissolve'] },
  { key: 'glitchTransition', name: '故障转换', previewShader: 'GlitchMemories', xfade: ['pixelize', 'hblur'] },
  { key: 'flyingEye', name: '飞眼', previewShader: 'flyeye', xfade: ['circleopen', 'circlecrop'] },
  { key: 'dreamZoom', name: '梦幻放大', previewShader: 'DreamyZoom', xfade: ['zoomin', 'fadeslow'] },
  { key: 'cubeTransition', name: '立方转换', previewShader: 'cube', xfade: ['coverleft', 'slideleft'] },
  { key: 'lensTransition', name: '透镜变换', previewShader: 'CrossZoom', xfade: ['circleclose', 'zoomin'] },
  { key: 'sunsetTransition', name: '晚霞转场', previewShader: 'undulatingBurnOut', xfade: ['fadewhite', 'fade'] },
  { key: 'circleAlternate', name: '圆形交替', previewShader: 'circleopen', xfade: ['circleclose', 'circleopen'] }
]
export const TRANSITION_KEYS = TRANSITIONS.map(t => t.key)

// ============================================================ 花字（26 款系统花字，提交值 = key）

export const FLOWER_TEXTS = [
  { key: 'basic', name: '基础文字' }, { key: 'purpleSolid', name: '黄紫立体' }, { key: 'yellowWhite', name: '黄白突出' },
  { key: 'sunset', name: '落日' }, { key: 'rainbow', name: '彩虹' }, { key: 'orangeRing', name: '橙环' },
  { key: 'byteDance', name: '字节跳动' }, { key: 'blueShadowGlow', name: '蓝色阴影泛光' }, { key: 'blueGlow', name: '蓝色泛光' },
  { key: 'galaxy', name: '银河' }, { key: 'gradientShadow', name: '渐变阴影' }, { key: 'greenGlow', name: '绿色泛光' },
  { key: 'whiteBlackStroke', name: '白黑描边' }, { key: 'rustRedWhiteStroke', name: '铁锈红白色描边' }, { key: 'whiteRoseStroke', name: '白玫描边' },
  { key: 'denimBlueStroke', name: '牛仔蓝描边' }, { key: 'greenStroke', name: '绿色描边' }, { key: 'blueStroke', name: '蓝色描边' },
  { key: 'blueBlackStroke', name: '蓝黑描边' }, { key: 'pinkWhiteStroke', name: '粉白描边' }, { key: 'whitePinkStroke', name: '白粉描边' },
  { key: 'yellowBlackStroke', name: '黄黑描边' }, { key: 'blackWhiteStroke', name: '黑白描边花字' }, { key: 'solidShadow', name: '立体阴影花字' },
  { key: 'texture', name: '纹理花字' }, { key: 'yellowWhiteStroke', name: '黄白描边' }
] as const
export type FlowerTextKey = typeof FLOWER_TEXTS[number]['key']
export const FLOWER_TEXT_KEYS = FLOWER_TEXTS.map(f => f.key) as FlowerTextKey[]

// ============================================================ 字体

/** 内置字体（原火山 9 款，均可免费商用；FFmpeg / 浏览器渲染需自备字体文件，二期 S2 决定加载方式） */
export const BUILTIN_FONTS = [
  { value: 'SY_Black', label: '思源黑体' }, { value: 'ALi_PuHui', label: '阿里巴巴普惠体' }, { value: 'PM_ZhengDao', label: '庞门正道标题体' },
  { value: 'zcoolKuaiLe', label: '站酷快乐体' }, { value: 'zcoolWenYi', label: '站酷文艺体' }, { value: 'zcoolGaoDuanHei', label: '站酷高端黑' },
  { value: 'zcoolKuHei', label: '站酷酷黑体' }, { value: 'zcoolCangErYuYang', label: '站酷仓耳渔阳体' }, { value: 'zcoolXiaoWeiLogo', label: '站酷小薇LOGO体' }
] as const
export const DEFAULT_FONT = 'SY_Black'
/** 识别字幕默认字体（Arial Bold） */
export const SUBTITLE_FONT = 'ARIALBD'
/** 字体收藏的 fontFile 校验 */
export const FONT_FILE_RE = /^[A-Za-z0-9_-]{1,128}$/

// ============================================================ 文字动画

export type TextAnimationPreset =
  | 'none' | 'fadeIn' | 'fadeOut'
  | 'slideInLeft' | 'slideInRight' | 'slideInTop' | 'slideInBottom'
  | 'slideOutLeft' | 'slideOutRight' | 'slideOutTop' | 'slideOutBottom'
  | 'zoomIn' | 'zoomOut' | 'circleIn' | 'dissolveIn'
  | 'wipeInRight' | 'wipeInLeft' | 'wipeInBottom' | 'wipeInTop'
  | 'featherWipeInRight' | 'featherWipeInLeft' | 'featherWipeInTop' | 'featherWipeInBottom'
  | 'circleOut' | 'dissolveOut'
  | 'wipeOutRight' | 'wipeOutLeft' | 'wipeOutBottom' | 'wipeOutTop'
  | 'featherWipeOutRight' | 'featherWipeOutLeft' | 'featherWipeOutTop' | 'featherWipeOutBottom'
  | 'gradualIn' | 'gradualOut' | 'popOut' | 'popIn'

/** 界面卡片（只放这几个；旧草稿里的其他 preset 仍合法，渲染端都要支持） */
export const TEXT_ANIM_IN_CARDS = [{ value: 'none', label: '无' }, { value: 'gradualIn', label: '渐显' }, { value: 'popIn', label: '弹入' }] as const
export const TEXT_ANIM_OUT_CARDS = [{ value: 'none', label: '无' }, { value: 'gradualOut', label: '渐隐' }] as const

/** 完整入场 / 出场预设（含中文名） */
export const TEXT_ANIM_IN_PRESETS: ReadonlyArray<{ value: TextAnimationPreset; label: string }> = [
  { value: 'none', label: '无' }, { value: 'fadeIn', label: '淡入' }, { value: 'gradualIn', label: '渐入' }, { value: 'popIn', label: '弹入' },
  { value: 'slideInLeft', label: '向左滑入' }, { value: 'slideInRight', label: '向右滑入' }, { value: 'slideInTop', label: '向上滑入' }, { value: 'slideInBottom', label: '向下滑入' },
  { value: 'zoomIn', label: '放大入' }, { value: 'circleIn', label: '圆形扫开' }, { value: 'dissolveIn', label: '溶解显示' },
  { value: 'wipeInRight', label: '向右擦开' }, { value: 'wipeInLeft', label: '向左擦开' }, { value: 'wipeInBottom', label: '向下擦开' }, { value: 'wipeInTop', label: '向上擦开' },
  { value: 'featherWipeInRight', label: '羽化向右擦开' }, { value: 'featherWipeInLeft', label: '羽化向左擦开' }, { value: 'featherWipeInTop', label: '羽化向上擦开' }, { value: 'featherWipeInBottom', label: '羽化向下擦开' }
]
export const TEXT_ANIM_OUT_PRESETS: ReadonlyArray<{ value: TextAnimationPreset; label: string }> = [
  { value: 'none', label: '无' }, { value: 'fadeOut', label: '淡出' }, { value: 'gradualOut', label: '渐出' },
  { value: 'slideOutLeft', label: '向左滑出' }, { value: 'slideOutRight', label: '向右滑出' }, { value: 'slideOutTop', label: '向上滑出' }, { value: 'slideOutBottom', label: '向下滑出' },
  { value: 'zoomOut', label: '缩小出' }, { value: 'circleOut', label: '圆形扫除' }, { value: 'dissolveOut', label: '溶解消失' },
  { value: 'wipeOutRight', label: '向右擦除' }, { value: 'wipeOutLeft', label: '向左擦除' }, { value: 'wipeOutBottom', label: '向下擦除' }, { value: 'wipeOutTop', label: '向上擦除' },
  { value: 'featherWipeOutRight', label: '羽化向右擦除' }, { value: 'featherWipeOutLeft', label: '羽化向左擦除' }, { value: 'featherWipeOutTop', label: '羽化向上擦除' }, { value: 'featherWipeOutBottom', label: '羽化向下擦除' },
  { value: 'popOut', label: '弹出（不展示）' }
]

// ============================================================ 编辑器数据模型（lightedit-frontend.md §3，单组 textClips）

export type SegmentSourceType = 'episode' | 'placed' | 'project'

/** 视频片段 */
export interface VideoSegment {
  /** 全局唯一（新建 / 分割用 Date.now() 起递增） */
  id: number
  /** 'EP01 正片' / 已投放素材全称 / AI 视频名 */
  label: string
  /** 原片地址：时长校准、人声分离、字幕识别、导出都用它 */
  videoUrl: string
  /** 浏览器预览地址，缺省用 videoUrl */
  previewUrl?: string
  /** 源视频入点 / 出点（秒） */
  startTime: number
  endTime: number
  /** = endTime - startTime */
  duration: number
  /** 源视频完整时长（右拉上限） */
  maxDuration: number
  /** 集号；placed / project 为 0 */
  episodeNum: number
  /** 人声分离后自动 true；音量 0 时也 true */
  muted?: boolean
  /** 百分比，100 = 0dB */
  volume: number
  fadeInSec?: number
  fadeOutSec?: number
  /** 缺省 = 正片 */
  sourceType?: SegmentSourceType
  /** sourceType = placed 时的素材 ID（Material.id） */
  materialId?: number
  /** sourceType = project 时的画布结果节点 ID */
  projectNodeId?: string
  /** 源视频宽高（探测得到，烘焙文字与适配画布用） */
  width?: number
  height?: number
}

export interface TextStrokeStyle { enabled: boolean; color: string; /** 0~100 */ opacity: number; /** px@480 */ width: number }
export interface TextShadowStyle {
  enabled: boolean; color: string; /** 0~100 */ opacity: number
  /** px@480 */ distance: number
  /** 0~360，0 = 右，90 = 下 */ angle: number
  /** px@480 */ blur: number
}
export interface TextBackgroundStyle {
  enabled: boolean; color: string; /** 0~100 */ opacity: number
  /** px@480 */ radius: number
  /** 0~100，相对 region.w */ widthPercent: number
  /** px@480 */ heightPx: number
}
/** 动画时长单位：秒 */
export interface TextAnimation { in: TextAnimationPreset; inDuration: number; out: TextAnimationPreset; outDuration: number }

export interface TextRegion { /** 左上角 x % */ x: number; y: number; /** 宽高 % */ w: number; h: number }
export type TextAlign = 'Left' | 'Center' | 'Right'

/** 文字片段（含识别字幕；新项目只有一组，不再区分 normal / flower） */
export interface TextClip {
  /** 'text-<ts>' / 'subtitle-<ts>-<seq>' / ... */
  id: string
  /** 可含手动换行 */
  content: string
  startPercent: number
  widthPercent: number
  font: string
  /** px@480，8~120 */
  fontSize: number
  /** #RRGGBB */
  fontColor: string
  /** 0~100 */
  fontOpacity: number
  letterSpacing: number
  lineSpacing: number
  align: TextAlign
  bold: boolean
  underline: boolean
  italic: boolean
  stroke: TextStrokeStyle
  shadow: TextShadowStyle
  background: TextBackgroundStyle
  animation: TextAnimation
  /** 系统花字 key，空 = 不用 */
  flowerText?: FlowerTextKey | ''
  /** 套用的个人模板 id，只记来源 */
  templateId?: number
  /** 文字框（画面百分比） */
  region: TextRegion
  /** 文字轨行号，0 起；大的叠在上面 */
  row?: number
  /** 识别字幕标记，text = 识别原文（content ≠ text 表示用户改过） */
  subtitle?: { text: string }
}

/** BGM / 人声片段（人声轨 vocalsClips 用同一结构） */
export interface BgmClip {
  id: string
  name: string
  audioUrl: string
  /** 在成片里什么时候响（%） */
  startPercent: number
  /** 取多长（%，可超过 100 - start，超出部分不导出） */
  widthPercent: number
  /** 素材完整时长（秒） */
  maxDuration: number
  /** 百分比，100 = 0dB */
  volume: number
  /** 人声分离返回的 RMS（每 0.04s 一个点） */
  waveform?: number[]
  fadeInSec?: number
  fadeOutSec?: number
  /** 从素材第几秒开始播（分割后半段 > 0） */
  sourceOffset?: number
  /** 来自 BGM 库时的记录 ID */
  bgmRecordId?: number
}

/** 图片（花字图片）片段 */
export interface ImageClip {
  id: string
  imageUrl: string
  name: string
  startPercent: number
  widthPercent: number
  /** 宽度占画面宽 %，5~100 */
  sizePercent: number
  /** 中心点（画面 %） */
  xPos: number
  yPos: number
  /** 0~100，缺省 100 */
  opacity?: number
}

/** 模糊区域 */
export interface MosaicClip {
  id: string
  startPercent: number
  widthPercent: number
  /** 左上角 + 宽高（画面 %，0~100，宽高 ≥ 5） */
  x: number
  y: number
  width: number
  height: number
  /** 0~20，缺省 5 */
  blurStrength?: number
}

/** 转场：挂在切点右侧片段上 */
export interface TransitionClip { rightSegId: number; type: TransitionType; /** 秒，0.2~3 */ duration: number }

/** AI制作「导出到轻加工」的视频条目 */
export interface ProjectVideoItem {
  /** `project-${节点id}` */
  key: string
  /** 画布结果节点 ID */
  nodeId: string
  videoUrl: string
  cover?: string
  /** 秒 */
  duration?: number
  /** 节点 label 或 'AI 视频 N' */
  name: string
  /** 前贴文案（悬停提示） */
  copyText?: string
  width?: number
  height?: number
}

/** 已投放素材 */
export interface PlacedMaterialItem {
  key: string
  /** Material.id */
  materialId: number
  materialCode: string
  appId: number | null
  /** 素材全称 */
  name: string
  /** 名称按 '_' 分割的最后一段 */
  shortName: string
  channel: string
  /** 近 7 天消耗（美元） */
  spend: number
  /** 名次（前 20 才有，其余 0） */
  rank: number
  /** 可能为空（没有视频的素材不进列表） */
  videoUrl: string
  /** 秒；0 = 未知 */
  duration: number
  coverUrl?: string | null
  width?: number | null
  height?: number | null
}

/** 来源剧正片的一集 */
export interface EpisodeSourceItem { episodeNum: number; videoUrl: string; /** 秒 */ duration?: number; coverUrl?: string | null; width?: number | null; height?: number | null }

/** 编辑器可序列化状态（= ExportTask.editorState；也用于本地草稿）。version 变了要写迁移函数 */
export interface EditorState {
  version: 1
  /** Date.now() */
  savedAt: number
  recreateProjectId: number
  shortPlayCode?: string
  shortPlayName?: string
  outputResolution: OutputResolution
  /** 原片分辨率（只写可信值） */
  videoResolution?: { w: number; h: number }
  videoSegments: VideoSegment[]
  textClips: TextClip[]
  imageClips: ImageClip[]
  mosaicClips: MosaicClip[]
  bgmClips: BgmClip[]
  vocalsClips: BgmClip[]
  transitionClips: TransitionClip[]
  /** 本批导入的 AI 视频（素材面板只列本批） */
  importedVideos?: ProjectVideoItem[]
  importedVideoSeq?: number
  /** 正片集数范围 */
  episodeFrom?: number
  episodeTo?: number
}

export const EDITOR_STATE_VERSION = 1 as const

/** 个人模板样式（FontTemplate.fontStyleJson = JSON.stringify(PersonalTemplateStyle)） */
export interface PersonalTemplateStyle {
  content: string
  font: string
  fontSize: number
  fontColor: string
  fontOpacity: number
  letterSpacing: number
  lineSpacing: number
  align: TextAlign
  bold: boolean
  underline: boolean
  italic: boolean
  stroke: TextStrokeStyle
  shadow: TextShadowStyle
  background: TextBackgroundStyle
  animation: TextAnimation
  /** 系统花字 key，空串 = 不用 */
  flowerText: string
}

// ============================================================ 导出提交请求（对齐原 HighlightExportSubmitReq，lightedit-frontend.md §4.1）

/** 视频片段（顺序即成片顺序） */
export interface RecreateExportSegmentRange {
  /** 正片集号；project / placed 为 0 */
  episodeNum: number
  /** 源视频内（秒，2 位小数） */
  startTime: number
  endTime: number
  /** 线性增益（百分比 / 100，4 位小数，0~10） */
  volume?: number
  /** 原声淡入淡出（秒，1 位小数），0 不传 */
  fadeInDuration?: number
  fadeOutDuration?: number
  /** 挂在切点左侧片段上：本段与下一段之间的转场；最后一段不传 */
  transitionType?: TransitionType
  transitionDuration?: number
  /** 正片不传（或传 'episode'）；project = AI 视频，placed = 已投放素材 */
  sourceType?: SegmentSourceType
  /** 片段地址：全部片段都带（正片也带来源剧地址），/media/... 或 http(s) */
  videoUrl: string
  /** placed 时的 Material.id */
  materialId?: number
}

/** 原生文字（保留字段兼容退回重做；新前端不用，所有文字都烘焙成 PNG 走 pictures） */
export interface ExportTitleConfig {
  text: string
  fontFile?: string
  /** 画布高百分比，如 '7.50%' */
  fontSize?: string
  fontColor?: string
  borderWidth?: string
  borderColor?: string
  fontAlign?: TextAlign
  fontAlignMargin?: string
  marginBottom?: string
  startTime?: number
  endTime?: number
  fontBold?: boolean
  fontUnderline?: boolean
  fontItalic?: boolean
  flowerText?: string
  animIn?: TextAnimationPreset
  animInDuration?: number
  animOut?: TextAnimationPreset
  animOutDuration?: number
}

/** 图片贴片（含烘焙后的文字 PNG） */
export interface ExportPictureConfig {
  url: string
  /** 元素中心点（画布 %），带 % 的字符串，如 '50.00%' */
  xPos: string
  yPos: string
  /** 宽（画布宽 %）；高不传时按图片宽高比 */
  width: string
  height?: string
  /** 成片时间轴（秒） */
  startTime: number
  endTime: number
  /** 0~1，< 1 才传 */
  opacity?: number
  /** 文字 PNG 带动画（图片轨通常不带） */
  animIn?: TextAnimationPreset
  animInDuration?: number
  animOut?: TextAnimationPreset
  animOutDuration?: number
  /** 来源：image = 图片轨，text = 烘焙文字（对应 TextClip.id 在 sourceClipId） */
  source?: 'image' | 'text'
  sourceClipId?: string
  /** 层级（大的在上）；文字 = 100 + row，图片 = 0~99 */
  zIndex?: number
}

/** 音频轨（BGM + 人声） */
export interface ExportBgmConfig {
  audioUrl: string
  /** 线性增益（0~10） */
  volume?: number
  /** 成片时间轴起点（秒） */
  startTime: number
  /** 时长（秒，已截掉超出成片的部分） */
  duration: number
  /** 恒 false */
  loop?: boolean
  /** 素材内偏移（秒），> 0 才传 */
  audioStartTime?: number
  fadeInDuration?: number
  fadeOutDuration?: number
  /** bgm / vocals */
  track?: 'bgm' | 'vocals'
}

/** 模糊（x/y/width/height 为 0~100 的百分数值，不带 %；新项目不再把 ≤1 当比例） */
export interface ExportMosaicConfig {
  coordinateOrigin?: 'TopLeft'
  x: number
  y: number
  width: number
  height: number
  startTime: number
  endTime: number
  blurStrength?: number
}

/** POST /api/recreate/export/create 请求体 */
export interface RecreateExportSubmitReq {
  /** 本人项目，项目必须关联剧目 */
  recreateProjectId: number
  /** 防重复提交（前端每次点击提交生成 uuid；网络失败重试用同一个），同一用户唯一 */
  clientRequestId: string
  /** 退回重做后第一次提交带原任务 ID（原版 jobId），之后不带 */
  returnedTaskId?: number
  dramaId?: string
  /** 输出分辨率，始终传 */
  resolution: { width: number; height: number }
  segmentRanges: RecreateExportSegmentRange[]
  /** 所有文字烘焙成 PNG + 图片轨 */
  pictures?: ExportPictureConfig[]
  /** 保留，新前端不用 */
  titles?: ExportTitleConfig[]
  bgmList?: ExportBgmConfig[]
  mosaics?: ExportMosaicConfig[]
  /** 完整时间线（含视频轨与人声轨），退回重做时原样返回 */
  editorState: EditorState
  /** 前端样式快照（兼容字段，后端不解析） */
  fontStyleJson?: string
  /** 记录用，固定 'ffmpeg' */
  composeEngine?: 'ffmpeg'
  /** 二期可选：kbps，默认 4000（1080）/ 2500（720） */
  bitrate?: number
  /** 默认 30 */
  fps?: number
}

/** create 响应 */
export interface RecreateExportCreateResp { id: number; taskNo: string; status: ExportStatus }

// ============================================================ 导出任务与确认入库

export const EXPORT_STATUS = { PENDING: 0, EXPORTING: 1, SUCCESS: 2, FAILED: 3, CONFIRMED: 4, RETURNED: 5 } as const
export type ExportStatus = typeof EXPORT_STATUS[keyof typeof EXPORT_STATUS]
export const EXPORT_STATUS_TEXT: Record<ExportStatus, string> = { 0: '待导出', 1: '导出中', 2: '待确认', 3: '导出失败', 4: '已入库', 5: '已退回' }
/** 列表页签 → 查询的状态集合（「处理中」= 0/1/3/5） */
export const EXPORT_TABS = [
  { key: 'all', label: '全部', statuses: [] as ExportStatus[] },
  { key: 'processing', label: '处理中', statuses: [0, 1, 3, 5] as ExportStatus[] },
  { key: 'pending', label: '待确认', statuses: [2] as ExportStatus[] },
  { key: 'confirmed', label: '已入库', statuses: [4] as ExportStatus[] }
] as const

/** 渲染阶段（ExportTask.renderStage） */
export type RenderStage = 'queued' | 'probe' | 'segments' | 'compose' | 'finalize' | 'done' | 'failed'
export const RENDER_STAGE_TEXT: Record<RenderStage, string> = { queued: '排队中', probe: '检查素材', segments: '处理片段', compose: '合成中', finalize: '生成封面', done: '已完成', failed: '失败' }

/** POST /api/recreate/export/page 请求 */
export interface ExportPageReq {
  pageNum: number
  pageSize: number
  /** 单个状态（兼容原版） */
  exportStatus?: ExportStatus
  /** 多个状态（页签「处理中」用） */
  exportStatuses?: ExportStatus[]
  shortPlayName?: string
  shortPlayCode?: string
  /** 创建人昵称（模糊） */
  createBy?: string
  /** yyyy-MM-dd（含当天，按 Asia/Shanghai） */
  startDate?: string
  endDate?: string
  recreateProjectId?: number
}

export interface PageResp<T> { rows: T[]; total: number }

/** 列表行 */
export interface ExportTaskRow {
  id: number
  taskNo: string
  /** 任务标题：taskTitle 或「剧ID 剧名 语言」 */
  taskTitle: string
  shortPlayCode: string
  shortPlayName: string | null
  segmentCount: number
  exportStatus: ExportStatus
  exportStatusText: string
  progress: number
  renderStage: RenderStage | null
  createBy: string | null
  createById: number
  /** ISO 字符串 */
  createTime: string
  materialName: string | null
  materialId: number | null
  materialIds: number[]
  productLines: string[]
  languageCode: string | null
  languageName: string | null
  materialTag: string | null
  recreateProjectId: number | null
  /** 成片地址（待确认 / 已入库才有） */
  videoUrl: string | null
  coverUrl: string | null
  errorMessage: string | null
}

/** GET /api/recreate/export/detail/[id] 响应 */
export interface ExportTaskDetail extends ExportTaskRow {
  resultVideoUrl: string | null
  resultCoverUrl: string | null
  resultMeta: { width?: number; height?: number; durationMs?: number; sizeBytes?: number; md5?: string; fps?: number } | null
  /** 未入库时 = 默认素材名（§5.1 规则，二创结尾 _ec-序号-ztec）；已入库 = 入库名 */
  defaultMaterialName: string
  /** 能否退回重做（本人项目里的任务） */
  canReturn: boolean
  /** 能否撤回入库（本人入库） */
  canCancelConfirm: boolean
  request: RecreateExportSubmitReq
}

export const MATERIAL_TAGS = [{ value: 'aiyp', label: 'AI原片' }, { value: 'aiqt', label: 'AI前贴' }] as const
export type MaterialTag = typeof MATERIAL_TAGS[number]['value']

/** POST /api/recreate/export/confirm 请求：actionType 1 = 确认入库，2 = 退回重做 */
export type ExportConfirmReq =
  | { exportTaskId: number; actionType: 1; materialName: string; productLines: string[]; materialTag: MaterialTag; languageCode?: string }
  | { exportTaskId: number; actionType: 2 }

/** 确认入库响应 */
export interface ExportConfirmResp { exportTaskId: number; exportStatus: 4; materialIds: number[]; materialName: string }
/** 退回重做响应：提交时的完整请求（含 editorState），前端据此还原编辑器 */
export interface ExportReturnResp { exportTaskId: number; exportStatus: 5; request: RecreateExportSubmitReq; recreateProjectId: number | null; shortPlayName: string | null }

/** POST /api/recreate/export/cancel-confirm/[id] 响应 */
export interface ExportCancelConfirmResp { exportTaskId: number; exportStatus: 2 }

/** POST /api/recreate/export/batch-download-urls 请求 { ids: number[] }，只返回状态 2 的成片 */
export interface BatchDownloadUrlsResp { urls: Array<{ id: number; url: string; name: string }> }

/** 确认入库校验文案（与原版一致） */
export const CONFIRM_MESSAGES = {
  nameRequired: '确认入库时素材名称不能为空',
  nameNeedZtec: '二创素材名称必须包含 ztec 标记，请修改后重试',
  tagRequired: '请选择细分标签',
  productLineRequired: '确认入库时产品线不能为空',
  nameExists: (name: string) => `素材名称已存在：${name}，请修改后重试`,
  wrongStatus: '仅导出成功状态的任务可以确认入库/退回',
  noResult: '无导出结果视频URL，无法入库',
  cancelWrongStatus: '仅已入库状态的任务可以取消入库',
  cancelNotOwner: '只能取消本人入库的素材',
  notFound: '导出任务不存在'
} as const

/** 导出创建校验文案 */
export const EXPORT_MESSAGES = {
  projectRequired: '缺少二创项目信息，无法提交导出',
  projectNotOwned: '项目不存在或不是本人创建',
  projectNoDrama: '项目未关联短剧，无法导出',
  emptySegments: '导出片段不能为空',
  segmentTime: (n: number) => `第${n}个片段起止时间不合法`,
  segmentUrl: (n: number) => `第${n}个片段缺少有效的视频地址`,
  segmentSource: (n: number, s: string) => `第${n}个片段来源不支持: ${s}`,
  segmentOverflow: (n: number) => `第${n}个片段时间超出视频时长`
} as const

// ============================================================ 产品线 / 语言 / 素材名

/** appId ↔ code（lightedit-frontend.md §5.4）；确认入库弹窗不显示 dramarush */
export const PRODUCT_LINES = [
  { appId: 1, code: 'shortmax', name: 'ShortMax', confirmSelectable: true, nameToken: null },
  { appId: 3, code: 'dramarush', name: 'DramaRush', confirmSelectable: false, nameToken: null },
  { appId: 4, code: 'dramadrop', name: 'H5', confirmSelectable: true, nameToken: null },
  { appId: 7, code: 'vibeshort', name: 'VibeShort', confirmSelectable: true, nameToken: 'vbsf' },
  { appId: 16, code: 'storyreel', name: 'StoryReel', confirmSelectable: true, nameToken: 'srsf' },
  { appId: 17, code: 'blinkdrama', name: 'BlinkDrama', confirmSelectable: true, nameToken: 'bdsf' },
  { appId: 18, code: 'dramaticreel', name: 'DramaticReel', confirmSelectable: true, nameToken: null },
  { appId: 34, code: 'dramacove', name: 'DramaCove', confirmSelectable: true, nameToken: null },
  { appId: 42, code: 'dramabloom', name: 'DramaBloom', confirmSelectable: true, nameToken: null },
  { appId: 43, code: 'shortelle', name: 'Shortelle', confirmSelectable: true, nameToken: null },
  { appId: 44, code: 'dramaciel', name: 'DramaCiel', confirmSelectable: true, nameToken: null }
] as const
export const DEFAULT_PRODUCT_LINES = ['shortmax']
/** 入库时 dramacove 映射为 dramadrop（已有 dramadrop 时丢弃） */
export const PRODUCT_LINE_ALIAS: Record<string, string> = { dramacove: 'dramadrop' }

export interface ProductLineItem { appId: number; code: string; name: string; confirmSelectable: boolean; nameToken: string | null }
export interface LanguageItem { languageCode: string; languageName: string; nameEn?: string | null }

/**
 * 默认素材名：{shortPlayCode}_{languageCode}_FB_{designer}_{MMdd}_srsf-own_ec-{seq}-ztec
 * seq = count(materialName LIKE '{code}_{lang}_FB_{designer}_{MMdd}%') + 1（取消入库保留名称，所以序号会跳号）
 * 选细分标签后结尾变成 _ec-{seq}-{tag}-ztec
 */
export const MATERIAL_NAME_TAIL_RE = /_(ec|yp|hj|tp)-(\d+)(-[a-z]+)?-(auto|ztec)$/i
export function applyMaterialTag(name: string, tag: MaterialTag | null): string {
  return name.replace(MATERIAL_NAME_TAIL_RE, (_m, _k, seq) => `_ec-${seq}${tag ? `-${tag}` : ''}-ztec`)
}

// ============================================================ BGM

/** POST /api/bgm/list（个人）与 /api/bgm/global/list（全部）请求 */
export interface BgmListReq {
  pageNum: number
  pageSize: number
  name?: string
  /** 名称模糊或 = BGM ID */
  keyword?: string
  bgmFileId?: number
  category?: string
  durationRange?: '0-15' | '15-30' | '30-60' | '60-180' | '180-300' | '300+'
  uploadTimeStart?: string
  uploadTimeEnd?: string
  sortField?: 'duration' | 'usageCount' | 'createTime'
  sortOrder?: 'asc' | 'desc'
  /** 全局列表：按上传人过滤（「我上传的」传当前用户 ID） */
  uploaderUserId?: number
  userName?: string
  /** 只看系统 BGM */
  systemOnly?: boolean
}

/** BGM 列表行（收藏置顶） */
export interface BgmItem {
  /** BgmPersonalRecord.id（收藏、重命名、删除用它） */
  id: number
  bgmFileId: number
  name: string
  url: string
  /** 秒（2 位小数） */
  duration: number
  category: string | null
  format: string
  fileSize: number | null
  isSystem: boolean
  favorited: boolean
  uploaderUserId: number
  uploaderName: string | null
  usageCount: number
  createTime: string
}

/** POST /api/bgm/upload（multipart：file + name + category?）响应 */
export interface BgmUploadResp { id: number; bgmFileId: number; name: string; url: string; duration: number; category: string | null; fileHash: string; fileSize: number; format: string }
export const BGM_UPLOAD_EXTS = ['mp3', 'wav', 'aac', 'm4a'] as const
export const BGM_MESSAGES = {
  nameRequired: '请填写 BGM 名称',
  nameTooLong: 'BGM 名称不能超过 100 个字符',
  badFormat: '仅支持 mp3、wav、aac、m4a 格式',
  duplicate: (name: string, id: number) => `检测到该 BGM 与《${name}》重复，BGM ID：${id}，可直接使用`,
  forbidden: '无权操作该记录'
} as const

// ============================================================ 字体模板 / 字体收藏

export interface FontTemplatePageReq { pageNum: number; pageSize: number; templateName?: string }
export interface FontTemplateItem { id: number; templateName: string; fontStyleJson: string; createTime: string; isSystem: boolean; canDelete: boolean }
export interface FontTemplateSaveReq { id?: number; templateName: string; fontStyleJson: string }
export interface FontFavoriteItem { fontFile: string; createTime: string }
export const FONT_TEMPLATE_MESSAGES = {
  nameRequired: '请输入模板名称',
  sameName: '已存在同名模板，请修改模板名称',
  sameStyle: '已存在相同样式的模板，请勿重复保存',
  forbiddenView: '无权查看他人的模板',
  systemReadonly: '系统模板不可删除'
} as const

// ============================================================ 字幕识别

export const SUBTITLE_LIMITS = {
  maxItems: 20,
  /** 单次总时长上限（毫秒） */
  maxTotalMs: 5 * 60_000,
  /** 单片段超过它前端切段（毫秒） */
  maxItemMs: 5 * 60_000,
  pollIntervalMs: 2000,
  pollTimeoutMs: 3 * 60_000,
  maxPollFailures: 3,
  /** 结果缓存 24 小时 */
  cacheTtlSec: 24 * 3600
} as const

export interface SubtitleSubmitItem { key: string; videoUrl: string; startMs: number; endMs: number }
/** POST /api/subtitle/task/submit */
export interface SubtitleSubmitReq { shortPlayCode?: string; language?: string; bizType?: 'recreate'; bizId?: string; items: SubtitleSubmitItem[] }
export type SubtitleItemStatus = 'processing' | 'success' | 'empty' | 'failed'
/** 句子时间相对片段起点（startMs） */
export interface SubtitleSentence { startMs: number; endMs: number; text: string }
export interface SubtitleItemResult { key: string; status: SubtitleItemStatus; sentences: SubtitleSentence[]; errorMessage: string | null }
/** submit 与 GET /api/subtitle/task/get?taskNo= 的响应 */
export interface SubtitleTaskResp { taskNo: string; status: 'processing' | 'done'; items: SubtitleItemResult[] }
export const SUBTITLE_MESSAGES = {
  totalTooLong: '单次识别总时长不能超过 5 分钟，请分段识别',
  taskNotFound: '字幕识别任务不存在',
  timeout: '识别超时，请稍后重试',
  queryFailed: '查询识别结果失败，请稍后重试'
} as const

// ============================================================ 人声分离

/** POST /api/separation/task/create */
export interface SeparationCreateReq { inputUrl: string; fileType: 'video' | 'audio'; /** 秒 */ startTime?: number; endTime?: number }
export type SeparationStatus = 'pending' | 'processing' | 'completed' | 'failed'
/** create 与 GET /api/separation/task/get?taskId= 的响应 */
export interface SeparationTaskResp {
  taskId: string
  inputUrl: string
  fileType: string
  status: SeparationStatus
  vocalsUrl: string | null
  bgmUrl: string | null
  /** RMS 数组（每 0.04s 一个点） */
  vocalsWaveform: number[] | null
  bgmWaveform: number[] | null
  error: string | null
  createTime: string
  updateTime: string
}
export const SEPARATION_LIMITS = { pollIntervalMs: 3000, pollTimeoutMs: 5 * 60_000, waveformIntervalSec: 0.04, maxConcurrentPerEditor: 1 } as const

// ============================================================ 来源素材接口

/** GET /api/recreate/light-edit/source-episodes?projectId= 或 ?shortPlayCode= */
export interface SourceEpisodesResp {
  shortPlayCode: string
  shortPlayName: string
  totalEpisodes: number
  /** 付费卡点集，未知为 null */
  hookEpisode: number | null
  episodes: EpisodeSourceItem[]
}

/** GET /api/recreate/light-edit/placed-materials?projectId= 或 ?shortPlayCode= */
export interface PlacedMaterialsResp { shortPlayCode: string; startDate: string; endDate: string; items: PlacedMaterialItem[] }

/** GET /api/recreate/light-edit/project-videos?projectId=：画布上已完成的视频结果（按画布顺序，同地址去重） */
export interface ProjectVideosResp { projectId: number; items: ProjectVideoItem[] }

// ============================================================ 小工具（纯函数，前后端都可用）

/** 音量百分比 → 线性增益（4 位小数） */
export function volumePercentToGain(p: number): number {
  return Math.round(Math.max(0, Math.min(1000, p)) / 100 * 10000) / 10000
}

/** 音量百分比 → dB（≤ -60 视为 -∞，上限 +20，1 位小数） */
export function dbFromPercent(p: number): number {
  if (p <= 0) return Number.NEGATIVE_INFINITY
  const db = 20 * Math.log10(p / 100)
  if (db <= -60) return Number.NEGATIVE_INFINITY
  return Math.round(Math.min(20, db) * 10) / 10
}

/** dB → 音量百分比 */
export function percentFromDb(db: number): number {
  return Number.isFinite(db) ? 100 * 10 ** (db / 20) : 0
}

/** 片段总时长（秒） */
export function totalDuration(segments: Pick<VideoSegment, 'duration'>[]): number {
  return segments.reduce((a, s) => a + s.duration, 0)
}

/** 百分比区间 → 成片秒 */
export function percentSpanToSeconds(startPercent: number, widthPercent: number, total: number) {
  const start = startPercent / 100 * total
  return { start, end: Math.min(total, start + widthPercent / 100 * total) }
}

/** 切点转场时长上限 */
export function transitionMaxDuration(left: Pick<VideoSegment, 'duration'>, right: Pick<VideoSegment, 'duration'>): number {
  return Math.floor(Math.min(LIGHTEDIT_LIMITS.transition.max, left.duration, right.duration) * 100) / 100
}
