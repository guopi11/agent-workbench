/**
 * 创作助手会话（对应原 use-assistant-thread.ts + use-assistant-stream.ts）：
 * 取当前会话快照 → 发消息创建运行 → 订阅运行事件流（按 seq 断线续传）→ 把事件投影成消息块。
 */
export interface Block { type: string; [k: string]: any }
export interface AMessage { messageId: string; seq: number; role: 'user' | 'assistant'; content: string; blocks: Block[]; mentions: any[]; status: string; runId: string | null }
export interface Interaction { interactionId: string; runId: string; type: 'ask_user' | 'confirm'; title: string; items: any[]; revision: number; status: string }
export interface Mention { type: string; nodeId: string; label: string; kind?: string; resourceId?: string }

export function useAssistant(projectId: number, onCanvasChanged: () => void) {
  const threadId = ref<string | null>(null)
  const messages = ref<AMessage[]>([])
  const running = ref(false)
  const runId = ref<string | null>(null)
  const interaction = ref<Interaction | null>(null)
  const plan = ref<Array<{ step: string; status: string }> | null>(null)
  const skills = ref<Array<{ slug: string; name: string; description: string }>>([])
  const threads = ref<Array<{ threadId: string; title: string; current: boolean }>>([])
  let abort: AbortController | null = null

  function applySnapshot(s: any) {
    threadId.value = s.thread.threadId
    messages.value = s.messages
    plan.value = s.thread.taskPlan?.steps ?? null
    interaction.value = s.pendingInteraction
    if (s.activeRun) void follow(s.activeRun.runId, 0, true)
  }

  async function init() {
    const [snap, sk] = await Promise.all([
      $fetch<any>('/api/recreate/assistant/threads/current', { query: { projectId } }),
      $fetch<any>('/api/recreate/assistant/skills')
    ])
    skills.value = sk.skills
    applySnapshot(snap)
  }

  async function loadThreads() {
    threads.value = (await $fetch<any>('/api/recreate/assistant/threads', { query: { projectId } })).threads
  }
  async function newThread() {
    applySnapshot(await $fetch<any>('/api/recreate/assistant/threads/new', { method: 'POST', body: { projectId } }))
  }
  async function activate(id: string) {
    applySnapshot(await $fetch<any>(`/api/recreate/assistant/threads/${id}/activate`, { method: 'POST' }))
  }

  async function send(content: string, mentions: Mention[], skillSlug?: string, uiContext?: Record<string, unknown>) {
    if (!threadId.value || running.value) return
    const r = await $fetch<any>(`/api/recreate/assistant/threads/${threadId.value}/runs`, {
      method: 'POST',
      body: { clientMessageId: crypto.randomUUID(), projectId: String(projectId), content, mentions, skillSlug, uiContext }
    })
    interaction.value = null
    messages.value.push({ messageId: `local-${Date.now()}`, seq: 0, role: 'user', content, blocks: [], mentions, status: 'complete', runId: r.runId })
    await follow(r.runId, 0)
  }

  /** 订阅事件流；连接断开且运行未结束时按最后的 seq 退避重连 */
  async function follow(id: string, after: number, resumeExisting = false) {
    abort?.abort()
    abort = new AbortController()
    running.value = true
    runId.value = id
    // 恢复进行中的运行时复用快照里的那条消息，否则新建一条
    let msg = resumeExisting ? messages.value.find(m => m.role === 'assistant' && m.runId === id) : undefined
    if (!msg) {
      messages.value.push({ messageId: `live-${id}`, seq: 0, role: 'assistant', content: '', blocks: [], mentions: [], status: 'streaming', runId: id })
      msg = messages.value.at(-1)!
    }
    msg.status = 'streaming'
    // 断线续传时 after 为 0 会补发全部历史事件，先清空投影避免重复
    if (after === 0) { msg.blocks = []; msg.content = '' }
    let cursor = after
    let finished = false
    for (let attempt = 0; attempt < 8 && !finished; attempt++) {
      try {
        const resp = await fetch(`/api/recreate/assistant/runs/${id}/events?after=${cursor}`, { headers: { Accept: 'text/event-stream' }, signal: abort.signal })
        if (resp.status === 204) { finished = true; break }
        if (!resp.ok) throw new Error(`事件流连接失败（${resp.status}）`)
        await readSse(resp, f => {
          const seq = Number(String(f.id ?? '').split(':')[1] ?? 0)
          if (seq) cursor = seq
          const done = applyEvent(msg!, f.data as any)
          if (done) finished = true
        })
        attempt = 0
      } catch (e) {
        if ((e as Error).name === 'AbortError') return
        await new Promise(r => setTimeout(r, Math.min(8000, 500 * 2 ** attempt)))
      }
    }
    running.value = false
    runId.value = null
    if (msg.status === 'streaming') msg.status = 'complete'
    onCanvasChanged()
  }

  function lastBlock(msg: AMessage, type: string) {
    const b = msg.blocks.at(-1)
    if (b?.type === type) return b
    const nb: Block = { type, text: '' }
    msg.blocks.push(nb)
    return nb
  }

  /** 返回 true 表示运行结束 */
  function applyEvent(msg: AMessage, e: any): boolean {
    switch (e.type) {
      case 'TEXT_MESSAGE_CONTENT':
        lastBlock(msg, 'text').text += e.delta
        msg.content += e.delta
        break
      case 'THINKING_CONTENT':
        lastBlock(msg, 'thinking').text += e.delta
        break
      case 'TOOL_CALL_START':
        msg.blocks.push({ type: 'tool', toolCallId: e.toolCallId, toolCallName: e.toolCallName, status: 'running' })
        break
      case 'TOOL_CALL_RESULT': {
        const b = msg.blocks.find(x => x.type === 'tool' && x.toolCallId === e.toolCallId)
        if (b) Object.assign(b, { status: e.status, summary: e.summary, durationMs: e.durationMs })
        break
      }
      case 'CUSTOM':
        if (e.name === 'canvas.applied') onCanvasChanged()
        else if (e.name === 'generation.submitted') msg.blocks.push({ type: 'task', ...e.value })
        else if (e.name === 'task_plan') plan.value = e.value.steps
        else if (e.name === 'interaction') interaction.value = e.value
        else if (e.name === 'notice') msg.blocks.push(e.value)
        break
      case 'RUN_ERROR':
        msg.blocks.push({ type: 'error', message: e.message })
        msg.status = 'error'
        break
      case 'RUN_FINISHED':
        if (msg.status === 'streaming') msg.status = e.status === 'cancelled' ? 'cancelled' : 'complete'
        return true
    }
    return false
  }

  async function cancel() {
    if (runId.value) await $fetch(`/api/recreate/assistant/runs/${runId.value}/cancel`, { method: 'POST' }).catch(() => {})
  }

  async function submitInteraction(decisions: any[]) {
    const it = interaction.value
    if (!it) return
    const r = await $fetch<any>(`/api/recreate/assistant/interactions/${it.interactionId}/submit`, { method: 'POST', body: { expectedRevision: it.revision, decisions } })
    interaction.value = null
    await follow(r.runId, 0)
  }

  async function cancelInteraction() {
    const it = interaction.value
    if (!it) return
    await $fetch(`/api/recreate/assistant/interactions/${it.interactionId}/cancel`, { method: 'POST' })
    interaction.value = null
  }

  onBeforeUnmount(() => abort?.abort())

  return { threadId, messages, running, interaction, plan, skills, threads, init, loadThreads, newThread, activate, send, cancel, submitInteraction, cancelInteraction }
}
