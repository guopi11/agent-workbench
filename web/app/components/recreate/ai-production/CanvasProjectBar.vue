<script setup lang="ts">
import CanvasIcon from './CanvasIcon.vue'

/** 画布左上角的项目条：项目名、「剧ID · 剧名」、保存状态；右侧留给操作按钮 */
const props = defineProps<{ name: string; dramaCode?: string | null; dramaName?: string | null; pending: number; savedAt: number | null; readonly: boolean; creator?: string }>()
const emit = defineEmits<{ back: [] }>()

const dramaText = computed(() => (props.dramaCode ? `${props.dramaCode} · ${props.dramaName ?? ''}` : '未关联剧目'))
const status = computed(() => {
  if (props.pending > 0) return { text: '保存中…', cls: 'saving' }
  if (props.savedAt) return { text: `已保存 ${formatMinute(props.savedAt).slice(11)}`, cls: 'saved' }
  return { text: '已同步', cls: 'saved' }
})
</script>

<template>
  <div class="bar" data-testid="project-bar">
    <button type="button" class="back" title="返回任务列表" aria-label="返回任务列表" @click="emit('back')"><CanvasIcon name="chevron" :size="16" style="transform: rotate(90deg)" /></button>
    <div class="main">
      <div class="name" :title="name" data-testid="project-name">{{ name }}</div>
      <div class="sub">{{ dramaText }}</div>
    </div>
    <span v-if="readonly" class="tag" data-testid="readonly-tag">只读 · {{ creator }}</span>
    <span v-else :class="['status', status.cls]" data-testid="save-status">{{ status.text }}</span>
    <slot />
  </div>
</template>

<style scoped>
.bar { position: absolute; left: 16px; top: 16px; z-index: 20; display: flex; align-items: center; gap: 10px; max-width: calc(100% - 340px); min-height: 48px; padding: 6px 12px 6px 6px; background: var(--ap-panel-bg); border: 1px solid var(--ap-panel-border); border-radius: 12px; color: var(--ap-text); backdrop-filter: blur(6px); }
.back { width: 30px; height: 30px; border: 0; border-radius: 8px; background: transparent; color: var(--ap-text-dim); cursor: pointer; display: flex; align-items: center; justify-content: center; }
.back:hover { background: #ffffff14; color: #fff; }
.main { min-width: 0; }
.name { font-size: 14px; font-weight: 600; max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sub { font-size: 12px; color: var(--ap-text-mute); max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.status { font-size: 12px; flex: none; }
.status.saved { color: #7bd88f; }
.status.saving { color: #e8b04a; }
.tag { flex: none; font-size: 12px; padding: 2px 8px; border-radius: 10px; background: #4a3a1c; color: #f0c674; }
</style>
