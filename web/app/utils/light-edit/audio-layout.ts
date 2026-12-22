/**
 * BGM / 人声轨排布（原版 index.vue 4425-4646，改成纯函数）。
 *
 * 约定：同一轨道上的片段不允许重叠；任何操作都不会自动改变其他片段的时长，
 * 只会把片段整体挪到就近的空位，放不下就拒绝并提示。
 * 时间单位：占成片总时长的百分比（0~100）。
 */

export interface AudioSpanLike { id?: string; startPercent: number; widthPercent: number }

/** 片段最小可见宽度（占时间线百分比） */
export const AUDIO_MIN_WIDTH = 2
/** 浮点比较容差 */
export const AUDIO_EPS = 0.001

/** 音频片段实际生效的时长占比：超过时间线末尾的部分不会被导出 */
export function getAudioClipVisibleWidth(clip: { startPercent: number; widthPercent: number }) {
  return Math.max(0, Math.min(clip.widthPercent, 100 - clip.startPercent))
}

/** 片段在时间线内占用的区间（越界部分按时间线末尾截断） */
export function getAudioClipSpan(clip: { startPercent: number; widthPercent: number }): [number, number] {
  const start = Math.max(0, clip.startPercent)
  return [start, Math.min(clip.startPercent + clip.widthPercent, 100)]
}

/** 起点上限：片段末尾不可超过时间线末尾（100%） */
export function getAudioMaxStart(widthPercent: number) {
  return Math.max(0, 100 - widthPercent)
}

/**
 * 删除 BGM 后让右侧片段整块补位：只平移、不改时长，片段之间原有的间隙保持不变。
 * 人声轨与画面严格对齐，不走这里。
 */
export function rippleAfterRemoval<T extends AudioSpanLike>(list: T[], removedStart: number, removedWidth: number): T[] {
  if (removedWidth < AUDIO_EPS) return list
  return list.map(item => (item.startPercent < removedStart - AUDIO_EPS ? item : { ...item, startPercent: Math.max(0, item.startPercent - removedWidth) }))
}

/** 批量删除后补位：从右往左逐条补，左边那条补位时会把右边已补过的片段一起带着平移 */
export function rippleAfterRemovals<T extends AudioSpanLike>(list: T[], removed: AudioSpanLike[]): T[] {
  let next = list
  ;[...removed].sort((a, b) => b.startPercent - a.startPercent).forEach(clip => {
    next = rippleAfterRemoval(next, clip.startPercent, getAudioClipVisibleWidth(clip))
  })
  return next
}

/** 指定起点放下该时长的片段后，是否与其他片段重叠 */
export function isAudioStartFree(others: AudioSpanLike[], startPercent: number, widthPercent: number) {
  const end = Math.min(startPercent + widthPercent, 100)
  return others.every(other => {
    const [s, e] = getAudioClipSpan(other)
    return end <= s + AUDIO_EPS || startPercent >= e - AUDIO_EPS
  })
}

/** 找一个不与其他片段重叠、且离 preferredStart 最近的起点。候选：期望位置、轨道起点、各片段前后紧邻。找不到返回 null */
export function findFreeAudioStart(others: AudioSpanLike[], widthPercent: number, preferredStart: number) {
  const maxStart = getAudioMaxStart(widthPercent)
  const candidates = [preferredStart, 0]
  for (const other of others) {
    const [s, e] = getAudioClipSpan(other)
    candidates.push(e, s - widthPercent)
  }
  const valid = candidates
    .map(value => Math.max(0, Math.min(value, maxStart)))
    .filter(value => isAudioStartFree(others, value, widthPercent))
    .sort((a, b) => Math.abs(a - preferredStart) - Math.abs(b - preferredStart))
  return valid.length ? valid[0]! : null
}

/** 整条音频轨是否存在两两重叠（不变量校验） */
export function hasAudioOverlap(list: AudioSpanLike[]) {
  for (let i = 0; i < list.length; i += 1) {
    const [s1, e1] = getAudioClipSpan(list[i]!)
    for (let j = i + 1; j < list.length; j += 1) {
      const [s2, e2] = getAudioClipSpan(list[j]!)
      if (!(e1 <= s2 + AUDIO_EPS || s1 >= e2 - AUDIO_EPS)) return true
    }
  }
  return false
}

/**
 * 音频片段整体拖动松手后的落点结算。三种结局：
 *   落点无重叠 → 保持；与单个片段重叠 → 在两者原本共同占用的区间内重排（交换位置，保留中间空隙）；
 *   压住多个片段（或交换后仍重叠）→ 退回拖动前的位置（rejected = true，调用方提示「该位置放不下，已退回原处」）。
 * @param list 已把被拖片段放到落点的列表
 * @param fallbackStart 拖动前的起点
 */
export function settleAudioClipStart<T extends AudioSpanLike & { id: string }>(list: T[], clipId: string, fallbackStart: number): { list: T[]; rejected: boolean } {
  const clip = list.find(item => item.id === clipId)
  if (!clip) return { list, rejected: false }
  const [dragStart, dragEnd] = getAudioClipSpan(clip)
  const overlapping = list.filter(item => {
    if (item.id === clipId) return false
    const [start, end] = getAudioClipSpan(item)
    return !(dragEnd <= start + AUDIO_EPS || dragStart >= end - AUDIO_EPS)
  })
  if (!overlapping.length) return { list, rejected: false }
  if (overlapping.length === 1) {
    const other = overlapping[0]!
    // 谁在前按「拖动前的原始位置」判定
    const draggedIsFront = fallbackStart <= other.startPercent
    const frontStart = draggedIsFront ? fallbackStart : other.startPercent
    const frontWidth = draggedIsFront ? clip.widthPercent : other.widthPercent
    const backStart = draggedIsFront ? other.startPercent : fallbackStart
    const backWidth = draggedIsFront ? other.widthPercent : clip.widthPercent
    const gap = Math.max(0, backStart - (frontStart + frontWidth))
    const nextBackStart = frontStart
    const nextFrontStart = frontStart + backWidth + gap
    const draggedNextStart = draggedIsFront ? nextFrontStart : nextBackStart
    const targetNextStart = draggedIsFront ? nextBackStart : nextFrontStart
    const swapped = list.map(item => {
      if (item.id === clipId) return { ...item, startPercent: draggedNextStart }
      if (item.id === other.id) return { ...item, startPercent: targetNextStart }
      return item
    })
    if (!hasAudioOverlap(swapped)) return { list: swapped, rejected: false }
  }
  return { list: list.map(item => (item.id === clipId ? { ...item, startPercent: fallbackStart } : item)), rejected: true }
}

/** 为新增 / 粘贴的音频片段找位置（默认接在已有片段之后），轨道占满时返回 null */
export function allocateAudioClipStart(existing: AudioSpanLike[], widthPercent: number, preferredStart?: number) {
  const appendStart = existing.reduce((max, clip) => Math.max(max, getAudioClipSpan(clip)[1]), 0)
  return findFreeAudioStart(existing, widthPercent, preferredStart ?? appendStart)
}

/** 轨道上最大的连续空隙；没有可用空间返回 null */
export function findMaxAudioGap(existing: AudioSpanLike[]): { start: number; width: number } | null {
  if (existing.length === 0) return { start: 0, width: 100 }
  const sorted = existing.map(c => getAudioClipSpan(c)).sort((a, b) => a[0] - b[0])
  let best: { start: number; width: number } | null = null
  let cursor = 0
  for (const [s, e] of sorted) {
    const gap = s - cursor
    if (gap > AUDIO_EPS && (!best || gap > best.width)) best = { start: cursor, width: gap }
    cursor = Math.max(cursor, e)
  }
  const tailGap = 100 - cursor
  if (tailGap > AUDIO_EPS && (!best || tailGap > best.width)) best = { start: cursor, width: tailGap }
  return best
}

/**
 * 「选择」BGM 加到时间线（原版 3734-3759）：接在已有 BGM 末尾；宽度 = 曲目时长占成片百分比，
 * 剩余空间 > 2% 时截短到剩余空间。返回 null = 轨道已排满。
 */
export function placeNewBgm(existing: AudioSpanLike[], durationSec: number, totalSec: number): { startPercent: number; widthPercent: number } | null {
  if (totalSec <= 0) return null
  const full = (durationSec / totalSec) * 100
  const appendStart = existing.reduce((max, clip) => Math.max(max, getAudioClipSpan(clip)[1]), 0)
  const remain = 100 - appendStart
  if (remain > AUDIO_MIN_WIDTH) {
    return { startPercent: appendStart, widthPercent: Math.min(full, remain) }
  }
  const gap = findMaxAudioGap(existing)
  if (!gap || gap.width <= AUDIO_EPS) return null
  return { startPercent: gap.start, widthPercent: Math.min(full, gap.width) }
}

/**
 * 人声分离出的 BGM 放进 BGM 轨（原版 7117-7286）：分离 BGM 对齐视频片段；
 * 与之重叠的已有 BGM 按原顺序依次排到它后面（只平移不改时长，可能被挤出时间线末尾）。
 */
export function insertSeparatedBgm<T extends AudioSpanLike>(existing: T[], inserted: T): T[] {
  const [s, e] = [inserted.startPercent, inserted.startPercent + inserted.widthPercent]
  const keep: T[] = []
  const pushed: T[] = []
  for (const c of existing) {
    const [cs, ce] = getAudioClipSpan(c)
    if (ce <= s + AUDIO_EPS || cs >= e - AUDIO_EPS) keep.push(c)
    else pushed.push(c)
  }
  let cursor = e
  const moved: T[] = []
  for (const c of [...pushed].sort((a, b) => a.startPercent - b.startPercent)) {
    // 后面已有的片段也要让开：找 cursor 之后第一个能放下的位置
    let start = cursor
    for (let guard = 0; guard < 100; guard += 1) {
      const blocker = [...keep, ...moved].find(o => {
        const [os, oe] = [o.startPercent, o.startPercent + o.widthPercent]
        return !(start + c.widthPercent <= os + AUDIO_EPS || start >= oe - AUDIO_EPS)
      })
      if (!blocker) break
      start = blocker.startPercent + blocker.widthPercent
    }
    moved.push({ ...c, startPercent: start })
    cursor = start + c.widthPercent
  }
  return [...keep, inserted, ...moved].sort((a, b) => a.startPercent - b.startPercent)
}

/** BGM / 人声延长上限：起点 + 曲目剩余可用时长（秒） */
export function getAudioClipMaxEnd(clip: { maxDuration: number; sourceOffset?: number }, startSec: number) {
  return startSec + Math.max(0, clip.maxDuration - (clip.sourceOffset ?? 0))
}
