<script setup lang="ts">
/** 画布右上角的积分条 */
defineProps<{ points: number }>()
</script>

<template>
  <div class="points" data-testid="points-bar">
    <span class="gem">💎</span>
    <span>剩余积分</span>
    <b data-testid="points-value">{{ points }}</b>
  </div>
</template>

<style scoped>
.points { position: absolute; right: 16px; top: 16px; z-index: 20; display: flex; align-items: center; gap: 6px; height: 40px; padding: 0 14px; background: var(--ap-panel-bg); border: 1px solid var(--ap-panel-border); border-radius: 12px; color: var(--ap-text); font-size: 13px; backdrop-filter: blur(6px); }
.points b { color: #fff; font-size: 15px; font-variant-numeric: tabular-nums; }
.gem { font-size: 14px; }
</style>
