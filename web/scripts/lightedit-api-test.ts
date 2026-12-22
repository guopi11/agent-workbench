/**
 * 轻加工后端接口测试（S1）：npx tsx scripts/lightedit-api-test.ts
 * 前置：服务已启动（默认 http://localhost:3101，库 agent_s1，已 seed）；登录接口限流 10 次/分钟，先 node ../verify/clear-rate.mjs。
 * 覆盖：字典、权限、来源素材、导出（校验 / 幂等 / 渲染 / 详情）、确认入库（校验 / 入库 / 重复 / 取消 / 退回）、批量下载、
 *       BGM（上传 / 去重 / 替换 / 重命名 / 收藏 / 删除）、字体模板与收藏、字幕识别（含缓存）、人声分离。
 * 渲染测试会真的跑 FFmpeg，整套约 1~2 分钟。
 */
import { randomUUID } from 'node:crypto'
import { deflateSync } from 'node:zlib'

const BASE = process.env.BASE_URL ?? 'http://localhost:3101'
let failed = 0
let passed = 0

function ok(name: string, cond: unknown, detail?: unknown) {
  if (cond) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}`, detail === undefined ? '' : JSON.stringify(detail)?.slice(0, 600)) }
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

interface Res { status: number; body: any; text: string; headers: Headers }
type Api = (path: string, init?: { method?: string; json?: unknown }) => Promise<Res>

async function login(username: string): Promise<string> {
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: 'Agent@123' }) })
  if (r.status !== 200) throw new Error(`登录 ${username} 失败：HTTP ${r.status}${r.status === 429 ? '（登录限流，请 1 分钟后重试或先运行 verify/clear-rate.mjs）' : ''}`)
  return r.headers.get('set-cookie')?.split(';')[0] ?? ''
}

function api(cookie: string): Api {
  return async (path, init = {}) => {
    const r = await fetch(`${BASE}${path}`, {
      method: init.method ?? (init.json !== undefined ? 'POST' : 'GET'),
      headers: { Cookie: cookie, ...(init.json !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: init.json !== undefined ? JSON.stringify(init.json) : undefined
    })
    const text = await r.text()
    let body: any = text
    try { body = JSON.parse(text) } catch { /* 非 JSON */ }
    return { status: r.status, body, text, headers: r.headers }
  }
}

async function upload(cookie: string, path: string, fileName: string, bytes: Uint8Array, mime: string, fields: Record<string, string> = {}): Promise<Res> {
  const fd = new FormData()
  for (const [k, v] of Object.entries(fields)) fd.append(k, v)
  fd.append('file', new Blob([bytes as BlobPart], { type: mime }), fileName)
  const r = await fetch(`${BASE}${path}`, { method: 'POST', headers: { Cookie: cookie }, body: fd })
  const text = await r.text()
  let body: any = text
  try { body = JSON.parse(text) } catch { /* 非 JSON */ }
  return { status: r.status, body, text, headers: r.headers }
}

/** 错误响应：状态码和 statusMessage 是否符合 */
function isErr(r: Res, status: number, msg?: string) {
  const m = r.body?.statusMessage ?? r.body?.message ?? ''
  return r.status === status && (!msg || String(m).includes(msg))
}

async function until<T>(fn: () => Promise<T | null | false | undefined>, timeoutMs: number, stepMs = 1500): Promise<T | null> {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    const v = await fn()
    if (v) return v
    await sleep(stepMs)
  }
  return null
}

// ------------------------------------------------------------------ 测试素材：WAV、PNG

function makeWav(seconds: number, freq: number, rate = 8000): Uint8Array {
  const n = Math.round(seconds * rate)
  const buf = Buffer.alloc(44 + n * 2)
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8); buf.write('fmt ', 12)
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28)
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * freq * i) / rate) * 9000), 44 + i * 2)
  return buf
}

function crc32(b: Buffer): number {
  let c: number
  let crc = 0xffffffff
  for (let n = 0; n < b.length; n++) {
    c = (crc ^ b[n]!) & 0xff
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    crc = (crc >>> 8) ^ c
  }
  return (crc ^ 0xffffffff) >>> 0
}

function makePng(w: number, h: number, rgba: [number, number, number, number]): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type), data])
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td))
    return Buffer.concat([len, td, crc])
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6
  const row = Buffer.alloc(1 + w * 4)
  for (let x = 0; x < w; x++) row.set(rgba, 1 + x * 4)
  const raw = Buffer.concat(Array.from({ length: h }, () => row))
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

// ------------------------------------------------------------------ 主流程

async function main() {
  console.log(`轻加工后端接口测试 ${BASE}`)
  const designerCookie = await login('designer')
  const up2cookie = await login('designer2')
  const designer = api(designerCookie)
  const designer2 = api(up2cookie)
  const ops = api(await login('ops'))
  const admin = api(await login('admin'))

  console.log('\n[字典与权限]')
  const langs = await designer('/api/languages')
  ok('语言字典 12 种', langs.status === 200 && langs.body.length === 12 && langs.body[0].languageCode, langs.body)
  const lines = await designer('/api/product-lines')
  ok('产品线字典 11 个，DramaRush 不可选', lines.status === 200 && lines.body.length === 11 && lines.body.find((l: any) => l.code === 'dramarush')?.confirmSelectable === false, lines.body)
  ok('未登录访问字典被拒绝', (await fetch(`${BASE}/api/languages`)).status === 401)
  ok('无轻加工权限（ops）访问导出分页 → 403', isErr(await ops('/api/recreate/export/page', { json: {} }), 403))
  ok('无轻加工权限（ops）访问 BGM → 403', isErr(await ops('/api/bgm/list', { json: {} }), 403))
  ok('无轻加工权限（ops）访问字幕 → 403', isErr(await ops('/api/subtitle/task/get?taskNo=SR2026122200000000aabbccdd'), 403))

  console.log('\n[来源素材]')
  const projects = await designer('/api/recreate/projects')
  const project = projects.body.find((p: any) => p.name.includes('替身新娘'))
  ok('找到示例项目「替身新娘-前贴二创」', !!project, projects.body)
  const pid: number = project.id
  const eps = await designer(`/api/recreate/light-edit/source-episodes?projectId=${pid}`)
  ok('正片 6 集，卡点集 4', eps.status === 200 && eps.body.episodes.length === 6 && eps.body.hookEpisode === 4 && eps.body.shortPlayCode === '860282', eps.body)
  ok('正片带地址与时长', eps.body.episodes.every((e: any) => e.videoUrl.startsWith('/media/') && e.duration > 30), eps.body.episodes)
  const byCode = await designer2('/api/recreate/light-edit/source-episodes?shortPlayCode=861010')
  ok('按剧编码查正片（861010 卡点集 3）', byCode.status === 200 && byCode.body.episodes.length === 6 && byCode.body.hookEpisode === 3, byCode.body)
  ok('他人的项目 ID → 404', isErr(await designer2(`/api/recreate/light-edit/source-episodes?projectId=${pid}`), 404))
  ok('缺少 projectId 与 shortPlayCode → 400', isErr(await designer('/api/recreate/light-edit/source-episodes'), 400))
  const placed = await designer(`/api/recreate/light-edit/placed-materials?projectId=${pid}`)
  const pitems: any[] = placed.body.items ?? []
  ok('已投放素材有数据且都有视频', placed.status === 200 && pitems.length > 0 && pitems.every(i => i.videoUrl), placed.body)
  ok('已投放素材按消耗降序，第一名 rank=1', pitems.length > 0 && pitems.every((x, i) => i === 0 || pitems[i - 1].spend >= x.spend) && pitems[0].rank === 1, pitems.slice(0, 3))
  const pv = await designer(`/api/recreate/light-edit/project-videos?projectId=${pid}`)
  // 种子画布里有 2 个已完成视频；开发库跑过冒烟测试时画布上可能多出生成的视频，所以只要求种子的 2 个排在最前面
  ok('画布里已完成的视频：种子 2 个排在最前，带文案、时长，地址不重复', pv.status === 200 && pv.body.items.length >= 2 && pv.body.items[0].nodeId === 'seed-video-0' && pv.body.items[1].nodeId === 'seed-video-1'
    && pv.body.items[0].videoUrl.startsWith('/media/') && pv.body.items[0].duration > 0 && !!pv.body.items[0].copyText && new Set(pv.body.items.map((i: any) => i.videoUrl)).size === pv.body.items.length, pv.body.items?.slice(0, 2))

  console.log('\n[BGM 前置：全局列表]')
  const gl = await designer('/api/bgm/global/list', { json: { pageNum: 1, pageSize: 50 } })
  ok('全局 BGM 至少 10 首（系统 8 + 个人 2）', gl.status === 200 && gl.body.total >= 10, gl.body.total)
  const systemBgm = gl.body.rows.find((b: any) => b.isSystem)
  ok('系统 BGM 标记 isSystem 且有地址和时长', !!systemBgm && systemBgm.url.startsWith('/media/') && systemBgm.duration > 20, systemBgm)

  console.log('\n[导出：校验]')
  const png = await upload(designerCookie, '/api/media/upload', 'sticker.png', makePng(64, 64, [255, 0, 0, 255]), 'image/png')
  ok('上传测试贴图', png.status === 200 && png.body.kind === 'image', png.body)
  const ep1 = eps.body.episodes[0]
  const ep2 = eps.body.episodes[1]
  const editorState = { version: 1, savedAt: Date.now(), recreateProjectId: pid, outputResolution: 720, videoSegments: [], textClips: [], imageClips: [], mosaicClips: [], bgmClips: [], vocalsClips: [], transitionClips: [] }
  const baseReq = () => ({
    recreateProjectId: pid,
    clientRequestId: randomUUID(),
    resolution: { width: 720, height: 1280 },
    segmentRanges: [
      { episodeNum: 1, startTime: 2, endTime: 8, videoUrl: ep1.videoUrl, volume: 1, transitionType: 'hexagon', transitionDuration: 0.5 },
      { episodeNum: 2, startTime: 0, endTime: 6, videoUrl: ep2.videoUrl, sourceType: 'episode', fadeOutDuration: 1 }
    ],
    pictures: [{ url: png.body.url, xPos: '50%', yPos: '50%', width: '30%', startTime: 1, endTime: 5, source: 'image', zIndex: 1 }],
    bgmList: [{ audioUrl: systemBgm.url, startTime: 0, duration: 10, volume: 0.5, track: 'bgm' }],
    mosaics: [{ x: 10, y: 5, width: 30, height: 10, startTime: 1, endTime: 4 }],
    editorState
  })
  const create = (cookie: Api, body: unknown) => cookie('/api/recreate/export/create', { json: body })
  ok('片段为空 → 400', isErr(await create(designer, { ...baseReq(), segmentRanges: [] }), 400, '导出片段不能为空'))
  ok('起止时间不合法 → 400', isErr(await create(designer, { ...baseReq(), segmentRanges: [{ episodeNum: 1, startTime: 8, endTime: 2, videoUrl: ep1.videoUrl }] }), 400, '第1个片段起止时间不合法'))
  ok('超出视频时长 → 400', isErr(await create(designer, { ...baseReq(), segmentRanges: [{ episodeNum: 1, startTime: 0, endTime: 9999, videoUrl: ep1.videoUrl }] }), 400, '第1个片段时间超出视频时长'))
  ok('来源类型不支持 → 400', isErr(await create(designer, { ...baseReq(), segmentRanges: [{ episodeNum: 1, startTime: 0, endTime: 3, videoUrl: ep1.videoUrl, sourceType: 'bogus' }] }), 400, '第1个片段来源不支持'))
  ok('project 来源缺地址 → 400', isErr(await create(designer, { ...baseReq(), segmentRanges: [{ episodeNum: 0, startTime: 0, endTime: 3, sourceType: 'project' }] }), 400, '第1个片段缺少有效的视频地址'))
  ok('内网地址被拒绝（SSRF 防护）→ 400', isErr(await create(designer, { ...baseReq(), segmentRanges: [{ episodeNum: 0, startTime: 0, endTime: 3, sourceType: 'placed', videoUrl: 'http://192.168.1.1/a.mp4' }] }), 400, '第1个片段缺少有效的视频地址'))
  ok('图片贴片文件不存在 → 400', isErr(await create(designer, { ...baseReq(), pictures: [{ url: '/media/nope/none.png', xPos: '50%', yPos: '50%', width: '30%', startTime: 1, endTime: 5 }] }), 400, '图片贴片'))
  ok('缺少 clientRequestId → 400', isErr(await create(designer, { ...baseReq(), clientRequestId: '' }), 400))
  ok('他人项目 → 404', isErr(await create(designer2, baseReq()), 404, '项目不存在或不是本人创建'))
  ok('未登录 → 401', (await fetch(`${BASE}/api/recreate/export/create`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status === 401)

  console.log('\n[导出：创建、幂等、渲染]')
  const req1 = baseReq()
  const c1 = await create(designer, req1)
  ok('创建导出任务', c1.status === 200 && c1.body.id > 0 && /^EXP\d{14}[A-Z0-9]{4}$/.test(c1.body.taskNo) && c1.body.status === 0, c1.body)
  const c1b = await create(designer, req1)
  ok('同一 clientRequestId 返回同一任务（幂等）', c1b.status === 200 && c1b.body.id === c1.body.id, c1b.body)
  const t1: number = c1.body.id
  const early = await designer('/api/recreate/export/confirm', { json: { exportTaskId: t1, actionType: 1, materialName: 'x_ztec', productLines: ['shortmax'], materialTag: 'aiqt' } })
  ok('未渲染完成就确认 → 400 仅导出成功状态…', isErr(early, 400, '仅导出成功状态的任务可以确认入库/退回'), early.body)
  let sawProgress = false
  const done1 = await until(async () => {
    const d = await designer(`/api/recreate/export/detail/${t1}`)
    if (d.body.progress > 0 && d.body.exportStatus === 1) sawProgress = true
    if (d.body.exportStatus === 3) throw new Error(`渲染失败：${d.body.errorMessage}`)
    return d.body.exportStatus === 2 ? d.body : null
  }, 240_000, 1500)
  ok('渲染完成（状态 2 待确认）', !!done1, done1)
  if (!done1) throw new Error('渲染没有完成，后续用例无法继续')
  ok('渲染期间能看到进度', sawProgress)
  ok('成片 720×1280，时长约 12 秒', done1.resultMeta?.width === 720 && done1.resultMeta?.height === 1280 && Math.abs(done1.resultMeta.durationMs - 12000) < 400, done1.resultMeta)
  const head = await fetch(`${BASE}${done1.resultVideoUrl}`, { method: 'HEAD' })
  ok('成片可通过 /media 访问（video/mp4）', head.status === 200 && (head.headers.get('content-type') ?? '').includes('video/mp4'), head.status)
  ok('封面已生成', typeof done1.resultCoverUrl === 'string' && (await fetch(`${BASE}${done1.resultCoverUrl}`, { method: 'HEAD' })).status === 200, done1.resultCoverUrl)
  ok('默认素材名符合规则', /^860282_en_FB_designer_\d{4}_srsf-own_ec-\d+-ztec$/.test(done1.defaultMaterialName), done1.defaultMaterialName)
  ok('详情：本人可退回、尚不能取消入库，请求带完整 editorState', done1.canReturn === true && done1.canCancelConfirm === false && done1.request?.editorState?.version === 1 && done1.request.segmentRanges.length === 2, { canReturn: done1.canReturn, hasState: !!done1.request?.editorState })
  ok('详情：片段地址已补全且最后一段无转场', done1.request.segmentRanges[0].transitionType === 'hexagon' && done1.request.segmentRanges[1].transitionType === undefined)
  ok('admin 可查看任务详情', (await admin(`/api/recreate/export/detail/${t1}`)).status === 200)
  ok('不存在的任务 → 404', isErr(await designer('/api/recreate/export/detail/99999999'), 404, '导出任务不存在'))

  console.log('\n[确认入库]')
  const seqBefore = Number(/_ec-(\d+)-ztec$/.exec(done1.defaultMaterialName)![1])
  const confirmBody = (extra: Record<string, unknown> = {}) => ({ exportTaskId: t1, actionType: 1, materialName: done1.defaultMaterialName.replace(/-ztec$/, '-aiqt-ztec'), productLines: ['shortmax'], materialTag: 'aiqt', ...extra })
  const cf = (b: unknown) => designer('/api/recreate/export/confirm', { json: b })
  ok('名称为空 → 400', isErr(await cf(confirmBody({ materialName: '  ' })), 400, '素材名称不能为空'))
  ok('名称不含 ztec → 400', isErr(await cf(confirmBody({ materialName: 'abc_def' })), 400, 'ztec'))
  ok('未选细分标签 → 400', isErr(await cf(confirmBody({ materialTag: '' })), 400, '请选择细分标签'))
  ok('细分标签不支持 → 400', isErr(await cf(confirmBody({ materialTag: 'zzz' })), 400, '细分标签不支持'))
  ok('产品线为空 → 400', isErr(await cf(confirmBody({ productLines: [] })), 400, '产品线不能为空'))
  ok('DramaRush 不可选 → 400', isErr(await cf(confirmBody({ productLines: ['dramarush'] })), 400, '产品线不支持: dramarush'))
  ok('未知语言 → 400', isErr(await cf(confirmBody({ languageCode: 'xx' })), 400, '语言不支持'))
  const okName = confirmBody().materialName as string
  const confirmed = await cf(confirmBody({ productLines: ['dramacove', 'shortmax', 'dramadrop'] }))
  ok('确认入库成功，返回素材 ID', confirmed.status === 200 && confirmed.body.exportStatus === 4 && confirmed.body.materialIds.length === 1 && confirmed.body.materialName === okName, confirmed.body)
  const afterConfirm = await designer(`/api/recreate/export/detail/${t1}`)
  ok('dramacove 映射为 dramadrop 并去重 → [dramadrop, shortmax]', JSON.stringify(afterConfirm.body.productLines) === JSON.stringify(['dramadrop', 'shortmax']), afterConfirm.body.productLines)
  ok('详情：已入库、带素材名与标签、可取消入库', afterConfirm.body.exportStatus === 4 && afterConfirm.body.materialName === okName && afterConfirm.body.materialTag === 'aiqt' && afterConfirm.body.canCancelConfirm === true && afterConfirm.body.canReturn === false, afterConfirm.body)
  ok('重复确认 → 400', isErr(await cf(confirmBody()), 400, '仅导出成功状态'))
  const cancelOther = await designer2(`/api/recreate/export/cancel-confirm/${t1}`, { method: 'POST' })
  ok('他人不能取消入库（403 或不可见 404）', cancelOther.status === 403 || cancelOther.status === 404, cancelOther.body)
  const cancel = await designer(`/api/recreate/export/cancel-confirm/${t1}`, { method: 'POST' })
  ok('本人取消入库 → 回到待确认', cancel.status === 200 && cancel.body.exportStatus === 2, cancel.body)
  const afterCancel = await designer(`/api/recreate/export/detail/${t1}`)
  ok('取消后素材信息清空，默认名序号跳号（保留的名称仍占序号）', afterCancel.body.exportStatus === 2 && afterCancel.body.productLines.length === 0 && Number(/_ec-(\d+)-ztec$/.exec(afterCancel.body.defaultMaterialName)![1]) === seqBefore + 1, afterCancel.body.defaultMaterialName)
  ok('再次取消 → 400', isErr(await designer(`/api/recreate/export/cancel-confirm/${t1}`, { method: 'POST' }), 400, '仅已入库状态'))
  const reconfirm = await cf(confirmBody())
  ok('取消后同名可重新入库（排除本任务）', reconfirm.status === 200, reconfirm.body)
  await designer(`/api/recreate/export/cancel-confirm/${t1}`, { method: 'POST' })

  console.log('\n[第二个任务：重名、退回、批量下载、分页]')
  const req2 = { ...baseReq(), segmentRanges: [{ episodeNum: 3, startTime: 1, endTime: 5, videoUrl: eps.body.episodes[2].videoUrl }], pictures: [], bgmList: [], mosaics: [] }
  const c2 = await create(designer, req2)
  ok('创建第二个导出任务', c2.status === 200, c2.body)
  const t2: number = c2.body.id
  const done2 = await until(async () => {
    const d = await designer(`/api/recreate/export/detail/${t2}`)
    if (d.body.exportStatus === 3) throw new Error(`渲染失败：${d.body.errorMessage}`)
    return d.body.exportStatus === 2 ? d.body : null
  }, 240_000, 1500)
  ok('第二个任务渲染完成', !!done2)
  if (!done2) throw new Error('第二个任务没有完成')
  ok('第二个任务时长约 4 秒（无转场、无音频轨）', Math.abs(done2.resultMeta.durationMs - 4000) < 300, done2.resultMeta)
  const dup = await designer('/api/recreate/export/confirm', { json: { exportTaskId: t2, actionType: 1, materialName: okName, productLines: ['shortmax'], materialTag: 'aiqt' } })
  ok('名称已被保留的任务占用 → 400 素材名称已存在', isErr(dup, 400, '素材名称已存在'), dup.body)
  const retOther = await designer2('/api/recreate/export/confirm', { json: { exportTaskId: t2, actionType: 2 } })
  ok('非项目所有者不能退回（403/404）', retOther.status === 403 || retOther.status === 404, retOther.body)
  const batch = await designer('/api/recreate/export/batch-download-urls', { json: { ids: [t1, t2, 99999999] } })
  ok('批量下载：只含待确认任务（两个都是状态 2）', batch.status === 200 && batch.body.urls.length === 2 && batch.body.urls.every((u: any) => u.url.startsWith('/media/') && u.name.endsWith('.mp4')), batch.body)
  const ret = await designer('/api/recreate/export/confirm', { json: { exportTaskId: t2, actionType: 2 } })
  ok('退回重做：返回完整请求（含 editorState）', ret.status === 200 && ret.body.exportStatus === 5 && ret.body.request?.editorState?.version === 1 && ret.body.request.segmentRanges.length === 1 && ret.body.recreateProjectId === pid, ret.body)
  ok('退回后再退回 → 400', isErr(await designer('/api/recreate/export/confirm', { json: { exportTaskId: t2, actionType: 2 } }), 400))
  const batch2 = await designer('/api/recreate/export/batch-download-urls', { json: { ids: [t1, t2] } })
  ok('批量下载：已退回的不再返回', batch2.body.urls.length === 1 && batch2.body.urls[0].id === t1, batch2.body)
  const page = await designer('/api/recreate/export/page', { json: { pageNum: 1, pageSize: 10 } })
  ok('分页：返回两个任务，按创建时间倒序，带状态文字', page.status === 200 && page.body.total >= 2 && page.body.rows[0].id === t2 && page.body.rows[0].exportStatusText === '已退回', page.body.rows?.slice(0, 2))
  const pageSt = await designer('/api/recreate/export/page', { json: { pageNum: 1, pageSize: 10, exportStatuses: [2] } })
  // 开发库里可能还有之前运行留下的待确认任务，所以不要求「只有任务 1」，只要求都是状态 2、含任务 1、不含已退回的任务 2
  ok('分页：按状态集合过滤（待确认含任务 1，不含已退回的任务 2）', pageSt.body.rows.length >= 1 && pageSt.body.rows.every((r: any) => r.exportStatus === 2 && r.videoUrl) && pageSt.body.rows.some((r: any) => r.id === t1) && !pageSt.body.rows.some((r: any) => r.id === t2), pageSt.body)
  const pageFuture = await designer('/api/recreate/export/page', { json: { pageNum: 1, pageSize: 10, startDate: '2099-01-01' } })
  ok('分页：日期过滤（未来日期没有数据）', pageFuture.status === 200 && pageFuture.body.total === 0, pageFuture.body)
  ok('分页：日期格式错误 → 400', isErr(await designer('/api/recreate/export/page', { json: { startDate: '2026/01/01' } }), 400))
  ok('分页：按短剧名过滤', (await designer('/api/recreate/export/page', { json: { shortPlayName: '替身' } })).body.total >= 2)
  ok('分页：按短剧名过滤（不匹配时为 0）', (await designer('/api/recreate/export/page', { json: { shortPlayName: '不存在的剧名' } })).body.total === 0)

  console.log('\n[BGM]')
  const wavA = makeWav(3, 440)
  const up = await upload(designerCookie, '/api/bgm/upload', 'test-a.wav', wavA, 'audio/wav', { name: '接口测试BGM-A', category: '测试' })
  ok('上传 BGM', up.status === 200 && up.body.name === '接口测试BGM-A' && Math.abs(up.body.duration - 3) < 0.3 && up.body.format === 'wav' && up.body.fileHash.length === 32, up.body)
  const bgmId: number = up.body.id
  const dupUp = await upload(designerCookie, '/api/bgm/upload', 'again.wav', wavA, 'audio/wav', { name: '接口测试BGM-重复' })
  ok('个人重复上传（同 md5）→ 400 检测到重复', isErr(dupUp, 400, '检测到该 BGM 与《接口测试BGM-A》重复'), dupUp.body)
  ok('名称为空 → 400', isErr(await upload(designerCookie, '/api/bgm/upload', 'b.wav', makeWav(2, 300), 'audio/wav', { name: '' }), 400, '请填写 BGM 名称'))
  ok('名称过长 → 400', isErr(await upload(designerCookie, '/api/bgm/upload', 'b.wav', makeWav(2, 301), 'audio/wav', { name: 'x'.repeat(101) }), 400, '不能超过 100'))
  ok('格式不支持 → 400', isErr(await upload(designerCookie, '/api/bgm/upload', 'b.ogg', makeWav(2, 302), 'audio/ogg', { name: 'ogg' }), 400, '仅支持 mp3、wav、aac、m4a'))
  const shared = await upload(up2cookie, '/api/bgm/upload', 'same-file.wav', wavA, 'audio/wav', { name: '别人也传了这个文件' })
  ok('他人上传同一文件 → 复用同一个 BgmFile，各自一条记录', shared.status === 200 && shared.body.bgmFileId === up.body.bgmFileId && shared.body.id !== bgmId, shared.body)
  const personal = await designer('/api/bgm/list', { json: { pageNum: 1, pageSize: 50 } })
  const pRows: any[] = personal.body.rows ?? []
  const favCount = pRows.filter(r => r.favorited).length
  ok('个人列表：本人上传 + 本人收藏（含系统 BGM），收藏置顶', personal.status === 200 && favCount === 2 && pRows.slice(0, favCount).every(r => r.favorited) && pRows.slice(0, favCount).every(r => r.isSystem) && pRows.some(r => r.id === bgmId) && pRows.length === 5, pRows.map((r: any) => [r.name, r.favorited, r.isSystem]))
  ok('个人列表不含他人未收藏的记录', pRows.every(r => r.favorited || r.uploaderUserId === pRows.find(x => x.id === bgmId)?.uploaderUserId))
  const kw = await designer('/api/bgm/list', { json: { pageNum: 1, pageSize: 10, keyword: '接口测试' } })
  ok('关键词过滤', kw.body.total === 1 && kw.body.rows[0].id === bgmId, kw.body)
  const byId = await designer('/api/bgm/list', { json: { pageNum: 1, pageSize: 10, keyword: String(bgmId) } })
  ok('关键词 = BGM ID 也能命中', byId.body.rows.some((r: any) => r.id === bgmId), byId.body)
  const dur = await designer('/api/bgm/list', { json: { pageNum: 1, pageSize: 10, durationRange: '0-15', keyword: '接口测试' } })
  ok('时长区间过滤（0-15 秒含 3 秒的 BGM）', dur.body.total === 1)
  const sorted = await designer('/api/bgm/global/list', { json: { pageNum: 1, pageSize: 50, sortField: 'duration', sortOrder: 'asc' } })
  ok('全局列表按时长升序', sorted.body.rows.every((r: any, i: number, a: any[]) => i === 0 || a[i - 1].duration <= r.duration + 0.001), sorted.body.rows.map((r: any) => r.duration))
  const sysOnly = await designer('/api/bgm/global/list', { json: { pageNum: 1, pageSize: 50, systemOnly: true } })
  ok('只看系统 BGM = 8 首', sysOnly.body.total === 8 && sysOnly.body.rows.every((r: any) => r.isSystem), sysOnly.body.total)
  ok('收藏幂等', (await designer(`/api/bgm/favorite/${bgmId}`, { method: 'POST' })).status === 200 && (await designer(`/api/bgm/favorite/${bgmId}`, { method: 'POST' })).status === 200)
  ok('收藏后详情 favorited=true', (await designer(`/api/bgm/detail/${bgmId}`)).body.favorited === true)
  ok('取消收藏幂等', (await designer(`/api/bgm/favorite/${bgmId}`, { method: 'DELETE' })).status === 200 && (await designer(`/api/bgm/favorite/${bgmId}`, { method: 'DELETE' })).status === 200)
  ok('可收藏他人记录', (await designer2(`/api/bgm/favorite/${bgmId}`, { method: 'POST' })).status === 200)
  ok('他人详情（非系统）→ 403', isErr(await designer2('/api/bgm/detail/' + bgmId), 403, '无权操作'))
  ok('admin 可看任何人的详情', (await admin('/api/bgm/detail/' + bgmId)).status === 200)
  ok('系统 BGM 所有人可看详情', (await designer2('/api/bgm/detail/' + systemBgm.id)).status === 200)
  ok('他人不能重命名 → 403', isErr(await designer2(`/api/bgm/rename/${bgmId}`, { method: 'PUT', json: { newName: '偷改' } }), 403))
  ok('重命名成功', (await designer(`/api/bgm/rename/${bgmId}`, { method: 'PUT', json: { newName: '接口测试BGM-改名', category: '舒缓' } })).status === 200 && (await designer(`/api/bgm/detail/${bgmId}`)).body.name === '接口测试BGM-改名')
  ok('重命名为空 → 400', isErr(await designer(`/api/bgm/rename/${bgmId}`, { method: 'PUT', json: { newName: ' ' } }), 400))
  const rep = await upload(designerCookie, `/api/bgm/replace/${bgmId}`, 'test-b.wav', makeWav(4, 660), 'audio/wav', { version: '1', replaceReason: '换一首' })
  ok('替换文件：时长变 4 秒、同一记录', rep.status === 200 && rep.body.id === bgmId && Math.abs(rep.body.duration - 4) < 0.3, rep.body)
  const repOld = await upload(designerCookie, `/api/bgm/replace/${bgmId}`, 'test-c.wav', makeWav(5, 770), 'audio/wav', { version: '1' })
  ok('用旧版本号再替换 → 409', isErr(repOld, 409), repOld.body)
  ok('他人不能替换 → 403', isErr(await upload(up2cookie, `/api/bgm/replace/${bgmId}`, 'x.wav', makeWav(2, 880), 'audio/wav', { version: '2' }), 403))
  ok('他人不能删除 → 403', isErr(await designer2(`/api/bgm/delete/${bgmId}`, { method: 'DELETE' }), 403))
  ok('删除成功（软删）', (await designer(`/api/bgm/delete/${bgmId}`, { method: 'DELETE' })).status === 200)
  ok('删除后列表和详情都没有', (await designer('/api/bgm/list', { json: { keyword: '接口测试' } })).body.total === 0 && isErr(await designer(`/api/bgm/detail/${bgmId}`), 404))
  await designer2(`/api/bgm/delete/${shared.body.id}`, { method: 'DELETE' })

  console.log('\n[字体模板与收藏]')
  const page0 = await designer('/api/font-template/page', { json: { pageNum: 1, pageSize: 50 } })
  ok('模板：系统 6 个 + 个人 1 个，系统在前且不可删', page0.status === 200 && page0.body.total === 7 && page0.body.rows.slice(0, 6).every((t: any) => t.isSystem && !t.canDelete) && page0.body.rows[6].canDelete === true, page0.body.rows?.map((t: any) => [t.templateName, t.isSystem]))
  const styleA = JSON.stringify({ content: '测试', font: 'SY_Black', fontSize: 30, fontColor: '#ffffff', ts: Date.now() })
  const saved = await designer('/api/font-template/save', { json: { templateName: '接口测试模板', fontStyleJson: styleA } })
  ok('保存模板', saved.status === 200 && saved.body.id > 0, saved.body)
  ok('同名 → 400', isErr(await designer('/api/font-template/save', { json: { templateName: '接口测试模板', fontStyleJson: JSON.stringify({ other: 1 }) } }), 400, '已存在同名模板'))
  ok('同样式 → 400', isErr(await designer('/api/font-template/save', { json: { templateName: '另一个名字', fontStyleJson: styleA } }), 400, '已存在相同样式'))
  ok('样式不是 JSON → 400', isErr(await designer('/api/font-template/save', { json: { templateName: '坏样式', fontStyleJson: '{not json' } }), 400, '合法的 JSON'))
  ok('名称为空 → 400', isErr(await designer('/api/font-template/save', { json: { templateName: '', fontStyleJson: '{}' } }), 400, '请输入模板名称'))
  const upd = await designer('/api/font-template/save', { json: { id: saved.body.id, templateName: '接口测试模板v2', fontStyleJson: styleA } })
  ok('带 id 更新本人模板', upd.status === 200 && upd.body.id === saved.body.id)
  ok('模板详情', (await designer(`/api/font-template/${saved.body.id}`)).body.templateName === '接口测试模板v2')
  ok('他人看不到我的模板 → 403', isErr(await designer2(`/api/font-template/${saved.body.id}`), 403, '无权查看'))
  ok('系统模板可看', (await designer2(`/api/font-template/${page0.body.rows[0].id}`)).status === 200)
  ok('系统模板不可删 → 403', isErr(await designer(`/api/font-template/${page0.body.rows[0].id}`, { method: 'DELETE' }), 403, '系统模板不可删除'))
  ok('他人不能删我的模板 → 403', isErr(await designer2(`/api/font-template/${saved.body.id}`, { method: 'DELETE' }), 403))
  ok('删除成功', (await designer(`/api/font-template/${saved.body.id}`, { method: 'DELETE' })).status === 200 && isErr(await designer(`/api/font-template/${saved.body.id}`), 404))
  const favList0 = await designer('/api/font-favorite/favorite/list')
  ok('字体收藏：种子 2 个（zcoolKuaiLe 最新在前）', favList0.status === 200 && favList0.body.length === 2 && favList0.body.some((f: any) => f.fontFile === 'SY_Black'), favList0.body)
  ok('收藏字体幂等', (await designer('/api/font-favorite/favorite', { json: { fontFile: 'ALi_PuHui' } })).status === 200 && (await designer('/api/font-favorite/favorite', { json: { fontFile: 'ALi_PuHui' } })).status === 200)
  ok('收藏后列表 3 个且新收藏在最前', (await designer('/api/font-favorite/favorite/list')).body[0].fontFile === 'ALi_PuHui' && (await designer('/api/font-favorite/favorite/list')).body.length === 3)
  ok('字体标识不合法 → 400', isErr(await designer('/api/font-favorite/favorite', { json: { fontFile: '../etc' } }), 400))
  const unfav = await designer('/api/font-favorite/favorite', { method: 'DELETE', json: { fontFile: 'ALi_PuHui' } })
  ok('取消收藏（DELETE + body）', unfav.status === 200 && (await designer('/api/font-favorite/favorite/list')).body.length === 2, unfav.body)

  console.log('\n[字幕识别]')
  const subReq = { shortPlayCode: '860282', bizType: 'recreate', bizId: String(pid), items: [{ key: 'a', videoUrl: ep1.videoUrl, startMs: 0, endMs: 12000 }, { key: 'b', videoUrl: ep2.videoUrl, startMs: 5000, endMs: 15000 }] }
  const sub = await designer('/api/subtitle/task/submit', { json: subReq })
  ok('提交字幕识别', sub.status === 200 && /^SR\d{14}[0-9a-f]{8}$/.test(sub.body.taskNo) && sub.body.items.length === 2, sub.body)
  const subDone = await until(async () => {
    const g = await designer(`/api/subtitle/task/get?taskNo=${sub.body.taskNo}`)
    return g.body.status === 'done' ? g.body : null
  }, 60_000, 1000)
  ok('识别完成，两个片段都有句子', !!subDone && subDone.items.every((i: any) => i.status === 'success' && i.sentences.length > 0), subDone)
  const sa = subDone?.items.find((i: any) => i.key === 'a')?.sentences ?? []
  const sb = subDone?.items.find((i: any) => i.key === 'b')?.sentences ?? []
  ok('句子时间相对片段起点，且不超出片段长度', sa.every((s: any) => s.startMs >= 0 && s.endMs <= 12000 && s.endMs > s.startMs) && sb.every((s: any) => s.startMs >= 0 && s.endMs <= 10000 && s.endMs > s.startMs), { sa, sb })
  ok('句子按开始时间升序', sa.every((s: any, i: number) => i === 0 || sa[i - 1].startMs <= s.startMs) && sb.every((s: any, i: number) => i === 0 || sb[i - 1].startMs <= s.startMs))
  ok('台词来自种子 transcript（不是占位句）', sa.length > 0 && !sa[0].text.startsWith('[mock]'), sa.slice(0, 2))
  const subAgain = await designer('/api/subtitle/task/submit', { json: subReq })
  ok('相同请求命中 24 小时缓存：一提交就 done', subAgain.status === 200 && subAgain.body.status === 'done' && subAgain.body.taskNo !== sub.body.taskNo && subAgain.body.items.every((i: any) => i.status === 'success'), subAgain.body)
  ok('他人查不到我的识别任务 → 404', isErr(await designer2(`/api/subtitle/task/get?taskNo=${sub.body.taskNo}`), 404, '字幕识别任务不存在'))
  ok('0 个片段 → 400', isErr(await designer('/api/subtitle/task/submit', { json: { items: [] } }), 400))
  ok('21 个片段 → 400', isErr(await designer('/api/subtitle/task/submit', { json: { items: Array.from({ length: 21 }, (_, i) => ({ key: `k${i}`, videoUrl: ep1.videoUrl, startMs: 0, endMs: 1000 })) } }), 400, '最多识别 20'))
  ok('key 重复 → 400', isErr(await designer('/api/subtitle/task/submit', { json: { items: [{ key: 'x', videoUrl: ep1.videoUrl, startMs: 0, endMs: 1000 }, { key: 'x', videoUrl: ep1.videoUrl, startMs: 0, endMs: 1000 }] } }), 400, '重复'))
  ok('总时长超过 5 分钟 → 400', isErr(await designer('/api/subtitle/task/submit', { json: { items: [{ key: 'long', videoUrl: ep1.videoUrl, startMs: 0, endMs: 301_000 }] } }), 400, '单次识别总时长不能超过 5 分钟'))
  ok('结束时间不大于起点 → 400', isErr(await designer('/api/subtitle/task/submit', { json: { items: [{ key: 'bad', videoUrl: ep1.videoUrl, startMs: 5000, endMs: 5000 }] } }), 400))
  ok('视频地址不存在 → 400', isErr(await designer('/api/subtitle/task/submit', { json: { items: [{ key: 'nf', videoUrl: '/media/none/nothing.mp4', startMs: 0, endMs: 1000 }] } }), 400, '地址无效或文件不存在'))
  ok('taskNo 格式错误 → 400', isErr(await designer('/api/subtitle/task/get?taskNo=abc'), 400))

  console.log('\n[人声分离]')
  // taskId 由 输入地址 + 起止时间 哈希得出，已完成的任务不会重跑；每次运行用不同的结束时间，才能真正覆盖分离逻辑
  const sepEnd = 10 + (Date.now() % 997) / 1000
  const sepReq = { inputUrl: ep1.videoUrl, fileType: 'video', startTime: 0, endTime: sepEnd }
  const sep = await designer('/api/separation/task/create', { json: sepReq })
  ok('创建分离任务（确定性 taskId）', sep.status === 200 && /^sep_[0-9a-f]{16}$/.test(sep.body.taskId) && ['pending', 'processing', 'completed'].includes(sep.body.status), sep.body)
  const sepDone = await until(async () => {
    const g = await designer(`/api/separation/task/get?taskId=${sep.body.taskId}`)
    if (g.body.status === 'failed') throw new Error(`分离失败：${g.body.error}`)
    return g.body.status === 'completed' ? g.body : null
  }, 120_000, 1500)
  ok('分离完成，返回人声和 BGM 地址', !!sepDone && sepDone.vocalsUrl?.startsWith('/media/') && sepDone.bgmUrl?.startsWith('/media/'), sepDone)
  const expectPoints = sepEnd / 0.04
  ok('波形：时长 / 0.04 秒 = 约 250 个点，值在 0~1', !!sepDone && Math.abs(sepDone.vocalsWaveform.length - expectPoints) <= 4 && Math.abs(sepDone.bgmWaveform.length - expectPoints) <= 4 && sepDone.vocalsWaveform.every((v: number) => v >= 0 && v <= 1), { v: sepDone?.vocalsWaveform?.length, b: sepDone?.bgmWaveform?.length, expectPoints })
  const vMax = Math.max(...(sepDone?.vocalsWaveform ?? [0]))
  const bMax = Math.max(...(sepDone?.bgmWaveform ?? [0]))
  ok('人声轨与 BGM 轨都有能量', vMax > 0.01 && bMax > 0.01, { vMax, bMax })
  ok('产物可通过 /media 访问', !!sepDone && (await fetch(`${BASE}${sepDone.vocalsUrl}`, { method: 'HEAD' })).status === 200 && (await fetch(`${BASE}${sepDone.bgmUrl}`, { method: 'HEAD' })).status === 200)
  const sep2 = await designer('/api/separation/task/create', { json: sepReq })
  ok('相同请求返回同一任务（已完成，不重跑）', sep2.body.taskId === sep.body.taskId && sep2.body.status === 'completed', sep2.body)
  ok('他人查不到 → 404', isErr(await designer2(`/api/separation/task/get?taskId=${sep.body.taskId}`), 404))
  ok('fileType 不合法 → 400', isErr(await designer('/api/separation/task/create', { json: { ...sepReq, fileType: 'doc' } }), 400))
  ok('结束时间不大于起点 → 400', isErr(await designer('/api/separation/task/create', { json: { ...sepReq, startTime: 5, endTime: 5 } }), 400, '结束时间必须大于起点'))
  ok('地址不存在 → 400', isErr(await designer('/api/separation/task/create', { json: { inputUrl: '/media/none/x.mp4', fileType: 'video' } }), 400, '地址无效或文件不存在'))
  ok('taskId 格式错误 → 400', isErr(await designer('/api/separation/task/get?taskId=abc'), 400))

  console.log(`\n通过 ${passed}，失败 ${failed}`)
  if (failed) process.exit(1)
}

main().catch(e => { console.error('\n测试中断：', e); process.exit(2) })
