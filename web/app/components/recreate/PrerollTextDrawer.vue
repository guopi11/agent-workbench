<script setup lang="ts">
/**
 * 画布里的「AI 写前贴」抽屉：复用素材二创的前贴文案能力（PRE_ROLL_TEXT，本地 Qwen），生成候选后点「加到画布」，
 * 候选的创意摘要 + 英文旁白会作为一个新的前贴文案节点。只做第一步（文案），分镜图和视频在「素材二创」页继续。
 */
import { NAlert, NButton, NDrawer, NDrawerContent, NEmpty, NInput, NInputNumber, NSpace, NSpin, NTag, useMessage } from 'naive-ui'
import { CANVAS_LIMITS } from '#shared/canvas'
import type { PreRollTextCandidate, PreRollTextTaskDetail } from '#shared/aivideo'
import { useAiVideoApi, useRequestId, useTaskPolling } from '~/composables/aivideo/useAiVideo'
import DramaSearchSelector from '~/components/material-recreation/DramaSearchSelector.vue'

const props = defineProps<{ show: boolean; dramaName?: string; dramaCode?: string }>()
const emit = defineEmits<{ 'update:show': [boolean]; add: [payload: { content: string; purpose: string }] }>()
const message = useMessage()
const api = useAiVideoApi()
const rid = useRequestId('canvas-preroll')

const form = reactive({ dramaInfo: '', references: '', count: 5 })
const busy = ref(false)
const added = ref<string[]>([])
const poll = useTaskPolling<PreRollTextTaskDetail>()

watch(() => props.show, s => {
  if (s && !form.dramaInfo && props.dramaName) form.dramaInfo = `剧名：${props.dramaName}${props.dramaCode ? `（${props.dramaCode}）` : ''}`
})

function onPick(d: { code: string; title: string; info: string }) { form.dramaInfo = d.info }

async function submit() {
  const refs = form.references.split('\n').map(s => s.trim()).filter(Boolean)
  if (!form.dramaInfo.trim()) return message.warning('请填写短剧信息')
  if (!refs.length) return message.warning('请至少填一条参考前贴（每行一条）')
  busy.value = true
  const payload = { model: 'gpt-5.6-terra', dramaInfo: form.dramaInfo.trim(), referencePreRolls: refs, count: form.count, durationSeconds: 15 }
  try {
    const r = await api.create('PRE_ROLL_TEXT', { requestId: rid.ensure(payload), ...payload })
    rid.settle()
    added.value = []
    poll.start('PRE_ROLL_TEXT', r.taskId)
  } catch (e) {
    message.error(errorText(e) + (rid.settle(e) ? '（本次提交未确认成功，可直接重试）' : ''))
  } finally {
    busy.value = false
  }
}

const candidates = computed(() => (poll.task.value?.candidates ?? []).filter(c => c.status === 'SUCCEEDED' && c.contentText))
function toContent(c: PreRollTextCandidate) {
  const text = [c.contentText?.trim(), c.narrationText?.trim()].filter(Boolean).join('\n')
  return text.slice(0, CANVAS_LIMITS.maxCopyChars)
}
function add(c: PreRollTextCandidate) {
  emit('add', { content: toContent(c), purpose: `前贴创意${c.index + 1}`.slice(0, 20) })
  added.value.push(c.itemId)
}
</script>

<template>
  <NDrawer :show="show" :width="520" placement="right" @update:show="v => emit('update:show', v)">
    <NDrawerContent title="AI 写前贴" closable :native-scrollbar="false">
      <NSpace vertical :size="12">
        <NAlert type="info" :show-icon="false">按短剧信息和参考前贴生成几条创意文案，约需几分钟。选中喜欢的加到画布，再继续做分镜图和视频。</NAlert>
        <DramaSearchSelector @pick="onPick" />
        <NInput v-model:value="form.dramaInfo" type="textarea" :autosize="{ minRows: 4, maxRows: 10 }" maxlength="10000" placeholder="短剧信息（剧名、题材、标签、梗概）" />
        <NInput v-model:value="form.references" type="textarea" :autosize="{ minRows: 3, maxRows: 8 }" placeholder="参考前贴文案，每行一条（至少一条）" />
        <NSpace align="center">
          <span>候选数</span><NInputNumber v-model:value="form.count" :min="5" :max="8" size="small" style="width: 90px" />
          <NButton type="primary" :loading="busy || poll.polling.value" :disabled="poll.polling.value" data-testid="preroll-generate" @click="submit">{{ poll.polling.value ? '生成中…' : '生成候选' }}</NButton>
        </NSpace>
        <NAlert v-if="poll.error.value" type="warning" :show-icon="false">{{ poll.error.value }}</NAlert>
        <NSpin :show="poll.polling.value && !candidates.length">
          <NEmpty v-if="!candidates.length && !poll.polling.value" description="还没有候选" size="small" />
          <div v-for="c in candidates" :key="c.itemId" class="cand">
            <div class="head"><NTag size="small" :bordered="false">候选 {{ c.index + 1 }}</NTag><span class="muted">{{ c.shots?.length ?? 0 }} 个镜头</span></div>
            <div class="text">{{ c.contentText }}</div>
            <div v-if="c.narrationText" class="narr">{{ c.narrationText }}</div>
            <NButton size="small" type="primary" secondary :disabled="added.includes(c.itemId)" @click="add(c)">{{ added.includes(c.itemId) ? '已加到画布' : '加到画布' }}</NButton>
          </div>
        </NSpin>
      </NSpace>
    </NDrawerContent>
  </NDrawer>
</template>

<style scoped>
.cand { border: 1px solid #e5e6eb; border-radius: 8px; padding: 10px; margin-bottom: 10px; display: flex; flex-direction: column; gap: 6px; }
.head { display: flex; align-items: center; gap: 8px; }
.muted { color: #86909c; font-size: 12px; }
.text { font-size: 13px; line-height: 1.6; }
.narr { font-size: 12px; color: #4e5969; line-height: 1.6; background: #f7f8fa; border-radius: 6px; padding: 6px 8px; white-space: pre-wrap; }
</style>
