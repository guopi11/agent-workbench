<script setup lang="ts">
/** 任务状态面板（右侧）：状态、阶段、进度、任务 ID、耗时、错误与 warnings；排队 / 处理中可取消。 */
import { NButton, NProgress, NTag, useMessage } from 'naive-ui'
import { CAPABILITY_TEXT, STAGE_TEXT, TASK_STATUS_TEXT, type CapabilityType, type TaskDetail } from '#shared/aivideo'
import { isTerminal, statusTagType, taskErrorText } from '~/composables/aivideo/useAiVideo'

const props = defineProps<{ task: TaskDetail | null; polling: boolean; pollError?: string; capability: CapabilityType }>()
const emit = defineEmits<{ refresh: []; cancel: [] }>()
const message = useMessage()

const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | null = null
onMounted(() => { timer = setInterval(() => { now.value = Date.now() }, 1000) })
onBeforeUnmount(() => { if (timer) clearInterval(timer) })

const t = computed(() => props.task)
const terminal = computed(() => !!t.value && isTerminal(t.value.status))
const stageText = computed(() => (t.value?.stage ? (STAGE_TEXT[t.value.stage] ?? t.value.stage) : TASK_STATUS_TEXT[t.value!.status]))
const elapsed = computed(() => {
  if (!t.value) return ''
  const start = new Date(t.value.createTime).getTime()
  const end = t.value.finishTime ? new Date(t.value.finishTime).getTime() : now.value
  const s = Math.max(0, Math.round((end - start) / 1000))
  return s >= 60 ? `${Math.floor(s / 60)} 分 ${s % 60} 秒` : `${s} 秒`
})
const fmt = (iso: string) => new Date(iso).toLocaleString('zh-CN', { hour12: false })
const progressStatus = computed(() => (t.value?.status === 'SUCCEEDED' ? 'success' : ['FAILED', 'TIMEOUT', 'SUBMIT_UNKNOWN'].includes(t.value?.status ?? '') ? 'error' : t.value?.status === 'PARTIAL_FAILED' ? 'warning' : 'info'))

async function copyId() {
  if (!t.value) return
  try { await navigator.clipboard.writeText(t.value.taskId); message.success('任务 ID 已复制') } catch { message.error('复制失败') }
}
</script>

<template>
  <aside class="panel">
    <div class="head">
      <b>任务状态</b>
      <NButton v-if="t" size="tiny" quaternary :loading="polling && !terminal" @click="emit('refresh')">刷新</NButton>
    </div>
    <div v-if="!t" class="empty">{{ polling ? '正在查询任务…' : '还没有任务。提交后这里会显示进度。' }}</div>
    <template v-else>
      <div class="row">
        <NTag size="small" :type="statusTagType(t.status)" :bordered="false">{{ TASK_STATUS_TEXT[t.status] }}</NTag>
        <span class="cap">{{ CAPABILITY_TEXT[capability] }}</span>
      </div>
      <NProgress type="line" :percentage="t.progress" :status="progressStatus" :indicator-placement="'inside'" :height="16" />
      <dl>
        <dt>阶段</dt><dd>{{ stageText }}</dd>
        <dt>任务 ID</dt><dd class="id" @click="copyId">{{ t.taskId }}<span class="hint">点击复制</span></dd>
        <dt>耗时</dt><dd>{{ elapsed }}</dd>
        <dt>创建</dt><dd>{{ fmt(t.createTime) }}</dd>
        <dt v-if="t.finishTime">完成</dt><dd v-if="t.finishTime">{{ fmt(t.finishTime) }}</dd>
      </dl>
      <div v-if="pollError" class="warn">查询失败：{{ pollError }}（会自动重试）</div>
      <div v-if="terminal && t.status !== 'SUCCEEDED' && t.status !== 'CANCELED'" class="err">{{ taskErrorText(t) }}</div>
      <div v-if="t.quotaRefundStatus" class="info">额度{{ t.quotaRefundStatus === 'REFUNDED' ? '已退回' : '退回中，稍后自动完成' }}</div>
      <ul v-if="t.warnings?.length" class="warnings"><li v-for="(w, i) in t.warnings" :key="i">{{ w }}</li></ul>
      <NButton v-if="!terminal" size="small" block @click="emit('cancel')">取消任务</NButton>
    </template>
  </aside>
</template>

<style scoped>
.panel { width: 252px; flex: none; background: #fff; border-radius: 8px; padding: 12px; display: flex; flex-direction: column; gap: 10px; align-self: flex-start; position: sticky; top: 0; }
.head { display: flex; align-items: center; justify-content: space-between; }
.empty { color: #86909c; font-size: 13px; line-height: 1.6; }
.row { display: flex; align-items: center; gap: 8px; }
.cap { color: #4e5969; font-size: 13px; }
dl { display: grid; grid-template-columns: 42px 1fr; gap: 4px 8px; margin: 0; font-size: 12px; }
dt { color: #86909c; }
dd { margin: 0; word-break: break-all; }
.id { cursor: pointer; }
.hint { color: #3370ff; margin-left: 6px; font-size: 11px; }
.warn { font-size: 12px; color: #d97706; }
.err { font-size: 12px; color: #d03050; background: #fff1f0; padding: 6px 8px; border-radius: 6px; line-height: 1.6; }
.info { font-size: 12px; color: #18a058; }
.warnings { margin: 0; padding-left: 16px; font-size: 12px; color: #d97706; }
</style>
