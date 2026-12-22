<script setup lang="ts">
import CanvasIcon from './CanvasIcon.vue'

/** 画布左侧的竖向工具栏：默认 66px，图标加短标签；鼠标移上去展开到 172px，显示完整名称和说明 */
const emit = defineEmits<{ pick: [key: 'copy' | 'image' | 'video' | 'assets'] }>()
const items = [
  { key: 'copy', icon: 'text', short: '文案', label: '前贴文案', desc: '新建一段前贴文案', primary: false },
  { key: 'image', icon: 'image', short: '图片', label: '图片生成', desc: '新建图片草稿', primary: false },
  { key: 'video', icon: 'video', short: '视频', label: '视频生成', desc: '新建视频草稿', primary: false },
  { key: 'assets', icon: 'folder', short: '资产库', label: '从资产库添加', desc: '选个人资产建素材组', primary: true }
] as const
</script>

<template>
  <div class="side" data-testid="side-toolbar">
    <button v-for="it in items" :key="it.key" type="button" :class="['item', { primary: it.primary }]" :title="it.label" :data-testid="`side-${it.key}`" @click="emit('pick', it.key)">
      <CanvasIcon :name="it.icon" :size="20" />
      <span class="short">{{ it.short }}</span>
      <span class="text">
        <span class="label">{{ it.label }}</span>
        <span class="desc">{{ it.desc }}</span>
      </span>
    </button>
  </div>
</template>

<style scoped>
.side { position: absolute; left: 16px; top: 50%; transform: translateY(-50%); z-index: 20; width: 66px; padding: 8px; display: flex; flex-direction: column; gap: 6px; background: var(--ap-panel-bg); border: 1px solid var(--ap-panel-border); border-radius: 14px; overflow: hidden; transition: width .18s ease; backdrop-filter: blur(6px); }
.side:hover { width: 172px; }
.item { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; width: 100%; min-height: 52px; padding: 6px 4px; border: 0; border-radius: 10px; background: transparent; color: var(--ap-text); cursor: pointer; font-family: inherit; white-space: nowrap; }
.item > svg { flex: none; }
.item:hover { background: #ffffff14; }
.item.primary { background: var(--ap-primary); color: #fff; }
.item.primary:hover { background: #4a8bf8; }
.short { font-size: 11px; line-height: 1.2; }
.text { display: none; flex-direction: column; gap: 1px; min-width: 0; text-align: left; }
.label { font-size: 12px; line-height: 1.2; }
.desc { font-size: 11px; line-height: 1.2; opacity: .65; }
.side:hover .item { flex-direction: row; justify-content: flex-start; gap: 10px; padding: 6px 12px; }
.side:hover .short { display: none; }
.side:hover .text { display: flex; }
</style>
