import type { LanguageItem } from '../../shared/lightedit'

/** 语言字典（GET /api/languages）：确认入库、字幕识别的下拉；只登录即可 */
export default defineEventHandler(async (event): Promise<LanguageItem[]> => {
  await requireUser(event)
  const rows = await prisma.language.findMany({ where: { enabled: true }, orderBy: [{ sort: 'asc' }, { code: 'asc' }] })
  return rows.map(r => ({ languageCode: r.code, languageName: r.name, nameEn: r.nameEn }))
})
