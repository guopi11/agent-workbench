<script setup lang="ts">
import { NButton, NEmpty, NTab, NTabs, useMessage } from 'naive-ui'
import type { ExportReturnResp, RecreateExportCreateResp } from '#shared/lightedit'
import TaskListTab from '~/components/recreate/task-list/TaskListTab.vue'
import ProjectWorkspace from '~/components/recreate/ProjectWorkspace.vue'
import ConfirmStorage from '~/components/recreate/confirm-storage/ConfirmStorage.vue'

/**
 * 二创工作台：一个页面四个页签（任务列表 / AI制作 / 轻加工 / 确认入库），对齐原项目 derivative-work/index.vue。
 * 当前项目由地址里的 ?projectId= 决定；/recreate/:id 会跳转到这里。
 */
type Tab = 'list' | 'canvas' | 'edit' | 'confirm'
const route = useRoute()
const router = useRouter()
const message = useMessage()
const { can } = useAuth()
const canLightEdit = computed(() => can('putin:recreate:lightedit'))

const projectId = computed(() => {
  const n = Number(route.query.projectId)
  return Number.isInteger(n) && n > 0 ? n : null
})
/** 页签和项目范围的当前值；地址栏只是它们的镜像（刷新、分享链接时恢复） */
let scopeId = projectId.value
const tab = ref<Tab>(initialTab())
function initialTab(): Tab {
  const t = route.query.tab
  if (t === 'confirm' && canLightEdit.value) return 'confirm'
  if (t === 'list' || !projectId.value) return 'list'
  if (t === 'edit' && canLightEdit.value) return 'edit'
  return 'canvas'
}

const visited = reactive({ workspace: tab.value === 'canvas' || tab.value === 'edit', confirm: tab.value === 'confirm' })
const editorBoot = reactive<{ key: number; preselect: string[]; restore: ExportReturnResp['request'] | null; returnedTaskId: number | undefined }>({ key: 0, preselect: [], restore: null, returnedTaskId: undefined })
/** 当前项目是否可编辑（同组同事的项目只读，不能进轻加工） */
const projectEditable = ref(true)
const projectName = ref('')
const confirmRef = ref<InstanceType<typeof ConfirmStorage> | null>(null)

function writeUrl() {
  void router.replace({ path: '/recreate', query: { ...(scopeId ? { projectId: String(scopeId) } : {}), ...(tab.value === 'list' && !scopeId ? {} : { tab: tab.value }) } })
}
function resetScope(id: number | null) {
  scopeId = id
  Object.assign(editorBoot, { key: editorBoot.key + 1, preselect: [], restore: null, returnedTaskId: undefined })
  projectEditable.value = true
  projectName.value = ''
}
function setTab(t: Tab) {
  if ((t === 'canvas' || t === 'edit') && !scopeId) return
  if (t === 'canvas' || t === 'edit') visited.workspace = true
  if (t === 'confirm') {
    if (visited.confirm) void nextTick(() => confirmRef.value?.reload())
    visited.confirm = true
  }
  tab.value = t
  writeUrl()
}
function selectProject(id: number, next: Tab = 'canvas') {
  if (id !== scopeId) resetScope(id)
  setTab(next)
}
// 浏览器前进 / 后退改了 projectId 时，让页签跟上
watch(projectId, id => {
  if (id === scopeId) return
  resetScope(id)
  tab.value = id ? 'canvas' : 'list'
  if (id) visited.workspace = true
})

function onExportToEdit(ids: string[]) {
  // 编辑器已经打开时不重新挂载（保留现有时间线），由素材面板监听 preselect 的变化后导入
  editorBoot.preselect = [...ids]
  setTab('edit')
}
/** 导出提交后留在轻加工（弹窗里可「继续编辑」），确认入库列表如果已打开就顺手刷新 */
function onExported(_r: RecreateExportCreateResp) {
  if (visited.confirm) void confirmRef.value?.reload()
}
/** 确认入库里「退回重做」：切到对应项目的轻加工，用完整请求还原时间线 */
function onReturned(r: ExportReturnResp) {
  if (!r.recreateProjectId) return message.warning('这个任务没有关联的二创项目，无法回到轻加工')
  if (r.recreateProjectId !== scopeId) resetScope(r.recreateProjectId)
  editorBoot.preselect = []
  editorBoot.restore = r.request
  editorBoot.returnedTaskId = r.exportTaskId
  editorBoot.key++
  setTab('edit')
}
function onLoaded(info: { editable: boolean; name: string }) {
  projectEditable.value = info.editable
  projectName.value = info.name
}
</script>

<template>
  <div class="root">
    <div class="tabbar">
      <NTabs :value="tab" type="line" @update:value="(v: Tab) => setTab(v)">
        <NTab name="list" data-testid="tab-list">任务列表</NTab>
        <NTab name="canvas" :disabled="!projectId" data-testid="tab-canvas">AI制作</NTab>
        <NTab v-if="canLightEdit" name="edit" :disabled="!projectId || !projectEditable" data-testid="tab-edit">轻加工</NTab>
        <NTab v-if="canLightEdit" name="confirm" data-testid="tab-confirm">确认入库</NTab>
      </NTabs>
      <span v-if="projectId && projectName" class="current" :title="projectName" data-testid="current-project">当前项目：{{ projectName }}</span>
    </div>

    <div class="body">
      <div v-show="tab === 'list'" class="pane"><TaskListTab :active="tab === 'list'" @open="id => selectProject(id)" /></div>

      <div v-if="(tab === 'canvas' || tab === 'edit') && !projectId" class="pane empty-pane">
        <NEmpty description="请从任务列表选择或新建项目">
          <template #extra><NButton size="small" type="primary" @click="setTab('list')">去任务列表</NButton></template>
        </NEmpty>
      </div>
      <div v-if="projectId && visited.workspace" v-show="tab === 'canvas' || tab === 'edit'" class="pane">
        <ProjectWorkspace
          :key="projectId" :project-id="projectId" :tab="tab" :can-light-edit="canLightEdit" :editor-boot="editorBoot"
          @back="setTab('list')" @loaded="onLoaded" @export-to-edit="onExportToEdit" @exported="onExported"
        />
      </div>

      <div v-if="canLightEdit && visited.confirm" v-show="tab === 'confirm'" class="pane"><ConfirmStorage ref="confirmRef" @returned="onReturned" /></div>
    </div>
  </div>
</template>

<style scoped>
.root { height: 100%; display: flex; flex-direction: column; }
.tabbar { flex: none; display: flex; align-items: center; gap: 16px; padding: 0 24px; background: #fff; border-bottom: 1px solid #e5e6eb; }
.tabbar :deep(.n-tabs) { flex: none; }
.current { margin-left: auto; max-width: 360px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: #86909c; }
.body { flex: 1; min-height: 0; position: relative; }
.pane { height: 100%; }
.empty-pane { display: flex; align-items: center; justify-content: center; background: #fff; }
</style>
