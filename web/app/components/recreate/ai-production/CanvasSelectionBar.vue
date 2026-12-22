<script setup lang="ts">
import CanvasIcon from './CanvasIcon.vue'

/** 画布顶部居中的多选操作条：选中节点后出现 */
defineProps<{ count: number; downloadCount: number; exportCount: number; showExport: boolean; canDelete: boolean }>()
const emit = defineEmits<{ download: []; export: []; delete: []; clear: [] }>()
</script>

<template>
  <div class="sel" data-testid="selection-bar">
    <span class="count">已选 <b>{{ count }}</b> 个节点</span>
    <button type="button" class="act" :disabled="!downloadCount" data-testid="selection-download" @click="emit('download')"><CanvasIcon name="download" :size="15" />下载</button>
    <button v-if="showExport" type="button" class="act" :disabled="!exportCount" data-testid="export-to-edit" @click="emit('export')"><CanvasIcon name="exportTo" :size="15" />导出到轻加工{{ exportCount ? `（${exportCount}）` : '' }}</button>
    <button v-if="canDelete" type="button" class="act danger" data-testid="selection-delete" @click="emit('delete')"><CanvasIcon name="trash" :size="15" />删除</button>
    <button type="button" class="close" title="取消选择" aria-label="取消选择" data-testid="selection-clear" @click="emit('clear')"><CanvasIcon name="close" :size="15" /></button>
  </div>
</template>

<style scoped>
.sel { position: absolute; left: 50%; top: 16px; transform: translateX(-50%); z-index: 21; display: flex; align-items: center; gap: 6px; height: 44px; padding: 0 8px 0 14px; background: var(--ap-panel-bg); border: 1px solid var(--ap-panel-border); border-radius: 12px; color: var(--ap-text); font-size: 13px; white-space: nowrap; backdrop-filter: blur(6px); }
.count { margin-right: 6px; }
.count b { color: #fff; }
.act { display: inline-flex; align-items: center; gap: 5px; height: 30px; padding: 0 10px; border: 0; border-radius: 8px; background: #ffffff12; color: var(--ap-text); font-size: 13px; cursor: pointer; font-family: inherit; }
.act:hover:not(:disabled) { background: #ffffff24; color: #fff; }
.act:disabled { opacity: .4; cursor: not-allowed; }
.act.danger { background: #5a2a2a; color: #ffb4b4; }
.act.danger:hover:not(:disabled) { background: #703535; }
.close { width: 28px; height: 28px; border: 0; border-radius: 8px; background: transparent; color: var(--ap-text-dim); cursor: pointer; display: flex; align-items: center; justify-content: center; }
.close:hover { background: #ffffff14; color: #fff; }
</style>
