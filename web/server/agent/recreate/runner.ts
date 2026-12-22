/**
 * 创作助手的运行管理（原 drama-agent 的 runs / interactions）。
 * 运行在后台异步执行，与 SSE 连接解耦：事件写入 Redis Stream，前端随时按游标订阅、断线续传。
 */
import { randomUUID } from 'node:crypto'
import { Command } from '@langchain/langgraph'
import { HumanMessage, ToolMessage, type AIMessage } from '@langchain/core/messages'
import type { Canvas } from '#shared/canvas'
import type { SessionUser } from '../../utils/auth'
import { RunEventLog, type AssistantEvent } from './events'
import { getRecreateGraph, MAX_AGENT_STEPS, type InterruptPayload, type RecreateRunContext, type ResumeDecision } from './graph'
import { buildRecreateSystemPrompt } from './prompts'

const RUN_LOCK_SECONDS = 15 * 60
const activeRuns = new Map<string, AbortController>()

export interface AssistantMention {
  type: 'resource' | 'result' | 'material' | 'copy' | 'draft'
  nodeId: string
  resourceId?: string
  kind?: 'image' | 'video'
  label: string
  thumb?: string
}

export interface StartRunInput {
  user: SessionUser
  threadId: string
  content?: string
  mentions?: AssistantMention[]
  skillSlug?: string
  uiContext?: { openComposer?: { nodeId: string; kind: string; materialNodeId?: string }; selectedNodeIds?: string[] } | null
  clientMessageId?: string
  /** 恢复被 interrupt 暂停的运行 */
  resume?: { decisions: ResumeDecision[]; parentRunId: string }
  /** 失败重试：从最后一个检查点继续 */
  retryOf?: string
}

async function nextSeq(threadId: string) {
  const last = await prisma.assistantMessage.findFirst({ where: { threadId }, orderBy: { seq: 'desc' }, select: { seq: true } })
  return (last?.seq ?? 0) + 1
}

function mentionText(mentions: AssistantMention[] = []) {
  if (!mentions.length) return ''
  return '\n\n[用户引用的画布节点]\n' + mentions.map(m => `- ${m.label}：type=${m.type} nodeId=${m.nodeId}${m.resourceId ? ` resourceId=${m.resourceId}` : ''}${m.kind ? ` kind=${m.kind}` : ''}`).join('\n')
}

export async function startRun(input: StartRunInput) {
  const thread = await prisma.assistantThread.findFirst({ where: { id: input.threadId, userId: input.user.id } })
  if (!thread) throw createError({ statusCode: 404, statusMessage: '会话不存在', data: { errorCode: 'thread_not_found' } })

  // 同一 clientMessageId 重复提交返回同一个运行
  if (input.clientMessageId) {
    const existing = await prisma.assistantRun.findUnique({ where: { threadId_clientMessageId: { threadId: thread.id, clientMessageId: input.clientMessageId } } })
    if (existing) return { runId: existing.id, threadId: thread.id, status: existing.status }
  }

  const runId = randomUUID()
  const locked = await useRedis().set(rk.recreateThreadLock(thread.id), runId, 'EX', RUN_LOCK_SECONDS, 'NX')
  if (!locked) throw createError({ statusCode: 409, statusMessage: '助手正在回复，请等待或先停止', data: { errorCode: 'run_in_progress' } })

  try {
    const graph = await getRecreateGraph()
    const config = { configurable: { thread_id: thread.id } }

    // 有未处理的卡片时用户直接发了新消息：卡片作废，并给挂起的工具调用补上结果，保证对话历史完整
    if (input.content !== undefined) {
      const pending = await prisma.assistantInteraction.findMany({ where: { threadId: thread.id, status: 'pending' } })
      if (pending.length) {
        await prisma.assistantInteraction.updateMany({ where: { id: { in: pending.map(p => p.id) } }, data: { status: 'superseded' } })
        const state = await graph.getState(config)
        const last = (state.values as { messages?: AIMessage[] }).messages?.at(-1)
        if (last?.tool_calls?.length) {
          await graph.updateState(config, {
            messages: last.tool_calls.map(c => new ToolMessage({ tool_call_id: c.id!, name: c.name, content: JSON.stringify({ skipped: true, note: '用户没有处理这张卡片，直接开始了新的对话' }) }))
          }, 'tools')
        }
      }
    }

    const rootRunId = input.resume ? (await prisma.assistantRun.findUnique({ where: { id: input.resume.parentRunId } }))?.rootRunId ?? input.resume.parentRunId : runId
    await prisma.assistantRun.create({
      data: { id: runId, threadId: thread.id, userId: input.user.id, clientMessageId: input.clientMessageId, status: 'queued', parentRunId: input.resume?.parentRunId ?? input.retryOf ?? null, rootRunId }
    })
    if (input.content !== undefined) {
      const skill = input.skillSlug ? await prisma.assistantSkill.findUnique({ where: { slug: input.skillSlug } }) : null
      await prisma.assistantMessage.create({
        data: {
          threadId: thread.id, seq: await nextSeq(thread.id), role: 'user', content: input.content, runId,
          mentions: (input.mentions ?? []) as never, skill: skill ? ({ slug: skill.slug, version: skill.version, name: skill.name } as never) : undefined
        }
      })
      await prisma.assistantThread.update({ where: { id: thread.id }, data: { lastMessageAt: new Date(), title: thread.title ?? input.content.slice(0, 60) } })
    }
  } catch (e) {
    await useRedis().del(rk.recreateThreadLock(thread.id))
    throw e
  }

  // 后台执行，不阻塞请求
  void executeRun(runId, input).catch(e => console.error('[recreate] run crashed', runId, e))
  return { runId, threadId: thread.id, status: 'queued' }
}

async function executeRun(runId: string, input: StartRunInput) {
  const threadId = input.threadId
  const log = new RunEventLog(runId)
  const controller = new AbortController()
  activeRuns.set(runId, controller)
  const cancelPoll = setInterval(async () => {
    if (await useRedis().exists(rk.recreateRunCancel(runId))) controller.abort(new Error('cancelled'))
  }, 1000)

  const blocks: Array<Record<string, unknown>> = []
  const assistantMessageId = randomUUID()
  let textOpen = false
  let finalStatus: 'completed' | 'failed' | 'cancelled' | 'awaiting_input' | 'awaiting_confirm' = 'completed'
  let runError: { code?: string; message?: string } | null = null
  const thinkState = { inThink: false }

  const emit = async (e: AssistantEvent) => {
    await log.push(e)
  }
  const appendText = (type: 'text' | 'thinking', delta: string) => {
    const last = blocks.at(-1)
    if (last?.type === type) last.text = String(last.text) + delta
    else blocks.push({ type, text: delta })
  }

  await prisma.assistantMessage.create({
    data: { id: assistantMessageId, threadId, seq: await nextSeq(threadId), role: 'assistant', content: '', status: 'streaming', runId }
  })
  await prisma.assistantRun.update({ where: { id: runId }, data: { status: 'running' } })
  await emit({ type: 'RUN_STARTED', threadId, runId })

  try {
    const thread = await prisma.assistantThread.findUniqueOrThrow({ where: { id: threadId }, include: { project: { include: { drama: true } } } })
    const skill = input.skillSlug ? await prisma.assistantSkill.findUnique({ where: { slug: input.skillSlug } }) : null
    const ctx: RecreateRunContext = {
      user: input.user,
      projectId: thread.projectId,
      threadId,
      runId,
      emit,
      addBlock: b => blocks.push(b),
      systemPrompt: buildRecreateSystemPrompt({
        projectName: thread.project.name,
        drama: thread.project.drama,
        canvas: thread.project.canvas as unknown as Canvas,
        canvasVersion: thread.project.canvasVersion,
        skillInstruction: skill?.instruction,
        uiContext: input.uiContext
      })
    }
    const graph = await getRecreateGraph()
    const config = { configurable: { thread_id: threadId, recreate: ctx }, signal: controller.signal, recursionLimit: 60 }
    // 三种入口：恢复 interrupt / 失败重试（null = 从最后的检查点继续）/ 新消息
    type GraphInput = Parameters<typeof graph.streamEvents>[0]
    const graphInput: GraphInput = input.resume
      ? (new Command({ resume: input.resume.decisions }) as unknown as GraphInput)
      : input.retryOf
        ? null
        : { messages: [new HumanMessage((input.content ?? '') + mentionText(input.mentions))], steps: 0, repeatHits: 0 }

    const stream = graph.streamEvents(graphInput, { ...config, version: 'v2' })
    for await (const ev of stream) {
      const node = (ev.metadata as Record<string, unknown> | undefined)?.langgraph_node
      if (node !== 'agent') continue
      if (ev.event === 'on_chat_model_stream') {
        const chunk = ev.data?.chunk as { content?: unknown; additional_kwargs?: Record<string, unknown> } | undefined
        const reasoning = chunk?.additional_kwargs?.reasoning_content
        if (typeof reasoning === 'string' && reasoning) {
          appendText('thinking', reasoning)
          await emit({ type: 'THINKING_CONTENT', messageId: assistantMessageId, delta: reasoning })
        }
        const text = typeof chunk?.content === 'string' ? chunk.content : ''
        for (const part of splitThink(text, thinkState)) {
          if (!part.text) continue
          if (part.think) {
            appendText('thinking', part.text)
            await emit({ type: 'THINKING_CONTENT', messageId: assistantMessageId, delta: part.text })
            continue
          }
          if (!textOpen) {
            textOpen = true
            await emit({ type: 'TEXT_MESSAGE_START', messageId: assistantMessageId, role: 'assistant' })
          }
          appendText('text', part.text)
          await emit({ type: 'TEXT_MESSAGE_CONTENT', messageId: assistantMessageId, delta: part.text })
        }
      } else if (ev.event === 'on_chat_model_end' && textOpen) {
        textOpen = false
        await emit({ type: 'TEXT_MESSAGE_END', messageId: assistantMessageId })
      }
    }

    // 运行停在 interrupt 上：生成问题卡 / 确认卡
    const state = await graph.getState({ configurable: { thread_id: threadId } })
    const interrupts = state.tasks.flatMap(t => t.interrupts ?? [])
    if (interrupts.length) {
      const payload = interrupts[0]!.value as InterruptPayload
      const interaction = await prisma.assistantInteraction.create({
        data: { runId, threadId, type: payload.kind, title: payload.title, items: payload.items as never }
      })
      finalStatus = payload.kind === 'ask_user' ? 'awaiting_input' : 'awaiting_confirm'
      const view = interactionView(interaction)
      blocks.push({ type: 'interaction', interactionId: interaction.id, interaction: view, status: 'pending' })
      await emit({ type: 'CUSTOM', name: 'interaction', value: view })
    } else if (!blocks.some(b => b.type === 'text' && String(b.text).trim())) {
      // 模型这一轮既没有文字也没有工具调用（例如输出过长被截断、参数解析失败）：明确告诉用户，而不是静默结束
      blocks.push({ type: 'notice', code: 'empty_reply', message: '助手这次没有生成有效回复，请重试，或把需求拆小一点再说' })
      await emit({ type: 'CUSTOM', name: 'notice', value: blocks.at(-1) })
    } else if ((state.values as { steps?: number }).steps! >= MAX_AGENT_STEPS) {
      blocks.push({ type: 'notice', code: 'step_limit', message: `已达到单次 ${MAX_AGENT_STEPS} 步的上限，可以发「继续」让我接着做` })
      await emit({ type: 'CUSTOM', name: 'notice', value: blocks.at(-1) })
    }
  } catch (e) {
    if (controller.signal.aborted) {
      finalStatus = 'cancelled'
    } else {
      finalStatus = 'failed'
      const msg = e instanceof Error ? e.message : String(e)
      runError = { code: /ECONNREFUSED|fetch failed/i.test(msg) ? 'llm_unavailable' : 'run_failed', message: /ECONNREFUSED|fetch failed/i.test(msg) ? '本地模型服务暂不可用，请检查 Ollama 后重试' : msg.slice(0, 300) }
      blocks.push({ type: 'error', ...runError })
      await emit({ type: 'RUN_ERROR', ...runError }).catch(() => {})
      console.error('[recreate] run failed', runId, e)
    }
  } finally {
    clearInterval(cancelPoll)
    activeRuns.delete(runId)
    if (textOpen) await emit({ type: 'TEXT_MESSAGE_END', messageId: assistantMessageId }).catch(() => {})
    // 顺序很重要：先落库、更新运行状态、释放会话锁，最后才发 RUN_FINISHED。
    // 前端收到 RUN_FINISHED 就会允许发下一条消息，锁没释放会被判 409「正在回复」。
    try {
      const content = blocks.filter(b => b.type === 'text').map(b => String(b.text)).join('\n')
      await prisma.assistantMessage.update({
        where: { id: assistantMessageId },
        data: { content, blocks: blocks as never, status: finalStatus === 'failed' ? 'error' : finalStatus === 'cancelled' ? 'cancelled' : 'complete' }
      })
      // RUN_FINISHED 还没写入，lastSeq 先记为它将占用的序号，保证断线续传的游标一致
      await prisma.assistantRun.update({ where: { id: runId }, data: { status: finalStatus, lastSeq: log.lastSeq + 1, error: runError ?? undefined, finishedAt: new Date() } })
      await prisma.assistantThread.update({ where: { id: threadId }, data: { lastMessageAt: new Date() } })
    } catch (e) {
      console.error('[recreate] finalize failed', runId, e)
    } finally {
      // 只释放自己持有的锁
      const redis = useRedis()
      if ((await redis.get(rk.recreateThreadLock(threadId))) === runId) await redis.del(rk.recreateThreadLock(threadId))
      await emit({ type: 'RUN_FINISHED', threadId, runId, status: finalStatus }).catch(() => {})
    }
  }
}

export async function cancelRun(runId: string, userId: number) {
  const run = await prisma.assistantRun.findFirst({ where: { id: runId, userId } })
  if (!run) throw createError({ statusCode: 404, statusMessage: '运行不存在' })
  if (['completed', 'failed', 'cancelled'].includes(run.status)) return run
  await prisma.assistantRun.update({ where: { id: runId }, data: { cancelRequested: true } })
  await useRedis().set(rk.recreateRunCancel(runId), '1', 'EX', 3600)
  activeRuns.get(runId)?.abort(new Error('cancelled'))
  // 停在卡片上的运行没有执行中的任务：直接作废卡片
  if (run.status === 'awaiting_input' || run.status === 'awaiting_confirm') {
    await prisma.assistantInteraction.updateMany({ where: { runId, status: 'pending' }, data: { status: 'cancelled' } })
    await prisma.assistantRun.update({ where: { id: runId }, data: { status: 'cancelled' } })
  }
  return prisma.assistantRun.findUniqueOrThrow({ where: { id: runId } })
}

export function interactionView(i: { id: string; runId: string; type: string; title: string; items: unknown; draft: unknown; currentIndex: number; revision: number; status: string }) {
  return { interactionId: i.id, runId: i.runId, type: i.type, title: i.title, items: i.items, draft: i.draft, currentIndex: i.currentIndex, revision: i.revision, status: i.status }
}

function splitThink(text: string, state: { inThink: boolean }) {
  const parts: Array<{ think: boolean; text: string }> = []
  let rest = text
  while (rest) {
    const tag = state.inThink ? '</think>' : '<think>'
    const idx = rest.indexOf(tag)
    if (idx < 0) { parts.push({ think: state.inThink, text: rest }); break }
    if (idx > 0) parts.push({ think: state.inThink, text: rest.slice(0, idx) })
    state.inThink = !state.inThink
    rest = rest.slice(idx + tag.length)
  }
  return parts
}
