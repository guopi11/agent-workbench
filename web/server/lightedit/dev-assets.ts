/**
 * 调试素材（种子与后端测试脚本用）：模拟前端烘焙出的文字 PNG（透明底 + 色块 + 文字）。显式 import。
 */
import { filterArgs, fontFile, runFfmpeg } from '../utils/ffmpeg'

export interface TextPngOptions {
  text: string
  width: number
  height: number
  /** 底色块（#RRGGBB），透明度 0.92；传 null 不画底 */
  boxColor?: string | null
  fontColor?: string
  fontSize?: number
}

/** 生成一张带透明通道的文字 PNG */
export async function renderTextPng(outPath: string, o: TextPngOptions): Promise<void> {
  const W = o.width
  const H = o.height
  const fs = o.fontSize ?? Math.round(H * 0.5)
  const font = fontFile()
  const vf = [
    'format=rgba',
    ...(o.boxColor === null ? [] : [`drawbox=${filterArgs({ x: 0, y: 0, w: W, h: H, color: `${(o.boxColor ?? '#00C853').replace('#', '0x')}@0.92`, t: 'fill' })}`]),
    `drawtext=${filterArgs({ fontfile: font ?? undefined, text: o.text, expansion: 'none', fontsize: fs, fontcolor: o.fontColor ?? 'white', borderw: 2, bordercolor: 'black@0.6', x: '(w-text_w)/2', y: '(h-text_h)/2' })}`
  ].join(',')
  await runFfmpeg(['-f', 'lavfi', '-i', `color=c=black@0.0:s=${W}x${H}:d=1`, '-vf', vf, '-frames:v', '1', '-pix_fmt', 'rgba', '-update', '1', '-y', outPath], { timeoutMs: 60_000, logLevel: 'error' })
}
