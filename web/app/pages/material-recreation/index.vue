<script setup lang="ts">
/**
 * 素材二创（AI 视频编排）：前贴生成（文案 → 分镜图 → 视频）、虚拟人像库、短剧解说。需要权限 putin:aivideo:use。
 * 页面挂载时取一次额度，工作台在提交 / 失败 / 取消后通知刷新。任务历史可恢复到对应工作台继续轮询。
 */
import { NButton, NResult, NTabPane, NTabs } from 'naive-ui'
import type { TaskDetail } from '#shared/aivideo'
import { useAiVideoApi } from '~/composables/aivideo/useAiVideo'
import DramaRecapWorkbench from '~/components/material-recreation/DramaRecapWorkbench.vue'
import PortraitLibrary from '~/components/material-recreation/PortraitLibrary.vue'
import PreRollWorkbench from '~/components/material-recreation/PreRollWorkbench.vue'
import TaskHistoryDrawer from '~/components/material-recreation/TaskHistoryDrawer.vue'

const { can } = useAuth()
const allowed = computed(() => can('putin:aivideo:use'))
const api = useAiVideoApi()

const tab = ref<'pre-roll' | 'virtual-portrait' | 'drama-recap'>('pre-roll')
const historyShow = ref(false)
const preRoll = ref<InstanceType<typeof PreRollWorkbench> | null>(null)
const recap = ref<InstanceType<typeof DramaRecapWorkbench> | null>(null)

onMounted(() => { if (allowed.value) void api.loadQuota() })

/** 历史恢复：前贴三项回到前贴 Tab，其余回到解说 Tab */
async function restore(detail: TaskDetail) {
  const preRollCaps = ['PRE_ROLL_TEXT', 'STORYBOARD_IMAGE', 'SEEDANCE_VIDEO']
  tab.value = preRollCaps.includes(detail.capabilityType) ? 'pre-roll' : 'drama-recap'
  await nextTick()
  if (tab.value === 'pre-roll') preRoll.value?.restore(detail as never)
  else recap.value?.restore(detail as never)
}
</script>

<template>
  <div class="page">
    <NResult v-if="!allowed" status="403" title="没有权限" description="需要权限 putin:aivideo:use" />
    <template v-else>
      <div class="head">
        <h3>素材二创</h3>
        <span class="muted">AI 前贴生成 · 虚拟人像 · 短剧解说</span>
        <div style="flex: 1" />
        <NButton @click="historyShow = true">任务历史</NButton>
      </div>
      <NTabs v-model:value="tab" type="segment" class="tabs" animated>
        <NTabPane name="pre-roll" tab="前贴生成" display-directive="show:lazy"><PreRollWorkbench ref="preRoll" :quota="api.quota.value" @refresh-quota="api.loadQuota()" /></NTabPane>
        <NTabPane name="virtual-portrait" tab="虚拟人像" display-directive="show:lazy"><PortraitLibrary /></NTabPane>
        <NTabPane name="drama-recap" tab="短剧解说" display-directive="show:lazy"><DramaRecapWorkbench ref="recap" :quota="api.quota.value" @refresh-quota="api.loadQuota()" /></NTabPane>
      </NTabs>
      <TaskHistoryDrawer v-model:show="historyShow" @restore="restore" />
    </template>
  </div>
</template>

<style scoped>
.page { height: 100%; overflow: auto; padding: 16px 20px; background: #f7f8fa; display: flex; flex-direction: column; gap: 12px; }
.head { display: flex; align-items: center; gap: 12px; background: #fff; border-radius: 8px; padding: 12px 16px; }
h3 { margin: 0; font-size: 16px; }
.muted { color: #86909c; font-size: 13px; }
.tabs { flex: 1; }
</style>
