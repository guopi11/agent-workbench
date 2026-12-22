/**
 * 轻加工接口封装（契约 shared/lightedit.ts，设计文档 §5.2）。
 * 每个函数都经 withMock：mock 开关见 mock-api.ts。
 */
import type {
  BgmItem, BgmListReq, BgmUploadResp, ExportCancelConfirmResp, ExportConfirmReq, ExportConfirmResp, ExportPageReq, ExportReturnResp,
  ExportTaskDetail, ExportTaskRow, FontFavoriteItem, FontTemplateItem, FontTemplatePageReq, FontTemplateSaveReq, LanguageItem, PageResp,
  PlacedMaterialsResp, ProductLineItem, ProjectVideosResp, RecreateExportCreateResp, RecreateExportSubmitReq, SeparationCreateReq,
  SeparationTaskResp, SourceEpisodesResp, SubtitleSubmitReq, SubtitleTaskResp
} from '#shared/lightedit'
import { isMissingRoute, mock, mockMode } from './mock-api'

async function withMock<T>(real: () => Promise<T>, fake: () => Promise<T>): Promise<T> {
  const mode = mockMode()
  if (mode === 'on') return fake()
  if (mode === 'off') return real()
  try {
    return await real()
  } catch (e) {
    if (isMissingRoute(e)) return fake()
    throw e
  }
}

export interface MediaUploadResp { id: string; url: string; kind: string; mime: string; durationMs: number | null; width: number | null; height: number | null; sizeBytes: number; md5: string; hasAudio: boolean; originalName: string }

export const leApi = {
  // ---------------------------------------------------------------- 素材
  projectVideos: (projectId: number) => $fetch<ProjectVideosResp>('/api/recreate/light-edit/project-videos', { query: { projectId } }),
  sourceEpisodes: (projectId: number) => withMock(() => $fetch<SourceEpisodesResp>('/api/recreate/light-edit/source-episodes', { query: { projectId } }), () => mock.sourceEpisodes()),
  placedMaterials: (projectId: number) => withMock(() => $fetch<PlacedMaterialsResp>('/api/recreate/light-edit/placed-materials', { query: { projectId } }), () => mock.placedMaterials()),
  // ---------------------------------------------------------------- 上传（一期已实现）
  mediaUpload(file: Blob, filename: string) {
    const form = new FormData()
    form.append('file', file instanceof File ? file : new File([file], filename, { type: file.type }))
    return $fetch<MediaUploadResp>('/api/media/upload', { method: 'POST', body: form })
  },
  // ---------------------------------------------------------------- BGM
  bgmGlobalList: (req: BgmListReq) => withMock(() => $fetch<PageResp<BgmItem>>('/api/bgm/global/list', { method: 'POST', body: req }), () => mock.bgmList(req)),
  bgmList: (req: BgmListReq) => withMock(() => $fetch<PageResp<BgmItem>>('/api/bgm/list', { method: 'POST', body: req }), () => mock.bgmList(req)),
  bgmUpload: (file: File, name: string, category?: string) => {
    const form = new FormData()
    form.append('file', file)
    form.append('name', name)
    if (category) form.append('category', category)
    return $fetch<BgmUploadResp>('/api/bgm/upload', { method: 'POST', body: form })
  },
  bgmReplace: (id: number, file: File, version: string, replaceReason?: string) => {
    const form = new FormData()
    form.append('file', file)
    form.append('version', version)
    if (replaceReason) form.append('replaceReason', replaceReason)
    return $fetch<BgmUploadResp>(`/api/bgm/replace/${id}`, { method: 'POST', body: form })
  },
  bgmRename: (id: number, newName: string, category?: string) => $fetch<{ ok: true }>(`/api/bgm/rename/${id}`, { method: 'PUT', body: { newName, category } }),
  bgmDelete: (id: number) => $fetch<{ ok: true }>(`/api/bgm/delete/${id}`, { method: 'DELETE' }),
  bgmFavorite: (id: number, on: boolean) => withMock(() => $fetch<{ ok: true }>(`/api/bgm/favorite/${id}`, { method: on ? 'POST' : 'DELETE' }), () => mock.bgmFavorite(id, on)),
  // ---------------------------------------------------------------- 字体模板 / 收藏
  fontTemplatePage: (req: FontTemplatePageReq) => withMock(() => $fetch<PageResp<FontTemplateItem>>('/api/font-template/page', { method: 'POST', body: req }), () => mock.fontTemplatePage(req)),
  fontTemplateGet: (id: number) => withMock(() => $fetch<FontTemplateItem>(`/api/font-template/${id}`), () => mock.fontTemplateGet(id)),
  fontTemplateSave: (req: FontTemplateSaveReq) => withMock(() => $fetch<{ id: number }>('/api/font-template/save', { method: 'POST', body: req }), () => mock.fontTemplateSave(req)),
  fontTemplateDelete: (id: number) => withMock(() => $fetch<{ ok: true }>(`/api/font-template/${id}`, { method: 'DELETE' }), () => mock.fontTemplateDelete(id)),
  fontFavoriteList: () => withMock(() => $fetch<FontFavoriteItem[]>('/api/font-favorite/favorite/list'), () => mock.fontFavoriteList()),
  fontFavorite: (fontFile: string, on: boolean) => withMock(() => $fetch<{ ok: true }>('/api/font-favorite/favorite', { method: on ? 'POST' : 'DELETE', body: { fontFile } }), () => mock.fontFavorite(fontFile, on)),
  // ---------------------------------------------------------------- 字幕 / 人声分离
  subtitleSubmit: (req: SubtitleSubmitReq, signal?: AbortSignal) => withMock(() => $fetch<SubtitleTaskResp>('/api/subtitle/task/submit', { method: 'POST', body: req, signal }), () => mock.subtitleSubmit(req)),
  subtitleGet: (taskNo: string, signal?: AbortSignal) => withMock(() => $fetch<SubtitleTaskResp>('/api/subtitle/task/get', { query: { taskNo }, signal }), () => mock.subtitleGet(taskNo)),
  separationCreate: (req: SeparationCreateReq) => withMock(() => $fetch<SeparationTaskResp>('/api/separation/task/create', { method: 'POST', body: req }), () => mock.separationCreate(req)),
  separationGet: (taskId: string) => withMock(() => $fetch<SeparationTaskResp>('/api/separation/task/get', { query: { taskId } }), () => mock.separationGet(taskId)),
  // ---------------------------------------------------------------- 导出 / 确认入库
  exportCreate: (req: RecreateExportSubmitReq) => withMock(() => $fetch<RecreateExportCreateResp>('/api/recreate/export/create', { method: 'POST', body: req }), () => mock.exportCreate(req)),
  exportPage: (req: ExportPageReq) => withMock(() => $fetch<PageResp<ExportTaskRow>>('/api/recreate/export/page', { method: 'POST', body: req }), () => mock.exportPage(req)),
  exportDetail: (id: number) => withMock(() => $fetch<ExportTaskDetail>(`/api/recreate/export/detail/${id}`), () => mock.exportDetail(id)),
  exportConfirm: (req: ExportConfirmReq & { actionType: 1 }) => withMock(() => $fetch<ExportConfirmResp>('/api/recreate/export/confirm', { method: 'POST', body: req }), () => mock.exportConfirm(req) as Promise<ExportConfirmResp>),
  exportReturn: (exportTaskId: number) => withMock(() => $fetch<ExportReturnResp>('/api/recreate/export/confirm', { method: 'POST', body: { exportTaskId, actionType: 2 } }), () => mock.exportConfirm({ exportTaskId, actionType: 2 }) as Promise<ExportReturnResp>),
  exportCancelConfirm: (id: number) => withMock(() => $fetch<ExportCancelConfirmResp>(`/api/recreate/export/cancel-confirm/${id}`, { method: 'POST' }), () => mock.exportCancelConfirm(id)),
  // ---------------------------------------------------------------- 字典
  languages: () => withMock(() => $fetch<LanguageItem[]>('/api/languages'), () => mock.languages()),
  productLines: () => withMock(() => $fetch<ProductLineItem[]>('/api/product-lines'), () => mock.productLines())
}

/** 转成原版 flat 风格 { data, error }（字幕识别器用） */
export async function flat<T>(p: Promise<T>): Promise<{ data: T | null; error: unknown }> {
  try {
    return { data: await p, error: null }
  } catch (error) {
    return { data: null, error }
  }
}
