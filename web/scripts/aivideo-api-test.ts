/**
 * AI 视频与前贴库后端接口测试（S3）：npx tsx scripts/aivideo-api-test.ts
 * 前置：服务已启动（默认 http://localhost:3101，库 agent_s1 已 seed，本地模型在 11434）；先 node ../verify/clear-rate.mjs 1。
 * 覆盖：额度、剧目搜索 / 正片来源、六项能力的创建（幂等 / 冲突 / 校验）与查询、取消与额度退回、失败重试、
 *       虚拟人像、资产上传、历史分页、前贴库（上传 / 创建 / 覆盖 / 编辑 / 删除 / 标签 / AI 视频组 / 权限）、保存到前贴库、前贴分析（真实调用本地 Qwen）。
 * 前贴文案与前贴分析会真的调用本地模型，整套约 3~6 分钟；设 SKIP_LLM=1 跳过这两项。
 */
import { randomUUID } from 'node:crypto'
import { deflateSync } from 'node:zlib'

const BASE = process.env.BASE_URL ?? 'http://localhost:3101'
const SKIP_LLM = process.env.SKIP_LLM === '1'
let failed = 0
let passed = 0

function ok(name: string, cond: unknown, detail?: unknown) {
  if (cond) { passed++; console.log(`  ✓ ${name}`) } else { failed++; console.log(`  ✗ ${name}`, detail === undefined ? '' : JSON.stringify(detail)?.slice(0, 700)) }
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

interface Res { status: number; body: any; headers: Headers }
type Api = (path: string, init?: { method?: string; json?: unknown }) => Promise<Res>

async function login(username: string): Promise<string> {
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: 'Agent@123' }) })
  if (r.status !== 200) throw new Error(`登录 ${username} 失败：HTTP ${r.status}${r.status === 429 ? '（登录限流，请先运行 verify/clear-rate.mjs 1）' : ''}`)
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
    try { body = JSON.parse(text) } catch { /* 非 JSON（音频等） */ }
    return { status: r.status, body, headers: r.headers }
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
  return { status: r.status, body, headers: r.headers }
}

const msgOf = (r: Res) => String(r.body?.statusMessage ?? r.body?.message ?? '')
const isErr = (r: Res, status: number, msg?: string) => r.status === status && (!msg || msgOf(r).includes(msg))

async function until<T>(fn: () => Promise<T | null | false | undefined>, timeoutMs: number, stepMs = 2000): Promise<T | null> {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    const v = await fn()
    if (v) return v
    await sleep(stepMs)
  }
  return null
}

const TERMINAL = ['SUCCEEDED', 'PARTIAL_FAILED', 'FAILED', 'TIMEOUT', 'CANCELED', 'SUBMIT_UNKNOWN']

const shots = (n: number, each: number) => Array.from({ length: n }, (_, i) => ({
  shotNo: i + 1, shotSize: i % 2 ? '特写' : '中景', cameraMovement: '推镜', durationSeconds: each, visualContent: `第${i + 1}镜：女主在婚礼现场回头，神情从惊讶转为坚定`,
  dialogueNarration: i === 0 ? 'She turned around.' : null, soundBgm: null, notes: null
}))

async function main() {
  console.log(`AI 视频与前贴库后端接口测试 ${BASE}${SKIP_LLM ? '（跳过本地模型用例）' : ''}`)
  const designerCookie = await login('designer')
  const designer2Cookie = await login('designer2')
  const designer = api(designerCookie)
  const designer2 = api(designer2Cookie)
  const ops = api(await login('ops'))
  const admin = api(await login('admin'))

  console.log('\n[权限与额度]')
  ok('未登录 → 401', (await fetch(`${BASE}/api/ai-video/quota`)).status === 401)
  ok('ops 无 AI 视频权限 → 403', isErr(await ops('/api/ai-video/quota'), 403))
  ok('ops 有前贴库查看权限，无编辑权限', (await ops('/api/patch-library/list')).status === 200 && isErr(await ops('/api/patch-library/tag/add', { json: { tagName: '权限' } }), 403))
  const quota = await designer('/api/ai-video/quota')
  ok('额度：三项各自计数，共用每日上限', quota.status === 200 && ['seedance', 'volcanoNarration', 'tencentNarration'].every(k => quota.body[k].limit > 0 && typeof quota.body[k].used === 'number') && /^\d{8}$/.test(quota.body.quotaDate), quota.body)
  const used0 = quota.body.seedance.used

  console.log('\n[剧目与正片来源]')
  const quick = await designer('/api/ai-video/dramas/search?q=替身&quick=true')
  ok('剧目搜索（quick）：只有 dramaId 和 title', quick.status === 200 && quick.body.dramas.some((d: any) => d.dramaId === '860282' && d.title.includes('替身')) && !('understanding' in quick.body.dramas[0]), quick.body)
  const full = await designer('/api/ai-video/dramas/search?q=860282')
  ok('剧目搜索（完整）：带内容理解、标签、分类', full.status === 200 && full.body.dramas[0]?.dramaId === '860282' && Array.isArray(full.body.dramas[0].cmsLabels) && !!full.body.dramas[0].cmsCategories, full.body)
  ok('搜索词超过 100 字 → 400', isErr(await designer(`/api/ai-video/dramas/search?q=${'x'.repeat(101)}`), 400))
  const src = await designer('/api/ai-video/dramas/episode-sources?includeAllSources=true', { json: ['860282', '861010', '000000'] })
  ok('正片来源：两部剧 6 集，未知剧编码带 error', src.status === 200 && src.body.length === 3 && src.body[0].episodes.length === 6 && src.body[0].episodes[0].url.startsWith('/media/') && src.body[0].episodes[0].cdnMp4Url && src.body[2].error, src.body)
  ok('正片来源：超过 5 部 → 400', isErr(await designer('/api/ai-video/dramas/episode-sources', { json: ['1', '2', '3', '4', '5', '6'] }), 400))
  const epUrl: string = src.body[0].episodes[0].url

  console.log('\n[音色]')
  const voices = await designer('/api/ai-video/pre-roll/seedance/voice-options')
  ok('音色列表 6 个，带试听地址', voices.status === 200 && voices.body.length === 6 && voices.body[0].previewUrl.endsWith('/preview'), voices.body)
  const wav = await fetch(`${BASE}${voices.body[0].previewUrl}`, { headers: { Cookie: designerCookie } })
  const wavBytes = new Uint8Array(await wav.arrayBuffer())
  ok('试听音是 audio/wav（RIFF 头）', wav.status === 200 && (wav.headers.get('content-type') ?? '').includes('audio/wav') && String.fromCharCode(...wavBytes.slice(0, 4)) === 'RIFF', wav.status)
  ok('未知音色 → 404', (await fetch(`${BASE}/api/ai-video/pre-roll/seedance/voice-options/nobody/preview`, { headers: { Cookie: designerCookie } })).status === 404)

  console.log('\n[分镜图任务]')
  const imgReq = { requestId: `img-${randomUUID()}`, shots: shots(4, 4), count: 2 }
  const img = await designer('/api/ai-video/pre-roll/image-tasks', { json: imgReq })
  ok('创建分镜图任务', img.status === 200 && img.body.status === 'QUEUED' && /^\d+$/.test(img.body.taskId), img.body)
  const imgSame = await designer('/api/ai-video/pre-roll/image-tasks', { json: imgReq })
  ok('相同 requestId + 相同内容 → 返回同一任务（幂等）', imgSame.status === 200 && imgSame.body.taskId === img.body.taskId, imgSame.body)
  ok('相同 requestId + 不同内容 → 409', isErr(await designer('/api/ai-video/pre-roll/image-tasks', { json: { ...imgReq, count: 3 } }), 409, '同一 requestId 的请求内容不一致'))
  ok('镜头总时长不足 4 秒 → 400', isErr(await designer('/api/ai-video/pre-roll/image-tasks', { json: { requestId: `img-${randomUUID()}`, shots: shots(1, 2), count: 1 } }), 400, '总时长必须为 4～30 秒'))
  ok('镜号不连续 → 400', isErr(await designer('/api/ai-video/pre-roll/image-tasks', { json: { requestId: `img-${randomUUID()}`, shots: shots(4, 4).map((s, i) => ({ ...s, shotNo: i + 2 })) } }), 400, 'shotNo'))
  ok('缺少 requestId → 400', isErr(await designer('/api/ai-video/pre-roll/image-tasks', { json: { shots: shots(4, 4) } }), 400))
  const imgDone = await until(async () => {
    const d = await designer(`/api/ai-video/pre-roll/image-tasks/get?taskId=${img.body.taskId}`)
    return TERMINAL.includes(d.body.status) ? d.body : null
  }, 90_000)
  ok('分镜图任务成功，2 个候选各有图片', imgDone?.status === 'SUCCEEDED' && imgDone.candidates.length === 2 && imgDone.candidates.every((c: any) => c.status === 'SUCCEEDED' && c.asset?.url.startsWith('/media/') && c.asset.width > 0), imgDone)
  ok('拼图尺寸符合分镜布局（4 镜 2×2，576×1024 格子 → 1152×2048）', imgDone?.candidates?.[0]?.asset?.width === 1152 && imgDone.candidates[0].asset.height === 2048, imgDone?.candidates?.[0]?.asset)
  ok('他人看不到这个任务 → 404', isErr(await designer2(`/api/ai-video/pre-roll/image-tasks/get?taskId=${img.body.taskId}`), 404, 'AI 视频任务不存在或无权访问'))
  ok('用错误的能力详情接口查询 → 404', isErr(await designer(`/api/ai-video/pre-roll/seedance-tasks/get?taskId=${img.body.taskId}`), 404))
  const anyDetail = await designer(`/api/ai-video/tasks/get?taskId=${img.body.taskId}`)
  ok('通用详情接口按任务自身能力返回', anyDetail.status === 200 && anyDetail.body.capabilityType === 'STORYBOARD_IMAGE')

  console.log('\n[分镜图：失败与重试]')
  const failReq = { requestId: `img-fail-${randomUUID()}`, shots: shots(4, 4), count: 2, requirements: '失败一次 用来测试候选重试' }
  const failTask = await designer('/api/ai-video/pre-roll/image-tasks', { json: failReq })
  const failDone = await until(async () => {
    const d = await designer(`/api/ai-video/pre-roll/image-tasks/get?taskId=${failTask.body.taskId}`)
    return TERMINAL.includes(d.body.status) ? d.body : null
  }, 90_000)
  const badItem = failDone?.candidates?.find((c: any) => c.status === 'FAILED')
  ok('「失败一次」触发词：第 1 个候选失败，任务 PARTIAL_FAILED', failDone?.status === 'PARTIAL_FAILED' && !!badItem && failDone.candidates.some((c: any) => c.status === 'SUCCEEDED'), failDone)
  if (badItem) {
    const retryReq = { taskId: failTask.body.taskId, itemId: badItem.itemId, requestId: `retry-${randomUUID()}` }
    const retry = await designer('/api/ai-video/tasks/items/retry', { json: retryReq })
    ok('重试失败候选 → QUEUED', retry.status === 200 && retry.body.itemStatus === 'QUEUED', retry.body)
    const retry2 = await designer('/api/ai-video/tasks/items/retry', { json: retryReq })
    ok('相同 requestId 重试幂等', retry2.status === 200 && retry2.body.itemId === badItem.itemId, retry2.body)
    const healed = await until(async () => {
      const d = await designer(`/api/ai-video/pre-roll/image-tasks/get?taskId=${failTask.body.taskId}`)
      return d.body.status === 'SUCCEEDED' ? d.body : null
    }, 90_000)
    ok('重试后候选成功，任务聚合为 SUCCEEDED', !!healed && healed.candidates.every((c: any) => c.status === 'SUCCEEDED'), healed)
    ok('已成功的候选不可重试 → 409', isErr(await designer('/api/ai-video/tasks/items/retry', { json: { taskId: failTask.body.taskId, itemId: badItem.itemId, requestId: `retry-${randomUUID()}` } }), 409, '不可重试'))
  }
  const alwaysFail = await designer('/api/ai-video/pre-roll/image-tasks', { json: { requestId: `img-af-${randomUUID()}`, shots: shots(4, 4), count: 1, requirements: '失败测试' } })
  const afDone = await until(async () => {
    const d = await designer(`/api/ai-video/pre-roll/image-tasks/get?taskId=${alwaysFail.body.taskId}`)
    return TERMINAL.includes(d.body.status) ? d.body : null
  }, 90_000)
  ok('「失败测试」触发词：任务 FAILED 且带错误码', afDone?.status === 'FAILED' && !!afDone.errorCode, afDone)

  console.log('\n[前贴视频（Seedance，计额度）]')
  const sdReq = { requestId: `sd-${randomUUID()}`, shots: shots(3, 4), durationSeconds: 12, narrationText: 'She turned around and everything changed.', model: 'doubao-seedance-2.0' }
  const sd = await designer('/api/ai-video/pre-roll/seedance-tasks', { json: sdReq })
  ok('创建 Seedance 任务', sd.status === 200 && sd.body.status === 'QUEUED', sd.body)
  const q1 = await designer('/api/ai-video/quota')
  ok('额度已扣减 1', q1.body.seedance.used === used0 + 1, { before: used0, after: q1.body.seedance.used })
  const sdAgain = await designer('/api/ai-video/pre-roll/seedance-tasks', { json: sdReq })
  ok('相同请求幂等，不重复扣额度', sdAgain.body.taskId === sd.body.taskId && (await designer('/api/ai-video/quota')).body.seedance.used === used0 + 1)
  ok('时长超出模型上限（2.0 最多 15 秒）→ 400', isErr(await designer('/api/ai-video/pre-roll/seedance-tasks', { json: { ...sdReq, requestId: `sd-${randomUUID()}`, durationSeconds: 20, shots: shots(5, 4) } }), 400, '必须为 4～15'))
  ok('镜头总时长与 durationSeconds 不一致 → 400', isErr(await designer('/api/ai-video/pre-roll/seedance-tasks', { json: { ...sdReq, requestId: `sd-${randomUUID()}`, durationSeconds: 10 } }), 400, '时长之和'))
  ok('参考图 URL 必须 HTTPS → 400', isErr(await designer('/api/ai-video/pre-roll/seedance-tasks', { json: { ...sdReq, requestId: `sd-${randomUUID()}`, referenceImages: [{ url: 'http://example.com/a.png' }] } }), 400, 'HTTPS'))
  const sdDone = await until(async () => {
    const d = await designer(`/api/ai-video/pre-roll/seedance-tasks/get?taskId=${sd.body.taskId}`)
    return TERMINAL.includes(d.body.status) ? d.body : null
  }, 120_000)
  ok('Seedance 任务成功，产出 12 秒视频', sdDone?.status === 'SUCCEEDED' && sdDone.video?.url.startsWith('/media/') && Math.abs(sdDone.video.durationMs - 12000) < 600 && sdDone.video.mediaType === 'VIDEO', sdDone)

  // 取消与退款
  const cancelReq = { requestId: `sd-cancel-${randomUUID()}`, shots: shots(3, 4), durationSeconds: 12, narrationText: 'Cancel me.' }
  const toCancel = await designer('/api/ai-video/pre-roll/seedance-tasks', { json: cancelReq })
  const usedMid = (await designer('/api/ai-video/quota')).body.seedance.used
  const cancel = await designer('/api/ai-video/tasks/cancel', { json: { taskId: toCancel.body.taskId } })
  ok('取消任务成功', cancel.status === 200 && cancel.body.canceled === true && cancel.body.status === 'CANCELED', cancel.body)
  // 取消发生在 QUEUED / PREPARING 时额度退回；worker 抢先推进到 SUBMITTING 以后就不退，两种结果都合法，只检查与 quotaConsumed 一致
  const usedAfter = (await designer('/api/ai-video/quota')).body.seedance.used
  ok('取消后额度与 quotaConsumed 一致', cancel.body.quotaConsumed ? usedAfter === usedMid : usedAfter === usedMid - 1, { quotaConsumed: cancel.body.quotaConsumed, usedMid, usedAfter })
  const cancelAgain = await designer('/api/ai-video/tasks/cancel', { json: { taskId: toCancel.body.taskId } })
  ok('重复取消幂等（alreadyCanceled）', cancelAgain.status === 200 && cancelAgain.body.alreadyCanceled === true, cancelAgain.body)
  ok('已完成的任务不能取消 → 409', isErr(await designer('/api/ai-video/tasks/cancel', { json: { taskId: sd.body.taskId } }), 409, '任务已结束'))
  ok('他人取消我的任务 → 404', isErr(await designer2('/api/ai-video/tasks/cancel', { json: { taskId: sd.body.taskId } }), 404))
  const failSd = await designer('/api/ai-video/pre-roll/seedance-tasks', { json: { requestId: `sd-fail-${randomUUID()}`, shots: shots(3, 4), durationSeconds: 12, narrationText: '失败测试' } })
  const usedBeforeFail = (await designer('/api/ai-video/quota')).body.seedance.used
  const failSdDone = await until(async () => {
    const d = await designer(`/api/ai-video/pre-roll/seedance-tasks/get?taskId=${failSd.body.taskId}`)
    return TERMINAL.includes(d.body.status) ? d.body : null
  }, 120_000)
  ok('失败的 Seedance 任务：FAILED，额度自动退回', failSdDone?.status === 'FAILED' && failSdDone.quotaRefundStatus === 'REFUNDED' && (await designer('/api/ai-video/quota')).body.seedance.used === usedBeforeFail - 1, { status: failSdDone?.status, refund: failSdDone?.quotaRefundStatus, usedBeforeFail })

  console.log('\n[解说与擦字幕]')
  const media = { url: `${BASE}${epUrl}` }
  const nr = await designer('/api/ai-video/drama-recap/volcano-narration-tasks', { json: { requestId: `vn-${randomUUID()}`, mediaInput: media, requirements: '突出反转', blankDensity: 'low', probedDurationMs: 48000 } })
  ok('创建火山解说任务（先用站内地址）', nr.status === 200 || isErr(nr, 400), nr.body)
  const er = await designer('/api/ai-video/drama-recap/volcano-subtitle-erase-tasks', { json: { requestId: `er-${randomUUID()}`, mediaInput: media } })
  ok('创建擦字幕任务', er.status === 200 && er.body.status === 'QUEUED', er.body)
  ok('mediaInput 同时给 assetId 和 url → 400', isErr(await designer('/api/ai-video/drama-recap/volcano-subtitle-erase-tasks', { json: { requestId: `er-${randomUUID()}`, mediaInput: { assetId: '1', url: 'https://a.com/b.mp4' } } }), 400, 'mediaInput'))
  ok('mediaInput 的 URL 带 query → 400', isErr(await designer('/api/ai-video/drama-recap/volcano-subtitle-erase-tasks', { json: { requestId: `er-${randomUUID()}`, mediaInput: { url: 'https://a.com/b.mp4?token=1' } } }), 400))
  const erDone = await until(async () => {
    const d = await designer(`/api/ai-video/drama-recap/volcano-subtitle-erase-tasks/get?taskId=${er.body.taskId}`)
    return TERMINAL.includes(d.body.status) ? d.body : null
  }, 120_000)
  ok('擦字幕任务完成并产出视频', erDone?.status === 'SUCCEEDED' && erDone.video?.url.startsWith('/media/'), erDone)
  if (nr.status === 200) {
    const nrDone = await until(async () => {
      const d = await designer(`/api/ai-video/drama-recap/volcano-narration-tasks/get?taskId=${nr.body.taskId}`)
      return TERMINAL.includes(d.body.status) ? d.body : null
    }, 180_000)
    ok('火山解说任务完成：有分片和成片', nrDone?.status === 'SUCCEEDED' && nrDone.segments.length >= 1 && nrDone.finalVideo?.url.startsWith('/media/'), nrDone)
  }
  const tc = await designer('/api/ai-video/drama-recap/tencent-narration-tasks', { json: { requestId: `tn-${randomUUID()}`, mediaInput: media, outputLanguage: 'en', speed: 1.2, requirements: '节奏紧凑' } })
  ok('创建腾讯解说任务', tc.status === 200 && tc.body.status === 'QUEUED', tc.body)
  ok('脚本模式不能同时传 requirements → 400', isErr(await designer('/api/ai-video/drama-recap/tencent-narration-tasks', { json: { requestId: `tn-${randomUUID()}`, mediaInput: media, scriptInput: { text: '脚本' }, requirements: 'x' } }), 400, '脚本模式'))

  console.log('\n[任务历史]')
  const hist = await designer('/api/ai-video/tasks?pageSize=5')
  ok('历史：最近任务在前，游标分页', hist.status === 200 && hist.body.items.length === 5 && hist.body.hasMore === true && !!hist.body.nextCursor && hist.body.items.every((t: any, i: number, a: any[]) => i === 0 || Number(a[i - 1].taskId) > Number(t.taskId)), hist.body)
  const hist2 = await designer(`/api/ai-video/tasks?pageSize=5&cursor=${hist.body.nextCursor}`)
  ok('历史：第二页接在第一页之后，无重叠', hist2.status === 200 && Number(hist2.body.items[0].taskId) < Number(hist.body.items.at(-1).taskId), hist2.body.items?.map((t: any) => t.taskId))
  const histCap = await designer('/api/ai-video/tasks?capabilityType=STORYBOARD_IMAGE&pageSize=100')
  ok('历史：按能力过滤', histCap.body.items.length >= 3 && histCap.body.items.every((t: any) => t.capabilityType === 'STORYBOARD_IMAGE'))
  ok('历史：不含前贴分析任务', (await designer('/api/ai-video/tasks?pageSize=100')).body.items.every((t: any) => t.capabilityType !== 'PREROLL_ANALYSIS'))
  ok('历史：别人看不到我的任务', (await designer2('/api/ai-video/tasks?pageSize=100')).body.items.every((t: any) => t.taskId !== img.body.taskId))
  ok('历史：能力不合法 → 400', isErr(await designer('/api/ai-video/tasks?capabilityType=NOPE'), 400))
  ok('历史：游标不合法 → 400', isErr(await designer('/api/ai-video/tasks?cursor=abc'), 400))
  ok('历史：开始时间晚于结束时间 → 400', isErr(await designer('/api/ai-video/tasks?startTime=2026-12-22T10:00:00&endTime=2026-12-21T10:00:00'), 400, '不能晚于'))

  console.log('\n[资产与虚拟人像]')
  const png = makePng()
  const asset = await upload(designerCookie, '/api/ai-video/assets/upload', 'ref.png', png, 'image/png')
  ok('上传输入资产', asset.status === 200 && /^\d+$/.test(asset.body.assetId) && asset.body.mediaType === 'IMAGE' && asset.body.url.startsWith('/media/'), asset.body)
  ok('不支持的资产类型 → 400', isErr(await upload(designerCookie, '/api/ai-video/assets/upload', 'a.exe', png, 'application/octet-stream'), 400))
  const port = await upload(designerCookie, '/api/ai-video/virtual-portraits/upload', 'portrait.png', png, 'image/png', { name: '接口测试人像' })
  ok('上传虚拟人像', port.status === 200 && port.body.name === '接口测试人像' && port.body.assetType === 'Image' && /^\d+$/.test(port.body.id), port.body)
  const portActive = await until(async () => {
    const g = await designer(`/api/ai-video/virtual-portraits/${port.body.id}`)
    return g.body.status === 'ACTIVE' ? g.body : null
  }, 60_000)
  ok('人像状态推进到 ACTIVE', !!portActive, portActive)
  const plist = await designer('/api/ai-video/virtual-portraits?pageSize=50')
  ok('人像列表含刚上传的', plist.status === 200 && plist.body.items.some((p: any) => p.id === port.body.id) && plist.body.total >= 1, plist.body.total)
  ok('他人看不到我的人像 → 404', isErr(await designer2(`/api/ai-video/virtual-portraits/${port.body.id}`), 404))
  const useRef = await designer('/api/ai-video/pre-roll/seedance-tasks', { json: { requestId: `sd-p-${randomUUID()}`, shots: shots(3, 4), durationSeconds: 12, referenceImages: [{ virtualPortraitId: port.body.id }, { assetId: asset.body.assetId }] } })
  ok('Seedance 引用虚拟人像与已上传资产', useRef.status === 200, useRef.body)
  ok('人像被进行中的任务引用时不能删除 → 409', isErr(await designer(`/api/ai-video/virtual-portraits/${port.body.id}`, { method: 'DELETE' }), 409, '正在被任务使用'))
  await until(async () => { const d = await designer(`/api/ai-video/pre-roll/seedance-tasks/get?taskId=${useRef.body.taskId}`); return TERMINAL.includes(d.body.status) }, 120_000)
  const delPort = await designer(`/api/ai-video/virtual-portraits/${port.body.id}`, { method: 'DELETE' })
  ok('任务结束后可删除人像', delPort.status === 200 && delPort.body === true, delPort.body)
  ok('删除后详情 → 404', isErr(await designer(`/api/ai-video/virtual-portraits/${port.body.id}`), 404))

  if (!SKIP_LLM) {
    console.log('\n[前贴文案（本地 Qwen）]')
    const txtReq = { requestId: `tx-${randomUUID()}`, dramaInfo: '《闪婚总裁的替身新娘》：贫穷女孩替姐姐嫁给冷面总裁，婚礼当天总裁当众宣布「这才是我要娶的人」。', referencePreRolls: ['开场：新娘在门外听到宾客嘲笑，推门瞬间全场安静。'], count: 5, durationSeconds: 12 }
    ok('文案候选数不在 5~8 → 400', isErr(await designer('/api/ai-video/pre-roll/text-tasks', { json: { ...txtReq, requestId: `tx-${randomUUID()}`, count: 3 } }), 400, '5～8'))
    ok('剧目信息为空 → 400', isErr(await designer('/api/ai-video/pre-roll/text-tasks', { json: { ...txtReq, requestId: `tx-${randomUUID()}`, dramaInfo: ' ' } }), 400, 'dramaInfo'))
    const tx = await designer('/api/ai-video/pre-roll/text-tasks', { json: txtReq })
    ok('创建前贴文案任务', tx.status === 200 && tx.body.status === 'QUEUED', tx.body)
    const txDone = await until(async () => {
      const d = await designer(`/api/ai-video/pre-roll/text-tasks/get?taskId=${tx.body.taskId}`)
      return TERMINAL.includes(d.body.status) ? d.body : null
    }, 600_000, 5000)
    ok('文案任务成功，5 个候选，镜头时长之和 = 12 秒', txDone?.status === 'SUCCEEDED' && txDone.candidates.length === 5 && txDone.candidates.every((c: any) => c.shots.reduce((a: number, s: any) => a + s.durationSeconds, 0) === 12 && c.shots.every((s: any, i: number) => s.shotNo === i + 1) && /^[\x00-\x7F]+$/.test(c.narrationText)), txDone?.status === 'SUCCEEDED' ? txDone.candidates.map((c: any) => [c.shots.length, c.narrationText?.slice(0, 40)]) : txDone)
    ok('5 个方案互不相同', !!txDone && new Set(txDone.candidates.map((c: any) => c.contentText.replace(/\s/g, ''))).size === 5)
  }

  console.log('\n[前贴库：标签与上传]')
  const tagName = `测试${String(Date.now()).slice(-4)}`
  ok('ops 可查看列表，不能新增标签', (await ops('/api/patch-library/tag/list')).status === 200 && isErr(await ops('/api/patch-library/tag/add', { json: { tagName } }), 403))
  const tagAdd = await designer('/api/patch-library/tag/add', { json: { tagName } })
  ok('新增标签', tagAdd.status === 200 && tagAdd.body.tagName === tagName, tagAdd.body)
  const tagAgain = await designer('/api/patch-library/tag/add', { json: { tagName } })
  ok('重名标签复用同一个', tagAgain.body.id === tagAdd.body.id)
  ok('标签超过 7 个字 → 400', isErr(await designer('/api/patch-library/tag/add', { json: { tagName: '一二三四五六七八' } }), 400, '7'))
  const tags = await designer('/api/patch-library/tag/list')
  ok('标签列表含种子标签与新标签', tags.status === 200 && tags.body.some((t: any) => t.tagName === '反转') && tags.body.some((t: any) => t.id === tagAdd.body.id), tags.body.length)
  const vid = sdDone?.video?.url ? await (await fetch(`${BASE}${sdDone.video.url}`)).arrayBuffer() : null
  ok('取到测试用视频（上一步的 Seedance 成片）', !!vid && vid.byteLength > 1000)
  const up1 = await upload(designerCookie, '/api/patch-library/upload', 'preroll-a.mp4', new Uint8Array(vid!), 'video/mp4')
  ok('上传贴片视频：返回地址、时长、md5、封面', up1.status === 200 && up1.body.url.startsWith('/media/') && Math.abs(up1.body.videoDuration - 12) < 0.6 && up1.body.fileMd5.length === 32 && up1.body.coverUrl, up1.body)
  ok('贴片只收 MP4 / MOV → 400', isErr(await upload(designerCookie, '/api/patch-library/upload', 'a.png', png, 'image/png'), 400, 'MP4'))
  ok('designer2 无编辑权限不能上传 → 403', isErr(await upload(designer2Cookie, '/api/patch-library/upload', 'p.mp4', new Uint8Array(vid!), 'video/mp4'), 403))

  console.log('\n[前贴库：创建、覆盖、编辑、删除]')
  const list0 = await designer('/api/patch-library/list?pageNum=1&pageSize=50')
  ok('列表：种子 3 条前贴，带标签与 AI 视频数', list0.status === 200 && list0.body.total >= 3 && list0.body.rows.some((r: any) => r.prerollName.includes('婚礼反转') && r.aiVideoCount === 2 && r.aiVideoGroupCount === 1 && r.tags.length > 0), list0.body.rows?.map((r: any) => r.prerollName))
  const createReq = { prerollName: '接口测试前贴', patchContentType: 1, videoUrl: up1.body.url, tags: [tagAdd.body.id, '新标签测', '婚礼'], patchCopy: '她替姐姐出嫁，却在婚礼上听到了不该听的话。', usageLevel: 'suggest', usageNotice: '片头需要换成本地化字幕', productLine: 'shortmax', languageCode: 'en' }
  ok('建议修改必须填写使用须知 → 400', isErr(await designer('/api/patch-library/create', { json: { ...createReq, usageNotice: '' } }), 400, '使用须知'))
  ok('结束时间不大于开始时间 → 400', isErr(await designer('/api/patch-library/create', { json: { ...createReq, patchStartMs: 5000, patchEndMs: 5000 } }), 400, '结束时间必须大于开始时间'))
  ok('标签超过 6 个 → 400', isErr(await designer('/api/patch-library/create', { json: { ...createReq, tags: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] } }), 400, '最多 6 个标签'))
  ok('视频地址不是站内上传 → 400', isErr(await designer('/api/patch-library/create', { json: { ...createReq, videoUrl: 'https://example.com/a.mp4' } }), 400, '站内上传'))
  ok('缺少前贴文案 → 400', isErr(await designer('/api/patch-library/create', { json: { ...createReq, patchCopy: '' } }), 400, '前贴文案'))
  ok('designer2 无编辑权限 → 403', isErr(await designer2('/api/patch-library/create', { json: createReq }), 403))
  const created = await designer('/api/patch-library/create', { json: createReq })
  ok('创建前贴', created.status === 200 && created.body.id > 0, created.body)
  const pid: number = created.body.id
  const detail = await designer(`/api/patch-library/${pid}/detail`)
  ok('详情：编号 patch_yyyyMMdd_NNN、3 个标签（含自动新建）、时长 12 秒、本人可编辑', detail.status === 200 && /^patch_\d{8}_\d{3}$/.test(detail.body.patchCode) && detail.body.tags.length === 3 && Math.abs(detail.body.videoDuration - 12) < 0.6 && detail.body.canEditPreroll === true && detail.body.canEditAiVideo === false && detail.body.prerollType === undefined, detail.body)
  ok('详情：产品线专属、使用须知已保存', detail.body.productLine === 'shortmax' && detail.body.usageLevel === 'suggest' && detail.body.usageNotice === '片头需要换成本地化字幕')
  const overwrite = await designer('/api/patch-library/create', { json: { ...createReq, prerollName: '接口测试前贴-覆盖', tags: ['婚礼'], usageLevel: 'ok', usageNotice: null } })
  ok('同视频 + 同产品线再次创建 → 覆盖更新原记录', overwrite.status === 200 && overwrite.body.id === pid, overwrite.body)
  const afterOw = await designer(`/api/patch-library/${pid}/detail`)
  ok('覆盖后名称、标签、使用等级已更新，编号不变', afterOw.body.prerollName === '接口测试前贴-覆盖' && afterOw.body.tags.length === 1 && afterOw.body.usageLevel === 'ok' && afterOw.body.usageNotice === null && afterOw.body.patchCode === detail.body.patchCode, afterOw.body)
  const otherLine = await designer('/api/patch-library/create', { json: { ...createReq, productLine: null, prerollName: '接口测试前贴-通用' } })
  ok('同视频、通用产品线 → 新建另一条', otherLine.status === 200 && otherLine.body.id !== pid, otherLine.body)
  // 种子账号里只有管理员和 designer 有前贴库编辑权限，没法构造「有编辑权限但不是上传人的普通用户」，所以这里只验证管理员可以覆盖他人的前贴
  const adminOverwrite = await admin('/api/patch-library/create', { json: { ...createReq, prerollName: '管理员覆盖' } })
  ok('管理员可以覆盖他人上传的同一视频', adminOverwrite.status === 200 && adminOverwrite.body.id === pid, adminOverwrite.body)
  const edit = await designer('/api/patch-library/edit', { method: 'PUT', json: { id: pid, prerollName: '接口测试前贴-编辑', patchCopy: '改过的文案', usageLevel: 'must', usageNotice: '必须改片头' } })
  ok('编辑前贴', edit.status === 200 && edit.body.ok === true, edit.body)
  const afterEdit = await designer(`/api/patch-library/${pid}/detail`)
  // 管理员覆盖那一步用 createReq 重新写入了 3 个标签，编辑没传 tags，所以应当保持 3 个
  ok('编辑生效，未传的字段保持不变（标签仍是 3 个，产品线不变）', afterEdit.body.prerollName === '接口测试前贴-编辑' && afterEdit.body.usageLevel === 'must' && afterEdit.body.tags.length === 3 && afterEdit.body.productLine === 'shortmax', afterEdit.body)
  const retag = await designer('/api/patch-library/edit', { method: 'PUT', json: { id: pid, tags: ['婚礼'] } })
  ok('编辑只传标签：标签被整体替换为 1 个', retag.status === 200 && (await designer(`/api/patch-library/${pid}/detail`)).body.tags.length === 1)
  const seedPreroll = list0.body.rows.find((r: any) => r.prerollName.includes('复仇千金'))
  ok('designer2 无编辑权限不能编辑前贴 → 403', isErr(await designer2('/api/patch-library/edit', { method: 'PUT', json: { id: seedPreroll.id, prerollName: 'x' } }), 403))
  const filtered = await designer(`/api/patch-library/list?prerollName=${encodeURIComponent('接口测试')}&pageSize=50`)
  ok('列表：按名称过滤', filtered.body.rows.length >= 2 && filtered.body.rows.every((r: any) => r.prerollName.includes('接口测试')), filtered.body.total)
  const byCode = await designer(`/api/patch-library/list?patchCode=${detail.body.patchCode}`)
  ok('列表：按贴片编号精确查询', byCode.body.total === 1 && byCode.body.rows[0].id === pid)
  const weddingTag = tags.body.find((t: any) => t.tagName === '婚礼')
  const byTag = await designer(`/api/patch-library/list?tagIds=${weddingTag.id}&pageSize=50`)
  ok('列表：标签过滤（命中「婚礼」标签）', byTag.status === 200 && byTag.body.rows.some((r: any) => r.id === pid))
  const byTagOld = await designer(`/api/patch-library/list?tagIds=${tagAdd.body.id}&pageSize=50`)
  ok('列表：已被整体替换掉的标签不再命中', byTagOld.status === 200 && !byTagOld.body.rows.some((r: any) => r.id === pid))
  const byTagAny = await designer(`/api/patch-library/list?tagIds=${tagAdd.body.id},${weddingTag.id}&pageSize=50`)
  ok('列表：多个标签是「命中任一」', byTagAny.body.rows.some((r: any) => r.id === pid))
  const byDur = await designer(`/api/patch-library/list?durationLevel=GT_5_LE_15&prerollName=${encodeURIComponent('接口测试')}`)
  ok('列表：时长分档（12 秒落在 5~15 秒）', byDur.body.rows.some((r: any) => r.id === pid))
  const byDurNo = await designer(`/api/patch-library/list?durationLevel=LE_5&prerollName=${encodeURIComponent('接口测试')}`)
  ok('列表：时长分档（≤5 秒不命中）', byDurNo.body.total === 0)
  const byType = await designer('/api/patch-library/list?patchContentType=1&pageSize=50')
  ok('列表：按类型过滤（AI 前贴）', byType.body.rows.length >= 1 && byType.body.rows.every((r: any) => r.patchContentType === 1))
  const byLine = await designer('/api/patch-library/list-by-product-line?productLine=shortmax')
  ok('按产品线取前贴：专属 + 通用', byLine.status === 200 && byLine.body.some((r: any) => r.id === pid) && byLine.body.some((r: any) => r.productLine === null), byLine.body.length)
  ok('列表参数不合法 → 400', isErr(await designer('/api/patch-library/list?pageSize=1000'), 400))
  const uploaders = await designer('/api/patch-library/uploader/search?keyword=设计')
  ok('上传人搜索', uploaders.status === 200 && uploaders.body.length >= 1 && uploaders.body[0].nickname, uploaders.body)

  console.log('\n[前贴库：AI 视频组]')
  const grp = await designer('/api/patch-library/ai-video/group', { json: { prerollId: pid, aiPrompt: '女主回头，镜头推近', videos: [{ videoUrl: up1.body.url }, { videoUrl: up1.body.url, firstFrameUrl: up1.body.coverUrl }] } })
  ok('上传一组 AI 视频（组名自动生成）', grp.status === 200 && grp.body.id > 0, grp.body)
  const groups = await designer(`/api/patch-library/ai-video/groups?prerollId=${pid}`)
  ok('组列表：2 条视频、按上传顺序、组名含上传人', groups.status === 200 && groups.body.length === 1 && groups.body[0].videos.length === 2 && groups.body[0].videos[0].sort === 0 && groups.body[0].groupName.includes('设计师'), groups.body)
  ok('组名可自定义并编辑', (await designer('/api/patch-library/ai-video/group', { method: 'PUT', json: { id: grp.body.id, groupName: '第一批', aiPrompt: '新的提示词' } })).status === 200 && (await designer(`/api/patch-library/ai-video/groups?prerollId=${pid}`)).body[0].groupName === '第一批')
  ok('详情里 canEditAiVideo=true（我上传过 AI 视频）', (await designer(`/api/patch-library/${pid}/detail`)).body.canEditAiVideo === true)
  ok('超过 50 条 → 400', isErr(await designer('/api/patch-library/ai-video/group', { json: { prerollId: pid, videos: Array.from({ length: 51 }, () => ({ videoUrl: up1.body.url })) } }), 400, '50'))
  for (let i = 0; i < 4; i++) await designer('/api/patch-library/ai-video/group', { json: { prerollId: pid, groupName: `批次${i + 2}`, videos: [{ videoUrl: up1.body.url }] } })
  ok('每个贴片最多 5 组 → 第 6 组 400', isErr(await designer('/api/patch-library/ai-video/group', { json: { prerollId: pid, videos: [{ videoUrl: up1.body.url }] } }), 400, '最多 5 组'))
  const g0 = (await designer(`/api/patch-library/ai-video/groups?prerollId=${pid}`)).body
  ok('删除单条 AI 视频', (await designer(`/api/patch-library/ai-video/${g0[0].videos[0].id}`, { method: 'DELETE' })).status === 200 && (await designer(`/api/patch-library/ai-video/groups?prerollId=${pid}`)).body[0].videos.length === 1)
  ok('删除整组', (await designer(`/api/patch-library/ai-video/group/${g0[1].id}`, { method: 'DELETE' })).status === 200 && (await designer(`/api/patch-library/ai-video/groups?prerollId=${pid}`)).body.length === 4)
  ok('designer2 不能删别人的 AI 视频 → 403', isErr(await designer2(`/api/patch-library/ai-video/group/${g0[0].id}`, { method: 'DELETE' }), 403))
  const listAfter = await designer(`/api/patch-library/list?patchCode=${detail.body.patchCode}`)
  ok('列表聚合：AI 视频数与组数、提示词', listAfter.body.rows[0].aiVideoGroupCount === 4 && listAfter.body.rows[0].aiVideoCount === 4 && listAfter.body.rows[0].aiPrompts.length === 4, listAfter.body.rows[0])

  if (!SKIP_LLM) {
    console.log('\n[前贴分析（本地 Qwen）]')
    const latest0 = await designer(`/api/patch-library/${pid}/analysis/latest`)
    ok('最近分析：可分析、尚无任务', latest0.status === 200 && latest0.body.analyzable === true && latest0.body.task === null, latest0.body)
    ok('区间太短 → 400', isErr(await designer(`/api/patch-library/${pid}/analysis`, { json: { startMs: 1000, endMs: 2000 } }), 400, '可分析的区间不足'))
    const an = await designer(`/api/patch-library/${pid}/analysis`, { json: { outputMode: 'segments' } })
    ok('提交前贴分析', an.status === 200 && an.body.reused === false && ['PENDING', 'RUNNING'].includes(an.body.status) && an.body.outputMode === 'segments', an.body)
    const anSame = await designer(`/api/patch-library/${pid}/analysis`, { json: { outputMode: 'segments' } })
    ok('相同参数再次提交 → 复用同一任务', anSame.body.reused === true && anSame.body.taskId === an.body.taskId, anSame.body)
    const anDone = await until(async () => {
      const g = await designer(`/api/patch-library/analysis/task/${an.body.taskId}`)
      return g.body.status === 'SUCCEEDED' || g.body.status === 'FAILED' ? g.body : null
    }, 420_000, 4000)
    ok('分析成功，有结构化结果', anDone?.status === 'SUCCEEDED' && !!anDone.result?.analysis?.hook && anDone.result.analysis.sellingPoints.length >= 1 && ['fast', 'medium', 'slow'].includes(anDone.result.editingAnalysis.pace), anDone)
    const segs = anDone?.result?.seedancePrompt?.segments ?? []
    ok('Seedance 分段提示词：每段 4~15 秒，时长之和 = 分析区间，起止连续', segs.length >= 1 && segs.every((s: any) => s.durationSeconds >= 4 && s.durationSeconds <= 15 && s.promptText.length >= 15) && segs.reduce((a: number, s: any) => a + s.durationSeconds, 0) === anDone.result.seedancePrompt.totalDurationSeconds && segs.every((s: any, i: number) => i === 0 || Math.abs(s.sourceStartSec - segs[i - 1].sourceEndSec) < 0.02), segs)
    const latest1 = await designer(`/api/patch-library/${pid}/analysis/latest`)
    ok('最近分析返回刚完成的任务', latest1.body.task?.taskId === an.body.taskId && latest1.body.task.status === 'SUCCEEDED')
    ok('其他用户可查看分析结果（前贴库内共享）', (await ops(`/api/patch-library/analysis/task/${an.body.taskId}`)).body.status === 'SUCCEEDED')
    ok('分析任务不出现在 AI 视频历史里', (await designer('/api/ai-video/tasks?pageSize=100')).body.items.every((t: any) => t.taskId !== an.body.taskId))
    ok('分析任务不能用 AI 视频详情接口查询 → 404', isErr(await designer(`/api/ai-video/tasks/get?taskId=${an.body.taskId}`), 404))
    ok('不存在的分析任务 → 404', isErr(await designer('/api/patch-library/analysis/task/99999999'), 404))
  }

  console.log('\n[保存到前贴库]')
  const save = await designer('/api/ai-video/pre-roll/save-to-library', { json: { taskId: sd.body.taskId, prerollName: '保存自 Seedance 任务', languageCode: 'en', productLine: 'vibeshort', dramaCode: '860282' } })
  ok('保存成功任务到前贴库', save.status === 200 && /^\d+$/.test(save.body.prerollId) && save.body.taskId === sd.body.taskId && /^\d+$/.test(save.body.assetId), save.body)
  const savedDetail = await designer(`/api/patch-library/${save.body.prerollId}/detail`)
  ok('已写回链 sourceTaskId、类型 AI 前贴、关联剧目、标签', savedDetail.body.sourceTaskId === sd.body.taskId && savedDetail.body.patchContentType === 1 && savedDetail.body.dramaName?.includes('替身') && savedDetail.body.tags.some((t: any) => t.tagName === 'AI前贴') && savedDetail.body.productLine === 'vibeshort', savedDetail.body)
  const saveAgain = await designer('/api/ai-video/pre-roll/save-to-library', { json: { taskId: sd.body.taskId, prerollName: '保存自 Seedance 任务（二次）', languageCode: 'en', productLine: 'vibeshort' } })
  ok('同任务同产品线再次保存 → 覆盖更新同一条前贴', saveAgain.status === 200 && saveAgain.body.prerollId === save.body.prerollId, saveAgain.body)
  ok('保存未成功的任务 → 409', isErr(await designer('/api/ai-video/pre-roll/save-to-library', { json: { taskId: failSd.body.taskId, prerollName: 'x' } }), 409, '尚未生成成功'))
  ok('保存非 Seedance 任务 → 409', isErr(await designer('/api/ai-video/pre-roll/save-to-library', { json: { taskId: img.body.taskId, prerollName: 'x' } }), 409, '不是前贴视频任务'))
  ok('designer2 没有前贴库编辑权限，不能保存 → 403', isErr(await designer2('/api/ai-video/pre-roll/save-to-library', { json: { taskId: sd.body.taskId, prerollName: 'x' } }), 403))
  ok('产品线不合法 → 400', isErr(await designer('/api/ai-video/pre-roll/save-to-library', { json: { taskId: sd.body.taskId, prerollName: 'x', productLine: 'nope' } }), 400))

  console.log('\n[清理]')
  ok('删除前贴（软删，连带 AI 视频组）', (await designer(`/api/patch-library/${pid}`, { method: 'DELETE' })).status === 200 && isErr(await designer(`/api/patch-library/${pid}/detail`), 404, '前贴不存在'))
  await designer(`/api/patch-library/${otherLine.body.id}`, { method: 'DELETE' })
  await designer(`/api/patch-library/${save.body.prerollId}`, { method: 'DELETE' })
  ok('删除标签（本人创建）', (await designer(`/api/patch-library/tag/${tagAdd.body.id}`, { method: 'DELETE' })).status === 200)
  ok('已删除的前贴不在列表里', !(await designer('/api/patch-library/list?pageSize=100')).body.rows.some((r: any) => r.id === pid))
  ok('designer2 不能删别人的前贴 → 403（需要编辑权限）', isErr(await designer2(`/api/patch-library/${seedPreroll.id}`, { method: 'DELETE' }), 403))

  console.log(`\n通过 ${passed}，失败 ${failed}`)
  if (failed) process.exit(1)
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

/** 合法的 PNG：64×64 纯色（用 zlib 压缩，自己算 CRC） */
function makePng(w = 64, h = 64, rgba: [number, number, number, number] = [255, 0, 0, 255]): Uint8Array {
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

main().catch(e => { console.error('\n测试中断：', e); process.exit(2) })
