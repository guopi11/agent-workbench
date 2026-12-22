/**
 * 轻加工前端本地 mock（S1 接口未完成时联调用）。
 *
 * 开关 LIGHTEDIT_MOCK_MODE：
 *   'off'  只走真实接口（联调 / 交付）
 *   'auto' 先走真实接口，接口不存在（Nitro 404「路由不存在」）时退回 mock
 *   'on'   全部走 mock
 * 浏览器里可用 localStorage.setItem('lightedit-mock', 'on' | 'auto' | 'off') 临时覆盖。
 * 联调完成后保持 'off'；集成阶段可整文件删除（api.ts 里 withMock 退化为直接调用）。
 */
import { EXPORT_STATUS_TEXT, PRODUCT_LINES, applyMaterialTag } from '#shared/lightedit'
import type {
  BgmItem, BgmListReq, ExportConfirmReq, ExportPageReq, ExportTaskDetail, ExportTaskRow, FontFavoriteItem,
  FontTemplateItem, FontTemplatePageReq, FontTemplateSaveReq, LanguageItem, PageResp, PlacedMaterialsResp, ProductLineItem,
  RecreateExportSubmitReq, SeparationCreateReq, SeparationTaskResp, SourceEpisodesResp, SubtitleSubmitReq, SubtitleTaskResp
} from '#shared/lightedit'

export type MockMode = 'off' | 'auto' | 'on'
/** 交付默认：S1 接口全部可用时改为 'off'；开发期 'auto' */
export const LIGHTEDIT_MOCK_MODE: MockMode = 'off'

export function mockMode(): MockMode {
  try {
    const v = localStorage.getItem('lightedit-mock')
    if (v === 'on' || v === 'auto' || v === 'off') return v
  } catch { /* SSR / 隐私模式 */ }
  return LIGHTEDIT_MOCK_MODE
}

/** Nitro 对不存在的 /api 路由回 404，statusMessage 形如「Cannot find any path matching …」/「Page not found」 */
export function isMissingRoute(e: unknown) {
  const err = e as { statusCode?: number; status?: number; data?: { statusMessage?: string; message?: string }; statusMessage?: string }
  const code = err?.statusCode ?? err?.status
  const msg = `${err?.data?.statusMessage ?? ''} ${err?.data?.message ?? ''} ${err?.statusMessage ?? ''}`
  return code === 404 && /cannot find any path|page not found|not found:/i.test(msg)
}

// ------------------------------------------------------------------ 本地存储

interface MockDb { seq: number; tasks: Array<ExportTaskDetail & { createdAtMs: number }>; templates: FontTemplateItem[]; favFonts: FontFavoriteItem[]; favBgm: number[]; bgm: BgmItem[]; subtitles: Record<string, { at: number; resp: SubtitleTaskResp }>; seps: Record<string, { at: number; resp: SeparationTaskResp }> }
const KEY = 'lightedit-mock-db'
function db(): MockDb {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return JSON.parse(raw)
  } catch { /* ignore */ }
  return { seq: 0, tasks: [], templates: [], favFonts: [], favBgm: [], bgm: [], subtitles: {}, seps: {} }
}
function save(d: MockDb) { localStorage.setItem(KEY, JSON.stringify(d)) }
const nowIso = () => new Date().toISOString()

async function personalVideos(): Promise<Array<{ url: string; name: string; cover?: string }>> {
  const assets = await $fetch<any[]>('/api/recreate/assets').catch(() => [])
  return assets.filter(a => a.type === 'video' || /\.mp4/i.test(a.url)).map(a => ({ url: a.url, name: a.name, cover: a.cover }))
}

// ------------------------------------------------------------------ mock 实现

export const mock = {
  async sourceEpisodes(): Promise<SourceEpisodesResp> {
    const vids = await personalVideos()
    return { shortPlayCode: 'mock', shortPlayName: '（mock 正片）', totalEpisodes: vids.length, hookEpisode: Math.min(2, vids.length) || null, episodes: vids.map((v, i) => ({ episodeNum: i + 1, videoUrl: v.url, duration: 12, coverUrl: v.cover ?? null })) }
  },
  async placedMaterials(): Promise<PlacedMaterialsResp> {
    const vids = await personalVideos()
    return { shortPlayCode: 'mock', startDate: '', endDate: '', items: vids.map((v, i) => ({ key: `placed-${i + 1}`, materialId: 90000 + i, materialCode: `M${i}`, appId: 1, name: `mock_placed_${v.name}`, shortName: v.name, channel: 'FB', spend: 1000 * (3 - i), rank: i + 1, videoUrl: v.url, duration: 12, coverUrl: v.cover ?? null })) }
  },
  async bgmList(req: BgmListReq): Promise<PageResp<BgmItem>> {
    const d = db()
    const rows = d.bgm.filter(b => !req.name || b.name.includes(req.name)).map(b => ({ ...b, favorited: d.favBgm.includes(b.id) }))
    rows.sort((a, b) => Number(b.favorited) - Number(a.favorited))
    return { rows: rows.slice((req.pageNum - 1) * req.pageSize, req.pageNum * req.pageSize), total: rows.length }
  },
  async bgmFavorite(id: number, on: boolean) {
    const d = db()
    d.favBgm = on ? [...new Set([...d.favBgm, id])] : d.favBgm.filter(x => x !== id)
    save(d)
    return { ok: true }
  },
  async fontTemplatePage(req: FontTemplatePageReq): Promise<PageResp<FontTemplateItem>> {
    const rows = db().templates
    return { rows: rows.slice((req.pageNum - 1) * req.pageSize, req.pageNum * req.pageSize), total: rows.length }
  },
  async fontTemplateGet(id: number) { return db().templates.find(t => t.id === id)! },
  async fontTemplateSave(req: FontTemplateSaveReq) {
    const d = db()
    if (d.templates.some(t => t.templateName === req.templateName)) throw Object.assign(new Error('已存在同名模板，请修改模板名称'), { data: { statusMessage: '已存在同名模板，请修改模板名称' } })
    const id = ++d.seq
    d.templates.unshift({ id, templateName: req.templateName, fontStyleJson: req.fontStyleJson, createTime: nowIso(), isSystem: false, canDelete: true })
    save(d)
    return { id }
  },
  async fontTemplateDelete(id: number) { const d = db(); d.templates = d.templates.filter(t => t.id !== id); save(d); return { ok: true } },
  async fontFavoriteList() { return db().favFonts },
  async fontFavorite(fontFile: string, on: boolean) {
    const d = db()
    d.favFonts = on ? [{ fontFile, createTime: nowIso() }, ...d.favFonts.filter(f => f.fontFile !== fontFile)] : d.favFonts.filter(f => f.fontFile !== fontFile)
    save(d)
    return { ok: true }
  },
  async subtitleSubmit(req: SubtitleSubmitReq): Promise<SubtitleTaskResp> {
    const d = db()
    const taskNo = `mock-sub-${++d.seq}`
    const items = req.items.map(it => {
      const sentences = []
      for (let t = 0, n = 1; t + 2000 <= it.endMs - it.startMs; t += 2500, n += 1) sentences.push({ startMs: t, endMs: t + 2000, text: `第${n}句台词` })
      return { key: it.key, status: sentences.length ? 'success' as const : 'empty' as const, sentences, errorMessage: null }
    })
    d.subtitles[taskNo] = { at: Date.now(), resp: { taskNo, status: 'done', items } }
    save(d)
    return { taskNo, status: 'processing', items: [] }
  },
  async subtitleGet(taskNo: string): Promise<SubtitleTaskResp> {
    const t = db().subtitles[taskNo]
    if (!t) throw new Error('字幕识别任务不存在')
    return Date.now() - t.at > 2500 ? t.resp : { taskNo, status: 'processing', items: [] }
  },
  async separationCreate(req: SeparationCreateReq): Promise<SeparationTaskResp> {
    const d = db()
    const taskId = `sep_mock_${++d.seq}`
    const len = Math.max(1, Math.round(((req.endTime ?? 5) - (req.startTime ?? 0)) / 0.04))
    const wave = (k: number) => Array.from({ length: len }, (_, i) => Math.abs(Math.sin(i / (6 + k))) * 0.6 + 0.1)
    const resp: SeparationTaskResp = { taskId, inputUrl: req.inputUrl, fileType: req.fileType, status: 'completed', vocalsUrl: req.inputUrl, bgmUrl: req.inputUrl, vocalsWaveform: wave(0), bgmWaveform: wave(3), error: null, createTime: nowIso(), updateTime: nowIso() }
    d.seps[taskId] = { at: Date.now(), resp }
    save(d)
    return { ...resp, status: 'processing', vocalsUrl: null, bgmUrl: null, vocalsWaveform: null, bgmWaveform: null }
  },
  async separationGet(taskId: string): Promise<SeparationTaskResp> {
    const t = db().seps[taskId]
    if (!t) throw new Error('分离任务不存在')
    return Date.now() - t.at > 3000 ? t.resp : { ...t.resp, status: 'processing', vocalsUrl: null, bgmUrl: null, vocalsWaveform: null, bgmWaveform: null }
  },
  async languages(): Promise<LanguageItem[]> {
    return [['en', '英语'], ['zh', '中文'], ['es', '西班牙语'], ['pt', '葡萄牙语'], ['id', '印尼语'], ['th', '泰语'], ['vi', '越南语'], ['ja', '日语'], ['ko', '韩语'], ['fr', '法语'], ['de', '德语'], ['ar', '阿拉伯语']].map(([languageCode, languageName]) => ({ languageCode: languageCode!, languageName: languageName! }))
  },
  async productLines(): Promise<ProductLineItem[]> { return PRODUCT_LINES.map(p => ({ ...p })) },
  async exportCreate(req: RecreateExportSubmitReq) {
    const d = db()
    const dup = d.tasks.find(t => t.request.clientRequestId === req.clientRequestId)
    if (dup) return { id: dup.id, taskNo: dup.taskNo, status: dup.exportStatus }
    const id = ++d.seq
    const taskNo = `EXMOCK${String(id).padStart(6, '0')}`
    const name = `${req.dramaId || 'mock'}_en_FB_designer_${new Date().toISOString().slice(5, 10).replace('-', '')}_srsf-own_ec-${id}-ztec`
    d.tasks.unshift({
      id, taskNo, taskTitle: `${req.dramaId ?? ''} ${req.editorState.shortPlayName ?? ''}`.trim() || taskNo, shortPlayCode: req.dramaId ?? '', shortPlayName: req.editorState.shortPlayName ?? null,
      segmentCount: req.segmentRanges.length, exportStatus: 0, exportStatusText: EXPORT_STATUS_TEXT[0], progress: 0, renderStage: 'queued', createBy: '我', createById: 0, createTime: nowIso(),
      materialName: null, materialId: null, materialIds: [], productLines: [], languageCode: null, languageName: null, materialTag: null, recreateProjectId: req.recreateProjectId,
      videoUrl: null, coverUrl: null, errorMessage: null, resultVideoUrl: null, resultCoverUrl: null, resultMeta: null, defaultMaterialName: name, canReturn: true, canCancelConfirm: false, request: req, createdAtMs: Date.now()
    })
    save(d)
    return { id, taskNo, status: 0 as const }
  },
  /** 模拟渲染：3 秒后导出中，8 秒后待确认 */
  tick(d: MockDb) {
    for (const t of d.tasks) {
      const age = Date.now() - t.createdAtMs
      if (t.exportStatus === 0 && age > 3000) Object.assign(t, { exportStatus: 1, progress: 30, renderStage: 'segments' })
      if (t.exportStatus === 1 && age > 5500) Object.assign(t, { progress: 70, renderStage: 'compose' })
      if (t.exportStatus === 1 && age > 8000) {
        const url = t.request.segmentRanges[0]?.videoUrl ?? null
        Object.assign(t, { exportStatus: 2, progress: 100, renderStage: 'done', videoUrl: url, resultVideoUrl: url })
      }
      t.exportStatusText = EXPORT_STATUS_TEXT[t.exportStatus]
    }
  },
  async exportPage(req: ExportPageReq): Promise<PageResp<ExportTaskRow>> {
    const d = db()
    this.tick(d)
    save(d)
    let rows = d.tasks
    if (req.exportStatuses?.length) rows = rows.filter(t => req.exportStatuses!.includes(t.exportStatus))
    else if (req.exportStatus !== undefined) rows = rows.filter(t => t.exportStatus === req.exportStatus)
    if (req.shortPlayName) rows = rows.filter(t => (t.shortPlayName ?? '').includes(req.shortPlayName!))
    if (req.shortPlayCode) rows = rows.filter(t => t.shortPlayCode.includes(req.shortPlayCode!))
    return { rows: rows.slice((req.pageNum - 1) * req.pageSize, req.pageNum * req.pageSize), total: rows.length }
  },
  async exportDetail(id: number): Promise<ExportTaskDetail> {
    const d = db()
    this.tick(d)
    const t = d.tasks.find(x => x.id === id)
    if (!t) throw new Error('导出任务不存在')
    return t
  },
  async exportConfirm(req: ExportConfirmReq) {
    const d = db()
    const t = d.tasks.find(x => x.id === req.exportTaskId)
    if (!t || t.exportStatus !== 2) throw Object.assign(new Error('仅导出成功状态的任务可以确认入库/退回'), { data: { statusMessage: '仅导出成功状态的任务可以确认入库/退回' } })
    if (req.actionType === 2) {
      t.exportStatus = 5
      save(d)
      return { exportTaskId: t.id, exportStatus: 5 as const, request: t.request, recreateProjectId: t.recreateProjectId, shortPlayName: t.shortPlayName }
    }
    if (!/ztec/i.test(req.materialName)) throw Object.assign(new Error('二创素材名称必须包含 ztec 标记，请修改后重试'), { data: { statusMessage: '二创素材名称必须包含 ztec 标记，请修改后重试' } })
    Object.assign(t, { exportStatus: 4, materialName: applyMaterialTag(req.materialName, null) === req.materialName ? req.materialName : req.materialName, materialTag: req.materialTag, productLines: req.productLines, languageCode: req.languageCode ?? null, materialIds: [70000 + t.id], materialId: 70000 + t.id, canCancelConfirm: true })
    save(d)
    return { exportTaskId: t.id, exportStatus: 4 as const, materialIds: t.materialIds, materialName: t.materialName! }
  },
  async exportCancelConfirm(id: number) {
    const d = db()
    const t = d.tasks.find(x => x.id === id)
    if (!t || t.exportStatus !== 4) throw new Error('仅已入库状态的任务可以取消入库')
    Object.assign(t, { exportStatus: 2, materialIds: [], materialId: null, canCancelConfirm: false })
    save(d)
    return { exportTaskId: id, exportStatus: 2 as const }
  }
}
