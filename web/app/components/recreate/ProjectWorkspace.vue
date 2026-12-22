<script setup lang="ts">
import { NButton, NEmpty, NSpin } from 'naive-ui'
import type { ExportReturnResp, RecreateExportCreateResp } from '#shared/lightedit'
import AiProductionTab from './ai-production/AiProductionTab.vue'
import LightEditor from '~/components/light-edit/LightEditor.vue'

/**
 * 一个项目的工作区：加载项目与画布，承载「AI 制作」「轻加工」两个页签的内容。
 * 外层按 projectId 加 key，切换项目时整个工作区重建，画布、助手会话、编辑器状态互不串。
 */
const props = defineProps<{
  projectId: number
  tab: 'list' | 'canvas' | 'edit' | 'confirm'
  canLightEdit: boolean
  /** 轻加工的启动参数：画布带来的结果节点，或确认入库退回重做的完整请求 */
  editorBoot: { key: number; preselect: string[]; restore: ExportReturnResp['request'] | null; returnedTaskId: number | undefined }
}>()
const emit = defineEmits<{
  back: []
  loaded: [info: { editable: boolean; name: string }]
  'export-to-edit': [nodeIds: string[]]
  exported: [r: RecreateExportCreateResp]
}>()

const p = useRecreateProject(props.projectId)
const loading = ref(true)
const error = ref('')
/** 轻加工页签首次打开时才挂载（要加载素材、播放器较重），之后用 v-show 保留状态 */
const editVisited = ref(props.tab === 'edit')
watch(() => props.tab, t => {
  if (t === 'edit') editVisited.value = true
  // 从任务列表 / 确认入库切回来时立刻补拉一次，不等下一轮轮询
  if (t === 'canvas' && !loading.value) p.sync().catch(() => {})
})

onMounted(async () => {
  try {
    await p.load()
    emit('loaded', { editable: p.project.value!.editable, name: p.project.value!.name })
    p.startSync(() => props.tab === 'canvas' || props.tab === 'edit')
  } catch (e) {
    error.value = errorText(e)
  } finally {
    loading.value = false
  }
})

const drama = computed(() => p.project.value?.drama)
const editable = computed(() => p.project.value?.editable ?? false)
</script>

<template>
  <div class="ws">
    <div v-if="loading" class="center"><NSpin size="large" /></div>
    <div v-else-if="error" class="center">
      <NEmpty :description="error">
        <template #extra><NButton size="small" @click="emit('back')">返回任务列表</NButton></template>
      </NEmpty>
    </div>
    <template v-else>
      <AiProductionTab
        v-show="tab === 'canvas'" :project-id="projectId" :p="p" :active="tab === 'canvas'" :can-export="canLightEdit"
        @back="emit('back')" @export-to-edit="ids => emit('export-to-edit', ids)"
      />
      <div v-if="canLightEdit && editVisited" v-show="tab === 'edit'" class="pane">
        <div v-if="!editable" class="center"><NEmpty description="这是同组同事的项目，只能查看画布，不能进入轻加工" /></div>
        <LightEditor
          v-else
          :key="editorBoot.key" :project-id="projectId" :short-play-code="drama?.code" :short-play-name="drama?.name"
          :preselect-node-ids="editorBoot.preselect" :restore="editorBoot.restore" :returned-task-id="editorBoot.returnedTaskId" @exported="r => emit('exported', r)"
        />
      </div>
    </template>
  </div>
</template>

<style scoped>
.ws { height: 100%; position: relative; }
.pane { height: 100%; }
.center { height: 100%; display: flex; align-items: center; justify-content: center; background: #fff; }
</style>
