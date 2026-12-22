/**
 * 解说 mock 的解说词：先尝试让本地 Qwen 写几句（最多等 3 秒拿文本槽，调用超时 90 秒），拿不到或失败就用模板。
 * 只影响 mock 产物里烧录的字幕与 SRT / JSON 脚本，不影响任务成败。
 */
import { HumanMessage, SystemMessage } from '@langchain/core/messages'
import { buildNarrationScriptUser, NARRATION_SCRIPT_SYSTEM } from '../prompts/media'
import { invokeJson, tryTextSlot } from '../providers/qwen-text'

const TEMPLATE_EN = [
  'She thought tonight would change everything, and she was right.',
  'But nobody in that room knew the secret she was hiding.',
  'One phone call turned the celebration into a trap.',
  'He smiled at her, yet his eyes said something else.',
  'The truth was closer than anyone dared to imagine.',
  'Now she has one choice left, and no time to make it.',
  'What she finds behind that door will cost her everything.',
  'And this is only the beginning of her revenge.'
]
const TEMPLATE_ZH = [
  '她以为今晚只是一场普通的宴会。',
  '可没人知道，她早已看穿了所有的局。',
  '一个电话，让喜宴瞬间变成了陷阱。',
  '他笑着递来酒杯，眼神却藏着刀。',
  '真相，比任何人想象的都要近。',
  '她只剩最后一次选择的机会。',
  '门后等着她的，会是什么？',
  '而这，只是她复仇的开始。'
]

export function templateLines(language: 'en' | 'zh', n: number, offset = 0): string[] {
  const src = language === 'zh' ? TEMPLATE_ZH : TEMPLATE_EN
  return Array.from({ length: n }, (_, i) => src[(i + offset) % src.length]!)
}

export async function writeNarrationLines(p: { language: 'en' | 'zh'; lineCount: number; requirements?: string | null; title?: string | null; transcript?: string | null; segmentNo?: number; segmentCount?: number }): Promise<{ lines: string[]; source: 'qwen' | 'template' }> {
  const n = Math.max(2, Math.min(10, p.lineCount))
  if (process.env.AIVIDEO_NARRATION_LLM !== 'false') {
    try {
      const out = await tryTextSlot(() => invokeJson([new SystemMessage(NARRATION_SCRIPT_SYSTEM), new HumanMessage(buildNarrationScriptUser({ ...p, lineCount: n }))], 800), 3000)
      if (out) {
        const j = extractJson<{ lines?: unknown }>(out.text)
        const lines = Array.isArray(j?.lines) ? j!.lines.filter((l): l is string => typeof l === 'string' && !!l.trim()).map(l => l.trim().slice(0, 160)) : []
        const langOk = p.language === 'zh' ? lines.every(l => /[\u4e00-\u9fff]/.test(l)) : lines.every(l => !/[\u4e00-\u9fff]/.test(l))
        if (lines.length >= 2 && langOk) return { lines: lines.slice(0, n), source: 'qwen' }
      }
    } catch (e) {
      console.warn('[aivideo] 解说词生成失败，改用模板', (e as Error).message.slice(0, 120))
    }
  }
  return { lines: templateLines(p.language, n, (p.segmentNo ?? 1) - 1), source: 'template' }
}
