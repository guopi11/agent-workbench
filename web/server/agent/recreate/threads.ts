/** 创作助手会话：当前会话、快照、归属校验 */
import type { SessionUser } from '../../utils/auth'
import { interactionView } from './runner'

export async function requireOwnedProject(projectId: number, user: SessionUser) {
  const project = await prisma.recreateProject.findFirst({ where: { id: projectId, userId: user.id, status: 'active' } })
  if (!project) throw createError({ statusCode: 403, statusMessage: '只能在本人创建的项目里使用创作助手', data: { errorCode: 'project_forbidden' } })
  return project
}

export async function requireOwnedThread(threadId: string, user: SessionUser) {
  const thread = await prisma.assistantThread.findFirst({ where: { id: threadId, userId: user.id } })
  if (!thread) throw createError({ statusCode: 404, statusMessage: '会话不存在', data: { errorCode: 'thread_not_found' } })
  return thread
}

/** 取当前会话，没有就新建 */
export async function getOrCreateCurrentThread(projectId: number, user: SessionUser) {
  const existing = await prisma.assistantThread.findFirst({ where: { projectId, userId: user.id, status: 'active' }, orderBy: { createdAt: 'desc' } })
  return existing ?? prisma.assistantThread.create({ data: { projectId, userId: user.id } })
}

const PAGE = 30

export async function threadSnapshot(threadId: string) {
  const thread = await prisma.assistantThread.findUniqueOrThrow({ where: { id: threadId } })
  const rows = await prisma.assistantMessage.findMany({ where: { threadId }, orderBy: { seq: 'desc' }, take: PAGE + 1 })
  const hasMore = rows.length > PAGE
  const messages = rows.slice(0, PAGE).reverse().map(messageView)
  const activeRun = await prisma.assistantRun.findFirst({ where: { threadId, status: { in: ['queued', 'running'] } }, orderBy: { createdAt: 'desc' } })
  const pending = await prisma.assistantInteraction.findFirst({ where: { threadId, status: 'pending' }, orderBy: { createdAt: 'desc' }, include: { run: { select: { lastSeq: true } } } })
  return {
    thread: { threadId: thread.id, projectId: String(thread.projectId), title: thread.title, status: thread.status, taskPlan: thread.taskPlan },
    messages,
    hasMore,
    activeRun: activeRun ? { runId: activeRun.id, status: activeRun.status, lastSeq: activeRun.lastSeq } : null,
    pendingInteraction: pending ? { ...interactionView(pending), lastSeq: pending.run.lastSeq } : null
  }
}

export function messageView(m: { id: string; seq: number; role: string; content: string; blocks: unknown; mentions: unknown; skill: unknown; status: string; runId: string | null; createdAt: Date }) {
  return { messageId: m.id, seq: m.seq, role: m.role, content: m.content, blocks: m.blocks, mentions: m.mentions, skill: m.skill, status: m.status, runId: m.runId, createdAt: m.createdAt.toISOString() }
}
