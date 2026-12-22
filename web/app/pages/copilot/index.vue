<script setup lang="ts">
import { NButton, NCollapse, NCollapseItem, NEmpty, NInput, NPopconfirm, NSpin, NTag, useMessage } from 'naive-ui'
import DataCardView from '~/components/copilot/DataCard.vue'
import PreviewDrawer from '~/components/copilot/PreviewDrawer.vue'
import type { DataCard, UiMessage } from '~/composables/useCopilotChat'

const message = useMessage()
const { user } = useAuth()
const chat = useCopilotChat()
const input = ref('')
const listEl = ref<HTMLElement | null>(null)
const preview = reactive({ show: false, token: null as string | null, messageId: null as number | null, index: 0, title: '' })

const examples = [
  '昨天消耗前 10 的短剧，带 ROI 和付费用户',
  '近 7 天按天的消耗和 ROI 走势',
  '重生之复仇千金昨天为什么下滑？',
  '从国家和渠道对比 zzj 和 cpy 最近 7 天的表现',
  '诊断一下昨天各短剧，哪些该关停哪些该加量',
  '预测一下 864200 这部新剧的表现',
  '素材上传报 40002 怎么办'
]

onMounted(() => chat.loadConversations().catch(e => message.error(errorText(e))))

watch(() => chat.messages.value.map(m => m.content.length + m.steps.length + m.dataCards.length).join(), () => {
  nextTick(() => listEl.value?.scrollTo({ top: listEl.value.scrollHeight, behavior: 'smooth' }))
})

function submit(text = input.value) {
  if (!text.trim() || chat.running.value) return
  input.value = ''
  void chat.send(text.trim())
}

function openCard(msg: UiMessage, card: DataCard, index: number) {
  Object.assign(preview, { show: true, token: msg.dataCardFromHistory ? null : card.previewToken ?? null, messageId: msg.id ?? null, index, title: card.title })
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    submit()
  }
}
const seconds = (ms?: number) => ((ms ?? 0) / 1000).toFixed(1)
</script>

<template>
  <div class="page">
    <aside class="side">
      <NButton block type="primary" ghost :disabled="chat.running.value" @click="chat.newConversation">+ 新对话</NButton>
      <div class="conv-list scroll-y">
        <div v-for="c in chat.conversations.value" :key="c.id" :class="['conv', { active: c.id === chat.conversationId.value }]" @click="chat.openConversation(c.id)">
          <span class="conv-title">{{ c.title }}</span>
          <NPopconfirm @positive-click="chat.deleteConversation(c.id)">
            <template #trigger><span class="del" @click.stop>×</span></template>
            删除这个会话？
          </NPopconfirm>
        </div>
        <NEmpty v-if="!chat.conversations.value.length" size="small" description="还没有会话" style="margin-top: 40px" />
      </div>
    </aside>

    <section class="chat">
      <div ref="listEl" class="messages scroll-y">
        <div v-if="!chat.messages.value.length" class="welcome">
          <h2>你好，{{ user?.nickname }}</h2>
          <p class="muted">我可以帮你查投放数据、做对比归因、诊断计划、预测新剧、检索操作手册。数据来自本地种子数据，模型运行在本地 Ollama。</p>
          <div class="examples">
            <div v-for="q in examples" :key="q" class="example" @click="submit(q)">{{ q }}</div>
          </div>
        </div>

        <div v-for="m in chat.messages.value" :key="m.localId" :class="['msg', m.role]">
          <div v-if="m.role === 'user'" class="bubble user-bubble">{{ m.content }}</div>
          <div v-else class="bubble ai-bubble">
            <div v-if="m.pending && !m.content && !m.steps.length" class="thinking"><NSpin size="small" /> 正在理解问题… {{ seconds(m.elapsedMs) }}s</div>

            <div v-if="m.steps.length" class="steps">
              <div v-for="(s, i) in m.steps" :key="i" class="step">
                <NSpin v-if="!s.done" :size="12" />
                <span v-else>{{ s.ok === false ? '⚠️' : '✅' }}</span>
                <span>{{ s.message }}</span>
                <span v-if="s.durationMs" class="muted">{{ seconds(s.durationMs) }}s</span>
              </div>
            </div>

            <NCollapse v-if="m.reasoning" class="reasoning">
              <NCollapseItem title="思考过程" name="r"><pre class="reasoning-text">{{ m.reasoning }}</pre></NCollapseItem>
            </NCollapse>

            <div v-if="m.content" class="md" v-html="renderMarkdown(m.content)" />
            <div v-if="m.error" class="error">{{ m.error }}</div>
            <div v-if="m.status === 'cancelled'" class="muted">已停止生成</div>

            <DataCardView
              v-for="(card, i) in m.dataCards" :key="card.cardId + i" :card="card" :vote="m.tableVotes?.[card.cardId]"
              @open="openCard(m, card, i)" @vote="v => chat.vote(m, v, card.cardId)"
            />

            <div v-if="!m.pending && m.id" class="actions">
              <NButton size="tiny" quaternary :type="m.helpful === 1 ? 'primary' : 'default'" @click="chat.vote(m, 1)">👍 有用</NButton>
              <NButton size="tiny" quaternary :type="m.helpful === 0 ? 'error' : 'default'" @click="chat.vote(m, 0, undefined, '数据不准')">👎 没用</NButton>
              <span v-if="m.pending === false && m.elapsedMs" class="muted">用时 {{ seconds(m.elapsedMs) }}s</span>
            </div>

            <div v-if="m.followUps.length" class="followups">
              <NTag v-for="f in m.followUps" :key="f.text" class="fu" round :bordered="false" type="info" @click="submit(f.prompt)">{{ f.text }}</NTag>
              <NButton size="tiny" text @click="chat.refreshFollowUps(m)">换一换</NButton>
            </div>
          </div>
        </div>
      </div>

      <div class="composer">
        <NInput v-model:value="input" type="textarea" :autosize="{ minRows: 2, maxRows: 6 }" placeholder="问点什么，例如「昨天消耗前 10 的短剧」（Enter 发送，Shift+Enter 换行）" @keydown="onKeydown" />
        <div class="composer-ops">
          <span class="muted">回答中的数字来自工具取数；明细在数据卡片里</span>
          <NButton v-if="chat.running.value" type="error" ghost @click="chat.stop">停止</NButton>
          <NButton v-else type="primary" :disabled="!input.trim()" @click="submit()">发送</NButton>
        </div>
      </div>
    </section>

    <PreviewDrawer v-model:show="preview.show" :token="preview.token" :message-id="preview.messageId" :index="preview.index" :title="preview.title" />
  </div>
</template>

<style scoped>
.page { height: 100%; display: flex; }
.side { width: 240px; flex: none; padding: 12px; background: #fff; border-right: 1px solid #e5e6eb; display: flex; flex-direction: column; gap: 10px; }
.conv-list { flex: 1; }
.conv { display: flex; align-items: center; padding: 8px 10px; border-radius: 6px; cursor: pointer; font-size: 13px; }
.conv:hover { background: #f2f3f5; }
.conv.active { background: #e8f0ff; color: #3370ff; }
.conv-title { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.del { opacity: 0; padding: 0 4px; color: #86909c; }
.conv:hover .del { opacity: 1; }
.chat { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.messages { flex: 1; padding: 20px 10%; }
.welcome { margin-top: 8vh; text-align: center; }
.examples { display: flex; flex-wrap: wrap; gap: 10px; justify-content: center; margin-top: 20px; }
.example { padding: 8px 14px; border: 1px solid #e5e6eb; border-radius: 18px; background: #fff; cursor: pointer; font-size: 13px; }
.example:hover { border-color: #3370ff; color: #3370ff; }
.msg { display: flex; margin-bottom: 16px; }
.msg.user { justify-content: flex-end; }
.bubble { max-width: 100%; border-radius: 10px; padding: 10px 14px; }
.user-bubble { background: #3370ff; color: #fff; max-width: 70%; white-space: pre-wrap; }
.ai-bubble { background: #fff; border: 1px solid #e5e6eb; width: 100%; }
.thinking { display: flex; gap: 8px; align-items: center; color: #86909c; font-size: 13px; }
.steps { display: flex; flex-direction: column; gap: 4px; margin-bottom: 8px; font-size: 13px; color: #4e5969; }
.step { display: flex; gap: 6px; align-items: center; }
.reasoning { margin-bottom: 8px; }
.reasoning-text { white-space: pre-wrap; font-size: 12px; color: #86909c; margin: 0; font-family: inherit; }
.error { color: #f53f3f; font-size: 13px; margin-top: 6px; }
.actions { display: flex; gap: 4px; align-items: center; margin-top: 8px; }
.followups { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 10px; }
.fu { cursor: pointer; }
.composer { padding: 12px 10% 16px; background: #fff; border-top: 1px solid #e5e6eb; }
.composer-ops { display: flex; justify-content: space-between; align-items: center; margin-top: 8px; }
</style>
