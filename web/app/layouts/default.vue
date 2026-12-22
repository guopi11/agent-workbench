<script setup lang="ts">
import { NButton, NTab, NTabs, NTag } from 'naive-ui'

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

/** 当前所在的页签：按路径前缀匹配，/recreate?projectId=1 仍然算「二创工作台」 */
const activePath = computed(() => menus.value.find(m => route.path.startsWith(m.path))?.path ?? null)

/**
 * 每个页签记住自己最后停留的地址（含 ?projectId= 等查询参数），
 * 切走再切回来时回到原来的位置，不用重新选项目。
 */
const lastPath = useState<Record<string, string>>('tab-last-path', () => ({}))
watch(() => route.fullPath, full => {
  const m = menus.value.find(item => full.startsWith(item.path))
  if (m) lastPath.value[m.path] = full
}, { immediate: true })

function go(path: string) {
  if (path !== activePath.value) void navigateTo(lastPath.value[path] ?? path)
}
</script>

<template>
  <div class="shell">
    <header class="top">
      <div class="brand">AI Agent 工作台</div>
      <nav class="nav">
        <NTabs :value="activePath" type="line" size="medium" class="nav-tabs" @update:value="go">
          <NTab v-for="m in menus" :key="m.path" :name="m.path" :data-testid="`nav-${m.path.slice(1)}`">{{ m.label }}</NTab>
        </NTabs>
      </nav>
      <!-- 免登录模式下没有「当前用户」的概念，不显示用户信息和退出按钮 -->
      <div class="user" v-if="user && !user.authDisabled">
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
.brand { font-weight: 600; font-size: 16px; white-space: nowrap; }
.nav { flex: 1; min-width: 0; display: flex; align-items: center; }
.user { display: flex; align-items: center; gap: 8px; font-size: 14px; }
.main { flex: 1; min-height: 0; }
</style>
