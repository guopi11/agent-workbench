<script setup lang="ts">
/**
 * 前贴工作台（三步）：① 创意文案（本地 Qwen 生成候选，选一个）→ ② 分镜图片（编辑镜头，生成分镜图并选一张做参考）→ ③ 前贴视频（Seedance，计额度）。
 * 共享状态：目标时长、Seedance 模型（决定时长上限，存 localStorage）。每一步有独立任务、独立轮询，右侧状态面板跟随当前步骤。
 */
import { NAlert, NAutoComplete, NButton, NCheckbox, NEmpty, NImage, NImageGroup, NInput, NInputNumber, NSelect, NSlider, NSpace, NStep, NSteps, NTag, useMessage } from 'naive-ui'
import {
  AI_VIDEO_MESSAGES, DEFAULT_SEEDANCE_MODEL, SEEDANCE_LIMITS, SEEDANCE_MODELS, narrationWordRange, seedanceMaxDuration, targetShotCount,
  type Asset, type CapabilityType, type PreRollTextCandidate, type PreRollTextTaskDetail, type QuotaResp, type SeedanceVideoTaskDetail, type SeedanceVoiceOption, type Shot,
  type StoryboardImageCandidate, type StoryboardImageTaskDetail, type VirtualPortrait
} from '#shared/aivideo'
import { countWords, isTerminal, statusTagType, useAiVideoApi, useRequestId, useTaskPolling } from '~/composables/aivideo/useAiVideo'
import DramaSearchSelector from './DramaSearchSelector.vue'
import SaveToLibraryModal from './SaveToLibraryModal.vue'
import ShotEditor, { validateShots } from './ShotEditor.vue'
import TaskStatusPanel from './TaskStatusPanel.vue'

const props = defineProps<{ quota: QuotaResp | null }>()
const emit = defineEmits<{ refreshQuota: [] }>()
const message = useMessage()
const api = useAiVideoApi()

const MODEL_LABEL: Record<string, string> = {
  'doubao-seedance-2.5': 'Seedance 2.5（最长 30 秒，最慢）', 'doubao-seedance-2.0': 'Seedance 2.0（最长 15 秒）',
  'doubao-seedance-2.0-fast': 'Seedance 2.0 Fast（更快）', 'doubao-seedance-2.0-mini': 'Seedance 2.0 Mini（最快）'
}
const VOICE_STYLES = [
  '沉稳磁性的男声，语速适中，带一点悬念感', '年轻明亮的女声，语气惊讶，节奏偏快', '低沉克制的男声，像在讲述一个秘密', '温柔舒缓的女声，情绪逐渐紧张',
  '干练利落的女声，像新闻播报但带情绪', '少年感男声，语气轻快带笑意'
].map(v => ({ label: v, value: v }))

// ---------------------------------------------------------------- 共享状态
const step = ref(1)
const textForm = reactive({ count: 5, durationSeconds: 15, model: DEFAULT_SEEDANCE_MODEL as string, dramaInfo: '', dramaCode: '', references: [''] })
const maxDuration = computed(() => seedanceMaxDuration(textForm.model))
watch(() => textForm.model, () => { if (textForm.durationSeconds > maxDuration.value) textForm.durationSeconds = maxDuration.value })
const STORE_KEY = 'materialRecreationSeedance'
onMounted(() => {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null') as { model?: string; durationSeconds?: number } | null
    if (s?.model && (SEEDANCE_MODELS as readonly string[]).includes(s.model)) textForm.model = s.model
    if (s?.durationSeconds && s.durationSeconds >= 4 && s.durationSeconds <= seedanceMaxDuration(textForm.model)) textForm.durationSeconds = s.durationSeconds
  } catch { /* 忽略损坏的本地存储 */ }
})
watch(() => [textForm.model, textForm.durationSeconds], () => { try { localStorage.setItem(STORE_KEY, JSON.stringify({ model: textForm.model, durationSeconds: textForm.durationSeconds })) } catch { /* 隐私模式 */ } })

const textPoll = useTaskPolling<PreRollTextTaskDetail>()
const imagePoll = useTaskPolling<StoryboardImageTaskDetail>()
const videoPoll = useTaskPolling<SeedanceVideoTaskDetail>(() => emit('refreshQuota'))
const textRid = useRequestId('pre-roll-text')
const imageRid = useRequestId('pre-roll-image')
const videoRid = useRequestId('pre-roll-video')
const busy = reactive({ text: false, image: false, video: false })

const activeTask = computed(() => (step.value === 1 ? textPoll.task.value : step.value === 2 ? imagePoll.task.value : videoPoll.task.value))
const activePoll = computed(() => (step.value === 1 ? textPoll : step.value === 2 ? imagePoll : videoPoll))
const activeCapability = computed<CapabilityType>(() => (step.value === 1 ? 'PRE_ROLL_TEXT' : step.value === 2 ? 'STORYBOARD_IMAGE' : 'SEEDANCE_VIDEO'))

const shots = ref<Shot[]>([])
const narration = ref('')
const selectedTextItemId = ref<string | null>(null)
/** 第 2 步选中的分镜图，作为视频的第一张参考图 */
const storyboard = ref<{ taskId: string; itemId: string; asset: Asset; description: string } | null>(null)
const hasStoryboard = computed(() => !!storyboard.value)

const stepDone = computed(() => [!!selectedTextItemId.value && shots.value.length > 0, hasStoryboard.value, videoPoll.task.value?.status === 'SUCCEEDED' && !!videoPoll.task.value.video])
const hasKnownUsedUp = computed(() => !!props.quota && !props.quota.seedance.unlimited && props.quota.seedance.remaining === 0)

// ---------------------------------------------------------------- 第 1 步：创意文案
function validateText(): string | null {
  if (!textForm.dramaInfo.trim()) return AI_VIDEO_MESSAGES.dramaInfo
  if (textForm.dramaInfo.length > 10000) return 'dramaInfo 不能超过 10000 字'
  if (!textForm.references.some(r => r.trim())) return AI_VIDEO_MESSAGES.referencePreRolls
  if (textForm.count < 5 || textForm.count > 8) return AI_VIDEO_MESSAGES.countText
  return null
}

function resetAfterText() {
  imagePoll.stop(); videoPoll.stop()
  imagePoll.task.value = null; videoPoll.task.value = null
  selectedTextItemId.value = null
  shots.value = []
  narration.value = ''
  storyboard.value = null
}

async function createText() {
  const err = validateText()
  if (err) return message.warning(err)
  busy.text = true
  const payload = { model: 'gpt-5.6-terra', dramaInfo: textForm.dramaInfo.trim(), referencePreRolls: textForm.references.map(r => r.trim()).filter(Boolean), count: textForm.count, durationSeconds: textForm.durationSeconds }
  try {
    const r = await api.create('PRE_ROLL_TEXT', { requestId: textRid.ensure(payload), ...payload })
    textRid.settle()
    resetAfterText()
    textPoll.start('PRE_ROLL_TEXT', r.taskId)
  } catch (e) {
    message.error(errorText(e) + (textRid.settle(e) ? '（本次提交未确认成功，保留原请求 ID，可直接重试）' : ''))
  } finally {
    busy.text = false
  }
}

function selectText(c: PreRollTextCandidate) {
  if (!c.shots?.length) return
  shots.value = [...c.shots].sort((a, b) => a.shotNo - b.shotNo).map(s => ({ ...s }))
  narration.value = c.narrationText ?? ''
  selectedTextItemId.value = c.itemId
  step.value = 2
}

// ---------------------------------------------------------------- 第 2 步：分镜图片
const imageForm = reactive({ requirements: '', count: 3 })

async function createImage() {
  const err = validateShots(shots.value)
  if (err) return message.warning(err)
  busy.image = true
  const payload = { shots: shots.value, count: imageForm.count, ...(imageForm.requirements.trim() ? { requirements: imageForm.requirements.trim() } : {}) }
  try {
    const r = await api.create('STORYBOARD_IMAGE', { requestId: imageRid.ensure(payload), ...payload })
    imageRid.settle()
    storyboard.value = null
    imagePoll.start('STORYBOARD_IMAGE', r.taskId)
  } catch (e) {
    message.error(errorText(e) + (imageRid.settle(e) ? '（本次提交未确认成功，保留原请求 ID，可直接重试）' : ''))
  } finally {
    busy.image = false
  }
}

async function retryImage(c: StoryboardImageCandidate) {
  const t = imagePoll.task.value
  if (!t) return
  try {
    await api.retryItem(t.taskId, c.itemId)
    imagePoll.start('STORYBOARD_IMAGE', t.taskId)
  } catch (e) { message.error(errorText(e)) }
}

function selectStoryboard(c: StoryboardImageCandidate) {
  const t = imagePoll.task.value
  if (!t || !c.asset) return
  storyboard.value = { taskId: t.taskId, itemId: c.itemId, asset: c.asset, description: '该图片是按镜头顺序排列的分镜图，请依据各格画面生成视频' }
  step.value = 3
}

// ---------------------------------------------------------------- 第 3 步：前贴视频
const videoForm = reactive({ requirements: '', voiceId: null as string | null, voiceStyle: '' })
const uploadedImages = ref<Array<{ asset: Asset; description: string }>>([])
const uploadedVideos = ref<Array<{ asset: Asset; description: string }>>([])
const pickedPortraits = ref<string[]>([])
const portraits = ref<VirtualPortrait[]>([])
const voices = ref<SeedanceVoiceOption[]>([])
const uploading = ref(false)
const imageInput = ref<HTMLInputElement | null>(null)
const videoInput = ref<HTMLInputElement | null>(null)
const saveModal = ref(false)

async function loadStep3Data() {
  try { portraits.value = (await $fetch<{ items: VirtualPortrait[] }>('/api/ai-video/virtual-portraits', { query: { pageSize: 200, status: 'ACTIVE' } })).items } catch { /* 没有人像也能继续 */ }
  if (!voices.value.length) { try { voices.value = await $fetch<SeedanceVoiceOption[]>('/api/ai-video/pre-roll/seedance/voice-options') } catch { /* 忽略 */ } }
}
watch(step, s => { if (s === 3) void loadStep3Data() }, { immediate: true })

const portraitImages = computed(() => portraits.value.filter(p => p.assetType === 'Image'))
const portraitVideos = computed(() => portraits.value.filter(p => p.assetType === 'Video' && p.durationMs))
const pickedImages = computed(() => portraitImages.value.filter(p => pickedPortraits.value.includes(p.id)))
const pickedVideos = computed(() => portraitVideos.value.filter(p => pickedPortraits.value.includes(p.id)))
const imageCount = computed(() => (hasStoryboard.value ? 1 : 0) + uploadedImages.value.length + pickedImages.value.length)
const videoCount = computed(() => uploadedVideos.value.length + pickedVideos.value.length)
const videoTotalMs = computed(() => uploadedVideos.value.reduce((a, v) => a + (v.asset.durationMs ?? 0), 0) + pickedVideos.value.reduce((a, v) => a + (v.durationMs ?? 0), 0))
const hasVisualRef = computed(() => imageCount.value + videoCount.value > 0)
const fileCount = computed(() => imageCount.value + videoCount.value + (videoForm.voiceId ? 1 : 0))
watch(hasVisualRef, v => { if (!v) videoForm.voiceId = null })

const narrationWords = computed(() => countWords(narration.value))
const wordRange = computed(() => narrationWordRange(textForm.durationSeconds))

async function uploadAsset(kind: 'image' | 'video', ev: Event) {
  const file = (ev.target as HTMLInputElement).files?.[0]
  ;(ev.target as HTMLInputElement).value = ''
  if (!file) return
  const max = kind === 'image' ? SEEDANCE_LIMITS.uploadImageMaxBytes : SEEDANCE_LIMITS.uploadVideoMaxBytes
  if (file.size > max) return message.error(`${kind === 'image' ? '图片' : '视频'}不能超过 ${Math.round(max / 1024 / 1024)}MB`)
  if (kind === 'image' && imageCount.value >= SEEDANCE_LIMITS.maxReferenceImages) return message.warning(AI_VIDEO_MESSAGES.refCount)
  if (kind === 'video' && videoCount.value >= SEEDANCE_LIMITS.maxReferenceVideos) return message.warning(AI_VIDEO_MESSAGES.refCount)
  uploading.value = true
  try {
    const fd = new FormData()
    fd.append('file', file, file.name)
    const asset = await $fetch<Asset>('/api/ai-video/assets/upload', { method: 'POST', body: fd })
    if (kind === 'video' && !asset.durationMs) { message.error('无法读取视频时长，请换一个文件'); return }
    ;(kind === 'image' ? uploadedImages : uploadedVideos).value.push({ asset, description: '' })
  } catch (e) { message.error(errorText(e)) } finally { uploading.value = false }
}

function validateVideo(): string | null {
  const err = validateShots(shots.value, textForm.durationSeconds)
  if (err) return err
  if (narration.value.length > SEEDANCE_LIMITS.narrationMax) return `旁白不能超过 ${SEEDANCE_LIMITS.narrationMax} 字`
  if (imageCount.value > SEEDANCE_LIMITS.maxReferenceImages || videoCount.value > SEEDANCE_LIMITS.maxReferenceVideos) return AI_VIDEO_MESSAGES.refCount
  if (fileCount.value > SEEDANCE_LIMITS.maxReferenceFiles) return AI_VIDEO_MESSAGES.refTotal
  if (videoTotalMs.value > SEEDANCE_LIMITS.maxReferenceVideoTotalMs) return AI_VIDEO_MESSAGES.refVideoDuration
  if (videoForm.voiceId && !hasVisualRef.value) return AI_VIDEO_MESSAGES.voiceOnly
  return null
}

function buildVideoPayload() {
  const desc = (d: string) => (d.trim() ? { description: d.trim() } : {})
  const sb = storyboard.value
  const referenceImages = [
    ...(sb ? [{ sourceImageTaskId: sb.taskId, sourceImageItemId: sb.itemId, ...desc(sb.description) }] : []),
    ...uploadedImages.value.map(i => ({ assetId: i.asset.assetId, ...desc(i.description) })),
    ...pickedImages.value.map(p => ({ virtualPortraitId: p.id }))
  ]
  const referenceVideos = [...uploadedVideos.value.map(v => ({ assetId: v.asset.assetId, ...desc(v.description) })), ...pickedVideos.value.map(p => ({ virtualPortraitId: p.id }))]
  return {
    model: textForm.model, shots: shots.value, durationSeconds: textForm.durationSeconds,
    ...(narration.value.trim() ? { narrationText: narration.value.trim() } : {}),
    ...(videoForm.voiceStyle.trim() ? { voiceStyle: videoForm.voiceStyle.trim() } : {}),
    ...(videoForm.voiceId && hasVisualRef.value ? { voiceId: videoForm.voiceId } : {}),
    ...(videoForm.requirements.trim() ? { requirements: videoForm.requirements.trim() } : {}),
    ...(referenceImages.length ? { referenceImages } : {}), ...(referenceVideos.length ? { referenceVideos } : {})
  }
}

async function createVideo() {
  const err = validateVideo()
  if (err) return message.warning(err)
  if (hasKnownUsedUp.value) return message.warning('今日视频生成额度已用完')
  busy.video = true
  const payload = buildVideoPayload()
  try {
    const r = await api.create('SEEDANCE_VIDEO', { requestId: videoRid.ensure(payload), ...payload })
    videoRid.settle()
    videoPoll.start('SEEDANCE_VIDEO', r.taskId)
    emit('refreshQuota')
  } catch (e) {
    message.error(errorText(e) + (videoRid.settle(e) ? '（本次提交未确认成功，保留原请求 ID，可直接重试）' : ''))
  } finally {
    busy.video = false
  }
}

let previewAudio: HTMLAudioElement | null = null
function previewVoice(v: SeedanceVoiceOption) {
  previewAudio?.pause()
  previewAudio = new Audio(v.previewUrl)
  previewAudio.play().catch(() => message.error('试听失败'))
}
onBeforeUnmount(() => previewAudio?.pause())

async function cancelActive() {
  const t = activeTask.value
  if (!t) return
  try {
    await api.cancel(t.taskId)
    await activePoll.value.refresh(activeCapability.value, t.taskId)
    activePoll.value.stop()
    emit('refreshQuota')
    message.success('任务已取消')
  } catch (e) { message.error(errorText(e)) }
}

/** 从任务历史恢复：把任务详情放回对应步骤并继续轮询 */
function restore(detail: PreRollTextTaskDetail | StoryboardImageTaskDetail | SeedanceVideoTaskDetail) {
  if (detail.capabilityType === 'PRE_ROLL_TEXT') { step.value = 1; textPoll.start('PRE_ROLL_TEXT', detail.taskId) }
  else if (detail.capabilityType === 'STORYBOARD_IMAGE') { step.value = 2; imagePoll.start('STORYBOARD_IMAGE', detail.taskId) }
  else { step.value = 3; videoPoll.start('SEEDANCE_VIDEO', detail.taskId) }
}
defineExpose({ restore })

const textTask = computed(() => textPoll.task.value)
const imageTask = computed(() => imagePoll.task.value)
const videoTask = computed(() => videoPoll.task.value)
const newRef = () => textForm.references.push('')
</script>

<template>
  <div class="wb">
    <div class="main">
      <NSteps :current="step" size="small" @update:current="(n: number) => (step = n)">
        <NStep title="创意文案" description="生成并选择镜头与旁白" :status="stepDone[0] ? 'finish' : undefined" />
        <NStep title="分镜图片" description="编辑镜头并选择图片" :status="stepDone[1] ? 'finish' : undefined" />
        <NStep title="前贴视频" description="配置参考并生成成片" :status="stepDone[2] ? 'finish' : undefined" />
      </NSteps>

      <!-- ① 创意文案 -->
      <section v-show="step === 1" class="card">
        <h4>短剧与目标</h4>
        <div class="grid">
          <label>候选数量<NInputNumber v-model:value="textForm.count" :min="5" :max="8" :precision="0" style="width: 120px" /></label>
          <label>目标模型<NSelect v-model:value="textForm.model" :options="SEEDANCE_MODELS.map(m => ({ label: MODEL_LABEL[m], value: m }))" style="width: 300px" /></label>
          <label class="wide">目标时长 {{ textForm.durationSeconds }} 秒<NSlider v-model:value="textForm.durationSeconds" :min="4" :max="maxDuration" :step="1" :marks="{ 4: '4s', 15: '15s', ...(maxDuration > 15 ? { 30: '30s' } : {}) }" style="width: 360px; margin-top: 6px" /></label>
        </div>
        <label class="block">短剧信息（必填）</label>
        <DramaSearchSelector @pick="d => { textForm.dramaInfo = d.info; textForm.dramaCode = d.code }" />
        <NInput v-model:value="textForm.dramaInfo" type="textarea" :maxlength="10000" show-count :autosize="{ minRows: 4, maxRows: 10 }" placeholder="剧名、人物关系、核心冲突、爽点……可以搜索剧目自动带入后再修改" style="margin-top: 8px" />
        <label class="block">参考前贴 <span class="muted">仅参考风格 / 氛围 / 结构，不参考内容</span></label>
        <div v-for="(_, i) in textForm.references" :key="i" class="ref-row">
          <NInput v-model:value="textForm.references[i]" type="textarea" :autosize="{ minRows: 2, maxRows: 5 }" :placeholder="`参考前贴 ${i + 1}：描述它的开场方式、节奏、钩子`" />
          <NButton size="small" quaternary type="error" :disabled="textForm.references.length <= 1" @click="textForm.references.splice(i, 1)">删除</NButton>
        </div>
        <NSpace>
          <NButton size="small" @click="newRef">增加参考</NButton>
          <NButton type="primary" :loading="busy.text" :disabled="textPoll.polling.value" @click="createText">生成文案</NButton>
          <NButton v-if="textPoll.polling.value && textTask" @click="cancelActive">取消</NButton>
        </NSpace>

        <h4 v-if="textTask?.candidates?.length">候选文案</h4>
        <div v-for="c in textTask?.candidates ?? []" :key="c.itemId" :class="['cand', { picked: selectedTextItemId === c.itemId }]">
          <div class="cand-head">
            <b>候选 {{ c.index + 1 }}</b>
            <NTag size="small" :type="statusTagType(c.status)" :bordered="false">{{ c.status === 'SUCCEEDED' ? '可用' : c.status }}</NTag>
            <span class="muted">{{ c.shots?.length ?? 0 }} 镜 · {{ (c.shots ?? []).reduce((a, s) => a + s.durationSeconds, 0) }} 秒</span>
            <div style="flex: 1" />
            <NButton size="small" type="primary" :disabled="c.status !== 'SUCCEEDED' || !c.shots?.length" @click="selectText(c)">{{ selectedTextItemId === c.itemId ? '已选择' : '选择' }}</NButton>
          </div>
          <div class="cand-text">{{ c.contentText }}</div>
          <div class="cand-narr">{{ c.narrationText }}</div>
          <div v-if="c.errorMessage" class="err">{{ c.errorMessage }}</div>
          <div v-if="c.warnings?.length" class="warn">{{ c.warnings.join('；') }}</div>
        </div>
      </section>

      <!-- ② 分镜图片 -->
      <section v-show="step === 2" class="card">
        <h4>镜头表</h4>
        <NEmpty v-if="!shots.length" description="请先在第 1 步选择一个文案候选，或直接新增镜头" size="small">
          <template #extra><NButton size="small" @click="shots = Array.from({ length: targetShotCount(textForm.durationSeconds) }, (_, i) => ({ shotNo: i + 1, shotSize: '中景', cameraMovement: '固定', durationSeconds: Math.floor(textForm.durationSeconds / targetShotCount(textForm.durationSeconds)) + (i < textForm.durationSeconds % targetShotCount(textForm.durationSeconds) ? 1 : 0), visualContent: '', dialogueNarration: '（无）', soundBgm: null, notes: null }))">按目标时长生成空镜头表</NButton></template>
        </NEmpty>
        <ShotEditor v-else v-model="shots" :target-seconds="textForm.durationSeconds" />
        <h4>分镜图配置</h4>
        <label class="block">画面要求（可选，留空用默认模板）</label>
        <NInput v-model:value="imageForm.requirements" type="textarea" :maxlength="5000" show-count :autosize="{ minRows: 2, maxRows: 6 }" />
        <div class="grid" style="margin-top: 8px"><label>候选数量<NInputNumber v-model:value="imageForm.count" :min="1" :max="8" :precision="0" style="width: 120px" /></label></div>
        <NSpace>
          <NButton @click="step = 1">返回文案</NButton>
          <NButton type="primary" :loading="busy.image" :disabled="imagePoll.polling.value || !shots.length" @click="createImage">生成分镜图</NButton>
          <NButton v-if="imagePoll.polling.value && imageTask" @click="cancelActive">取消</NButton>
          <NButton :disabled="!shots.length" @click="step = 3">跳过分镜图，直接做视频</NButton>
        </NSpace>

        <h4 v-if="imageTask?.candidates?.length">分镜图候选</h4>
        <NImageGroup>
          <div class="img-grid">
            <div v-for="c in imageTask?.candidates ?? []" :key="c.itemId" :class="['img-card', { picked: storyboard?.itemId === c.itemId }]">
              <NImage v-if="c.asset" :src="c.asset.url" object-fit="contain" class="img" />
              <div v-else class="img placeholder">{{ c.status === 'FAILED' ? '生成失败' : '生成中…' }}</div>
              <div class="cand-head">
                <b>候选 {{ c.index + 1 }}</b>
                <NTag size="small" :type="statusTagType(c.status)" :bordered="false">{{ c.status === 'SUCCEEDED' ? '完成' : c.status }}</NTag>
              </div>
              <div v-if="c.errorMessage" class="err">{{ c.errorMessage }}</div>
              <NButton v-if="c.status === 'SUCCEEDED'" size="small" type="primary" @click="selectStoryboard(c)">选为视频参考图</NButton>
              <NButton v-else-if="c.status === 'FAILED'" size="small" @click="retryImage(c)">仅重试此候选</NButton>
            </div>
          </div>
        </NImageGroup>
      </section>

      <!-- ③ 前贴视频 -->
      <section v-show="step === 3" class="card">
        <h4>视频镜头内容</h4>
        <ShotEditor v-if="shots.length" v-model="shots" :target-seconds="textForm.durationSeconds" />
        <NEmpty v-else description="还没有镜头，请回到第 1 / 2 步" size="small" />
        <label class="block">旁白（留空 = 无旁白视频）</label>
        <NInput v-model:value="narration" type="textarea" :maxlength="SEEDANCE_LIMITS.narrationMax" show-count :autosize="{ minRows: 2, maxRows: 6 }" />
        <div :class="['muted', { warn: narration.trim() && (narrationWords < wordRange.min || narrationWords > wordRange.max) }]">英文词数 {{ narrationWords }}，建议 {{ wordRange.min }} ~ {{ wordRange.max }}（按 {{ textForm.durationSeconds }} 秒）</div>
        <div class="grid" style="margin-top: 8px">
          <label>生成模型<NSelect v-model:value="textForm.model" :options="SEEDANCE_MODELS.map(m => ({ label: MODEL_LABEL[m], value: m }))" style="width: 300px" /></label>
          <label class="wide">视频时长 {{ textForm.durationSeconds }} 秒<NSlider v-model:value="textForm.durationSeconds" :min="4" :max="maxDuration" :step="1" style="width: 300px; margin-top: 6px" /></label>
        </div>
        <label class="block">画面要求（可选）</label>
        <NInput v-model:value="videoForm.requirements" type="textarea" :maxlength="SEEDANCE_LIMITS.requirementsMax" show-count :autosize="{ minRows: 2, maxRows: 5 }" />

        <h4>视觉参考 <span class="muted">图片 {{ imageCount }}/{{ SEEDANCE_LIMITS.maxReferenceImages }} · 视频 {{ videoCount }}/{{ SEEDANCE_LIMITS.maxReferenceVideos }}（{{ (videoTotalMs / 1000).toFixed(1) }}/{{ SEEDANCE_LIMITS.maxReferenceVideoTotalMs / 1000 }}s）· 文件 {{ fileCount }}/{{ SEEDANCE_LIMITS.maxReferenceFiles }}</span></h4>
        <NAlert type="info" :show-icon="false" style="margin-bottom: 8px">直接上传的图片 / 视频不能包含人像（包括虚拟人像），人像素材请在「虚拟人像」里上传后在下面选用。</NAlert>

        <div v-if="storyboard" class="ref">
          <NImage :src="storyboard.asset.url" width="48" />
          <b>分镜参考图</b>
          <NInput v-model:value="storyboard.description" size="small" :maxlength="SEEDANCE_LIMITS.descriptionMax" placeholder="图片说明" style="flex: 1" />
          <NButton size="tiny" quaternary @click="storyboard = null">移除</NButton>
        </div>
        <div v-for="(r, i) in uploadedImages" :key="r.asset.assetId" class="ref">
          <NImage :src="r.asset.url" width="48" />
          <span>上传图片</span>
          <NInput v-model:value="r.description" size="small" :maxlength="SEEDANCE_LIMITS.descriptionMax" placeholder="图片说明" style="flex: 1" />
          <NButton size="tiny" quaternary @click="uploadedImages.splice(i, 1)">移除</NButton>
        </div>
        <div v-for="(r, i) in uploadedVideos" :key="r.asset.assetId" class="ref">
          <video :src="r.asset.url" width="48" height="64" />
          <span>上传视频 {{ ((r.asset.durationMs ?? 0) / 1000).toFixed(1) }}s</span>
          <NInput v-model:value="r.description" size="small" :maxlength="SEEDANCE_LIMITS.descriptionMax" placeholder="视频说明" style="flex: 1" />
          <NButton size="tiny" quaternary @click="uploadedVideos.splice(i, 1)">移除</NButton>
        </div>
        <NSpace>
          <NButton size="small" :loading="uploading" @click="imageInput?.click()">上传参考图片</NButton>
          <NButton size="small" :loading="uploading" @click="videoInput?.click()">上传参考视频</NButton>
        </NSpace>
        <input ref="imageInput" type="file" accept=".png,.jpg,.jpeg,.webp,.gif,.bmp" hidden @change="uploadAsset('image', $event)">
        <input ref="videoInput" type="file" accept=".mp4,.mov" hidden @change="uploadAsset('video', $event)">

        <label class="block">从虚拟人像库选用</label>
        <div v-if="!portraits.length" class="muted">没有可用的虚拟人像，可以到「虚拟人像」页签上传。</div>
        <div class="portraits">
          <label v-for="p in portraits" :key="p.id" class="portrait">
            <NCheckbox :checked="pickedPortraits.includes(p.id)" :disabled="p.assetType === 'Video' && !p.durationMs" @update:checked="(v: boolean) => (v ? pickedPortraits.push(p.id) : pickedPortraits.splice(pickedPortraits.indexOf(p.id), 1))" />
            <img v-if="p.assetType === 'Image'" :src="p.previewUrl" alt="">
            <video v-else :src="p.previewUrl" />
            <span>{{ p.name || p.id }}<em>{{ p.assetType === 'Video' ? ` ${((p.durationMs ?? 0) / 1000).toFixed(0)}s` : '' }}</em></span>
          </label>
        </div>

        <template v-if="hasVisualRef">
          <label class="block">旁白参考音色</label>
          <NSpace>
            <NSelect v-model:value="videoForm.voiceId" clearable placeholder="无参考" :options="voices.map(v => ({ label: v.displayName, value: v.voiceId }))" style="width: 220px" />
            <NButton v-if="videoForm.voiceId" size="small" @click="previewVoice(voices.find(v => v.voiceId === videoForm.voiceId)!)">试听</NButton>
          </NSpace>
        </template>
        <label class="block">旁白表达风格（可选，≤ {{ SEEDANCE_LIMITS.voiceStyleMax }} 字）</label>
        <NAutoComplete v-model:value="videoForm.voiceStyle" :options="VOICE_STYLES" :maxlength="SEEDANCE_LIMITS.voiceStyleMax" placeholder="选一条预设，或自己写" />

        <h4>创建前贴视频</h4>
        <div v-if="quota && !quota.seedance.unlimited" class="muted">今日次数 {{ quota.seedance.used }} / {{ quota.seedance.limit }}（剩余 {{ quota.seedance.remaining }}）</div>
        <NSpace>
          <NButton @click="step = 2">返回分镜图</NButton>
          <NButton type="primary" :loading="busy.video" :disabled="videoPoll.polling.value || hasKnownUsedUp || !shots.length" @click="createVideo">创建前贴视频</NButton>
          <NButton v-if="videoPoll.polling.value && videoTask" @click="cancelActive">取消</NButton>
        </NSpace>

        <template v-if="videoTask?.status === 'SUCCEEDED' && videoTask.video">
          <h4>前贴成片</h4>
          <video :src="videoTask.video.url" controls class="result" />
          <NSpace style="margin-top: 8px">
            <NButton type="primary" @click="saveModal = true">保存到前贴库</NButton>
            <a :href="videoTask.video.url" download class="dl">下载</a>
          </NSpace>
        </template>
      </section>
    </div>

    <TaskStatusPanel :task="activeTask" :polling="activePoll.polling.value" :poll-error="activePoll.error.value" :capability="activeCapability" @refresh="activeTask && activePoll.refresh(activeCapability, activeTask.taskId)" @cancel="cancelActive" />
    <SaveToLibraryModal v-model:show="saveModal" :task-id="videoTask?.taskId ?? ''" />
  </div>
</template>

<style scoped>
.wb { display: flex; gap: 16px; align-items: flex-start; }
.main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 12px; }
.card { background: #fff; border-radius: 8px; padding: 16px; display: flex; flex-direction: column; gap: 8px; }
h4 { margin: 10px 0 2px; font-size: 14px; }
.grid { display: flex; flex-wrap: wrap; gap: 16px; }
.grid label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: #4e5969; }
.block { font-size: 13px; color: #4e5969; margin-top: 6px; }
.muted { color: #86909c; font-size: 12px; font-weight: normal; }
.warn { color: #d97706; font-size: 12px; }
.err { color: #d03050; font-size: 12px; }
.ref-row { display: flex; gap: 8px; align-items: flex-start; }
.cand { border: 1px solid #e5e6eb; border-radius: 8px; padding: 10px; display: flex; flex-direction: column; gap: 6px; }
.cand.picked { border-color: #3370ff; background: #f5f8ff; }
.cand-head { display: flex; align-items: center; gap: 8px; }
.cand-text { font-size: 14px; line-height: 1.6; }
.cand-narr { font-size: 12px; color: #4e5969; font-style: italic; }
.img-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 12px; }
.img-card { border: 1px solid #e5e6eb; border-radius: 8px; padding: 8px; display: flex; flex-direction: column; gap: 6px; }
.img-card.picked { border-color: #3370ff; }
.img { width: 100%; height: 280px; background: #f2f3f5; border-radius: 6px; }
.placeholder { display: flex; align-items: center; justify-content: center; color: #86909c; font-size: 13px; }
.ref { display: flex; align-items: center; gap: 8px; font-size: 13px; }
.ref video { object-fit: cover; border-radius: 4px; }
.portraits { display: flex; flex-wrap: wrap; gap: 10px; }
.portrait { display: flex; align-items: center; gap: 6px; border: 1px solid #e5e6eb; border-radius: 6px; padding: 4px 8px; font-size: 12px; cursor: pointer; }
.portrait img, .portrait video { width: 28px; height: 40px; object-fit: cover; border-radius: 3px; }
.portrait em { color: #86909c; font-style: normal; }
.result { width: 240px; aspect-ratio: 9 / 16; background: #000; border-radius: 8px; }
.dl { font-size: 13px; color: #3370ff; line-height: 34px; }
</style>
