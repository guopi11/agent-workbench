<script setup lang="ts">
/**
 * 轻加工剪辑器（二创工作台「轻加工」页签）：工具栏 + 左侧素材 / 文字 / 音频 / 特效 / 转场 / 模板面板 + 播放器 + 参数面板 + 时间线。
 * 流程：素材拖进视频轨 → 剪辑 / 加文字 / 音频 / 特效 → 导出（文字烘焙成 PNG 上传 → 提交导出任务）→ 到「确认入库」查看成片。
 * 草稿存在浏览器本地（24 小时）；从「确认入库」退回重做时用 restore 恢复完整时间线。
 */
import { NAlert, NButton, NModal, NProgress, NSelect, NSpace, NTooltip, useMessage } from 'naive-ui'
import {
  EDITOR_STATE_VERSION, OUTPUT_RESOLUTIONS, type EditorState, type OutputResolution, type RecreateExportCreateResp, type RecreateExportSubmitReq
} from '#shared/lightedit'
import { leApi, flat } from '~/composables/light-edit/api'
import { createEditorStore, provideEditor, type EditorTab } from '~/composables/light-edit/useEditorStore'
import { buildExportRequest, validateBeforeBake, validateSegmentRanges, type BakedText } from '~/utils/light-edit/export-builder'
import { cleanExpiredDrafts, loadRecreateDraft, removeRecreateDraft, saveRecreateDraft } from '~/utils/light-edit/recreate-draft'
import { probeVideo } from '~/utils/light-edit/probe'
import { applySubtitleCues } from '~/utils/light-edit/subtitle-apply'
import { countWrappedLines, createSubtitleRecognizer, SUBTITLE_REGION, SUBTITLE_STYLE, toSourceCues, type SourceCue } from '~/utils/light-edit/subtitle-recognition'
import { bakeTextClip } from '~/utils/light-edit/text-style'
import { emptyContent, type TimelineContent } from '~/utils/light-edit/editor-model'
import PreviewPlayer from './preview/PreviewPlayer.vue'
import Timeline from './timeline/Timeline.vue'
import ParamsPanel from './ParamsPanel.vue'
import AudioPanel from './panels/AudioPanel.vue'
import EffectPanel from './panels/EffectPanel.vue'
import MaterialPanel from './panels/MaterialPanel.vue'
import TemplatePanel from './panels/TemplatePanel.vue'
import TextPanel from './panels/TextPanel.vue'
import TransitionPanel from './panels/TransitionPanel.vue'

const props = defineProps<{
  projectId: number
  shortPlayCode?: string
  shortPlayName?: string
  /** 从画布「导出到轻加工」带来的结果节点 ID */
  preselectNodeIds?: string[]
  /** 从「确认入库」退回重做：完整请求（含 editorState） */
  restore?: RecreateExportSubmitReq | null
  /** 退回重做的原任务 ID（提交时作为 returnedTaskId 只记录来源） */
  returnedTaskId?: number
}>()
const emit = defineEmits<{ exported: [RecreateExportCreateResp] }>()
const message = useMessage()

const store = createEditorStore({ projectId: props.projectId, shortPlayCode: props.shortPlayCode, shortPlayName: props.shortPlayName, notify: (type, text, duration) => message[type](text, duration ? { duration } : undefined) })
provideEditor(store)

const player = ref<InstanceType<typeof PreviewPlayer> | null>(null)
const engine = computed(() => player.value?.engine ?? null)
const materialPanel = ref<InstanceType<typeof MaterialPanel> | null>(null)

const TABS: Array<{ key: EditorTab; label: string }> = [
  { key: 'material', label: '素材' }, { key: 'text', label: '文字' }, { key: 'bgm', label: '音频' },
  { key: 'effect', label: '特效' }, { key: 'transition', label: '转场' }, { key: 'template', label: '模板' }
]

// ---------------------------------------------------------------- 草稿与恢复
function currentState(): EditorState {
  const first = store.segments.value[0]
  const meta = first ? store.videoMeta[first.videoUrl] : undefined
  return {
    version: EDITOR_STATE_VERSION, savedAt: Date.now(), recreateProjectId: props.projectId, shortPlayCode: props.shortPlayCode, shortPlayName: props.shortPlayName,
    outputResolution: store.outputResolution.value, ...(meta ? { videoResolution: { w: meta.w, h: meta.h } } : {}),
    ...JSON.parse(JSON.stringify(store.content.value)) as TimelineContent,
    importedVideos: store.importedVideos.value, importedVideoSeq: store.importedVideoSeq.value, episodeFrom: store.episodeFrom.value, episodeTo: store.episodeTo.value
  }
}
function loadState(s: EditorState) {
  const c = emptyContent()
  store.loadContent({
    videoSegments: s.videoSegments ?? c.videoSegments, textClips: s.textClips ?? c.textClips, imageClips: s.imageClips ?? c.imageClips, mosaicClips: s.mosaicClips ?? c.mosaicClips,
    bgmClips: s.bgmClips ?? c.bgmClips, vocalsClips: s.vocalsClips ?? c.vocalsClips, transitionClips: s.transitionClips ?? c.transitionClips
  }, { outputResolution: s.outputResolution, importedVideos: s.importedVideos, importedVideoSeq: s.importedVideoSeq, episodeFrom: s.episodeFrom, episodeTo: s.episodeTo })
}

let saveTimer: ReturnType<typeof setTimeout> | null = null
function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => { if (store.segments.value.length) saveRecreateDraft(props.projectId, currentState()) }, 800)
}
watch([store.content, store.outputResolution], scheduleSave, { deep: false })

onMounted(() => {
  cleanExpiredDrafts()
  if (props.restore?.editorState) {
    loadState(props.restore.editorState)
    message.success('已恢复退回的时间线，可以继续修改后重新导出', { duration: 5000 })
  } else {
    // 从画布带视频过来时也先恢复草稿：素材面板随后只替换视频轨，文字 / 音频等其他轨保留
    const draft = loadRecreateDraft(props.projectId)
    if (draft) { loadState(draft); message.info('已恢复上次的编辑草稿', { duration: 4000 }) }
  }
  window.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  if (saveTimer) clearTimeout(saveTimer)
  recognizer.abort()
  if (store.segments.value.length) saveRecreateDraft(props.projectId, currentState())
})

// ---------------------------------------------------------------- 快捷键
const rootEl = ref<HTMLElement | null>(null)
function onKey(e: KeyboardEvent) {
  // 页签切走（v-show 隐藏）或弹窗打开时不响应快捷键，免得在画布页签里按空格 / Delete 误操作
  if (!rootEl.value || rootEl.value.offsetParent === null) return
  const t = e.target as HTMLElement | null
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || (t.tagName === 'BUTTON' && e.code === 'Space') || t.isContentEditable || t.closest('.n-modal, .n-dialog, .n-select-menu, .n-color-picker-panel'))) return
  const mod = e.ctrlKey || e.metaKey
  if (e.code === 'Space') { e.preventDefault(); engine.value?.toggle() }
  else if (e.key === 'Delete' || e.key === 'Backspace') { if (store.deleteSelected()) e.preventDefault() }
  else if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) store.redo(); else store.undo() }
  else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); store.redo() }
  else if (mod && e.key.toLowerCase() === 'c') { store.copySelected() }
  else if (mod && e.key.toLowerCase() === 'x') { store.cutSelected() }
  else if (mod && e.key.toLowerCase() === 'v') { store.paste() }
  else if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); store.duplicateSelected() }
  else if (!mod && e.key.toLowerCase() === 'v') { store.splitAtPlayhead() }
  else if (!mod && e.key.toLowerCase() === 'b') { store.ui.splitMode = !store.ui.splitMode }
}

// ---------------------------------------------------------------- 时间线事件
function onDropMaterial(index: number) { materialPanel.value?.insertDropped(index) }
function onOpenTransition(rightSegId: number) { store.selectBoundary(rightSegId); store.ui.editorTab = 'transition' }

// ---------------------------------------------------------------- 识别字幕
const recognizer = createSubtitleRecognizer({
  submit: (req, o) => flat(leApi.subtitleSubmit(req, o.signal)),
  get: (taskNo, o) => flat(leApi.subtitleGet(taskNo, o.signal))
})
let measureCtx: CanvasRenderingContext2D | null = null
/** 一段字幕按默认样式（Arial Bold 15px@480，框宽 80%）折成几行 */
function countLines(text: string) {
  measureCtx ??= document.createElement('canvas').getContext('2d')
  if (!measureCtx) return 1
  measureCtx.font = `bold ${SUBTITLE_STYLE.fontSize}px Arial, "Helvetica Neue", sans-serif`
  const maxWidth = ((480 * 9) / 16) * (SUBTITLE_REGION.w / 100)
  return countWrappedLines(text, maxWidth, line => measureCtx!.measureText(line).width)
}
async function recognizeSubtitles() {
  if (store.recognizingSegIds.value.length) return
  const picked = store.selection.video.length ? store.segments.value.filter(s => store.selection.video.includes(s.id)) : store.segments.value
  if (!picked.length) return message.warning('先把视频素材放到时间线上')
  const targets = picked.map(s => ({ key: String(s.id), videoUrl: s.videoUrl, startMs: Math.round(s.startTime * 1000), endMs: Math.round(s.endTime * 1000) }))
  store.recognizingSegIds.value = picked.map(s => s.id)
  try {
    const out = await recognizer.recognize(targets, { shortPlayCode: props.shortPlayCode, bizType: 'recreate', bizId: String(props.projectId) })
    if (out.aborted) return
    const cues = new Map<number, SourceCue[]>()
    let failed = 0
    let empty = 0
    for (const t of targets) {
      const r = out.results.get(t.key)
      if (!r || r.status === 'failed') { failed++; continue }
      if (r.status === 'empty') empty++
      cues.set(Number(t.key), toSourceCues(r.sentences, t.startMs))
    }
    if (cues.size) {
      const r = applySubtitleCues(store.content.value.textClips, store.segments.value, cues, countLines)
      if (r.created || r.removed) store.setTextClips(r.textClips, '识别字幕')
      message.success(r.created ? `已生成 ${r.created} 条字幕${r.removed ? `（替换了 ${r.removed} 条旧字幕）` : ''}` : '没有识别到台词')
    }
    if (failed) message.warning(`${failed} 个片段识别失败，已保留原字幕`)
    else if (empty && !cues.size) message.info('没有识别到台词')
  } catch (e) {
    message.error(errorText(e))
  } finally {
    store.recognizingSegIds.value = []
  }
}

// ---------------------------------------------------------------- 人声分离
async function separate(segId: number) {
  const seg = store.segments.value.find(s => s.id === segId)
  if (!seg) return
  if (store.separatingSegId.value !== null) return message.warning('正在分离另一个片段，请稍后')
  store.separatingSegId.value = segId
  try {
    let task = await leApi.separationCreate({ inputUrl: seg.videoUrl, fileType: 'video', startTime: seg.startTime, endTime: seg.endTime })
    const deadline = Date.now() + 5 * 60_000
    while (task.status !== 'completed' && task.status !== 'failed' && Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 3000))
      task = await leApi.separationGet(task.taskId)
    }
    if (task.status === 'failed') throw new Error(task.error || '人声分离失败')
    if (task.status !== 'completed') throw new Error('人声分离超时，请稍后重试')
    if (!store.segments.value.some(s => s.id === segId)) return message.warning('片段已被删除，分离结果未使用')
    store.applySeparation(segId, { vocalsUrl: task.vocalsUrl!, bgmUrl: task.bgmUrl!, vocalsWaveform: task.vocalsWaveform, bgmWaveform: task.bgmWaveform })
    message.success('人声与 BGM 已分离到各自的音频轨')
  } catch (e) {
    message.error(errorText(e))
  } finally {
    store.separatingSegId.value = null
  }
}

// ---------------------------------------------------------------- 导出
const exp = reactive({ show: false, busy: false, text: '', pct: 0, error: '', done: null as RecreateExportCreateResp | null })
let pendingRequest: { sig: string; id: string } | null = null

function requestIdFor(state: EditorState) {
  const sig = JSON.stringify({ ...state, savedAt: 0 })
  if (!pendingRequest || pendingRequest.sig !== sig) pendingRequest = { sig, id: crypto.randomUUID() }
  return pendingRequest.id
}

async function probeAll(urls: string[]): Promise<Map<string, number | null>> {
  const m = new Map<string, number | null>()
  await Promise.all(urls.map(async u => { m.set(u, (await probeVideo(u).catch(() => null))?.duration ?? null) }))
  return m
}

function openExport() {
  Object.assign(exp, { show: true, busy: false, text: '', pct: 0, error: '', done: null })
}

async function runExport() {
  const content = store.content.value
  exp.busy = true
  exp.error = ''
  try {
    exp.text = '检查片段…'; exp.pct = 5
    const check = validateBeforeBake({ recreateProjectId: props.projectId, segments: content.videoSegments, recognizingSegIds: store.recognizingSegIds.value })
    if (!check.ok) throw new Error(check.message)
    const probed = await probeAll([...new Set(content.videoSegments.map(s => s.videoUrl))])
    const range = validateSegmentRanges(content.videoSegments, probed)
    if (!range.ok) throw new Error(range.message)

    const res = OUTPUT_RESOLUTIONS.find(r => r.value === store.outputResolution.value) ?? OUTPUT_RESOLUTIONS[0]
    const total = store.total.value
    const texts = content.textClips.filter(t => t.content.trim())
    const baked: BakedText[] = []
    let idx = 0
    const worker = async () => {
      for (;;) {
        const clip = texts[idx++]
        if (!clip) return
        const dur = (clip.widthPercent / 100) * total
        const png = await bakeTextClip(clip, res.width, res.height, dur)
        const up = await leApi.mediaUpload(png.blob, `text-${clip.id}.png`)
        baked.push({ clipId: clip.id, url: up.url, width: png.width, height: png.height, offsetX: png.offsetX, offsetY: png.offsetY })
        exp.text = `烘焙文字 ${baked.length}/${texts.length}`
        exp.pct = 10 + Math.round((baked.length / Math.max(1, texts.length)) * 60)
      }
    }
    if (texts.length) await Promise.all([worker(), worker(), worker()])

    exp.text = '提交导出任务…'; exp.pct = 80
    const state = currentState()
    const req = buildExportRequest({
      content, editorState: state, recreateProjectId: props.projectId, clientRequestId: requestIdFor(state), resolution: store.outputResolution.value as OutputResolution,
      returnedTaskId: props.returnedTaskId, baked
    })
    const r = await leApi.exportCreate(req)
    exp.done = r
    exp.pct = 100
    exp.text = '已提交'
    pendingRequest = null
    emit('exported', r)
  } catch (e) {
    exp.error = e instanceof Error && !(e as { data?: unknown }).data ? e.message : errorText(e)
  } finally {
    exp.busy = false
  }
}

function clearAll() {
  store.loadContent(emptyContent())
  removeRecreateDraft(props.projectId)
  message.success('已清空时间线和草稿')
}
const hasContent = computed(() => store.segments.value.length > 0)
defineExpose({ store })
</script>

<template>
  <div ref="rootEl" class="le" data-testid="light-editor">
    <div class="top">
      <NSpace :size="4" align="center">
        <!-- 撤销 / 重做 / 分割 / 吸附在时间线自己的工具条里 -->
        <NButton size="small" quaternary :disabled="!store.hasSelection.value" data-testid="copy" @click="store.copySelected()">复制</NButton>
        <NButton size="small" quaternary data-testid="paste" @click="store.paste()">粘贴</NButton>
        <NButton size="small" quaternary type="error" :disabled="!store.hasSelection.value" data-testid="delete" @click="store.deleteSelected()">删除</NButton>
        <span class="muted">空格 播放 · V 分割 · Ctrl+Z 撤销</span>
      </NSpace>
      <div style="flex: 1" />
      <NSpace :size="8" align="center">
        <span class="muted">总时长 {{ store.total.value.toFixed(1) }} 秒</span>
        <NSelect size="small" style="width: 130px" :value="store.outputResolution.value" :options="OUTPUT_RESOLUTIONS.map(r => ({ label: r.label, value: r.value }))" @update:value="(v: OutputResolution) => (store.outputResolution.value = v)" />
        <NButton size="small" quaternary :disabled="!hasContent" @click="clearAll">清空</NButton>
        <NButton size="small" type="primary" :disabled="!hasContent" data-testid="export" @click="openExport">导出</NButton>
      </NSpace>
    </div>

    <div class="mid">
      <div class="left">
        <div class="tabs">
          <button v-for="t in TABS" :key="t.key" type="button" :class="['tab', { on: store.ui.editorTab === t.key }]" :data-testid="`tab-${t.key}`" @click="store.ui.editorTab = t.key">{{ t.label }}</button>
        </div>
        <div class="panel-body">
          <MaterialPanel v-show="store.ui.editorTab === 'material'" ref="materialPanel" :engine="engine" :preselect-node-ids="preselectNodeIds" />
          <TextPanel v-show="store.ui.editorTab === 'text'" :recognizing="store.recognizingSegIds.value.length > 0" @recognize="recognizeSubtitles" />
          <AudioPanel v-show="store.ui.editorTab === 'bgm'" />
          <EffectPanel v-show="store.ui.editorTab === 'effect'" />
          <TransitionPanel v-show="store.ui.editorTab === 'transition'" />
          <TemplatePanel v-show="store.ui.editorTab === 'template'" />
        </div>
      </div>
      <div class="center"><PreviewPlayer ref="player" /></div>
      <div class="right"><ParamsPanel @separate="separate" /></div>
    </div>

    <div class="bottom"><Timeline v-if="engine" :engine="engine" @drop-material="onDropMaterial" @separate="separate" @open-transition="onOpenTransition" /></div>

    <NModal v-model:show="exp.show" preset="card" title="导出成片" style="width: 460px" :mask-closable="!exp.busy" :close-on-esc="!exp.busy">
      <template v-if="!exp.done">
        <div class="kv"><span>输出分辨率</span><b>{{ OUTPUT_RESOLUTIONS.find(r => r.value === store.outputResolution.value)?.label }}</b></div>
        <div class="kv"><span>总时长</span><b>{{ store.total.value.toFixed(1) }} 秒</b></div>
        <div class="kv"><span>视频片段</span><b>{{ store.segments.value.length }} 段</b></div>
        <div class="kv"><span>文字 / 图片 / 模糊</span><b>{{ store.content.value.textClips.length }} / {{ store.content.value.imageClips.length }} / {{ store.content.value.mosaicClips.length }}</b></div>
        <div class="kv"><span>音频轨</span><b>BGM {{ store.content.value.bgmClips.length }} · 人声 {{ store.content.value.vocalsClips.length }}</b></div>
        <NAlert v-if="store.recognizingSegIds.value.length" type="warning" :show-icon="false" style="margin-top: 10px">字幕识别还在进行，等识别完成后再导出。</NAlert>
        <NAlert v-if="exp.error" type="error" :show-icon="false" style="margin-top: 10px">{{ exp.error }}</NAlert>
        <div v-if="exp.busy" style="margin-top: 12px"><div class="muted">{{ exp.text }}</div><NProgress type="line" :percentage="exp.pct" :height="14" /></div>
      </template>
      <NAlert v-else type="success" :show-icon="false">已提交，任务号 {{ exp.done.taskNo }}。渲染在后台进行，完成后到「确认入库」页签查看、确认入库。</NAlert>
      <template #footer>
        <NSpace justify="end">
          <NButton :disabled="exp.busy" @click="exp.show = false">{{ exp.done ? '继续编辑' : '取消' }}</NButton>
          <NButton v-if="!exp.done" type="primary" :loading="exp.busy" :disabled="store.recognizingSegIds.value.length > 0" data-testid="export-confirm" @click="runExport">{{ exp.error ? '重试导出' : '开始导出' }}</NButton>
        </NSpace>
      </template>
    </NModal>
  </div>
</template>

<style scoped>
.le { height: 100%; display: flex; flex-direction: column; background: #f2f3f5; min-height: 0; }
.top { display: flex; align-items: center; gap: 8px; padding: 6px 12px; background: #fff; border-bottom: 1px solid #e5e6eb; flex: none; }
.sep { width: 1px; height: 16px; background: #e5e6eb; margin: 0 4px; }
.muted { color: #86909c; font-size: 12px; }
.mid { flex: 1; min-height: 0; display: flex; gap: 8px; padding: 8px 8px 0; }
.left { width: 280px; flex: none; background: #fff; border-radius: 8px; display: flex; flex-direction: column; min-height: 0; overflow: hidden; }
.tabs { display: flex; border-bottom: 1px solid #f0f0f0; flex: none; }
.tab { flex: 1; border: none; background: none; padding: 9px 0; font-size: 13px; cursor: pointer; color: #4e5969; border-bottom: 2px solid transparent; }
.tab.on { color: #3370ff; border-bottom-color: #3370ff; font-weight: 500; }
.panel-body { flex: 1; min-height: 0; overflow: auto; }
.center { flex: 1; min-width: 0; border-radius: 8px; overflow: hidden; }
.right { width: 300px; flex: none; border-radius: 8px; overflow: hidden; }
.bottom { height: 300px; flex: none; background: #fff; margin: 8px; border-radius: 8px; overflow: hidden; }
.kv { display: flex; justify-content: space-between; padding: 4px 0; font-size: 13px; }
.kv span { color: #86909c; }
</style>
