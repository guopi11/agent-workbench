<script setup lang="ts">
/** 前贴详情：基本信息、文案、使用须知、前贴分析、AI 视频组（预览 / 提示词复制 / 删除）。 */
import { NButton, NEmpty, NModal, NPopconfirm, NSpace, NTag, useMessage } from 'naive-ui'
import { PATCH_CONTENT_TYPES, USAGE_LEVELS, type PrerollDetail } from '#shared/aivideo'
import { usePatchLibrary } from '~/composables/aivideo/usePatchLibrary'
import PatchAnalysisSection from './PatchAnalysisSection.vue'

const props = defineProps<{ show: boolean; prerollId: number | null; canView: boolean }>()
const emit = defineEmits<{ 'update:show': [boolean]; changed: [] }>()
const message = useMessage()
const lib = usePatchLibrary()
const { can } = useAuth()

const detail = ref<PrerollDetail | null>(null)
const loading = ref(false)

async function load() {
  if (!props.prerollId) return
  loading.value = true
  try { detail.value = await lib.detail(props.prerollId) } catch (e) { message.error(errorText(e)); emit('update:show', false) } finally { loading.value = false }
}
watch(() => [props.show, props.prerollId] as const, ([s]) => { if (s) { detail.value = null; void load() } }, { immediate: true })

const typeText = computed(() => PATCH_CONTENT_TYPES.find(t => t.value === detail.value?.patchContentType)?.label ?? '无')
const levelText = computed(() => USAGE_LEVELS.find(u => u.value === detail.value?.usageLevel)?.label ?? '')
const canEditAi = computed(() => can('content:patchLibrary:edit'))

async function copy(text: string, what: string) {
  try { await navigator.clipboard.writeText(text); message.success(`${what}已复制`) } catch { message.error('复制失败，请手动选择文本') }
}
async function removeGroup(id: number) {
  try { await lib.removeGroup(id); message.success('已删除'); await load(); emit('changed') } catch (e) { message.error(errorText(e)) }
}
async function removeVideo(id: number) {
  try { await lib.removeAiVideo(id); message.success('已删除'); await load(); emit('changed') } catch (e) { message.error(errorText(e)) }
}
const fmtTime = (iso: string) => new Date(iso).toLocaleString('zh-CN', { hour12: false })
</script>

<template>
  <NModal :show="show" preset="card" title="前贴详情" style="width: 860px" @update:show="v => emit('update:show', v)">
    <div v-if="!detail" class="loading">{{ loading ? '加载中…' : '' }}</div>
    <div v-else class="body">
      <div class="top">
        <video :src="detail.videoUrl" :poster="detail.coverUrl ?? undefined" controls preload="metadata" class="player" />
        <div class="info">
          <h3>{{ detail.prerollName }}</h3>
          <div class="chips">
            <NTag size="small" type="info" :bordered="false">{{ detail.patchCode }}</NTag>
            <NTag size="small" :bordered="false">{{ typeText }}</NTag>
            <NTag size="small" :bordered="false">{{ detail.productLine ?? '通用' }}</NTag>
            <NTag v-if="detail.languageCode" size="small" :bordered="false">{{ detail.languageCode }}</NTag>
            <NTag v-if="detail.videoDuration" size="small" :bordered="false">{{ detail.videoDuration.toFixed(1) }} 秒</NTag>
            <NTag v-if="detail.dramaName" size="small" :bordered="false">{{ detail.dramaName }}</NTag>
          </div>
          <div class="tags"><NTag v-for="t in detail.tags" :key="t.id" size="small" round>{{ t.tagName }}</NTag></div>
          <div class="field">
            <div class="label">前贴文案 <NButton v-if="detail.patchCopy" size="tiny" quaternary @click="copy(detail.patchCopy!, '文案')">复制</NButton></div>
            <div class="copy">{{ detail.patchCopy || '无' }}</div>
          </div>
          <div v-if="levelText" class="field">
            <div class="label">使用须知 <NTag size="small" :type="detail.usageLevel === 'must' ? 'error' : detail.usageLevel === 'suggest' ? 'warning' : 'success'" :bordered="false">{{ levelText }}</NTag></div>
            <div class="copy">{{ detail.usageNotice || '无需修改' }}</div>
          </div>
          <div class="muted">上传人 {{ detail.uploadBy }} · 更新于 {{ fmtTime(detail.updateTime) }}<span v-if="detail.sourceTaskId"> · 来自 AI 视频任务 #{{ detail.sourceTaskId }}</span></div>
        </div>
      </div>

      <PatchAnalysisSection :preroll-id="detail.id" :can-analyze="canView" />

      <div class="groups">
        <div class="groups-head"><b>AI 视频</b><span class="muted">{{ detail.groups.length }} 组 · {{ detail.aiVideoCount }} 条</span></div>
        <NEmpty v-if="!detail.groups.length" description="还没有 AI 视频" size="small" />
        <div v-for="g in detail.groups" :key="g.id" class="group">
          <div class="group-top">
            <b>{{ g.groupName }}</b>
            <span class="muted">{{ g.uploadBy }} · {{ fmtTime(g.createTime) }}</span>
            <div style="flex: 1" />
            <NButton v-if="g.aiPrompt" size="tiny" quaternary @click="copy(g.aiPrompt!, '提示词')">复制提示词</NButton>
            <NPopconfirm v-if="canEditAi && detail.canEditAiVideo" @positive-click="removeGroup(g.id)">
              <template #trigger><NButton size="tiny" quaternary type="error">删除整组</NButton></template>
              删除整组 AI 视频？
            </NPopconfirm>
          </div>
          <div v-if="g.aiPrompt" class="prompt">{{ g.aiPrompt }}</div>
          <NSpace>
            <div v-for="v in g.videos" :key="v.id" class="vid">
              <video :src="v.videoUrl" :poster="v.firstFrameUrl ?? undefined" controls preload="metadata" />
              <div class="vid-foot">
                <span class="muted">{{ v.videoDuration ? `${v.videoDuration.toFixed(1)}s` : '' }}</span>
                <NPopconfirm v-if="canEditAi && detail.canEditAiVideo" @positive-click="removeVideo(v.id)">
                  <template #trigger><NButton size="tiny" quaternary type="error">删除</NButton></template>
                  删除这条 AI 视频？
                </NPopconfirm>
              </div>
            </div>
          </NSpace>
        </div>
      </div>
    </div>
  </NModal>
</template>

<style scoped>
.loading { padding: 40px; text-align: center; color: #86909c; }
.body { display: flex; flex-direction: column; gap: 16px; max-height: 72vh; overflow: auto; padding-right: 4px; }
.top { display: flex; gap: 16px; }
.player { width: 200px; aspect-ratio: 9 / 16; background: #000; border-radius: 8px; flex: none; }
.info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
h3 { margin: 0; font-size: 16px; }
.chips, .tags { display: flex; flex-wrap: wrap; gap: 6px; }
.field .label { font-size: 12px; color: #86909c; display: flex; align-items: center; gap: 6px; }
.copy { font-size: 13px; line-height: 1.6; white-space: pre-wrap; background: #f7f8fa; padding: 8px 10px; border-radius: 6px; margin-top: 2px; }
.muted { color: #86909c; font-size: 12px; }
.groups { display: flex; flex-direction: column; gap: 10px; }
.groups-head { display: flex; align-items: center; gap: 10px; }
.group { border: 1px solid #e5e6eb; border-radius: 8px; padding: 10px; display: flex; flex-direction: column; gap: 8px; }
.group-top { display: flex; align-items: center; gap: 8px; }
.prompt { font-size: 12px; color: #4e5969; background: #f7f8fa; padding: 6px 8px; border-radius: 6px; white-space: pre-wrap; }
.vid { width: 128px; }
.vid video { width: 128px; aspect-ratio: 9 / 16; background: #000; border-radius: 6px; }
.vid-foot { display: flex; align-items: center; justify-content: space-between; }
</style>
