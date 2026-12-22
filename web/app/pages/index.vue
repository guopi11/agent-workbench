<script setup lang="ts">
const { can } = useAuth()
await navigateTo(can('putin:ai:chat') ? '/copilot' : can('putin:recreate:assistant') ? '/recreate' : '/login', { replace: true })
</script>

<template><div /></template>
