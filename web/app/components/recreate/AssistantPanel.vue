<script setup lang="ts">
import { NButton, NCheckbox, NCheckboxGroup, NDropdown, NInput, NRadio, NRadioGroup, NSpin, NTag, useMessage } from 'naive-ui'
import type { Mention } from '~/composables/useAssistant'
import CanvasIcon from './ai-production/CanvasIcon.vue'

const props = defineProps<{ assistant: ReturnType<typeof useAssistant>; mentions: Mention[]; selectedNodeIds: string[] }>()
const emit = defineEmits<{ 'remove-mention': [index: number]; 'clear-mentions': []; collapse: [] }>()
const message = useMessage()
const a = props.assistant
const input = ref('')
const skill = ref<string | null>(null)
const listEl = ref<HTMLElement | null>(null)
const answers = reactive<Record<string, Record<string, { values: string[]; text: string }>>>({})

const TOOL_NAMES: Record<string, string> = {
  get_canvas_overview: '读取画布', get_node_details: '读取节点', create_copy: '新建前贴文案', update_copy: '修改前贴文案',
  create_material_group: '新建素材组', add_resources: '添加参考素材', link_material: '连接素材组', create_draft: '新建草稿',
  set_draft_prompt: '编写提示词', delete_nodes: '删除节点', unlink_node: '断开连线', list_personal_assets: '查询个人资产',
  search_person_assets: '查询人物资产', list_models: '查询模型', submit_generation: '提交生成', retry_generation: '重新生成',
  update_task_plan: '更新计划', ask_user: '向你提问'
}

const NODE_TYPES: Record<string, string> = { copy: '前贴文案', material: '素材组', draft: '草稿', result: '生成结果', unknown: '未知节点' }

watch(() => a.messages.value.map(m => m.blocks.length + m.content.length).join(), () => {
  nextTick(() => listEl.value?.scrollTo({ top: listEl.value.scrollHeight }))
})

async function send() {
  if (!input.value.trim() || a.running.value) return
  const text = input.value.trim()
  input.value = ''
  try {
    await a.send(text, props.mentions, skill.value ?? undefined, { selectedNodeIds: props.selectedNodeIds })
    emit('clear-mentions')
    skill.value = null
  } catch (e) {
    message.error(errorText(e))
    input.value = text
  }
}

function answerOf(toolCallId: string, qid: string) {
  answers[toolCallId] ??= {}
  answers[toolCallId][qid] ??= { values: [], text: '' }
  return answers[toolCallId][qid]
}

async function submitCard(approve?: boolean) {
  const it = a.interaction.value
  if (!it) return
  const decisions = it.items.map((item: any) =>
    item.kind === 'confirm'
      ? { toolCallId: item.toolCallId, approved: approve ?? false }
      : { toolCallId: item.toolCallId, answers: Object.fromEntries((item.payload.questions ?? []).map((q: any) => { const v = answerOf(item.toolCallId, q.id); return [q.id, q.type === 'text' ? { text: v.text } : { values: v.values, other: v.text || undefined }] })) }
  )
  try {
    await a.submitInteraction(decisions)
  } catch (e) {
    message.error(errorText(e))
  }
}

const skillOptions = computed(() => a.skills.value.map(s => ({ label: `${s.name} · ${s.description}`, key: s.slug })))
const threadOptions = computed(() => a.threads.value.map(t => ({ label: `${t.current ? '● ' : ''}${t.title}`, key: t.threadId })))
const skillName = computed(() => a.skills.value.find(s => s.slug === skill.value)?.name)
const statusIcon = (s: string) => ({ running: '⏳', completed: '✅', failed: '⚠️', rejected: '🚫' })[s] ?? '•'
const onKeydown = (e: KeyboardEvent) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send() } }
</script>

<template>
  <div class="panel">
    <div class="head">
      <NDropdown trigger="click" :options="threadOptions" placement="bottom-start" @select="k => a.activate(k).catch(e => message.error(errorText(e)))" @update:show="v => v && a.loadThreads()">
        <button type="button" class="title" title="点击查看历史会话" data-testid="assistant-title">创作助手<CanvasIcon name="chevron" :size="14" /></button>
      </NDropdown>
      <span class="grow" />
      <button type="button" class="icon" title="新对话" aria-label="新对话" data-testid="assistant-new" :disabled="a.running.value" @click="a.newThread().catch(e => message.error(errorText(e)))"><CanvasIcon name="newChat" :size="17" /></button>
      <button type="button" class="icon" title="收起" aria-label="收起" data-testid="assistant-collapse" @click="emit('collapse')"><CanvasIcon name="collapse" :size="17" /></button>
    </div>

    <div v-if="a.plan.value?.length" class="plan">
      <div v-for="(s, i) in a.plan.value" :key="i" :class="['plan-step', s.status]">{{ s.status === 'completed' ? '✓' : s.status === 'in_progress' ? '▶' : '○' }} {{ s.step }}</div>
    </div>

    <div ref="listEl" class="list scroll-y">
      <div v-if="!a.messages.value.length" class="empty muted">
        试试：「根据剧情写 3 条前贴文案」「给素材组1 写一个婚礼对峙的分镜并生成 2 张图」「把素材组2 删掉」
      </div>
      <div v-for="m in a.messages.value" :key="m.messageId" :class="['msg', m.role]">
        <template v-if="m.role === 'user'">
          <div class="user-bubble">
            <div v-if="m.mentions?.length" class="mentions"><NTag v-for="x in m.mentions" :key="x.nodeId" size="tiny" :bordered="false">@{{ x.label }}</NTag></div>
            {{ m.content }}
          </div>
        </template>
        <template v-else>
          <div class="ai">
            <template v-for="(b, i) in m.blocks" :key="i">
              <details v-if="b.type === 'thinking'" class="thinking"><summary class="muted">思考过程</summary><pre>{{ b.text }}</pre></details>
              <div v-else-if="b.type === 'text'" class="md" v-html="renderMarkdown(b.text)" />
              <div v-else-if="b.type === 'tool'" class="tool">{{ statusIcon(b.status) }} {{ b.summary || TOOL_NAMES[b.toolCallName] || b.toolCallName }} <span v-if="b.durationMs" class="muted">{{ (b.durationMs / 1000).toFixed(1) }}s</span></div>
              <div v-else-if="b.type === 'task'" class="task">
                <div><b>已提交{{ b.kind === 'video' ? '视频' : '图片' }}生成</b> × {{ b.resultIds?.length }}，消耗 {{ b.cost }} 积分</div>
                <div class="muted">模型 {{ b.model }} · {{ b.params?.ratio }} · {{ b.params?.resolution }}{{ b.params?.duration ? ` · ${b.params.duration}s` : '' }}</div>
                <div class="muted ellipsis">{{ b.prompt }}</div>
              </div>
              <div v-else-if="b.type === 'notice'" class="notice">{{ b.message }}</div>
              <div v-else-if="b.type === 'error'" class="err">{{ b.message }}</div>
            </template>
            <div v-if="m.status === 'streaming' && !m.blocks.length" class="muted"><NSpin :size="14" /> 思考中…</div>
            <div v-if="m.status === 'cancelled'" class="muted">已停止</div>
          </div>
        </template>
      </div>

      <!-- 问题卡 / 确认卡 -->
      <div v-if="a.interaction.value" class="card">
        <div class="card-title">{{ a.interaction.value.title }}</div>
        <template v-for="item in a.interaction.value.items" :key="item.toolCallId">
          <template v-if="item.kind === 'question'">
            <div v-for="q in item.payload.questions" :key="q.id" class="q">
              <div class="q-title"><NTag v-if="q.tag" size="tiny" :bordered="false">{{ q.tag }}</NTag> {{ q.title }}</div>
              <NRadioGroup v-if="q.type === 'single'" :value="answerOf(item.toolCallId, q.id).values[0]" @update:value="v => (answerOf(item.toolCallId, q.id).values = [v])">
                <div class="opts"><NRadio v-for="o in q.options ?? []" :key="o.value" :value="o.value">{{ o.label }}{{ o.recommended ? '（推荐）' : '' }}</NRadio></div>
              </NRadioGroup>
              <NCheckboxGroup v-else-if="q.type === 'multi'" v-model:value="answerOf(item.toolCallId, q.id).values">
                <div class="opts"><NCheckbox v-for="o in q.options ?? []" :key="o.value" :value="o.value">{{ o.label }}</NCheckbox></div>
              </NCheckboxGroup>
              <NInput v-model:value="answerOf(item.toolCallId, q.id).text" size="small" :placeholder="q.type === 'text' ? (q.placeholder || '请输入') : '其他（可选）'" />
            </div>
          </template>
          <div v-else class="confirm">
            <div>即将<b>{{ TOOL_NAMES[item.payload.toolName] }}</b>：</div>
            <div v-for="t in item.payload.preview?.targets ?? []" :key="t.nodeId" class="muted">· {{ t.name }}（{{ NODE_TYPES[t.nodeType] ?? t.nodeType }}{{ t.resourceCount ? `，${t.resourceCount} 个素材` : '' }}）</div>
          </div>
        </template>
        <div class="card-ops">
          <template v-if="a.interaction.value.type === 'confirm'">
            <NButton size="small" type="error" @click="submitCard(true)">确认执行</NButton>
            <NButton size="small" @click="submitCard(false)">拒绝</NButton>
          </template>
          <NButton v-else size="small" type="primary" @click="submitCard()">提交回答</NButton>
          <NButton size="small" quaternary @click="a.cancelInteraction()">忽略</NButton>
        </div>
      </div>
    </div>

    <div class="composer">
      <div v-if="mentions.length || skill" class="chips">
        <NTag v-if="skill" size="small" type="success" closable @close="skill = null">技能：{{ skillName }}</NTag>
        <NTag v-for="(x, i) in mentions" :key="x.nodeId" size="small" closable @close="emit('remove-mention', i)">@{{ x.label }}</NTag>
      </div>
      <NInput v-model:value="input" type="textarea" :autosize="{ minRows: 2, maxRows: 5 }" placeholder="描述你想做的事；点画布节点上的 @ 可以引用它" @keydown="onKeydown" />
      <div class="ops">
        <NDropdown trigger="click" :options="skillOptions" @select="k => (skill = k)"><NButton size="small" quaternary>🔧 技能</NButton></NDropdown>
        <NButton v-if="a.running.value" size="small" type="error" ghost @click="a.cancel()">停止</NButton>
        <NButton v-else size="small" type="primary" :disabled="!input.trim() || !!a.interaction.value" @click="send">发送</NButton>
      </div>
    </div>
  </div>
</template>

<style scoped>
.panel { height: 100%; display: flex; flex-direction: column; background: #13232c; color: #e8f0f5; border-left: 1px solid #2f4855; }
.head { flex: none; height: 44px; display: flex; align-items: center; gap: 2px; padding: 0 8px 0 14px; border-bottom: 1px solid #2f4855; }
.grow { flex: 1; }
.title { display: inline-flex; align-items: center; gap: 4px; padding: 4px 6px; margin-left: -6px; border: 0; border-radius: 6px; background: transparent; color: #fff; font-size: 14px; font-weight: 600; cursor: pointer; font-family: inherit; }
.title:hover { background: #ffffff14; }
.icon { width: 30px; height: 30px; border: 0; border-radius: 7px; background: transparent; color: #9eafc0; cursor: pointer; display: flex; align-items: center; justify-content: center; }
.icon:hover:not(:disabled) { background: #ffffff14; color: #fff; }
.icon:disabled { opacity: .4; cursor: not-allowed; }
.plan { padding: 8px 14px; background: #0f1d24; font-size: 12px; display: flex; flex-direction: column; gap: 2px; color: #9eafc0; }
.plan-step.completed { color: #5fd38a; }
.plan-step.in_progress { color: #6aa7ff; font-weight: 500; }
.list { flex: 1; padding: 14px; }
.empty { padding: 20px 8px; line-height: 1.8; color: #9eafc0; }
.muted { color: #9eafc0; }
.msg { margin-bottom: 14px; }
.msg.user { display: flex; justify-content: flex-end; }
.user-bubble { background: #2f7cf6; color: #fff; padding: 8px 12px; border-radius: 12px 12px 4px 12px; max-width: 90%; white-space: pre-wrap; font-size: 13px; }
.mentions { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 4px; }
.ai { display: flex; flex-direction: column; gap: 6px; font-size: 13px; color: #e8f0f5; }
.thinking pre { white-space: pre-wrap; font-size: 12px; color: #9eafc0; margin: 4px 0; font-family: inherit; }
.tool { color: #9eafc0; font-size: 12px; }
.task { border: 1px solid #2f4f77; background: #14293d; border-radius: 8px; padding: 8px 10px; }
.ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.notice { color: #f0b35a; font-size: 12px; }
.err { color: #ff8f8f; font-size: 12px; }
.card { border: 1px solid #6b5522; background: #2a2414; border-radius: 10px; padding: 10px; display: flex; flex-direction: column; gap: 8px; }
.card-title { font-weight: 600; color: #f0c674; }
.q { display: flex; flex-direction: column; gap: 6px; }
.q-title { font-size: 13px; }
.opts { display: flex; flex-direction: column; gap: 4px; }
.card-ops { display: flex; gap: 6px; }
.composer { flex: none; border-top: 1px solid #2f4855; padding: 10px 12px 12px; }
.chips { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 6px; }
.ops { display: flex; justify-content: space-between; margin-top: 8px; }

/* 文字回答里的 Markdown（全局 .md 样式是浅色的，在深色面板里覆盖） */
.panel :deep(.md) { color: #e8f0f5; font-size: 13px; line-height: 1.7; }
.panel :deep(.md th), .panel :deep(.md td) { border-color: #3d5967; }
.panel :deep(.md th) { background: #1b3340; }
.panel :deep(.md code) { background: #0c1f28; color: #c4d3dc; }
.panel :deep(.md pre) { background: #0c1f28; }
.panel :deep(.md a) { color: #6aa7ff; }
</style>
