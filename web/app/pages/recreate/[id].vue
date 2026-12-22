<script setup lang="ts">
/** 旧地址 /recreate/:id 的兼容入口：跳转到工作台 /recreate?projectId=:id，保留 ?tab= */
const route = useRoute()
const tab = typeof route.query.tab === 'string' ? route.query.tab : undefined
await navigateTo({ path: '/recreate', query: { projectId: String(route.params.id), ...(tab ? { tab } : {}) } }, { replace: true })
</script>

<template>
  <div />
</template>
