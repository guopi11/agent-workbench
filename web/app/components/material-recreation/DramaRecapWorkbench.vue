<script setup lang="ts">
/**
 * 短剧解说工作台：腾讯解说（多个视频有序输入，自动剪辑并解说）/ 火山解说（单个视频，分片解说）/ 火山擦字幕（单个视频）。
 * 视频来源三选一：站内视频地址、本地上传、正片来源（按剧目选集）。非腾讯能力只用第 1 个视频。
 */
import { NAlert, NButton, NInput, NInputNumber, NRadioButton, NRadioGroup, NSelect, NSpace, NSwitch, NTag, useMessage } from 'naive-ui'
import {
  TENCENT_NARRATION_LIMITS, VOLCANO_NARRATION_LIMITS, type Asset, type BlankDensity, type DramaEpisodeSourceResult, type QuotaResp,
  type TencentNarrationTaskDetail, type VolcanoNarrationTaskDetail, type VolcanoSubtitleEraseTaskDetail
} from '#shared/aivideo'
import { statusTagType, useAiVideoApi, useRequestId, useTaskPolling } from '~/composables/aivideo/useAiVideo'
import TaskStatusPanel from './TaskStatusPanel.vue'

type Mode = 'TENCENT_NARRATION' | 'VOLCANO_NARRATION' | 'VOLCANO_SUBTITLE_ERASE'
interface Source { key: string; label: string; url?: string; asset?: Asset; episodeNum?: number }

const props = defineProps<{ quota: QuotaResp | null }>()
const emit = defineEmits<{ refreshQuota: [] }>()
const message = useMessage()
const api = useAiVideoApi()

const MODES: Array<{ value: Mode; label: string; desc: string }> = [
  { value: 'TENCENT_NARRATION', label: '腾讯解说', desc: '最多 10 个视频有序输入，总时长 ≤ 10 分钟，自动剪辑并解说' },
  { value: 'VOLCANO_NARRATION', label: '火山解说', desc: '单个无字幕视频，不会自动剪辑，仅解说' },
  { value: 'VOLCANO_SUBTITLE_ERASE', label: '火山擦字幕', desc: '单个视频，仅擦除原字幕' }
]
const TENCENT_VOICES = [
  { label: '默认音色', value: '' }, { label: '英文 · 沉稳男声', value: 'en_male_calm' }, { label: '英文 · 明亮女声', value: 'en_female_bright' },
  { label: '中文 · 磁性男声', value: 'zh_male_magnetic' }, { label: '中文 · 温柔女声', value: 'zh_female_soft' }
]

const mode = ref<Mode>('TENCENT_NARRATION')
const sources = ref<Source[]>([])
const urlInput = ref('')
const uploading = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)
const episodeCode = ref('')
const episodeResult = ref<DramaEpisodeSourceResult | null>(null)
const pickedEpisodes = ref<number[]>([])
const busy = ref(false)
const volcano = reactive({ requirements: '', blankDensity: 'NONE' as BlankDensity })
const tencent = reactive({ scriptMode: false, requirements: '', unordered: 0 as 0 | 1, narrationTimeLimit: 30 as number | null, script: '', outputLanguage: 'en' as 'en' | 'zh', erase: true, voiceId: '', speed: 1.5, onlyNarration: 1 as 0 | 1 })

const tencentPoll = useTaskPolling<TencentNarrationTaskDetail>(() => emit('refreshQuota'))
const volcanoPoll = useTaskPolling<VolcanoNarrationTaskDetail>(() => emit('refreshQuota'))
const erasePoll = useTaskPolling<VolcanoSubtitleEraseTaskDetail>()
const rid = { TENCENT_NARRATION: useRequestId('tencent'), VOLCANO_NARRATION: useRequestId('volcano'), VOLCANO_SUBTITLE_ERASE: useRequestId('erase') }
const poll = computed(() => (mode.value === 'TENCENT_NARRATION' ? tencentPoll : mode.value === 'VOLCANO_NARRATION' ? volcanoPoll : erasePoll))
const task = computed(() => poll.value.task.value)
const quotaItem = computed(() => (mode.value === 'TENCENT_NARRATION' ? props.quota?.tencentNarration : mode.value === 'VOLCANO_NARRATION' ? props.quota?.volcanoNarration : null))

const effective = computed(() => (mode.value === 'TENCENT_NARRATION' ? sources.value : sources.value.slice(0, 1)))
watch(() => tencent.scriptMode, v => { if (v) { tencent.requirements = ''; tencent.narrationTimeLimit = null } else { tencent.script = ''; tencent.narrationTimeLimit = 30 } })
watch(() => tencent.script, s => { if (tencent.scriptMode && /[\u3400-\u9fff]/.test(s)) tencent.outputLanguage = 'zh' })

function addUrl() {
  const u = urlInput.value.trim()
  if (!u) return
  if (!/^\/media\/[^?#]+$/.test(u) && !/^https?:\/\/[^?#\s]+$/i.test(u)) return message.error('地址必须是站内 /media/ 地址，或不带 query / fragment 的 http(s) 地址')
  if (sources.value.some(s => s.url === u)) return message.warning('这个地址已经在列表里了')
  sources.value.push({ key: `url:${u}`, label: u, url: u })
  urlInput.value = ''
}

async function uploadFile(ev: Event) {
  const file = (ev.target as HTMLInputElement).files?.[0]
  ;(ev.target as HTMLInputElement).value = ''
  if (!file) return
  uploading.value = true
  try {
    const fd = new FormData()
    fd.append('file', file, file.name)
    const asset = await $fetch<Asset>('/api/ai-video/assets/upload', { method: 'POST', body: fd })
    if (asset.mediaType !== 'VIDEO') { message.error('请上传视频文件'); return }
    sources.value.push({ key: `asset:${asset.assetId}`, label: `${file.name}（${((asset.durationMs ?? 0) / 1000).toFixed(0)}s）`, asset })
  } catch (e) { message.error(errorText(e)) } finally { uploading.value = false }
}

async function searchEpisodes() {
  const code = episodeCode.value.trim()
  if (!code) return
  try {
    const r = await $fetch<DramaEpisodeSourceResult[]>('/api/ai-video/dramas/episode-sources', { method: 'POST', query: { includeAllSources: 'true' }, body: [code] })
    episodeResult.value = r[0] ?? null
    pickedEpisodes.value = []
    if (r[0]?.error) message.warning(r[0].error)
  } catch (e) { message.error(errorText(e)) }
}
function addEpisodes() {
  const r = episodeResult.value
  if (!r) return
  const list = r.episodes.filter(e => pickedEpisodes.value.includes(e.episodeNum ?? -1)).sort((a, b) => (a.episodeNum ?? 0) - (b.episodeNum ?? 0))
  for (const e of list) {
    if (sources.value.some(s => s.url === e.url)) continue
    sources.value.push({ key: `url:${e.url}`, label: `${r.shortPlayCode} 第 ${e.episodeNum} 集`, url: e.url, episodeNum: e.episodeNum ?? undefined })
  }
  pickedEpisodes.value = []
}
const move = (i: number, d: -1 | 1) => { const j = i + d; if (j < 0 || j >= sources.value.length) return; const a = sources.value; [a[i], a[j]] = [a[j]!, a[i]!] }
const mediaInput = (s: Source) => (s.asset ? { assetId: s.asset.assetId } : { url: s.url })

function validate(): string | null {
  if (!effective.value.length) return '请先添加视频素材'
  if (mode.value === 'TENCENT_NARRATION') {
    if (effective.value.length > TENCENT_NARRATION_LIMITS.frontendMaxVideos) return `腾讯解说最多 ${TENCENT_NARRATION_LIMITS.frontendMaxVideos} 个视频`
    if (tencent.scriptMode && !tencent.script.trim()) return '请填写解说词'
    if (!tencent.scriptMode && tencent.narrationTimeLimit !== null && tencent.narrationTimeLimit <= 0) return '期望输出时长必须大于 0'
  }
  return null
}

async function create() {
  const err = validate()
  if (err) return message.warning(err)
  const m = mode.value
  const [first, ...rest] = effective.value
  let body: Record<string, unknown>
  if (m === 'TENCENT_NARRATION') {
    body = {
      mediaInput: mediaInput(first!), ...(rest.length ? { additionalMediaInputs: rest.map(mediaInput) } : {}), eraseOriginalSubtitle: tencent.erase, outputLanguage: tencent.outputLanguage,
      ...(tencent.voiceId ? { voiceId: tencent.voiceId } : {}), speed: tencent.speed, onlyNarration: tencent.onlyNarration,
      ...(tencent.scriptMode
        ? { scriptInput: { text: tencent.script.trim() } }
        : { ...(tencent.requirements.trim() ? { requirements: tencent.requirements.trim() } : {}), unordered: tencent.unordered, ...(tencent.narrationTimeLimit ? { narrationTimeLimit: tencent.narrationTimeLimit } : {}) })
    }
  } else if (m === 'VOLCANO_NARRATION') {
    body = { mediaInput: mediaInput(first!), blankDensity: volcano.blankDensity, ...(volcano.requirements.trim() ? { requirements: volcano.requirements.trim() } : {}) }
  } else {
    body = { mediaInput: mediaInput(first!) }
  }
  busy.value = true
  try {
    const r = await api.create(m, { requestId: rid[m].ensure(body), ...body })
    rid[m].settle()
    poll.value.start(m, r.taskId)
    emit('refreshQuota')
  } catch (e) {
    message.error(errorText(e) + (rid[m].settle(e) ? '（本次提交未确认成功，保留原请求 ID，可直接重试）' : ''))
  } finally {
    busy.value = false
  }
}

async function cancel() {
  const t = task.value
  if (!t) return
  try {
    await api.cancel(t.taskId)
    await poll.value.refresh(mode.value, t.taskId)
    poll.value.stop()
    emit('refreshQuota')
    message.success('任务已取消')
  } catch (e) { message.error(errorText(e)) }
}

async function retrySegment(itemId: string) {
  const t = volcanoPoll.task.value
  if (!t) return
  try { await api.retryItem(t.taskId, itemId); volcanoPoll.start('VOLCANO_NARRATION', t.taskId) } catch (e) { message.error(errorText(e)) }
}

/** 擦字幕成功后，把结果当作新的素材，接着做解说 */
function replaceWithErased() {
  const v = erasePoll.task.value?.video
  if (!v) return
  sources.value = [{ key: `asset:${v.assetId}`, label: `擦字幕结果（${((v.durationMs ?? 0) / 1000).toFixed(0)}s）`, asset: v }, ...sources.value.slice(1)]
  mode.value = 'VOLCANO_NARRATION'
}

const resultVideo = computed(() => {
  const t = task.value
  if (!t || t.status !== 'SUCCEEDED') return null
  return t.capabilityType === 'VOLCANO_NARRATION' ? t.finalVideo : (t as TencentNarrationTaskDetail | VolcanoSubtitleEraseTaskDetail).video
})
const volcanoSegments = computed(() => volcanoPoll.task.value?.segments ?? [])

function restore(detail: TencentNarrationTaskDetail | VolcanoNarrationTaskDetail | VolcanoSubtitleEraseTaskDetail) {
  mode.value = detail.capabilityType as Mode
  poll.value.start(detail.capabilityType as Mode, detail.taskId)
}
defineExpose({ restore })
</script>

<template>
  <div class="wb">
    <div class="main">
      <section class="card">
        <h4>选择处理能力</h4>
        <NRadioGroup v-model:value="mode" :disabled="busy">
          <NRadioButton v-for="m in MODES" :key="m.value" :value="m.value" :label="m.label" />
        </NRadioGroup>
        <div class="muted">{{ MODES.find(m => m.value === mode)?.desc }}</div>
      </section>

      <section class="card">
        <h4>选择视频素材 <span class="muted">{{ mode === 'TENCENT_NARRATION' ? `${sources.length} 个` : '只用第 1 个' }}</span></h4>
        <div v-for="(s, i) in sources" :key="s.key" :class="['src', { skip: mode !== 'TENCENT_NARRATION' && i > 0 }]">
          <span class="no">{{ i + 1 }}</span>
          <span class="label">{{ s.label }}</span>
          <NTag v-if="mode !== 'TENCENT_NARRATION' && i > 0" size="small" type="warning" :bordered="false">不参与本次提交</NTag>
          <div style="flex: 1" />
          <NButton size="tiny" quaternary :disabled="i === 0" @click="move(i, -1)">上移</NButton>
          <NButton size="tiny" quaternary :disabled="i === sources.length - 1" @click="move(i, 1)">下移</NButton>
          <NButton size="tiny" quaternary type="error" @click="sources.splice(i, 1)">移除</NButton>
        </div>
        <NSpace>
          <NInput v-model:value="urlInput" placeholder="视频地址（/media/... 或 https://...）" style="width: 360px" @keyup.enter="addUrl" />
          <NButton @click="addUrl">添加地址</NButton>
          <NButton :loading="uploading" @click="fileInput?.click()">本地上传</NButton>
          <NButton v-if="sources.length" quaternary type="error" @click="sources = []">清空</NButton>
        </NSpace>
        <input ref="fileInput" type="file" accept=".mp4,.mov" hidden @change="uploadFile">

        <h4 style="margin-top: 14px">正片来源</h4>
        <NSpace>
          <NInput v-model:value="episodeCode" placeholder="剧目 Code，例如 860282" style="width: 220px" @keyup.enter="searchEpisodes" />
          <NButton @click="searchEpisodes">查询正片</NButton>
        </NSpace>
        <div v-if="episodeResult && episodeResult.episodes.length" class="eps">
          <label v-for="e in episodeResult.episodes" :key="e.url" :class="['ep', { on: pickedEpisodes.includes(e.episodeNum ?? -1) }]">
            <input v-model="pickedEpisodes" type="checkbox" :value="e.episodeNum" hidden>
            第 {{ e.episodeNum }} 集<em v-if="e.durationMs"> {{ (e.durationMs / 1000).toFixed(0) }}s</em>
          </label>
          <NButton size="small" type="primary" :disabled="!pickedEpisodes.length" @click="addEpisodes">带入已选 {{ pickedEpisodes.length }} 集</NButton>
        </div>
      </section>

      <section v-if="mode === 'VOLCANO_NARRATION'" class="card">
        <h4>火山解说配置</h4>
        <label class="block">生成要求（可选）</label>
        <NInput v-model:value="volcano.requirements" type="textarea" :maxlength="5000" show-count :autosize="{ minRows: 2, maxRows: 6 }" />
        <label class="block">原声空白密度</label>
        <NSelect v-model:value="volcano.blankDensity" style="width: 180px" :options="[{ label: '不留', value: 'NONE' }, { label: '少量', value: 'LOW' }, { label: '适中', value: 'MEDIUM' }, { label: '较多', value: 'HIGH' }]" />
        <div class="muted">视频时长需在 {{ VOLCANO_NARRATION_LIMITS.minInputSeconds }} ~ {{ VOLCANO_NARRATION_LIMITS.maxInputSeconds }} 秒之间；超过 {{ VOLCANO_NARRATION_LIMITS.segmentMaxSeconds }} 秒会自动分片。</div>
      </section>

      <section v-if="mode === 'TENCENT_NARRATION'" class="card">
        <h4>腾讯解说配置</h4>
        <NRadioGroup v-model:value="tencent.scriptMode">
          <NRadioButton :value="false" label="AI 自动生成" /><NRadioButton :value="true" label="自定义解说词" />
        </NRadioGroup>
        <template v-if="!tencent.scriptMode">
          <label class="block">生成要求（可选）</label>
          <NInput v-model:value="tencent.requirements" type="textarea" :maxlength="TENCENT_NARRATION_LIMITS.requirementsMax" show-count :autosize="{ minRows: 2, maxRows: 6 }" />
          <div class="row">
            <label>剪辑顺序<NSelect v-model:value="tencent.unordered" style="width: 140px" :options="[{ label: '按顺序', value: 0 }, { label: '允许乱序', value: 1 }]" /></label>
            <label>期望输出时长（秒）<NInputNumber v-model:value="tencent.narrationTimeLimit" :min="1" :precision="0" style="width: 140px" /></label>
          </div>
        </template>
        <template v-else>
          <label class="block">解说词</label>
          <NInput v-model:value="tencent.script" type="textarea" :maxlength="TENCENT_NARRATION_LIMITS.scriptMaxChars" show-count :autosize="{ minRows: 5, maxRows: 14 }" />
        </template>
        <div class="row">
          <label>输出语言<NSelect v-model:value="tencent.outputLanguage" style="width: 110px" :options="[{ label: '英文', value: 'en' }, { label: '中文', value: 'zh' }]" /></label>
          <label>解说音色<NSelect v-model:value="tencent.voiceId" style="width: 200px" :options="TENCENT_VOICES" /></label>
          <label>语速 {{ tencent.speed }}<NInputNumber v-model:value="tencent.speed" :min="0" :max="10" :step="0.1" style="width: 110px" /></label>
          <label>成片方式<NSelect v-model:value="tencent.onlyNarration" style="width: 150px" :options="[{ label: '纯解说', value: 1 }, { label: '拼接高光集锦', value: 0 }]" /></label>
          <label>擦除原字幕<NSwitch v-model:value="tencent.erase" /></label>
        </div>
      </section>

      <section class="card">
        <h4>创建任务</h4>
        <div v-if="quotaItem && !quotaItem.unlimited" class="muted">今日次数 {{ quotaItem.used }} / {{ quotaItem.limit }}（剩余 {{ quotaItem.remaining }}）</div>
        <NAlert v-if="mode === 'VOLCANO_SUBTITLE_ERASE'" type="info" :show-icon="false">擦字幕不计额度。</NAlert>
        <NSpace>
          <NButton type="primary" :loading="busy" :disabled="poll.polling.value || (!!quotaItem && !quotaItem.unlimited && quotaItem.remaining === 0)" @click="create">创建任务</NButton>
          <NButton v-if="poll.polling.value && task" @click="cancel">取消</NButton>
        </NSpace>
      </section>

      <section v-if="task && task.status === 'SUCCEEDED'" class="card">
        <h4>处理结果</h4>
        <video v-if="resultVideo" :src="resultVideo.url" controls class="result" />
        <NSpace style="margin-top: 8px">
          <a v-if="resultVideo" :href="resultVideo.url" download class="dl">下载</a>
          <NButton v-if="mode === 'VOLCANO_SUBTITLE_ERASE'" size="small" @click="replaceWithErased">替换原素材并去做火山解说</NButton>
        </NSpace>
        <div v-if="mode === 'VOLCANO_NARRATION' && volcanoSegments.length" class="segs">
          <div v-for="s in volcanoSegments" :key="s.itemId" class="seg">
            分片 {{ s.index + 1 }} · {{ (s.startMs / 1000).toFixed(0) }}s ~ {{ (s.endMs / 1000).toFixed(0) }}s
            <NTag size="small" :type="statusTagType(s.status)" :bordered="false">{{ s.status }}</NTag>
            <a v-if="s.video" :href="s.video.url" target="_blank">分片视频</a>
          </div>
        </div>
      </section>
      <section v-else-if="mode === 'VOLCANO_NARRATION' && volcanoSegments.some(s => s.status === 'FAILED' || s.status === 'TIMEOUT')" class="card">
        <h4>失败的分片</h4>
        <div v-for="s in volcanoSegments.filter(x => x.status === 'FAILED' || x.status === 'TIMEOUT')" :key="s.itemId" class="seg">
          分片 {{ s.index + 1 }} · {{ s.errorMessage }}
          <NButton size="tiny" @click="retrySegment(s.itemId)">重试此分片</NButton>
        </div>
      </section>
    </div>
    <TaskStatusPanel :task="task" :polling="poll.polling.value" :poll-error="poll.error.value" :capability="mode" @refresh="task && poll.refresh(mode, task.taskId)" @cancel="cancel" />
  </div>
</template>

<style scoped>
.wb { display: flex; gap: 16px; align-items: flex-start; }
.main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 12px; }
.card { background: #fff; border-radius: 8px; padding: 16px; display: flex; flex-direction: column; gap: 8px; }
h4 { margin: 0 0 4px; font-size: 14px; }
.muted { color: #86909c; font-size: 12px; font-weight: normal; }
.block { font-size: 13px; color: #4e5969; margin-top: 4px; }
.row { display: flex; flex-wrap: wrap; gap: 16px; margin-top: 8px; }
.row label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: #4e5969; }
.src { display: flex; align-items: center; gap: 8px; font-size: 13px; padding: 4px 0; }
.src.skip { opacity: 0.55; }
.no { width: 20px; color: #86909c; text-align: center; }
.label { max-width: 360px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.eps { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.ep { border: 1px solid #e5e6eb; border-radius: 6px; padding: 4px 10px; font-size: 13px; cursor: pointer; user-select: none; }
.ep.on { border-color: #3370ff; background: #f5f8ff; color: #3370ff; }
.ep em { color: #86909c; font-style: normal; font-size: 12px; }
.result { width: 240px; aspect-ratio: 9 / 16; background: #000; border-radius: 8px; }
.dl { font-size: 13px; color: #3370ff; line-height: 28px; }
.segs, .seg { font-size: 13px; display: flex; align-items: center; gap: 8px; }
.segs { flex-direction: column; align-items: flex-start; margin-top: 8px; }
</style>
