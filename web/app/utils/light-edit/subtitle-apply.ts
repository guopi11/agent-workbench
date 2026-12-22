/**
 * 识别结果 → 字幕文字片段（原版 V/index.vue:12411-12539 的写入部分，改成纯函数）。
 *
 * 规则：按片段现在的入出点截取台词（片段内时长超过一半才保留并截到边界）→ 去重叠 → 超过 2 行拆条；
 * 按字幕中心点归属，先删掉该片段范围内的旧识别字幕（手动文字不动），再逐条生成字幕（字幕不与手动文字同行）。
 */
import type { TextClip, VideoSegment } from '../../../shared/lightedit'
import { createSubtitleClip, segmentOffsets, secToPct, pctToSec } from './editor-model'
import { compactTextRows, findFreeSubtitleRow } from './text-rows'
import { cutCuesForRange, resolveCueOverlaps, splitCueByLines } from './subtitle-recognition'
import type { SourceCue } from './subtitle-recognition'

/** 字幕中心点是否落在 [rangeStart, rangeEnd)（秒） */
export function isClipCenterInRange(clip: Pick<TextClip, 'startPercent' | 'widthPercent'>, total: number, rangeStart: number, rangeEnd: number) {
  const center = pctToSec(clip.startPercent + clip.widthPercent / 2, total)
  return center >= rangeStart && center < rangeEnd
}

/**
 * @param cuesBySegId 片段 id → 台词（源视频内秒数）；识别失败的片段不在表里（保留原字幕）
 * @param countLines 一段文字按字幕默认样式折成几行
 */
export function applySubtitleCues(
  textClips: TextClip[],
  segments: VideoSegment[],
  cuesBySegId: Map<number, SourceCue[]>,
  countLines: (text: string) => number
): { textClips: TextClip[]; created: number; removed: number } {
  const total = segments.reduce((a, s) => a + s.duration, 0)
  if (total <= 0) return { textClips, created: 0, removed: 0 }
  const offsets = segmentOffsets(segments)
  let kept = textClips
  let removed = 0
  const created: TextClip[] = []
  segments.forEach((seg, index) => {
    const cues = cuesBySegId.get(seg.id)
    if (!cues) return
    const rangeStart = offsets[index]!
    const rangeEnd = rangeStart + seg.duration
    const next = kept.filter(c => !(c.subtitle && isClipCenterInRange(c, total, rangeStart, rangeEnd)))
    removed += kept.length - next.length
    kept = next
    const segCues = resolveCueOverlaps(cutCuesForRange(cues, seg.startTime, seg.endTime)).flatMap(cue => splitCueByLines(cue, countLines))
    for (const cue of segCues) {
      const s = rangeStart + cue.start - seg.startTime
      const e = rangeStart + cue.end - seg.startTime
      created.push(createSubtitleClip(cue.text, secToPct(s, total), secToPct(e - s, total), 0))
    }
  })
  if (!removed && !created.length) return { textClips, created: 0, removed: 0 }
  let list = [...kept]
  for (const clip of created) {
    clip.row = findFreeSubtitleRow(list, clip.startPercent, clip.widthPercent)
    list.push(clip)
  }
  list = compactTextRows(list)
  return { textClips: list, created: created.length, removed }
}
