<script setup lang="ts">
import { NButton, NTag } from 'naive-ui'

const { user, logout, can } = useAuth()
const route = useRoute()
const menus = computed(() => [
  { path: '/copilot', label: '数据分析助手', perm: 'putin:ai:chat' },
  { path: '/recreate', label: '二创工作台', perm: 'putin:recreate:assistant' },
  // 轻加工、确认入库是二创工作台的页签，不单独加菜单
  { path: '/material-recreation', label: '素材二创', perm: 'putin:aivideo:use' },
  { path: '/patch-library', label: '前贴库', perm: 'content:patchLibrary:view' }
].filter(m => can(m.perm)))
const roleName: Record<string, string> = { admin: '管理员', optimizer: '优化师', observer: '观察者', designer: '设计师' }
</script>

<template>
  <div class="shell">
    <header class="top">
      <div class="brand">AI Agent 工作台</div>
      <nav class="nav">
        <NuxtLink v-for="m in menus" :key="m.path" :to="m.path" :class="['nav-item', { active: route.path.startsWith(m.path) }]">{{ m.label }}</NuxtLink>
      </nav>
      <div class="user" v-if="user">
        <span>{{ user.nickname }}</span>
        <NTag size="small" :bordered="false">{{ roleName[user.role] ?? user.role }}</NTag>
        <NButton size="small" quaternary @click="logout">退出</NButton>
      </div>
    </header>
    <main class="main"><slot /></main>
  </div>
</template>

<style scoped>
.shell { height: 100%; display: flex; flex-direction: column; }
.top { height: 52px; flex: none; display: flex; align-items: center; gap: 32px; padding: 0 20px; background: #fff; border-bottom: 1px solid #e5e6eb; }
.brand { font-weight: 600; font-size: 16px; }
.nav { display: flex; gap: 4px; flex: 1; }
.nav-item { padding: 6px 14px; border-radius: 6px; color: #4e5969; text-decoration: none; font-size: 14px; }
.nav-item:hover { background: #f2f3f5; }
.nav-item.active { background: #e8f0ff; color: #3370ff; font-weight: 500; }
.user { display: flex; align-items: center; gap: 8px; font-size: 14px; }
.main { flex: 1; min-height: 0; }
</style>
