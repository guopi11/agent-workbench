/**
 * 火山 DirectEdit 原生转场：语义值与面板元数据（火山页专用）
 *
 * 本文件不从 ../light-edit 导入任何内容，近似预览着色器全部在
 * ./volc-transition-renderer 里独立维护，改动不会影响腾讯页。
 */

/**
 * 火山 DirectEdit 原生转场语义值。
 *
 * 这里只列当前「非交叠时间线」可安全使用的 11 项。官方文档共 23 项，其中 12 项明确标注
 * “不可用于非交叠转场”；本编辑器当前是 A.end === B.start 的非交叠布局，把不可用项放出来
 * 会造成「预览有效果、成片没效果」，比看不到效果更糟。
 * 曾扩充的闪黑 / 闪白不在火山 SDK 转场资源表内（成片不生效），已移除；新增转场前先核对官方资源表。
 *
 * ⚠️ 这些值是火山语义 key，不是腾讯 MPS 的 ImageFadeInFadeOut/Dreamy/FilmBurn/
 * InvertedPageCurl，也不是火山数字 ID。数字 ID 由后端 VolcEditResources 按 region 映射，
 * 前端不硬编码厂商资源编号。
 */
export type VolcTransitionType =
  | 'alternateExit'
  | 'rotateZoom'
  | 'spreadOpen'
  | 'hexagon'
  | 'glitchTransition'
  | 'flyingEye'
  | 'dreamZoom'
  | 'cubeTransition'
  | 'lensTransition'
  | 'sunsetTransition'
  | 'circleAlternate';

export interface VolcTransitionMeta {
  type: VolcTransitionType;
  /** 火山官方效果名 */
  label: string;
  /**
   * WebGL 不可用时的 CSS 缩略图 class 后缀。
   *
   * 只是粗略示意，复用已有的 5 套 CSS 动画（fade/dreamy/burn/hex/curl），
   * 所以这里会出现重复值——正常路径下卡片用的是着色器渲染的 11 张不同缩略图，
   * 只有 WebGL 完全不可用时才会退到这些 CSS。
   */
  thumb: string;
}

/**
 * 火山原生转场列表（仅非交叠可用项，顺序即面板展示顺序）。
 *
 * 不再有 previewType 字段：每个转场在 volc-transition-renderer 里都有独立的近似着色器，
 * 渲染时直接按 type 取，不需要中间映射。
 */
export const VOLC_TRANSITION_LIST: VolcTransitionMeta[] = [
  { type: 'alternateExit', label: '交替出场', thumb: 'curl' },
  { type: 'rotateZoom', label: '旋转放大', thumb: 'dreamy' },
  { type: 'spreadOpen', label: '泛开', thumb: 'fade' },
  { type: 'hexagon', label: '六角形', thumb: 'hex' },
  { type: 'glitchTransition', label: '故障转换', thumb: 'burn' },
  { type: 'flyingEye', label: '飞眼', thumb: 'dreamy' },
  { type: 'dreamZoom', label: '梦幻放大', thumb: 'dreamy' },
  { type: 'cubeTransition', label: '立方转换', thumb: 'curl' },
  { type: 'lensTransition', label: '透镜变换', thumb: 'fade' },
  { type: 'sunsetTransition', label: '晚霞转场', thumb: 'burn' },
  { type: 'circleAlternate', label: '圆形交替', thumb: 'fade' }
];

export const VOLC_TRANSITION_LABEL_MAP: Record<VolcTransitionType, string> = VOLC_TRANSITION_LIST.reduce(
  (acc, item) => {
    acc[item.type] = item.label;
    return acc;
  },
  {} as Record<VolcTransitionType, string>
);

/** 退回重做/草稿恢复时只接受当前支持的火山语义 key，自动丢弃历史腾讯枚举。 */
export function isVolcTransitionType(value: unknown): value is VolcTransitionType {
  return typeof value === 'string' && Object.hasOwn(VOLC_TRANSITION_LABEL_MAP, value);
}
