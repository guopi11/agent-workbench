<script setup lang="ts">
/** 转场面板：先在时间线上点两段视频之间的接缝，再点一种转场；时长在参数面板调（0.2~3 秒，不超过相邻两段的时长）。 */
import { NAlert, NButton, useMessage } from 'naive-ui'
import { TRANSITIONS, type TransitionType } from '#shared/lightedit'
import { useEditor } from '~/composables/light-edit/useEditorStore'

const store = useEditor()
const message = useMessage()
const boundary = computed(() => store.boundaries.value.find(b => b.id === store.selection.boundary) ?? null)
const current = computed(() => store.content.value.transitionClips.find(t => t.rightSegId === store.selection.boundary) ?? null)

function pick(type: TransitionType) {
  if (!boundary.value) return message.info('请先在时间线上点击两段视频之间的接缝')
  store.setTransition(boundary.value.id, type)
}
function clear() {
  if (boundary.value) store.setTransition(boundary.value.id, null)
}
</script>

<template>
  <div class="panel">
    <NAlert v-if="!boundary" type="info" :show-icon="false" size="small">在时间线上点击两段视频之间的接缝，再选择转场。</NAlert>
    <NAlert v-else type="success" :show-icon="false" size="small">已选中接缝{{ current ? `，当前：${TRANSITIONS.find(t => t.key === current!.type)?.name}（${current.duration.toFixed(1)}s）` : '，还没有转场' }}</NAlert>
    <div class="grid">
      <button v-for="t in TRANSITIONS" :key="t.key" type="button" :class="['tr', { on: current?.type === t.key }]" :disabled="!boundary" @click="pick(t.key)">{{ t.name }}</button>
    </div>
    <NButton size="small" block :disabled="!current" @click="clear">移除转场</NButton>
  </div>
</template>

<style scoped>
.panel { padding: 10px; display: flex; flex-direction: column; gap: 10px; }
.grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px; }
.tr { border: 1px solid #e5e6eb; background: #fff; border-radius: 6px; padding: 10px 4px; font-size: 12px; cursor: pointer; }
.tr:hover:not(:disabled) { border-color: #3370ff; color: #3370ff; }
.tr.on { border-color: #3370ff; background: #f0f5ff; color: #3370ff; }
.tr:disabled { opacity: 0.5; cursor: not-allowed; }
</style>
