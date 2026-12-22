<script setup lang="ts">
/**
 * 剧目搜索：输入剧目 Code 或剧名 → 候选下拉 → 选中后取完整信息，拼成多行文本交给调用方填入「短剧信息」。
 * 没有内容理解时退回梗概、分类、标签。
 */
import { NButton, NSelect, useMessage } from 'naive-ui'
import type { DramaSearchData, DramaSearchItem } from '#shared/aivideo'
import { formatDramaInfo } from '~/composables/aivideo/useAiVideo'

const emit = defineEmits<{ pick: [{ code: string; title: string; info: string }] }>()
const message = useMessage()
const options = ref<Array<{ label: string; value: string }>>([])
const loading = ref(false)
const picked = ref<string | null>(null)
let seq = 0

async function search(q: string) {
  const mine = ++seq
  loading.value = true
  try {
    const r = await $fetch<DramaSearchData>('/api/ai-video/dramas/search', { query: { q, quick: 'true' } })
    if (mine !== seq) return
    options.value = r.dramas.map(d => ({ label: `${d.dramaId} · ${d.title ?? ''}`, value: d.dramaId }))
  } catch (e) {
    message.error(errorText(e))
  } finally {
    loading.value = false
  }
}

async function onPick(code: string | null) {
  if (!code) return
  try {
    const r = await $fetch<DramaSearchData>('/api/ai-video/dramas/search', { query: { q: code } })
    const d = (r.dramas as DramaSearchItem[]).find(x => x.dramaId === code) ?? (r.dramas[0] as DramaSearchItem | undefined)
    if (!d) return message.warning('没有找到这部剧的详细信息')
    emit('pick', { code: d.dramaId, title: d.title ?? d.dramaId, info: formatDramaInfo(d) })
    picked.value = null
  } catch (e) {
    message.error(errorText(e))
  }
}

onMounted(() => { void search('') })
</script>

<template>
  <div class="sel">
    <NSelect v-model:value="picked" filterable remote clearable :loading="loading" :options="options" placeholder="输入剧目 Code 或剧名，选中后自动带入短剧信息" style="flex: 1" @search="search" @update:value="onPick" />
    <NButton size="small" quaternary @click="search('')">刷新候选</NButton>
  </div>
</template>

<style scoped>
.sel { display: flex; gap: 8px; align-items: center; }
</style>
