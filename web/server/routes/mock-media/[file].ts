/**
 * mock 生成服务的成品：按 ID 生成一张固定配色的 SVG 占位图（视频结果加播放标记）。
 * 也用于种子数据里的个人资产与人物图片，保证离线环境图片可显示。
 */
const PALETTES = [
  ['#ff7a45', '#ffd666'], ['#36cfc9', '#597ef7'], ['#9254de', '#f759ab'], ['#73d13d', '#13c2c2'],
  ['#ff4d4f', '#ffa940'], ['#2f54eb', '#85a5ff'], ['#eb2f96', '#ffadd2'], ['#fa8c16', '#fadb14']
]

const escapeXml = (s: string) => s.replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!)

export default defineEventHandler(async event => {
  const file = getRouterParam(event, 'file') ?? ''
  const id = file.replace(/\.svg$/, '').slice(0, 64)
  const q = getQuery(event)
  const kind = q.kind === 'video' ? 'video' : 'image'
  const label = typeof q.label === 'string' ? q.label.slice(0, 20) : ''
  let h = 0
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  const [c1, c2] = PALETTES[h % PALETTES.length]!

  let text = label
  if (!text) {
    const result = /^[0-9a-f-]{36}$/.test(id) ? await prisma.generateResult.findUnique({ where: { id }, include: { task: { select: { prompt: true } } } }) : null
    text = result?.task.prompt.slice(0, 18) ?? id.slice(0, 8)
  }
  const play = kind === 'video'
    ? `<circle cx="270" cy="480" r="60" fill="rgba(0,0,0,.35)"/><polygon points="250,450 250,510 300,480" fill="#fff"/>`
    : ''
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="540" height="960" viewBox="0 0 540 960">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs>
<rect width="540" height="960" fill="url(#g)"/>
<circle cx="${120 + (h % 300)}" cy="${200 + (h % 400)}" r="${80 + (h % 60)}" fill="rgba(255,255,255,.18)"/>
${play}
<text x="270" y="840" font-size="34" text-anchor="middle" fill="#fff" font-family="sans-serif">${escapeXml(text)}</text>
<text x="270" y="890" font-size="22" text-anchor="middle" fill="rgba(255,255,255,.8)" font-family="sans-serif">${kind === 'video' ? 'AI 视频（模拟）' : 'AI 图片（模拟）'}</text>
</svg>`
  setHeader(event, 'Content-Type', 'image/svg+xml')
  setHeader(event, 'Cache-Control', 'public, max-age=86400')
  return svg
})
