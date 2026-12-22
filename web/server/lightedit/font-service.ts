/**
 * 字体模板（个人模板库）与字体收藏。
 * createById = 1（admin）的模板视为系统模板：所有人可见、不可删。fontStyleJson 由前端定义，后端不解析（查重按字符串比较）。
 */
import { z } from 'zod'
import type { SessionUser } from '../utils/auth'
import {
  FONT_FILE_RE, FONT_TEMPLATE_MESSAGES,
  type FontFavoriteItem, type FontTemplateItem, type PageResp
} from '../../shared/lightedit'
import { fail } from './http'

const SYSTEM_USER_ID = 1
const STYLE_MAX = 200_000

export const fontPageSchema = z.object({
  pageNum: z.number().int().min(1).max(100000).optional().default(1),
  pageSize: z.number().int().min(1).max(100).optional().default(20),
  templateName: z.string().trim().max(100).optional()
})

export const fontSaveSchema = z.object({
  id: z.number().int().positive().optional(),
  templateName: z.string().trim().min(1, FONT_TEMPLATE_MESSAGES.nameRequired).max(100, '模板名称不能超过 100 个字符'),
  fontStyleJson: z.string().min(2, '样式不能为空').max(STYLE_MAX, '样式数据过大')
})

export const fontFavoriteSchema = z.object({ fontFile: z.string().regex(FONT_FILE_RE, '字体标识不合法') })

type TemplateRow = { id: number; templateName: string; fontStyleJson: string; createdAt: Date; createById: number }

function itemOf(t: TemplateRow, user: SessionUser): FontTemplateItem {
  const isSystem = t.createById === SYSTEM_USER_ID
  return {
    id: t.id, templateName: t.templateName, fontStyleJson: t.fontStyleJson, createTime: t.createdAt.toISOString(),
    isSystem, canDelete: !isSystem && t.createById === user.id
  }
}

export async function pageFontTemplates(user: SessionUser, q: z.infer<typeof fontPageSchema>): Promise<PageResp<FontTemplateItem>> {
  const where = {
    deletedAt: null,
    createById: { in: [user.id, SYSTEM_USER_ID] },
    ...(q.templateName ? { templateName: { contains: q.templateName, mode: 'insensitive' as const } } : {})
  }
  const [total, rows] = await Promise.all([
    prisma.fontTemplate.count({ where }),
    // 系统模板（createById = 1，最小的用户 id）排在前面，其余按创建时间倒序
    prisma.fontTemplate.findMany({ where, orderBy: [{ createById: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }], skip: (q.pageNum - 1) * q.pageSize, take: q.pageSize })
  ])
  return { rows: rows.map(r => itemOf(r, user)), total }
}

export async function getFontTemplate(user: SessionUser, id: number): Promise<FontTemplateItem> {
  const t = await prisma.fontTemplate.findFirst({ where: { id, deletedAt: null } })
  if (!t) return fail(404, '模板不存在')
  if (t.createById !== user.id && t.createById !== SYSTEM_USER_ID) return fail(403, FONT_TEMPLATE_MESSAGES.forbiddenView)
  return itemOf(t, user)
}

export async function saveFontTemplate(user: SessionUser, body: z.infer<typeof fontSaveSchema>): Promise<{ id: number }> {
  try { JSON.parse(body.fontStyleJson) } catch { return fail(400, '样式数据不是合法的 JSON') }
  const mine = await prisma.fontTemplate.findMany({ where: { createById: user.id, deletedAt: null, ...(body.id ? { id: { not: body.id } } : {}) }, select: { templateName: true, fontStyleJson: true } })
  if (mine.some(t => t.templateName === body.templateName)) return fail(400, FONT_TEMPLATE_MESSAGES.sameName)
  if (mine.some(t => t.fontStyleJson === body.fontStyleJson)) return fail(400, FONT_TEMPLATE_MESSAGES.sameStyle)

  if (body.id) {
    const t = await prisma.fontTemplate.findFirst({ where: { id: body.id, deletedAt: null } })
    if (!t) return fail(404, '模板不存在')
    if (t.createById !== user.id) return fail(403, t.createById === SYSTEM_USER_ID ? FONT_TEMPLATE_MESSAGES.systemReadonly : FONT_TEMPLATE_MESSAGES.forbiddenView)
    await prisma.fontTemplate.update({ where: { id: t.id }, data: { templateName: body.templateName, fontStyleJson: body.fontStyleJson } })
    return { id: t.id }
  }
  const created = await prisma.fontTemplate.create({ data: { templateName: body.templateName, fontStyleJson: body.fontStyleJson, createBy: user.nickname, createById: user.id } })
  return { id: created.id }
}

export async function deleteFontTemplate(user: SessionUser, id: number) {
  const t = await prisma.fontTemplate.findFirst({ where: { id, deletedAt: null } })
  if (!t) return fail(404, '模板不存在')
  if (t.createById === SYSTEM_USER_ID) return fail(403, FONT_TEMPLATE_MESSAGES.systemReadonly)
  if (t.createById !== user.id) return fail(403, FONT_TEMPLATE_MESSAGES.forbiddenView)
  await prisma.fontTemplate.update({ where: { id }, data: { deletedAt: new Date() } })
  return { ok: true }
}

export async function favoriteFont(user: SessionUser, fontFile: string, on: boolean) {
  if (on) {
    await prisma.fontFavorite.upsert({ where: { userId_fontFile: { userId: user.id, fontFile } }, create: { userId: user.id, fontFile }, update: {} })
  } else {
    await prisma.fontFavorite.deleteMany({ where: { userId: user.id, fontFile } })
  }
  return { ok: true }
}

export async function listFontFavorites(user: SessionUser): Promise<FontFavoriteItem[]> {
  const rows = await prisma.fontFavorite.findMany({ where: { userId: user.id }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })
  return rows.map(r => ({ fontFile: r.fontFile, createTime: r.createdAt.toISOString() }))
}
