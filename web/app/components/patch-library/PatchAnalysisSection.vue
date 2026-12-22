<script setup lang="ts">
/** 前贴分析：提交 → 轮询 → 展示结构化分析与 Seedance 分段提示词（可复制）。本地 Qwen，通常 10~60 秒。 */
import { NAlert, NButton, NEmpty, NSelect, NSpace, NSpin, NTag, useMessage } from 'naive-ui'
import type { PrerollAnalysisTask } from '~~/server/aivideo/types'
import { usePatchLibrary } from '~/composables/aivideo/usePatchLibrary'

const props = defineProps<{ prerollId: number; canAnalyze: boolean }>()
const message = useMessage()
const lib = usePatchLibrary()

const task = ref<PrerollAnalysisTask | null>(null)
const analyzable = ref(true)
const outputMode = ref<'segments' | 'merged'>('segments')
const submitting = ref(false)
let timer: ReturnType<typeof setTimeout> | null = null

const running = computed(() => task.value?.status === 'PENDING' || task.value?.status === 'RUNNING')
const result = computed(() => task.value?.result ?? null)
const paceText: Record<string, string> = { fast: '快节奏', medium: '中等节奏', slow: '慢节奏' }

function stopPolling() { if (timer) clearTimeout(timer); timer = null }

function poll(taskId: string) {
  stopPolling()
  timer = setTimeout(async () => {
    try {
      task.value = await lib.analysisTask(taskId)
      if (running.value) poll(taskId)
    } catch (e) {
      message.error(errorText(e))
    }
  }, 2500)
}

async function load() {
  try {
    const r = await lib.latestAnalysis(props.prerollId)
    analyzable.value = r.analyzable
    task.value = r.task
    if (r.task) outputMode.value = r.task.outputMode
    if (running.value && task.value) poll(task.value.taskId)
  } catch (e) {
    message.error(errorText(e))
  }
}

async function submit(force = false) {
  submitting.value = true
  try {
    task.value = await lib.analyze(props.prerollId, { outputMode: outputMode.value, force })
    if (task.value.reused && !force) message.info('已有同样参数的分析结果，直接展示')
    if (running.value) poll(task.value.taskId)
  } catch (e) {
    message.error(errorText(e))
  } finally {
    submitting.value = false
  }
}

async function copy(text: string, what = '提示词') {
  try { await navigator.clipboard.writeText(text); message.success(`${what}已复制`) } catch { message.error('复制失败，请手动选择文本') }
}

watch(() => props.prerollId, load, { immediate: true })
onBeforeUnmount(stopPolling)
</script>

<template>
  <div class="analysis">
    <div class="head">
      <b>前贴分析</b>
      <span class="muted">由本地模型分析前贴结构，并生成可直接用于视频生成的分段提示词</span>
      <div style="flex: 1" />
      <template v-if="canAnalyze">
        <NSelect v-model:value="outputMode" size="small" style="width: 130px" :disabled="running" :options="[{ label: '分段提示词', value: 'segments' }, { label: '合并为一条', value: 'merged' }]" />
        <NButton size="small" type="primary" :disabled="!analyzable || running" :loading="submitting" @click="submit(!!task && task.status !== 'FAILED')">{{ task ? '重新分析' : '开始分析' }}</NButton>
      </template>
    </div>

    <NAlert v-if="!analyzable" type="warning" :show-icon="false">这条前贴缺少时长信息或区间太短，无法分析。</NAlert>
    <NEmpty v-else-if="!task" description="还没有分析过" size="small" />
    <div v-else-if="running" class="state"><NSpin size="small" /> <span>{{ task.status === 'PENDING' ? `排队中${task.queuePosition ? `（前面还有 ${task.queuePosition - 1} 个任务）` : ''}` : '分析中，请稍候…' }}</span></div>
    <NAlert v-else-if="task.status === 'FAILED'" type="error" :show-icon="false">{{ task.errorMessage }}</NAlert>
    <template v-else-if="result">
      <div class="meta">
        <NTag size="small" :bordered="false">{{ task.outputMode === 'segments' ? '分段' : '合并' }}</NTag>
        <NTag size="small" :bordered="false">{{ (task.startMs / 1000).toFixed(1) }}s ~ {{ (task.effectiveEndMs / 1000).toFixed(1) }}s</NTag>
        <NTag v-if="task.truncated" size="small" type="warning" :bordered="false">已截取前 60 秒</NTag>
        <NTag v-if="result.aspectRatio" size="small" :bordered="false">{{ result.aspectRatio }}</NTag>
        <NTag size="small" :bordered="false">{{ paceText[result.editingAnalysis.pace] }}{{ result.editingAnalysis.shotCount ? ` · 约 ${result.editingAnalysis.shotCount} 镜` : '' }}</NTag>
        <NTag v-if="task.reused" size="small" type="info" :bordered="false">复用已有结果</NTag>
      </div>
      <dl class="kv">
        <dt>钩子</dt><dd>{{ result.analysis.hook }}</dd>
        <dt>冲突</dt><dd>{{ result.analysis.conflict }}</dd>
        <dt>情绪</dt><dd>{{ result.analysis.emotion }}（{{ result.analysis.emotionCurve }}）</dd>
        <dt>受众</dt><dd>{{ result.analysis.audience }}</dd>
        <dt>卖点</dt><dd><NSpace size="small"><NTag v-for="s in result.analysis.sellingPoints" :key="s" size="small" type="success" :bordered="false">{{ s }}</NTag></NSpace></dd>
        <dt v-if="result.analysis.risks.length">风险</dt><dd v-if="result.analysis.risks.length"><NSpace size="small"><NTag v-for="s in result.analysis.risks" :key="s" size="small" type="warning" :bordered="false">{{ s }}</NTag></NSpace></dd>
        <dt>剪辑</dt><dd>{{ result.editingAnalysis.summary }}</dd>
      </dl>
      <div class="segs-head">
        <b>Seedance 提示词（{{ result.seedancePrompt.segmentCount }} 段 · 共 {{ result.seedancePrompt.totalDurationSeconds }} 秒）</b>
        <NButton size="tiny" @click="copy(result.seedancePrompt.promptText, '全部提示词')">复制全部</NButton>
      </div>
      <div v-for="s in result.seedancePrompt.segments" :key="s.segmentNo" class="seg">
        <div class="seg-top">
          <NTag size="small" type="info" :bordered="false">第 {{ s.segmentNo }} 段 · {{ s.durationSeconds }}s</NTag>
          <span class="muted">{{ s.sourceStartSec }}s ~ {{ s.sourceEndSec }}s</span>
          <b v-if="s.title">{{ s.title }}</b>
          <div style="flex: 1" />
          <NButton size="tiny" quaternary @click="copy(s.promptText)">复制</NButton>
        </div>
        <div class="prompt">{{ s.promptText }}</div>
        <div v-if="s.narrationText" class="narration">旁白：{{ s.narrationText }}</div>
      </div>
      <div v-if="result.seedancePrompt.shared.characters.length || result.seedancePrompt.shared.locations.length || result.seedancePrompt.shared.keyProps.length" class="shared">
        <b>共享设定</b>
        <div v-for="c in result.seedancePrompt.shared.characters" :key="c.id">{{ c.id }}（人物）{{ c.role }}</div>
        <div v-for="c in result.seedancePrompt.shared.locations" :key="c.id">{{ c.id }}（场景）{{ c.name }}</div>
        <div v-for="c in result.seedancePrompt.shared.keyProps" :key="c.id">{{ c.id }}（道具）{{ c.name }}</div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.analysis { border: 1px solid #e5e6eb; border-radius: 8px; padding: 12px; display: flex; flex-direction: column; gap: 10px; }
.head { display: flex; align-items: center; gap: 8px; }
.muted { color: #86909c; font-size: 12px; }
.state { display: flex; align-items: center; gap: 8px; color: #4e5969; }
.meta { display: flex; flex-wrap: wrap; gap: 6px; }
.kv { display: grid; grid-template-columns: 48px 1fr; gap: 6px 10px; margin: 0; font-size: 13px; }
.kv dt { color: #86909c; }
.kv dd { margin: 0; }
.segs-head { display: flex; align-items: center; gap: 8px; }
.seg { background: #f7f8fa; border-radius: 6px; padding: 8px 10px; display: flex; flex-direction: column; gap: 4px; }
.seg-top { display: flex; align-items: center; gap: 8px; }
.prompt { font-size: 13px; line-height: 1.6; white-space: pre-wrap; }
.narration { font-size: 12px; color: #4e5969; }
.shared { font-size: 12px; color: #4e5969; display: flex; flex-direction: column; gap: 2px; }
</style>
