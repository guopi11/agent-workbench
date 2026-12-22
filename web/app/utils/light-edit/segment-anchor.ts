/**
 * 覆盖层（文字、字幕、贴片、模糊、人声）跟随视频片段重定位的纯逻辑。
 *
 * 编辑器里覆盖层按「占成片总时长的百分比」存时间。视频轨一变（插入、删除、裁剪、挪动片段）总时长就变，
 * 原实现直接沿用百分比，所有内容按新总时长等比拉伸：加一段视频后字幕整体往后挪、删掉又缩回来，
 * 字幕和台词对不上（验收问题：字幕位置随视频轴结尾移动、字幕提前出现）。
 *
 * 这里把覆盖层的起点、终点各自锚到它所在的视频片段上，记下「片段 id + 源视频内的时间」，
 * 视频轨变化后按片段的新位置、新入点换算回时间线时间：
 * - 片段前面插入 / 删除了别的视频 → 跟着片段平移；
 * - 片段被挪到别处 → 跟着片段走；
 * - 片段左侧被裁掉一截 → 按源视频时间对齐，字幕仍对着原来那句台词；
 * - 片段分割 / 撤销分割 → 位置不变（片段 id 变了时按同一视频、源时间落在范围内的片段找回）。
 * 锚定的片段被删掉、也找不到同一段源视频时，由调用方决定删除（识别字幕）还是保持原时间（手动内容）。
 */

/** 视频轨上一个片段的位置 */
export interface SegmentLayoutItem {
  id: number;
  /** 在时间线上的起点（秒） */
  offset: number;
  /** 时长（秒） */
  duration: number;
  /** 源视频入点（秒） */
  startTime: number;
  videoUrl: string;
}

/** 时间容差（秒），吸收浮点误差 */
const ANCHOR_EPS = 0.001;
/** 判定「铺到结尾」的容差（秒），与换组合（COMBO_END_EPS）一致 */
const REACH_END_EPS = 0.05;
/** 重定位后内容最短保留时长（秒） */
const MIN_SPAN_SEC = 0.1;

/** 按视频轨顺序算出每个片段的起点 */
export function buildSegmentLayout(
  segments: { id: number; startTime: number; duration: number; videoUrl: string }[]
): SegmentLayoutItem[] {
  let offset = 0;
  return segments.map(seg => {
    const item = { id: seg.id, offset, duration: seg.duration, startTime: seg.startTime, videoUrl: seg.videoUrl };
    offset += seg.duration;
    return item;
  });
}

export function getLayoutTotal(layout: SegmentLayoutItem[]) {
  return layout.reduce((sum, item) => sum + item.duration, 0);
}

interface SegmentAnchor {
  id: number;
  videoUrl: string;
  /** 源视频内的时间（秒） */
  sourceTime: number;
}

/**
 * 时间线上的时间点 → 锚点。
 * @param asEnd 终点：恰好落在两个片段接缝上时归前一个片段（起点归后一个），这样片段内的内容起止都锚在同一段上
 */
function locate(layout: SegmentLayoutItem[], time: number, asEnd: boolean): SegmentAnchor | null {
  if (layout.length === 0) return null;
  let item = layout.find(seg =>
    asEnd
      ? time > seg.offset + ANCHOR_EPS && time <= seg.offset + seg.duration + ANCHOR_EPS
      : time >= seg.offset - ANCHOR_EPS && time < seg.offset + seg.duration - ANCHOR_EPS
  );
  // 早于开头 / 晚于结尾（含接缝容差没命中的边界）：锚到首段 / 末段
  if (!item) item = time <= layout[0]!.offset + ANCHOR_EPS ? layout[0]! : layout[layout.length - 1]!;
  return { id: item.id, videoUrl: item.videoUrl, sourceTime: item.startTime + (time - item.offset) };
}

/** 锚点 → 新视频轨上的时间；片段不在了、也找不到同一段源视频时返回 null */
function resolve(layout: SegmentLayoutItem[], anchor: SegmentAnchor): number | null {
  const toTime = (item: SegmentLayoutItem) => item.offset + (anchor.sourceTime - item.startTime);
  const same = layout.find(item => item.id === anchor.id);
  if (same) return toTime(same);
  // 分割、撤销分割会换片段 id：同一视频里源时间落在范围内的片段就是它
  const sameSource = layout.find(
    item =>
      item.videoUrl === anchor.videoUrl &&
      anchor.sourceTime >= item.startTime - ANCHOR_EPS &&
      anchor.sourceTime <= item.startTime + item.duration + ANCHOR_EPS
  );
  return sameSource ? toTime(sameSource) : null;
}

export interface RemapSpanOptions {
  /** 锚定的片段都不在了时删除（识别字幕跟着它的视频走）；否则保持原时间 */
  dropIfLost: boolean;
  /** 原来铺到成片结尾的，延长 / 缩短到新结尾（标题、贴片等整段覆盖的内容） */
  extendToEnd: boolean;
}

/**
 * 按视频轨变化重定位一段内容（秒）。返回 null 表示删除。
 * @param prev 变化前的视频轨
 * @param next 变化后的视频轨
 */
export function remapSpanBySegments(
  span: { start: number; end: number },
  prev: SegmentLayoutItem[],
  next: SegmentLayoutItem[],
  options: RemapSpanOptions
): { start: number; end: number } | null {
  const prevTotal = getLayoutTotal(prev);
  const nextTotal = getLayoutTotal(next);
  const duration = Math.max(0, span.end - span.start);
  const startAnchor = locate(prev, span.start, false);
  const endAnchor = locate(prev, span.end, true);
  let start = startAnchor ? resolve(next, startAnchor) : null;
  let end = endAnchor ? resolve(next, endAnchor) : null;

  if (start === null && end === null) {
    if (options.dropIfLost) return null;
    start = span.start;
    end = span.end;
  } else if (start === null) {
    start = (end as number) - duration;
  } else if (end === null) {
    end = start + duration;
  }
  let s = start as number;
  let e = end as number;
  // 跨多个片段的内容，片段顺序被调换后终点可能跑到起点前面：保留起点和原时长
  if (e < s + ANCHOR_EPS) e = s + duration;
  if (options.extendToEnd && span.end >= prevTotal - REACH_END_EPS) {
    e = nextTotal;
    // 原来铺满全片（如整片标题、角标）：在片头插入视频后仍从 0 开始铺满
    if (span.start <= REACH_END_EPS) s = 0;
  }

  s = Math.max(0, s);
  e = Math.min(e, nextTotal);
  if (e - s >= MIN_SPAN_SEC) return { start: s, end: e };
  if (options.dropIfLost) return null;
  // 手动内容被挤到结尾之外：贴着新结尾保留原时长，不删
  const keep = Math.min(Math.max(duration, MIN_SPAN_SEC), nextTotal);
  return { start: Math.max(0, nextTotal - keep), end: nextTotal };
}

/**
 * BGM 按绝对时间保留（整首配乐不跟某段视频走）：起止秒数不变；
 * 原来铺到结尾、成片变长时延长到新结尾（不超过曲尾 maxEnd）。超出结尾的部分看不见也不导出，不删。
 */
export function remapAudioSpanByDuration(
  span: { start: number; end: number },
  prevTotal: number,
  nextTotal: number,
  maxEnd = Number.POSITIVE_INFINITY
): { start: number; end: number } {
  if (nextTotal > prevTotal && span.end >= prevTotal - REACH_END_EPS) {
    return { start: span.start, end: Math.max(span.end, Math.min(nextTotal, maxEnd)) };
  }
  return { ...span };
}
