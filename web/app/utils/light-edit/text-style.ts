/**
 * 文字片段 → 预览 CSS / 烘焙样式（原版 resolveClipToStyle、getTextBgStyle、文字层样式，V/index.vue:5978-6234、11432-11529）。
 * 预览和烘焙共用同一套换算：像素值以 480px 画面高为基准，scale = 目标画面高 / 480。
 */
import type { TextClip } from '../../../shared/lightedit'
import { TEXT_BASE_HEIGHT } from '../../../shared/lightedit'
import { buildTextShadowCss, buildTextStrokeCss, hexToRgba } from './editor-model'
import { fontFamilyOf } from './fonts'
import { encodeTextClipToStaticPng } from './apng-encoder'
import type { EncodedPng, ResolvedTextStyle } from './apng-encoder'
import { getWordArtStyle } from './word-art'

const ALIGN = { Left: 'left', Center: 'center', Right: 'right' } as const

/** 预览层文字内容样式（花字不用：花字显示烘焙出的 PNG） */
export function textContentCss(clip: TextClip, scale: number): Record<string, string> {
  const size = clip.fontSize * scale
  const css: Record<string, string> = {
    fontFamily: fontFamilyOf(clip.font),
    fontSize: `${size}px`,
    color: hexToRgba(clip.fontColor, (clip.fontOpacity ?? 100) / 100),
    fontWeight: clip.bold ? '700' : '500',
    fontStyle: clip.italic ? 'italic' : 'normal',
    textDecoration: clip.underline ? 'underline' : 'none',
    letterSpacing: `${(clip.letterSpacing || 0) * scale}px`,
    lineHeight: String(1 + Math.max(0, clip.lineSpacing || 0) / Math.max(1, clip.fontSize)),
    textAlign: ALIGN[clip.align ?? 'Left'],
    whiteSpace: 'pre-wrap',
    overflowWrap: 'break-word'
  }
  const shadow = buildTextShadowCss(clip.shadow, scale)
  if (shadow) css.textShadow = shadow
  const stroke = buildTextStrokeCss(clip.stroke, scale)
  if (stroke) {
    css.WebkitTextStroke = stroke
    css.paintOrder = 'stroke fill'
  }
  if (clip.italic && clip.align === 'Right') css.paddingInlineEnd = '0.15em'
  return css
}

/** 背景板：宽度相对文字框，框内垂直居中，按对齐方式水平定位 */
export function textBackgroundCss(clip: TextClip, scale: number): Record<string, string> | null {
  const bg = clip.background
  if (!bg?.enabled) return null
  const left = clip.align === 'Center' ? `${(100 - bg.widthPercent) / 2}%` : clip.align === 'Right' ? `${100 - bg.widthPercent}%` : '0'
  return {
    position: 'absolute',
    left,
    top: '50%',
    width: `${bg.widthPercent}%`,
    height: `${bg.heightPx * scale}px`,
    transform: 'translateY(-50%)',
    borderRadius: `${bg.radius * scale}px`,
    background: hexToRgba(bg.color, bg.opacity / 100)
  }
}

/** 烘焙样式：按目标画面像素（导出时 = 输出分辨率）放大 */
export function resolveClipToStyle(clip: TextClip, videoW: number, videoH: number, clipDurSec: number): ResolvedTextStyle {
  const scale = videoH / TEXT_BASE_HEIGHT
  const size = (clip.fontSize || 20) * scale
  const flower = clip.flowerText ? getWordArtStyle(clip.flowerText) : undefined
  const align = ALIGN[clip.align ?? 'Left']
  return {
    content: clip.content || '',
    fontFamily: fontFamilyOf(clip.font),
    fontSize: size,
    color: hexToRgba(clip.fontColor || '#FFFFFF', flower ? 1 : Math.max(0, clip.fontOpacity ?? 100) / 100),
    fontWeight: clip.bold ? 700 : 500,
    fontStyle: clip.italic ? 'italic' : 'normal',
    textDecoration: clip.underline && !flower ? 'underline' : 'none',
    letterSpacing: flower ? 0 : (clip.letterSpacing || 0) * scale,
    lineHeight: 1 + Math.max(0, (flower ? 0 : clip.lineSpacing || 0) * scale) / Math.max(1, size),
    textAlign: align,
    textShadow: flower ? undefined : buildTextShadowCss(clip.shadow, scale) || undefined,
    webkitTextStroke: flower ? undefined : buildTextStrokeCss(clip.stroke, scale),
    background: !flower && clip.background?.enabled
      ? { color: hexToRgba(clip.background.color, (clip.background.opacity ?? 100) / 100), radius: (clip.background.radius || 0) * scale, widthPercent: clip.background.widthPercent ?? 100, heightPx: (clip.background.heightPx || 0) * scale, align }
      : undefined,
    wordArt: flower,
    animation: { in: clip.animation?.in ?? 'none', inDuration: clip.animation?.inDuration ?? 0.5, out: clip.animation?.out ?? 'none', outDuration: clip.animation?.outDuration ?? 0.5 },
    boxWidth: Math.max(1, Math.round(videoW * (clip.region.w / 100))),
    boxHeight: Math.max(1, Math.round(videoH * (clip.region.h / 100))),
    duration: clipDurSec,
    fps: 30
  }
}

/** 一条文字烘焙成透明 PNG（花字同样走这里，替代火山 SDK 出图） */
export function bakeTextClip(clip: TextClip, videoW: number, videoH: number, clipDurSec: number): Promise<EncodedPng> {
  return encodeTextClipToStaticPng(resolveClipToStyle(clip, videoW, videoH, clipDurSec), clip.id)
}

/** 预览里的花字贴图缓存：同样式只烘焙一次（按 1280 高、画面 9:16 渲染，再按画面高缩放显示） */
const flowerCache = new Map<string, Promise<{ url: string; png: EncodedPng }>>()
export const FLOWER_PREVIEW_H = 1280
export function flowerPreviewKey(clip: TextClip) {
  return JSON.stringify([clip.flowerText, clip.content, clip.font, clip.fontSize, clip.fontColor, clip.align, clip.bold, clip.italic, clip.region.w])
}
export function flowerPreview(clip: TextClip): Promise<{ url: string; png: EncodedPng }> {
  const key = flowerPreviewKey(clip)
  let p = flowerCache.get(key)
  if (!p) {
    const H = FLOWER_PREVIEW_H
    const W = Math.round((H * 9) / 16)
    p = bakeTextClip({ ...clip, region: { ...clip.region, h: 1 } }, W, H, 1).then(png => ({ url: URL.createObjectURL(png.blob), png }))
    flowerCache.set(key, p)
    if (flowerCache.size > 200) {
      const first = flowerCache.keys().next().value
      if (first !== undefined) {
        flowerCache.get(first)?.then(r => URL.revokeObjectURL(r.url)).catch(() => {})
        flowerCache.delete(first)
      }
    }
  }
  return p
}
