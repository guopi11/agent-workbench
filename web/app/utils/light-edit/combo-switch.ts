/**
 * 轻加工 V4 · 换组合素材（COM-02）：保留内容按新成片时长调整的纯逻辑。
 *
 * 编辑器里文字、BGM、贴片、打码都按「占总时长的百分比」存时间，视频轨一换总时长就变，
 * 直接沿用百分比会让所有内容被等比拉伸。所以先换算成秒，按下面的规则调整，再按新总时长换回百分比：
 * - 新组合更短：超出新结尾的部分截掉；完全位于新结尾之后的删除；
 * - 新组合更长：原来铺到成片结尾的内容延长到新结尾（BGM 最长到曲目结束），其余不动。
 */

/** 判定「铺到结尾 / 落在结尾之后」的容差（秒），与原型一致；精度口径见 Q-10 */
export const COMBO_END_EPS = 0.05;

/** 以秒表示的时间段 */
export interface SecondsSpan {
  start: number;
  end: number;
}

/**
 * 按新成片时长调整一段内容。
 * @param span 原时间段（秒）
 * @param options.before 换组合前的成片时长（秒）
 * @param options.after 换组合后的成片时长（秒）
 * @param options.maxEnd 允许延长到的最晚时间（秒），BGM 传「起点 + 曲目剩余可用时长」
 * @returns 调整后的时间段；内容完全落在新结尾之后时返回 null（删除）
 */
export function fitSpanToNewDuration(
  span: SecondsSpan,
  options: { before: number; after: number; maxEnd?: number }
): SecondsSpan | null {
  const { before, after, maxEnd = Number.POSITIVE_INFINITY } = options;
  if (span.start >= after - COMBO_END_EPS) return null;
  let { end } = span;
  if (end > after) {
    end = after;
  } else if (after > before && end >= before - COMBO_END_EPS) {
    // 原来铺到结尾：延长到新结尾，但不超过可用上限（BGM 曲尾）；已经超过上限的保持原样
    end = Math.max(end, Math.min(after, maxEnd));
  }
  return { start: span.start, end };
}

/** 百分比时间段 → 秒 */
export function percentSpanToSeconds(startPercent: number, widthPercent: number, total: number): SecondsSpan {
  return { start: (startPercent / 100) * total, end: ((startPercent + widthPercent) / 100) * total };
}

/** 秒 → 百分比时间段 */
export function secondsSpanToPercent(span: SecondsSpan, total: number): { startPercent: number; widthPercent: number } {
  if (total <= 0) return { startPercent: 0, widthPercent: 0 };
  return {
    startPercent: (span.start / total) * 100,
    widthPercent: (Math.max(0, span.end - span.start) / total) * 100
  };
}
