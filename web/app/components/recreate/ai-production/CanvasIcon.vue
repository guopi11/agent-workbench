<script setup lang="ts">
/** 画布工具栏用的线性图标（24×24，描边），内容都是下面的静态字符串，不含用户输入 */
const props = withDefaults(defineProps<{ name: string; size?: number }>(), { size: 18 })

const ICONS = {
  text: '<path d="M5 6h14M12 6v13M9 19h6"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M4 17l5-4.5 4 3.5 3-2.5 4 3.5"/>',
  video: '<rect x="3.5" y="6" width="12.5" height="12" rx="2"/><path d="M16 10.5l4.5-2.5v8L16 13.5z"/>',
  folder: '<path d="M3.5 7.5a2 2 0 0 1 2-2H10l2 2.5h6.5a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
  cursor: '<path d="M6 4l12 7.5-5.2 1.3L10.5 18z"/>',
  hand: '<path d="M8 12V6.5a1.5 1.5 0 0 1 3 0V11m0-4.5a1.5 1.5 0 0 1 3 0V11m0-3a1.5 1.5 0 0 1 3 0v6.5a6 6 0 0 1-6 6h-.5a5 5 0 0 1-4-2L5 15a1.5 1.5 0 0 1 2.4-1.8L8 14"/>',
  keyboard: '<rect x="3" y="6.5" width="18" height="11" rx="2"/><path d="M7 10.5h.01M11 10.5h.01M15 10.5h.01M7.5 14h9"/>',
  chevron: '<path d="M6 9l6 6 6-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  download: '<path d="M12 4v11m0 0l-4-4m4 4l4-4M5 19h14"/>',
  trash: '<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12M10.5 11v5M13.5 11v5"/>',
  exportTo: '<path d="M14 5h5v5M19 5l-8 8M18 14v4a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 5 18V8a1.5 1.5 0 0 1 1.5-1.5H10"/>',
  chat: '<path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v7a2.5 2.5 0 0 1-2.5 2.5H12l-4 3.5V16H7.5A2.5 2.5 0 0 1 5 13.5z"/>',
  collapse: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M15 4.5v15M9.5 10l2.2 2-2.2 2"/>',
  newChat: '<path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17zM14 7l3 3"/>',
  send: '<path d="M12 19V6m0 0l-5 5m5-5l5 5"/>',
  at: '<circle cx="12" cy="12" r="3.5"/><path d="M15.5 12v1.5a2.5 2.5 0 0 0 5 0V12a8.5 8.5 0 1 0-3.4 6.8"/>',
  retry: '<path d="M19 12a7 7 0 1 1-2.3-5.2M19 5v4.5h-4.5"/>',
  sliders: '<path d="M5 8h9m4 0h1M5 16h2m4 0h8M14 6v4M9 14v4"/>'
} as const
const svg = computed(() => ICONS[props.name as keyof typeof ICONS] ?? '')
</script>

<template>
  <svg :width="size" :height="size" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" v-html="svg" />
</template>
