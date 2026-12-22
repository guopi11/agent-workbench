/**
 * 多行文字轨（原版 index.vue 4716-4839，改成纯函数）。
 * 同一时间可叠多条文字，靠 row 区分；行号大的在画面上叠在上面（z-index = 6 + row）。
 */

export interface RowClip { id: string; startPercent: number; widthPercent: number; row?: number; subtitle?: unknown }

/** 单行行高（片段高 28px + 行间距 4px） */
export const TEXT_ROW_HEIGHT = 32
/** 文字轨上下内边距 */
export const TEXT_TRACK_PADDING_Y = 8
const TEXT_ROW_EPS = 0.01

export function textRowCount(list: RowClip[]) {
  return list.reduce((max, c) => Math.max(max, (c.row ?? 0) + 1), 1)
}

export function isRangeOverlap(aStart: number, aWidth: number, bStart: number, bWidth: number) {
  return aStart < bStart + bWidth - TEXT_ROW_EPS && aStart + aWidth > bStart + TEXT_ROW_EPS
}

export function isTextRowFree(list: RowClip[], row: number, startPercent: number, widthPercent: number, excludeId?: string) {
  return !list.some(clip => clip.id !== excludeId && (clip.row ?? 0) === row && isRangeOverlap(startPercent, widthPercent, clip.startPercent, clip.widthPercent))
}

/** 能放下该时间区间的最小行号；都占满就返回新的一行 */
export function findFreeTextRow(list: RowClip[], startPercent: number, widthPercent: number, excludeId?: string) {
  const maxRow = list.length
  for (let row = 0; row <= maxRow; row += 1) if (isTextRowFree(list, row, startPercent, widthPercent, excludeId)) return row
  return maxRow
}

/** 识别字幕找行：只用没有手动文字的行，都不行就新开一行（字幕默认与标题分开） */
export function findFreeSubtitleRow(list: RowClip[], startPercent: number, widthPercent: number) {
  const maxRow = list.length
  const titleRows = new Set(list.filter(c => !c.subtitle).map(c => c.row ?? 0))
  for (let row = 0; row <= maxRow; row += 1) {
    if (!titleRows.has(row) && isTextRowFree(list, row, startPercent, widthPercent)) return row
  }
  return maxRow + 1
}

/** 从期望行开始就近找空闲行（拖动时用）：先往下再往上，都占满就新开一行 */
export function findNearestFreeTextRow(list: RowClip[], preferredRow: number, startPercent: number, widthPercent: number, excludeId: string, maxRow: number) {
  if (isTextRowFree(list, preferredRow, startPercent, widthPercent, excludeId)) return preferredRow
  for (let offset = 1; offset <= maxRow + 1; offset += 1) {
    const down = preferredRow + offset
    if (down <= maxRow && isTextRowFree(list, down, startPercent, widthPercent, excludeId)) return down
    const up = preferredRow - offset
    if (up >= 0 && isTextRowFree(list, up, startPercent, widthPercent, excludeId)) return up
  }
  return maxRow
}

/** 补齐 / 修正 row（草稿、退回重做入口）：已有合法 row 不动，缺失的按顺序贪心放到第一个不冲突的行 */
export function normalizeTextRows<T extends RowClip>(list: T[]): T[] {
  const placed: T[] = []
  return list.map(clip => {
    let row = Number.isFinite(clip.row) ? Math.max(0, Math.floor(clip.row as number)) : -1
    if (row < 0) {
      row = 0
      while (placed.some(p => (p.row ?? 0) === row && isRangeOverlap(clip.startPercent, clip.widthPercent, p.startPercent, p.widthPercent))) row += 1
    }
    const next = { ...clip, row }
    placed.push(next)
    return next
  })
}

/** 把行号压成连续（无空行）；无需压缩时原样返回同一引用 */
export function compactTextRows<T extends RowClip>(list: T[]): T[] {
  const used = [...new Set(list.map(c => c.row ?? 0))].sort((a, b) => a - b)
  if (used.every((row, index) => row === index)) return list
  const remap = new Map(used.map((row, index) => [row, index]))
  return list.map(c => ({ ...c, row: remap.get(c.row ?? 0) ?? 0 }))
}
