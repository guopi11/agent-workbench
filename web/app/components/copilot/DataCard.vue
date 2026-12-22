<script setup lang="ts">
import { NButton, NDataTable } from 'naive-ui'
import type { DataCard } from '~/composables/useCopilotChat'

const props = defineProps<{ card: DataCard; vote?: number | null }>()
const emit = defineEmits<{ open: []; vote: [helpful: 0 | 1] }>()
const INLINE = 10
const columns = computed(() => props.card.columns.map(c => ({ key: c.key, title: c.name, ellipsis: { tooltip: true }, minWidth: 90 })))
const rows = computed(() => (props.card.rows ?? []).slice(0, INLINE))
</script>

<template>
  <div class="card">
    <div class="head">
      <span class="title">{{ card.title }}</span>
      <span class="muted">共 {{ card.total }} 行</span>
      <div class="ops">
        <NButton size="tiny" quaternary :type="vote === 1 ? 'primary' : 'default'" @click="emit('vote', 1)">👍</NButton>
        <NButton size="tiny" quaternary :type="vote === 0 ? 'error' : 'default'" @click="emit('vote', 0)">👎</NButton>
        <NButton size="tiny" @click="emit('open')">查看全部 / 下载</NButton>
      </div>
    </div>
    <NDataTable v-if="rows.length" size="small" :columns="columns" :data="rows" :bordered="false" :max-height="320" :scroll-x="Math.max(600, columns.length * 110)" />
    <div v-if="card.total > rows.length" class="muted foot">对话内只展示前 {{ rows.length }} 行，点「查看全部」看完整数据</div>
  </div>
</template>

<style scoped>
.card { border: 1px solid #e5e6eb; border-radius: 8px; background: #fff; margin-top: 10px; overflow: hidden; }
.head { display: flex; align-items: center; gap: 8px; padding: 8px 12px; background: #f7f8fa; }
.title { font-weight: 500; font-size: 13px; }
.ops { margin-left: auto; display: flex; gap: 4px; }
.foot { padding: 6px 12px; }
</style>
