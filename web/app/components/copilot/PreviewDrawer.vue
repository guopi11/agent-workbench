<script setup lang="ts">
import { NButton, NDataTable, NDrawer, NDrawerContent, NSpin, useMessage } from 'naive-ui'

/** 数据卡片预览抽屉：实时卡片用 previewToken；历史卡片先用 messageId 重新签发令牌 */
const props = defineProps<{ show: boolean; token?: string | null; messageId?: number | null; index?: number; title?: string }>()
const emit = defineEmits<{ 'update:show': [boolean] }>()
const message = useMessage()
const loading = ref(false)
const data = ref<{ title: string; columns: Array<{ key: string; name: string }>; rows: Record<string, unknown>[]; total: number; truncated: boolean } | null>(null)
const activeToken = ref<string | null>(null)

watch(() => props.show, async v => {
  if (!v) return
  loading.value = true
  data.value = null
  try {
    activeToken.value = props.token ?? null
    if (!activeToken.value && props.messageId) {
      const r = await $fetch<{ previewToken: string }>('/api/ai/preview/by-message', { method: 'POST', body: { messageId: props.messageId, idx: props.index ?? 0 } })
      activeToken.value = r.previewToken
    }
    if (!activeToken.value) throw new Error('该卡片没有可预览的数据')
    data.value = await $fetch('/api/ai/preview/data', { method: 'POST', body: { previewToken: activeToken.value } })
  } catch (e) {
    const err = e as { statusCode?: number }
    message.error(err.statusCode === 410 ? '预览已过期，请重新提问' : errorText(e))
  } finally {
    loading.value = false
  }
})

async function download() {
  if (!activeToken.value) return
  const resp = await fetch('/api/ai/preview/export/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ previewToken: activeToken.value }) })
  if (!resp.ok) return message.error('下载失败')
  const blob = await resp.blob()
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `${data.value?.title || 'data'}.csv`
  a.click()
  URL.revokeObjectURL(a.href)
}

const columns = computed(() => (data.value?.columns ?? []).map(c => ({ key: c.key, title: c.name, sorter: 'default' as const, minWidth: 100, ellipsis: { tooltip: true } })))
</script>

<template>
  <NDrawer :show="show" width="70%" @update:show="emit('update:show', $event)">
    <NDrawerContent :title="data?.title || title || '数据预览'" closable>
      <NSpin :show="loading">
        <div v-if="data" class="bar">
          <span class="muted">共 {{ data.total }} 行{{ data.truncated ? '（预览最多 5000 行）' : '' }}</span>
          <NButton size="small" type="primary" @click="download">下载 CSV</NButton>
        </div>
        <NDataTable v-if="data" size="small" virtual-scroll :max-height="'calc(100vh - 180px)'" :columns="columns" :data="data.rows" :scroll-x="Math.max(800, columns.length * 120)" />
      </NSpin>
    </NDrawerContent>
  </NDrawer>
</template>

<style scoped>
.bar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; }
</style>
