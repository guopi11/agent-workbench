<script setup lang="ts">
/** 任务历史抽屉：按能力 / 状态 / 时间筛选，游标分页「加载更多」，点击查看详情或恢复到对应工作台。 */
import { NButton, NDrawer, NDrawerContent, NEmpty, NSelect, NSpace, NTag, useMessage } from 'naive-ui'
import { CAPABILITIES, CAPABILITY_TEXT, TASK_STATUS_TEXT, type CapabilityType, type TaskDetail, type TaskHistoryItem, type TaskHistoryResult, type TaskStatus } from '#shared/aivideo'
import { isTerminal, statusTagType, taskErrorText } from '~/composables/aivideo/useAiVideo'

const props = defineProps<{ show: boolean }>()
const emit = defineEmits<{ 'update:show': [boolean]; restore: [TaskDetail] }>()
const message = useMessage()

const filters = reactive({ capabilityType: null as CapabilityType | null, status: null as TaskStatus | null })
const items = ref<TaskHistoryItem[]>([])
const cursor = ref<string | null>(null)
const hasMore = ref(false)
const loading = ref(false)

async function load(reset: boolean) {
  loading.value = true
  try {
    const r = await $fetch<TaskHistoryResult>('/api/ai-video/tasks', {
      query: { pageSize: 20, ...(filters.capabilityType ? { capabilityType: filters.capabilityType } : {}), ...(filters.status ? { status: filters.status } : {}), ...(!reset && cursor.value ? { cursor: cursor.value } : {}) }
    })
    items.value = reset ? r.items : [...items.value, ...r.items]
    cursor.value = r.nextCursor
    hasMore.value = r.hasMore
  } catch (e) {
    message.error(errorText(e))
  } finally {
    loading.value = false
  }
}
watch(() => props.show, v => { if (v) void load(true) })

async function open(t: TaskHistoryItem) {
  try {
    const d = await $fetch<TaskDetail>('/api/ai-video/tasks/get', { query: { taskId: t.taskId } })
    emit('restore', d)
    emit('update:show', false)
  } catch (e) {
    message.error(errorText(e))
  }
}
const fmt = (iso: string) => new Date(iso).toLocaleString('zh-CN', { hour12: false })
</script>

<template>
  <NDrawer :show="show" :width="680" @update:show="v => emit('update:show', v)">
    <NDrawerContent title="任务历史" closable :native-scrollbar="false">
      <NSpace style="margin-bottom: 12px">
        <NSelect v-model:value="filters.capabilityType" clearable placeholder="能力" style="width: 150px" :options="CAPABILITIES.map(c => ({ label: c.label, value: c.value }))" @update:value="load(true)" />
        <NSelect v-model:value="filters.status" clearable placeholder="状态" style="width: 150px" :options="Object.entries(TASK_STATUS_TEXT).map(([value, label]) => ({ label, value }))" @update:value="load(true)" />
        <NButton @click="load(true)">刷新</NButton>
      </NSpace>
      <NEmpty v-if="!items.length && !loading" description="没有任务记录" />
      <div v-for="t in items" :key="t.taskId" class="item">
        <div class="top">
          <b>{{ CAPABILITY_TEXT[t.capabilityType] }}</b>
          <NTag size="small" :type="statusTagType(t.status)" :bordered="false">{{ TASK_STATUS_TEXT[t.status] }}</NTag>
          <div style="flex: 1" />
          <NButton size="small" @click="open(t)">{{ isTerminal(t.status) ? '查看详情' : '查看并恢复' }}</NButton>
        </div>
        <div class="meta">任务 {{ t.taskId }} · {{ fmt(t.createTime) }} · {{ t.progress }}%</div>
        <div v-if="t.errorCode || t.errorMessage" class="err">{{ taskErrorText(t) }}</div>
      </div>
      <div v-if="hasMore" class="more"><NButton :loading="loading" @click="load(false)">加载更多</NButton></div>
    </NDrawerContent>
  </NDrawer>
</template>

<style scoped>
.item { border: 1px solid #e5e6eb; border-radius: 8px; padding: 10px 12px; margin-bottom: 8px; display: flex; flex-direction: column; gap: 4px; }
.top { display: flex; align-items: center; gap: 8px; }
.meta { font-size: 12px; color: #86909c; }
.err { font-size: 12px; color: #d03050; }
.more { text-align: center; margin-top: 8px; }
</style>
