<script setup lang="ts">
import { NDropdown, NPopover } from 'naive-ui'
import CanvasIcon from './CanvasIcon.vue'

/** 画布左下角：选择 / 平移切换、快捷键说明、缩放比例菜单、操作提示 */
const props = defineProps<{ mode: 'select' | 'pan'; zoom: number; editable: boolean }>()
const emit = defineEmits<{ 'update:mode': ['select' | 'pan']; 'zoom-in': []; 'zoom-out': []; fit: []; 'zoom-reset': [] }>()

const zoomOptions = [
  { label: '放大', key: 'in' },
  { label: '缩小', key: 'out' },
  { label: '适应画布', key: 'fit' },
  { label: '重置为 100%', key: 'reset' }
]
function onZoom(key: string) {
  if (key === 'in') emit('zoom-in')
  else if (key === 'out') emit('zoom-out')
  else if (key === 'fit') emit('fit')
  else emit('zoom-reset')
}
const hint = computed(() => (props.mode === 'select' ? '拖动空白处框选节点，右键或滚轮键拖动画布' : '拖动空白处移动画布'))
const shortcuts = computed(() => [
  ['滚轮', '缩放画布'],
  ['Shift + 点击', '多选节点'],
  ...(props.editable ? [['Delete', '删除所选节点']] : []),
  ['右键 / 滚轮键拖动', '平移画布']
])
</script>

<template>
  <div class="mode" data-testid="mode-bar">
    <div class="seg">
      <button type="button" :class="{ on: mode === 'select' }" title="选择模式" aria-label="选择模式" data-testid="mode-select" @click="emit('update:mode', 'select')"><CanvasIcon name="cursor" :size="17" /></button>
      <button type="button" :class="{ on: mode === 'pan' }" title="平移模式" aria-label="平移模式" data-testid="mode-pan" @click="emit('update:mode', 'pan')"><CanvasIcon name="hand" :size="17" /></button>
    </div>
    <NPopover trigger="click" placement="top-start" :show-arrow="false">
      <template #trigger>
        <button type="button" class="icon" title="快捷键" aria-label="快捷键"><CanvasIcon name="keyboard" :size="17" /></button>
      </template>
      <div class="keys">
        <div v-for="[k, v] in shortcuts" :key="k" class="key-row"><kbd>{{ k }}</kbd><span>{{ v }}</span></div>
      </div>
    </NPopover>
    <NDropdown trigger="click" :options="zoomOptions" placement="top-start" @select="onZoom">
      <button type="button" class="zoom" data-testid="zoom-menu">{{ Math.round(zoom * 100) }}%<CanvasIcon name="chevron" :size="13" /></button>
    </NDropdown>
    <span class="hint">{{ hint }}</span>
  </div>
</template>

<style scoped>
.mode { position: absolute; left: 16px; bottom: 16px; z-index: 20; display: flex; align-items: center; gap: 8px; height: 44px; padding: 0 12px 0 6px; background: var(--ap-panel-bg); border: 1px solid var(--ap-panel-border); border-radius: 12px; color: var(--ap-text); backdrop-filter: blur(6px); }
.seg { display: flex; gap: 2px; padding: 2px; background: #00000040; border-radius: 9px; }
.seg button, .icon { width: 30px; height: 30px; border: 0; border-radius: 7px; background: transparent; color: var(--ap-text-dim); cursor: pointer; display: flex; align-items: center; justify-content: center; }
.seg button.on { background: var(--ap-primary); color: #fff; }
.seg button:not(.on):hover, .icon:hover { background: #ffffff14; color: #fff; }
.zoom { display: inline-flex; align-items: center; gap: 2px; height: 30px; padding: 0 8px; border: 0; border-radius: 7px; background: transparent; color: var(--ap-text); font-size: 13px; cursor: pointer; font-family: inherit; font-variant-numeric: tabular-nums; }
.zoom:hover { background: #ffffff14; }
.hint { font-size: 12px; color: var(--ap-text-mute); white-space: nowrap; }
.keys { display: flex; flex-direction: column; gap: 8px; font-size: 12px; min-width: 200px; }
.key-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
kbd { padding: 1px 6px; border: 1px solid #6b7c88; border-radius: 4px; font-family: inherit; background: #0000002e; }
</style>
