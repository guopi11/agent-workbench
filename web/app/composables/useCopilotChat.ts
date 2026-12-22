/** 数据分析助手的对话状态与 SSE 处理（对应原 ai-analyst/composables/ai-session-runtime.ts） */
export interface DataCard {
  cardId: string
  title: string
  domain: string
  total: number
  previewToken?: string
  exportable: boolean
  columns: Array<{ key: string; name: string }>
  rows: Array<Record<string, string | number | null>>
  truncated: boolean
  truncatedHint: string | null
}
export interface FollowUp { category: string; text: string; prompt: string }
export interface Step { tool: string; message: string; ok?: boolean; durationMs?: number; done: boolean }
export interface UiMessage {
  localId: string
  id?: number
  role: 'user' | 'assistant'
  content: string
  reasoning: string
  steps: Step[]
  dataCards: DataCard[]
  dataCardFromHistory?: boolean
  followUps: FollowUp[]
  pending: boolean
  status?: string
  error?: string
  helpful?: number | null
  tableVotes?: Record<string, number | null>
  startAt?: number
  elapsedMs?: number
}
export interface Conversation { id: number; title: string; updatedAt: string }

const uid = () => Math.random().toString(36).slice(2)

export function useCopilotChat() {
  const conversations = ref<Conversation[]>([])
  const conversationId = ref<number | null>(null)
  const messages = ref<UiMessage[]>([])
  const running = ref(false)
  const runId = ref<string | null>(null)
  let controller: AbortController | null = null
  let timer: ReturnType<typeof setInterval> | null = null

  async function loadConversations() {
    const res = await $fetch<{ rows: Conversation[] }>('/api/ai/agent/conversations', { query: { pageSize: 50 } })
    conversations.value = res.rows
  }

  async function openConversation(id: number) {
    if (running.value) return
    const res = await $fetch<{ messages: Array<Record<string, any>> }>(`/api/ai/agent/conversation/${id}`)
    conversationId.value = id
    messages.value = res.messages.map(m => ({
      localId: uid(), id: m.id, role: m.role, content: m.content, reasoning: m.reasoning ?? '',
      steps: ((m.toolTrace as any[]) ?? []).map(t => ({ tool: t.tool, message: t.summary, ok: t.ok, durationMs: t.durationMs, done: true })),
      dataCards: (m.dataCards as DataCard[]) ?? [], dataCardFromHistory: true, followUps: [], pending: false, status: m.status,
      helpful: m.helpful, tableVotes: m.tableVotes
    }))
  }

  function newConversation() {
    if (running.value) return
    conversationId.value = null
    messages.value = []
  }

  async function deleteConversation(id: number) {
    await $fetch(`/api/ai/agent/conversation/${id}`, { method: 'DELETE' })
    if (conversationId.value === id) newConversation()
    await loadConversations()
  }

  async function send(text: string) {
    if (running.value || !text.trim()) return
    running.value = true
    messages.value.push({ localId: uid(), role: 'user', content: text, reasoning: '', steps: [], dataCards: [], followUps: [], pending: false })
    const msg = reactive<UiMessage>({ localId: uid(), role: 'assistant', content: '', reasoning: '', steps: [], dataCards: [], followUps: [], pending: true, startAt: Date.now(), elapsedMs: 0 })
    messages.value.push(msg)
    timer = setInterval(() => { msg.elapsedMs = Date.now() - (msg.startAt ?? Date.now()) }, 500)
    controller = new AbortController()
    try {
      const resp = await fetch('/api/ai/agent/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify({ conversationId: conversationId.value, message: text, clientRequestId: crypto.randomUUID() }),
        signal: controller.signal
      })
      if (!resp.ok) {
        const body = await resp.json().catch(() => ({}))
        throw new Error(body?.statusMessage || body?.message || `请求失败（${resp.status}）`)
      }
      await readSse(resp, f => handleChunk(msg, f.data as Record<string, any>))
    } catch (e) {
      if ((e as Error).name !== 'AbortError') msg.error = (e as Error).message
    } finally {
      msg.pending = false
      msg.steps.forEach(s => { s.done = true })
      if (timer) clearInterval(timer)
      running.value = false
      runId.value = null
      controller = null
      void loadConversations()
    }
  }

  function handleChunk(msg: UiMessage, c: Record<string, any>) {
    switch (c.type) {
      case 'meta':
        conversationId.value = c.conversationId
        runId.value = c.runId
        break
      case 'reasoning':
        msg.reasoning += c.content
        break
      case 'token':
        msg.content += c.content
        break
      case 'retract':
        // 规划说明：从正文挪到思考过程；未经取数的回答（ungrounded）：直接丢弃，不展示
        if (msg.content.endsWith(c.content)) msg.content = msg.content.slice(0, -c.content.length)
        if (c.reason !== 'ungrounded') msg.reasoning += c.content + '\n'
        break
      case 'step':
        msg.steps.push({ tool: c.tool, message: c.message, done: false })
        break
      case 'toolResult': {
        const s = [...msg.steps].reverse().find(x => x.tool === c.tool && !x.done)
        if (s) Object.assign(s, { message: c.message, ok: c.ok, durationMs: c.durationMs, done: true })
        break
      }
      case 'dataCard':
        msg.dataCards.push(c.dataCard)
        break
      case 'followUp':
        msg.followUps = c.followUps
        break
      case 'done':
        msg.id = c.messageId
        msg.status = c.status
        break
      case 'error':
        msg.error = c.message
        if (c.conversationId) conversationId.value = c.conversationId
        break
    }
  }

  async function stop() {
    const id = runId.value
    if (id) await $fetch(`/api/ai/agent/chat/${id}/cancel`, { method: 'POST' }).catch(() => {})
    setTimeout(() => controller?.abort(), 3000)
  }

  async function vote(msg: UiMessage, helpful: 0 | 1, cardId?: string, reason?: string) {
    if (!msg.id) return
    await $fetch('/api/ai/agent/feedback', { method: 'POST', body: { messageId: msg.id, helpful, cardId, reason } })
    if (cardId) msg.tableVotes = { ...msg.tableVotes, [cardId]: helpful }
    else msg.helpful = helpful
  }

  async function refreshFollowUps(msg: UiMessage) {
    if (!msg.id) return
    const res = await $fetch<{ followUps: FollowUp[] }>('/api/ai/agent/followup/refresh', { method: 'POST', body: { messageId: msg.id } })
    msg.followUps = res.followUps
  }

  onBeforeUnmount(() => { if (timer) clearInterval(timer) })

  return { conversations, conversationId, messages, running, loadConversations, openConversation, newConversation, deleteConversation, send, stop, vote, refreshFollowUps }
}
