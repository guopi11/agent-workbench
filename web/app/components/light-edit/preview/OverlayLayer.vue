<script setup lang="ts">
/**
 * 预览画面上的覆盖层：文字（多行，z-index = 6 + row）、图片（中心点定位）、模糊（backdrop-filter）。
 * 位置是「相对画面的百分比，左上角原点」；文字像素值以 480px 画面高为基准按 stageH 缩放。
 * 交互：点选、拖动（中心离中线 6px 内吸附并显示参考线）、文字 4 角缩放（只改框不改字号）、图片右下等比缩放、模糊右下缩放。
 */
import type { ImageClip, MosaicClip, TextClip } from '#shared/lightedit'
import { TEXT_BASE_HEIGHT } from '#shared/lightedit'
import { useEditor } from '~/composables/light-edit/useEditorStore'
import { pctToSec } from '~/utils/light-edit/editor-model'
import { textAnimFrameAt } from '~/utils/light-edit/text-anim-frame'
import { FLOWER_PREVIEW_H, flowerPreview, flowerPreviewKey, textBackgroundCss, textContentCss } from '~/utils/light-edit/text-style'

const props = defineProps<{ stageW: number; stageH: number; time: number }>()
const store = useEditor()
const scale = computed(() => props.stageH / TEXT_BASE_HEIGHT)
const T = computed(() => store.total.value)

function visible(c: { startPercent: number; widthPercent: number }) {
  const s = pctToSec(c.startPercent, T.value)
  const e = Math.min(T.value, pctToSec(c.startPercent + c.widthPercent, T.value))
  const t = props.time
  return t >= s - 1e-6 && (t < e || (e >= T.value - 1e-3 && t >= T.value - 1e-3))
}
const texts = computed(() => store.content.value.textClips.filter(visible))
const images = computed(() => store.content.value.imageClips.filter(visible))
const mosaics = computed(() => store.content.value.mosaicClips.filter(visible))

function animStyle(c: TextClip) {
  const s = pctToSec(c.startPercent, T.value)
  const d = pctToSec(c.widthPercent, T.value)
  const f = textAnimFrameAt(c.animation, props.time - s, d)
  const st: Record<string, string> = { opacity: String(f.opacity) }
  if (f.transform) st.transform = f.transform
  if (f.clipPath) st.clipPath = f.clipPath
  if (f.maskImage) { st.maskImage = f.maskImage; st.WebkitMaskImage = f.maskImage }
  return st
}

// ---------------------------------------------------------------- 花字贴图（Canvas 烘焙，替代火山 SDK）
const flowerImgs = reactive<Record<string, { key: string; url: string; offsetX: number; offsetY: number; width: number }>>({})
watch(() => store.content.value.textClips.filter(c => c.flowerText).map(c => [c.id, flowerPreviewKey(c)] as const), list => {
  for (const [id, key] of list) {
    if (flowerImgs[id]?.key === key) continue
    const clip = store.content.value.textClips.find(c => c.id === id)
    if (!clip) continue
    flowerPreview(clip).then(r => {
      flowerImgs[id] = { key, url: r.url, offsetX: r.png.offsetX, offsetY: r.png.offsetY, width: r.png.width }
    }).catch(() => {})
  }
}, { immediate: true, deep: true })
function flowerImg(c: TextClip) {
  const f = c.flowerText ? flowerImgs[c.id] : undefined
  if (!f || f.key !== flowerPreviewKey(c)) return null
  const k = props.stageH / FLOWER_PREVIEW_H
  return { src: f.url, style: { left: `${-f.offsetX * k}px`, top: `${-f.offsetY * k}px`, width: `${f.width * k}px` } }
}

// ---------------------------------------------------------------- 文字框高度贴合内容
const contentEls = new Map<string, HTMLElement>()
const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(entries => {
  for (const e of entries) {
    const id = (e.target as HTMLElement).dataset.id
    if (!id || props.stageH <= 0 || dragging.value) continue
    store.fitTextBoxHeight(id, ((e.target as HTMLElement).offsetHeight / props.stageH) * 100 + 2)
  }
}) : null
function bindContent(el: Element | null, id: string) {
  const old = contentEls.get(id)
  if (old && old !== el) { ro?.unobserve(old); contentEls.delete(id) }
  if (el && !contentEls.has(id)) { contentEls.set(id, el as HTMLElement); ro?.observe(el) }
}
onBeforeUnmount(() => ro?.disconnect())

// ---------------------------------------------------------------- 拖动 / 缩放
const guide = reactive({ v: false, h: false })
const dragging = ref(false)
type Kind = 'text' | 'image' | 'mosaic'
function isSelected(kind: Kind, id: string) {
  return kind === 'text' ? store.selection.text.includes(id) : kind === 'image' ? store.selection.image === id : store.selection.mosaic === id
}
function onSelect(kind: Kind, id: string, e: PointerEvent) {
  if (!isSelected(kind, id)) store.select(kind, id, (e.ctrlKey || e.metaKey) && kind === 'text')
}

const SNAP_PX = 6
function startDrag(kind: Kind, clip: TextClip | ImageClip | MosaicClip, e: PointerEvent, mode: 'move' | 'tl' | 'tr' | 'bl' | 'br') {
  if (e.button !== 0) return
  e.stopPropagation()
  e.preventDefault()
  onSelect(kind, clip.id, e)
  const g = store.beginGesture(mode === 'move' ? '移动画面元素' : '缩放画面元素')
  const sx = e.clientX
  const sy = e.clientY
  const W = props.stageW
  const H = props.stageH
  const orig = JSON.parse(JSON.stringify(clip))
  dragging.value = true
  const move = (ev: PointerEvent) => {
    const dx = ((ev.clientX - sx) / W) * 100
    const dy = ((ev.clientY - sy) / H) * 100
    guide.v = false
    guide.h = false
    const snap = (center: number, size: number, axisPx: number, set: (c: number) => void, flag: 'v' | 'h') => {
      if (Math.abs((center - 50) / 100 * axisPx) <= SNAP_PX) { set(50 - size / 2); guide[flag] = true }
    }
    if (kind === 'text') {
      const r = { ...(orig as TextClip).region }
      if (mode === 'move') {
        r.x = Math.max(0, Math.min(100 - r.w, r.x + dx))
        r.y = Math.max(0, Math.min(100 - r.h, r.y + dy))
        snap(r.x + r.w / 2, r.w, W, v => (r.x = v), 'v')
        snap(r.y + r.h / 2, r.h, H, v => (r.y = v), 'h')
      } else {
        const minW = 10
        const minH = Math.max(5, ((orig as TextClip).fontSize / TEXT_BASE_HEIGHT) * 100 + 2)
        if (mode === 'br' || mode === 'tr') r.w = Math.max(minW, Math.min(100 - r.x, r.w + dx))
        if (mode === 'bl' || mode === 'tl') { const nx = Math.max(0, Math.min(r.x + r.w - minW, r.x + dx)); r.w += r.x - nx; r.x = nx }
        if (mode === 'br' || mode === 'bl') r.h = Math.max(minH, Math.min(100 - r.y, r.h + dy))
        if (mode === 'tr' || mode === 'tl') { const ny = Math.max(0, Math.min(r.y + r.h - minH, r.y + dy)); r.h += r.y - ny; r.y = ny }
      }
      store.patchLive('textClips', clip.id, { region: r })
    } else if (kind === 'image') {
      const o = orig as ImageClip
      if (mode === 'move') {
        let xPos = Math.max(0, Math.min(100, o.xPos + dx))
        let yPos = Math.max(0, Math.min(100, o.yPos + dy))
        if (Math.abs((xPos - 50) / 100 * W) <= SNAP_PX) { xPos = 50; guide.v = true }
        if (Math.abs((yPos - 50) / 100 * H) <= SNAP_PX) { yPos = 50; guide.h = true }
        store.patchLive('imageClips', clip.id, { xPos, yPos })
      } else {
        // 等比缩放，中心不变：拖右下角的位移按到中心的距离折算
        store.patchLive('imageClips', clip.id, { sizePercent: Math.max(5, Math.min(100, o.sizePercent + dx * 2)) })
      }
    } else {
      const o = orig as MosaicClip
      if (mode === 'move') {
        let x = Math.max(0, Math.min(100 - o.width, o.x + dx))
        let y = Math.max(0, Math.min(100 - o.height, o.y + dy))
        if (Math.abs((x + o.width / 2 - 50) / 100 * W) <= SNAP_PX) { x = 50 - o.width / 2; guide.v = true }
        if (Math.abs((y + o.height / 2 - 50) / 100 * H) <= SNAP_PX) { y = 50 - o.height / 2; guide.h = true }
        store.patchLive('mosaicClips', clip.id, { x, y })
      } else {
        store.patchLive('mosaicClips', clip.id, { width: Math.max(5, Math.min(100 - o.x, o.width + dx)), height: Math.max(5, Math.min(100 - o.y, o.height + dy)) })
      }
    }
  }
  const up = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    guide.v = false
    guide.h = false
    dragging.value = false
    g.end()
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
}
</script>

<template>
  <div class="overlay-layer">
    <!-- 模糊 -->
    <div
      v-for="m in mosaics" :key="m.id" :class="['ov-mosaic', { sel: isSelected('mosaic', m.id) }]" data-testid="overlay-mosaic"
      :style="{ left: `${m.x}%`, top: `${m.y}%`, width: `${m.width}%`, height: `${m.height}%`, backdropFilter: `blur(${(m.blurStrength ?? 5) * 0.4 * scale}px)`, WebkitBackdropFilter: `blur(${(m.blurStrength ?? 5) * 0.4 * scale}px)` }"
      @pointerdown="startDrag('mosaic', m, $event, 'move')"
    >
      <span v-if="isSelected('mosaic', m.id)" class="tag">模糊</span>
      <i v-if="isSelected('mosaic', m.id)" class="h br" @pointerdown="startDrag('mosaic', m, $event, 'br')" />
    </div>
    <!-- 图片 -->
    <div
      v-for="img in images" :key="img.id" :class="['ov-image', { sel: isSelected('image', img.id) }]" data-testid="overlay-image"
      :style="{ left: `${img.xPos}%`, top: `${img.yPos}%`, width: `${img.sizePercent}%`, opacity: (img.opacity ?? 100) / 100 }"
      @pointerdown="startDrag('image', img, $event, 'move')"
    >
      <img :src="img.imageUrl" alt="" draggable="false">
      <i v-if="isSelected('image', img.id)" class="h br" @pointerdown="startDrag('image', img, $event, 'br')" />
    </div>
    <!-- 文字 -->
    <div
      v-for="t in texts" :key="t.id" :class="['ov-text', { sel: isSelected('text', t.id) }]" data-testid="overlay-text"
      :style="{ left: `${t.region.x}%`, top: `${t.region.y}%`, width: `${t.region.w}%`, minHeight: `${t.region.h}%`, zIndex: 6 + (t.row ?? 0) }"
      @pointerdown="startDrag('text', t, $event, 'move')"
    >
      <div class="anim" :style="animStyle(t)">
        <div v-if="!t.flowerText && textBackgroundCss(t, scale)" :style="textBackgroundCss(t, scale)!" />
        <img v-if="flowerImg(t)" class="flower" :src="flowerImg(t)!.src" :style="flowerImg(t)!.style" alt="" draggable="false">
        <div :ref="el => bindContent(el as Element | null, t.id)" :data-id="t.id" class="content" :style="{ ...textContentCss(t, scale), visibility: t.flowerText && flowerImg(t) ? 'hidden' : 'visible' }">{{ t.content }}</div>
      </div>
      <template v-if="isSelected('text', t.id)">
        <i class="h tl" @pointerdown="startDrag('text', t, $event, 'tl')" />
        <i class="h tr" @pointerdown="startDrag('text', t, $event, 'tr')" />
        <i class="h bl" @pointerdown="startDrag('text', t, $event, 'bl')" />
        <i class="h br" @pointerdown="startDrag('text', t, $event, 'br')" />
      </template>
    </div>
    <div v-if="guide.v" class="guide v" />
    <div v-if="guide.h" class="guide h" />
  </div>
</template>

<style scoped>
.overlay-layer { position: absolute; inset: 0; overflow: hidden; }
.ov-text, .ov-image, .ov-mosaic { position: absolute; cursor: move; touch-action: none; }
.ov-text { box-sizing: border-box; }
.ov-text .anim { position: relative; width: 100%; }
.ov-text .content { position: relative; width: 100%; user-select: none; }
.ov-text .flower { position: absolute; max-width: none; pointer-events: none; }
.ov-text.sel { outline: 1px dashed #3370ff; }
.ov-image { transform: translate(-50%, -50%); }
.ov-image img { display: block; width: 100%; pointer-events: none; }
.ov-image.sel { outline: 1px dashed #3370ff; }
.ov-mosaic { background: rgba(255, 255, 255, .04); }
.ov-mosaic.sel { outline: 1px dashed #ff7d00; }
.ov-mosaic .tag { position: absolute; left: 0; top: -18px; font-size: 11px; color: #fff; background: #ff7d00; padding: 0 4px; border-radius: 3px; }
.h { position: absolute; width: 10px; height: 10px; background: #fff; border: 1px solid #3370ff; border-radius: 2px; z-index: 2; }
.h.tl { left: -5px; top: -5px; cursor: nwse-resize; }
.h.tr { right: -5px; top: -5px; cursor: nesw-resize; }
.h.bl { left: -5px; bottom: -5px; cursor: nesw-resize; }
.h.br { right: -5px; bottom: -5px; cursor: nwse-resize; }
.guide { position: absolute; background: #ff4d4f; pointer-events: none; z-index: 50; }
.guide.v { left: 50%; top: 0; bottom: 0; width: 1px; }
.guide.h { top: 50%; left: 0; right: 0; height: 1px; }
</style>
