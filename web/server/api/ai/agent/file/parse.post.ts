/**
 * 附件解析：CSV / TXT / MD 转为文本，由前端拼进消息（原 /file/parse 还支持 Excel，此处未引入 xlsx 依赖）。
 * 上限 1MB、2 万字。
 */
const MAX_BYTES = 1024 * 1024
const MAX_CHARS = 20000

export default defineEventHandler(async event => {
  await requireUser(event, 'putin:ai:chat')
  await rateLimit(event, 'copilot-file', 20, 60)
  const parts = await readMultipartFormData(event)
  const file = parts?.find(p => p.name === 'file' && p.filename)
  if (!file) throw createError({ statusCode: 400, statusMessage: '请上传文件' })
  if (file.data.length > MAX_BYTES) throw createError({ statusCode: 413, statusMessage: '文件不能超过 1MB' })
  const name = file.filename!
  if (!/\.(csv|txt|md)$/i.test(name)) throw createError({ statusCode: 415, statusMessage: '只支持 csv / txt / md 文件' })
  let text = new TextDecoder('utf-8').decode(file.data).replace(/^\uFEFF/, '')
  const truncated = text.length > MAX_CHARS
  if (truncated) text = text.slice(0, MAX_CHARS)
  return { fileName: name, text, truncated }
})
