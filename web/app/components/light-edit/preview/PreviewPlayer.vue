<script setup lang="ts">
/**
 * 播放器区（lightedit-frontend.md §1.4）：画面舞台（9:16 输出画面，视频 contain）+ 双缓冲视频 + 转场画布 + 覆盖层 + 素材预览浮层 + 控制栏。
 */
import { NButton, NSlider, NTooltip } from 'naive-ui'
import { TRANSITIONS } from '#shared/lightedit'
import { useEditor } from '~/composables/light-edit/useEditorStore'
import { createPlaybackEngine } from '~/composables/light-edit/usePlaybackEngine'
import type { PlaybackEngine } from '~/composables/light-edit/usePlaybackEngine'
import { formatTimeCs, formatTimeMs } from '~/utils/light-edit/timeline-ruler'
import OverlayLayer from './OverlayLayer.vue'

const store = useEditor()
const videoA = ref<HTMLVideoElement | null>(null)
const videoB = ref<HTMLVideoElement | null>(null)
const canvas = ref<HTMLCanvasElement | null>(null)
const previewVideo = ref<HTMLVideoElement | null>(null)
const engine: PlaybackEngine = createPlaybackEngine(store, { a: videoA, b: videoB, canvas, preview: previewVideo })
defineExpose({ engine })

const box = ref<HTMLElement | null>(null)
const root = ref<HTMLElement | null>(null)
const stage = reactive({ w: 270, h: 480 })
const ASPECT = 9 / 16
let ro: ResizeObserver | null = null
function measure() {
  const el = box.value
  if (!el) return
  const W = el.clientWidth
  const H = el.clientHeight
  if (W <= 0 || H <= 0) return
  if (W / H > ASPECT) { stage.h = H; stage.w = Math.round(H * ASPECT) } else { stage.w = W; stage.h = Math.round(W / ASPECT) }
}
onMounted(() => {
  ro = new ResizeObserver(measure)
  if (box.value) ro.observe(box.value)
  measure()
  document.addEventListener('fullscreenchange', onFs)
})
onBeforeUnmount(() => {
  ro?.disconnect()
  document.removeEventListener('fullscreenchange', onFs)
})
function onFs() {
  engine.view.fullscreen = document.fullscreenElement === root.value
  nextTick(measure)
}
function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen()
  else root.value?.requestFullscreen?.().catch(() => {})
}

const view = engine.view
const T = computed(() => store.total.value)
const playingNow = computed(() => (engine.materialPreview.value ? engine.previewState.playing : store.playing.value))
const timeNow = computed(() => (engine.materialPreview.value ? engine.previewState.time : store.playhead.value))
const durNow = computed(() => (engine.materialPreview.value ? engine.previewState.duration : T.value))
const muteAll = computed(() => store.ui.muteVideo && store.ui.muteBgm && store.ui.muteVocals)
function toggleMuteAll() {
  const v = !muteAll.value
  store.ui.muteVideo = v
  store.ui.muteBgm = v
  store.ui.muteVocals = v
}
function onProgress(v: number) {
  if (engine.materialPreview.value) {
    if (previewVideo.value) previewVideo.value.currentTime = v
    return
  }
  void engine.seek(v)
}
const transitionName = computed(() => (view.transition ? TRANSITIONS.find(t => t.key === view.transition!.type)?.name ?? '' : ''))
const videoStyle = (slot: 0 | 1) => {
  if (view.cssFade !== null) {
    // WebGL 不可用：交叉淡化。切点（p = 0.5）前 active 是左段，之后 active 是右段
    const p = view.cssFade
    const activeOpacity = p < 0.5 ? 1 - p : p
    return { opacity: String(slot === view.active ? activeOpacity : 1 - activeOpacity) }
  }
  return { opacity: slot === view.active ? '1' : '0' }
}
</script>

<template>
  <div ref="root" class="player" data-testid="preview-player">
    <div class="head">
      <b>播放器</b>
      <span class="muted">{{ formatTimeMs(T) }}</span>
      <div style="flex: 1" />
      <NButton size="tiny" :type="store.ui.safeLine ? 'error' : 'default'" secondary @click="store.ui.safeLine = !store.ui.safeLine">安全线</NButton>
    </div>
    <div ref="box" class="box">
      <div class="stage" :style="{ width: `${stage.w}px`, height: `${stage.h}px` }" @pointerdown.self="store.clearSelection()">
        <video ref="videoA" class="vid" :style="videoStyle(0)" playsinline preload="auto" />
        <video ref="videoB" class="vid" :style="videoStyle(1)" playsinline preload="auto" />
        <canvas v-show="view.transition && view.cssFade === null" ref="canvas" class="vid tcanvas" />
        <div v-if="!store.segments.value.length" class="empty-stage">把素材拖到下方视频轨开始剪辑</div>
        <OverlayLayer :stage-w="stage.w" :stage-h="stage.h" :time="store.playhead.value" />
        <div v-if="store.ui.safeLine" class="safe" />
        <div v-if="view.transition" class="badge">转场 · {{ transitionName }}</div>
        <div v-if="view.holding" class="badge warn">正在加载下一段…</div>
        <div v-if="view.loading && store.segments.value.length" class="badge">加载中…</div>
        <!-- 素材预览浮层：独立 video，不影响时间线 -->
        <div v-show="engine.materialPreview.value" class="mpreview" data-testid="material-preview">
          <video ref="previewVideo" class="vid" playsinline preload="auto" />
          <div class="badge">素材预览 · 不影响时间线</div>
          <button class="close" title="关闭预览" @click="engine.closeMaterialPreview()">✕</button>
        </div>
      </div>
    </div>
    <div class="controls">
      <NSlider :value="timeNow" :min="0" :max="Math.max(0.01, durNow)" :step="0.01" :format-tooltip="(v: number) => formatTimeCs(v)" @update:value="onProgress" />
      <div class="row">
        <NButton size="small" circle data-testid="play-toggle" @click="engine.toggle()">{{ playingNow ? '❚❚' : '▶' }}</NButton>
        <span class="time" data-testid="play-time">{{ formatTimeCs(timeNow) }} / {{ formatTimeCs(durNow) }}</span>
        <div style="flex: 1" />
        <NTooltip><template #trigger><NButton size="small" quaternary @click="toggleMuteAll">{{ muteAll ? '🔇' : '🔊' }}</NButton></template>预览静音（不影响导出）</NTooltip>
        <NButton size="small" quaternary title="全屏" @click="toggleFullscreen">⛶</NButton>
      </div>
    </div>
  </div>
</template>

<style scoped>
.player { display: flex; flex-direction: column; height: 100%; min-height: 0; background: #fff; }
.player:fullscreen { background: #000; }
.head { display: flex; align-items: center; gap: 8px; padding: 6px 10px; border-bottom: 1px solid #f0f0f0; font-size: 13px; }
.box { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; background: #1d1d1f; overflow: hidden; }
.stage { position: relative; background: #000; overflow: hidden; }
.vid { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
.tcanvas { z-index: 3; }
.empty-stage { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: #888; font-size: 12px; text-align: center; padding: 20px; }
.safe { position: absolute; inset: 10%; border: 1px dashed rgba(255, 77, 79, .9); pointer-events: none; z-index: 40; }
.badge { position: absolute; left: 6px; top: 6px; z-index: 60; background: rgba(0, 0, 0, .6); color: #fff; font-size: 11px; padding: 2px 6px; border-radius: 4px; pointer-events: none; }
.badge.warn { top: 28px; background: rgba(255, 125, 0, .85); }
.mpreview { position: absolute; inset: 0; z-index: 80; background: #000; }
.mpreview .close { position: absolute; right: 6px; top: 6px; z-index: 81; border: none; background: rgba(0, 0, 0, .6); color: #fff; border-radius: 50%; width: 24px; height: 24px; cursor: pointer; }
.controls { padding: 4px 10px 8px; border-top: 1px solid #f0f0f0; }
.row { display: flex; align-items: center; gap: 8px; }
.time { font-variant-numeric: tabular-nums; font-size: 12px; color: #4e5969; }
.muted { color: #86909c; }
</style>
