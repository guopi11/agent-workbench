/** 前贴库前端接口封装（对应 server/api/patch-library/**）。 */
import type {
  PatchTagItem, PrerollAiVideoGroupCreateReq, PrerollAiVideoGroupItem, PrerollCreateReq, PrerollDetail, PrerollEditReq, PrerollListItem, PrerollListParams
} from '#shared/aivideo'
import type { PrerollAnalysisLatest, PrerollAnalysisTask } from '~~/server/aivideo/types'

export interface PrerollUploadResult { url: string; videoDuration: number; videoSize: number; fileMd5: string; coverUrl: string | null }

export function usePatchLibrary() {
  const base = '/api/patch-library'
  return {
    list: (q: Partial<PrerollListParams>) => $fetch<{ rows: PrerollListItem[]; total: number }>(`${base}/list`, { query: { ...q, tagIds: q.tagIds?.join(',') } }),
    detail: (id: number) => $fetch<PrerollDetail>(`${base}/${id}/detail`),
    create: (body: PrerollCreateReq) => $fetch<{ id: number }>(`${base}/create`, { method: 'POST', body }),
    edit: (body: PrerollEditReq) => $fetch<{ ok: true }>(`${base}/edit`, { method: 'PUT', body }),
    remove: (id: number) => $fetch<{ ok: true }>(`${base}/${id}`, { method: 'DELETE' }),
    upload(file: File) {
      const fd = new FormData()
      fd.append('file', file, file.name)
      return $fetch<PrerollUploadResult>(`${base}/upload`, { method: 'POST', body: fd })
    },
    searchUploaders: (keyword: string) => $fetch<Array<{ id: number; nickname: string }>>(`${base}/uploader/search`, { query: { keyword } }),
    tags: () => $fetch<PatchTagItem[]>(`${base}/tag/list`),
    addTag: (tagName: string) => $fetch<PatchTagItem>(`${base}/tag/add`, { method: 'POST', body: { tagName } }),
    removeTag: (id: number) => $fetch<{ ok: true }>(`${base}/tag/${id}`, { method: 'DELETE' }),
    groups: (prerollId: number) => $fetch<PrerollAiVideoGroupItem[]>(`${base}/ai-video/groups`, { query: { prerollId } }),
    createGroup: (body: PrerollAiVideoGroupCreateReq) => $fetch<{ id: number }>(`${base}/ai-video/group`, { method: 'POST', body }),
    updateGroup: (body: { id: number; groupName?: string; aiPrompt?: string | null }) => $fetch<{ ok: true }>(`${base}/ai-video/group`, { method: 'PUT', body }),
    removeGroup: (id: number) => $fetch<{ ok: true }>(`${base}/ai-video/group/${id}`, { method: 'DELETE' }),
    removeAiVideo: (id: number) => $fetch<{ ok: true }>(`${base}/ai-video/${id}`, { method: 'DELETE' }),
    analyze: (id: number, body: { outputMode?: 'segments' | 'merged'; force?: boolean }) => $fetch<PrerollAnalysisTask>(`${base}/${id}/analysis`, { method: 'POST', body }),
    latestAnalysis: (id: number) => $fetch<PrerollAnalysisLatest>(`${base}/${id}/analysis/latest`),
    analysisTask: (taskId: string | number) => $fetch<PrerollAnalysisTask>(`${base}/analysis/task/${taskId}`)
  }
}

