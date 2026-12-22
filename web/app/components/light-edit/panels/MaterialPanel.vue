<script setup lang="ts">
/**
 * 素材面板：正片（按集选择）、已投放素材（近 7 天消耗榜）、AI 视频（画布里已完成的视频）。
 * 每条素材可预览（不影响时间线）、点「+」追加到视频轨末尾，也可以拖到时间线（接缝处插入）。
 */
import { NButton, NCollapse, NCollapseItem, NEmpty, NInputNumber, NSpin, NTag, useMessage } from 'naive-ui'
import { LIGHTEDIT_LIMITS, type EpisodeSourceItem, type PlacedMaterialItem, type ProjectVideoItem, type SourceEpisodesResp, type VideoSegment } from '#shared/lightedit'
import { leApi } from '~/composables/light-edit/api'
import { useEditor } from '~/composables/light-edit/useEditorStore'
import type { PlaybackEngine } from '~/composables/light-edit/usePlaybackEngine'

const props = defineProps<{ engine: PlaybackEngine | null; preselectNodeIds?: string[] }>()
const store = useEditor()
const message = useMessage()

const episodes = ref<SourceEpisodesResp | null>(null)
const placed = ref<PlacedMaterialItem[]>([])
const projectVideos = ref<ProjectVideoItem[]>([])
const loading = ref(true)
const range = reactive({ from: 1, to: 1 })
const open = ref<string[]>(['episodes', 'project'])

async function load() {
  loading.value = true
  const [e, p, v] = await Promise.allSettled([leApi.sourceEpisodes(store.projectId), leApi.placedMaterials(store.projectId), leApi.projectVideos(store.projectId)])
  if (e.status === 'fulfilled') {
    episodes.value = e.value
    const max = e.value.episodes.length
    range.from = 1
    range.to = Math.max(1, Math.min(max || 1, e.value.hookEpisode ?? 1))
    store.episodeFrom.value = range.from
    store.episodeTo.value = range.to
  } else message.error(`正片加载失败：${errorText(e.reason)}`)
  if (p.status === 'fulfilled') placed.value = p.value.items
  if (v.status === 'fulfilled') projectVideos.value = v.value.items
  loading.value = false
  if (props.preselectNodeIds?.length) importPreselect(props.preselectNodeIds)
}
onMounted(load)

/** 从画布「导出到轻加工」带过来的视频：整体导入（时间线为空直接铺；否则替换视频轨，可撤销） */
function importPreselect(ids: string[]) {
  const pick = projectVideos.value.filter(x => ids.includes(x.nodeId))
  if (pick.length) store.importProjectVideos(pick, Date.now())
  else message.warning('选中的视频还没有可用的成片，请先在「AI 制作」里等它生成完成')
}
// 编辑器已经打开时，画布再次「导出到轻加工」：先刷新 AI 视频列表再导入
watch(() => props.preselectNodeIds, async ids => {
  if (!ids?.length) return
  try { projectVideos.value = (await leApi.projectVideos(store.projectId)).items } catch { /* 用现有列表 */ }
  importPreselect(ids)
})

const epLabel = (n: number) => `EP${String(n).padStart(2, '0')} 正片`

function toSegment(kind: 'episode' | 'placed' | 'project', item: EpisodeSourceItem | PlacedMaterialItem | ProjectVideoItem): Omit<VideoSegment, 'id'> {
  if (kind === 'episode') {
    const e = item as EpisodeSourceItem
    const d = e.duration ?? 0
    return { label: epLabel(e.episodeNum), videoUrl: e.videoUrl, startTime: 0, endTime: d, duration: d, maxDuration: d, episodeNum: e.episodeNum, volume: 100, sourceType: 'episode', width: e.width ?? undefined, height: e.height ?? undefined }
  }
  if (kind === 'placed') {
    const m = item as PlacedMaterialItem
    const full = m.duration || 0
    const d = full > 0 ? Math.min(full, LIGHTEDIT_LIMITS.placedDefaultMaxSec) : LIGHTEDIT_LIMITS.placedDefaultMaxSec
    return { label: m.name, videoUrl: m.videoUrl, startTime: 0, endTime: d, duration: d, maxDuration: full || d, episodeNum: 0, volume: 100, sourceType: 'placed', materialId: m.materialId, width: m.width ?? undefined, height: m.height ?? undefined }
  }
  const v = item as ProjectVideoItem
  const d = v.duration ?? 0
  return { label: v.name, videoUrl: v.videoUrl, startTime: 0, endTime: d, duration: d, maxDuration: d, episodeNum: 0, volume: 100, sourceType: 'project', projectNodeId: v.nodeId, width: v.width, height: v.height }
}

function append(items: Array<Omit<VideoSegment, 'id'>>) {
  const usable = items.filter(i => i.duration > 0)
  if (usable.length !== items.length) message.warning('有素材时长未知，已跳过；可先预览后再添加')
  if (!usable.length) return
  store.insertSegments(usable, store.segments.value.length, '添加素材')
}
function addEpisodeRange() {
  const list = (episodes.value?.episodes ?? []).filter(e => e.episodeNum >= range.from && e.episodeNum <= range.to)
  if (!list.length) return message.warning('这个集数范围里没有正片')
  store.episodeFrom.value = range.from
  store.episodeTo.value = range.to
  append(list.map(e => toSegment('episode', e)))
}
function addProjectVideos(list: ProjectVideoItem[]) {
  append(list.map(v => toSegment('project', v)))
}

/** 时间线接住拖入的素材后调用：在 index 处插入当前拖动的那条 */
function insertDropped(index: number) {
  const src = store.dragSource.value
  store.dragSource.value = null
  if (!src?.item) return
  append2(toSegment(src.type === 'episodes' ? 'episode' : src.type, src.item as EpisodeSourceItem | PlacedMaterialItem | ProjectVideoItem), index)
}
function append2(seg: Omit<VideoSegment, 'id'>, index: number) {
  if (!(seg.duration > 0)) return message.warning('这条素材时长未知，无法插入')
  store.insertSegments([seg], index, '插入素材')
}
defineExpose({ insertDropped })

function preview(url: string, key: string, end: number) {
  props.engine?.openMaterialPreview({ key, urls: [url], index: 0, start: 0, end })
}
function dragStart(ev: DragEvent, type: 'project' | 'placed' | 'episodes', item: EpisodeSourceItem | PlacedMaterialItem | ProjectVideoItem) {
  store.dragSource.value = { type, item }
  // Timeline 只接受带这个类型的拖入（dragover 阶段读不到数据，只能靠 types 判断）
  ev.dataTransfer?.setData('application/x-lightedit', type)
  ev.dataTransfer?.setData('text/plain', 'light-edit-material')
  if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'copy'
}
const fmtDur = (s?: number) => (s ? `${s.toFixed(1)}s` : '—')
</script>

<template>
  <div class="panel">
    <NSpin :show="loading">
      <NCollapse v-model:expanded-names="open">
        <NCollapseItem :title="`正片${episodes ? `（${episodes.shortPlayName}）` : ''}`" name="episodes">
          <div v-if="episodes" class="range">
            <span>第</span><NInputNumber v-model:value="range.from" size="tiny" :min="1" :max="episodes.episodes.length || 1" :show-button="false" style="width: 52px" />
            <span>到</span><NInputNumber v-model:value="range.to" size="tiny" :min="range.from" :max="episodes.episodes.length || 1" :show-button="false" style="width: 52px" />
            <span>集</span>
            <NButton size="tiny" type="primary" @click="addEpisodeRange">添加到时间线</NButton>
            <NTag v-if="episodes.hookEpisode" size="tiny" type="warning" :bordered="false">卡点 第 {{ episodes.hookEpisode }} 集</NTag>
          </div>
          <NEmpty v-if="!episodes?.episodes.length" description="没有正片" size="small" />
          <div v-for="e in episodes?.episodes ?? []" :key="e.episodeNum" class="item" draggable="true" @dragstart="dragStart($event, 'episodes', e)">
            <video v-if="e.coverUrl === null" class="thumb" :src="e.videoUrl" preload="metadata" muted />
            <img v-else class="thumb" :src="e.coverUrl" alt="">
            <div class="meta"><b>{{ epLabel(e.episodeNum) }}</b><span>{{ fmtDur(e.duration) }}</span></div>
            <NButton size="tiny" quaternary @click="preview(e.videoUrl, `ep-${e.episodeNum}`, e.duration ?? 0)">预览</NButton>
            <NButton size="tiny" circle type="primary" @click="append([toSegment('episode', e)])">+</NButton>
          </div>
        </NCollapseItem>

        <NCollapseItem :title="`已投放素材（${placed.length}）`" name="placed">
          <NEmpty v-if="!placed.length" description="近 7 天没有已投放素材" size="small" />
          <div v-for="m in placed" :key="m.key" class="item" draggable="true" @dragstart="dragStart($event, 'placed', m)">
            <img v-if="m.coverUrl" class="thumb" :src="m.coverUrl" alt="">
            <div v-else class="thumb blank" />
            <div class="meta">
              <b :title="m.name"><NTag v-if="m.rank" size="tiny" type="error" :bordered="false">TOP{{ m.rank }}</NTag> {{ m.shortName }}</b>
              <span>${{ m.spend.toFixed(0) }} · {{ fmtDur(m.duration) }}</span>
            </div>
            <NButton size="tiny" quaternary @click="preview(m.videoUrl, m.key, m.duration)">预览</NButton>
            <NButton size="tiny" circle type="primary" @click="append([toSegment('placed', m)])">+</NButton>
          </div>
        </NCollapseItem>

        <NCollapseItem :title="`AI 视频（${projectVideos.length}）`" name="project">
          <NEmpty v-if="!projectVideos.length" description="画布里还没有已完成的视频，先在「AI 制作」里生成" size="small" />
          <div v-if="projectVideos.length" class="range"><NButton size="tiny" @click="addProjectVideos(projectVideos)">全部添加</NButton></div>
          <div v-for="v in projectVideos" :key="v.key" class="item" draggable="true" @dragstart="dragStart($event, 'project', v)">
            <img v-if="v.cover" class="thumb" :src="v.cover" alt="">
            <div v-else class="thumb blank" />
            <div class="meta"><b :title="v.copyText">{{ v.name }}</b><span>{{ fmtDur(v.duration) }}</span></div>
            <NButton size="tiny" quaternary @click="preview(v.videoUrl, v.key, v.duration ?? 0)">预览</NButton>
            <NButton size="tiny" circle type="primary" @click="addProjectVideos([v])">+</NButton>
          </div>
        </NCollapseItem>
      </NCollapse>
    </NSpin>
  </div>
</template>

<style scoped>
.panel { padding: 4px 8px; }
.range { display: flex; align-items: center; gap: 6px; font-size: 12px; margin-bottom: 8px; flex-wrap: wrap; }
.item { display: flex; align-items: center; gap: 8px; padding: 4px; border-radius: 6px; cursor: grab; }
.item:hover { background: #f5f7fa; }
.thumb { width: 36px; height: 64px; object-fit: cover; border-radius: 4px; background: #e5e6eb; flex: none; }
.blank { background: #e5e6eb; }
.meta { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; font-size: 12px; }
.meta b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
.meta span { color: #86909c; }
</style>
