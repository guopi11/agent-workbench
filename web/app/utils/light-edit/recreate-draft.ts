/**
 * 二创工作台轻加工的本地草稿（原版 V/recreate-draft.ts + index.vue 草稿读写，改成纯函数）。
 *
 * - key：一个项目一份 `recreate-light-edit-draft-volcengine-project-<projectId>`（与原版一致，换环境后旧草稿仍可读）
 * - 内容：EditorState（与导出请求里的 editorState 同一结构，含视频轨、人声轨）
 * - 过期：savedAt 超过 24 小时的在编辑器挂载时删除，解析失败的也删
 */
import type { EditorState } from '../../../shared/lightedit'

export const RECREATE_DRAFT_STORAGE_PREFIX = 'recreate-light-edit-draft-volcengine-'
/** 原版高光剪辑草稿前缀：过期清理时一起清（同一浏览器跑过旧版的残留） */
export const HIGHLIGHT_DRAFT_STORAGE_PREFIX = 'highlight-light-edit-draft-volcengine-'
export const DRAFT_EXPIRE_MS = 24 * 60 * 60 * 1000

/** 存储接口（浏览器传 localStorage；单测传内存实现） */
export interface DraftStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
  readonly length: number
  key(index: number): string | null
}

function defaultStorage(): DraftStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function getRecreateDraftKey(projectId: number) {
  return `${RECREATE_DRAFT_STORAGE_PREFIX}project-${projectId || 0}`
}

function isUsable(draft: unknown, now: number): draft is EditorState {
  if (!draft || typeof draft !== 'object') return false
  const { videoSegments, savedAt } = draft as { videoSegments?: unknown; savedAt?: unknown }
  return Array.isArray(videoSegments) && videoSegments.length > 0 && typeof savedAt === 'number' && now - savedAt <= DRAFT_EXPIRE_MS
}

/** 该项目是否有进行中的轻加工：本地有未过期、视频轨不为空的草稿（轻加工页签据此可点） */
export function hasRecreateLightEditDraft(projectId: number, storage = defaultStorage(), now = Date.now()) {
  if (!projectId || !storage) return false
  try {
    const raw = storage.getItem(getRecreateDraftKey(projectId))
    return raw ? isUsable(JSON.parse(raw), now) : false
  } catch {
    return false
  }
}

/** 读本项目草稿；过期 / 损坏 / 视频轨为空返回 null */
export function loadRecreateDraft(projectId: number, storage = defaultStorage(), now = Date.now()): EditorState | null {
  if (!projectId || !storage) return null
  try {
    const raw = storage.getItem(getRecreateDraftKey(projectId))
    if (!raw) return null
    const draft = JSON.parse(raw)
    return isUsable(draft, now) ? draft : null
  } catch {
    return null
  }
}

/** 写草稿；视频轨为空时删除草稿（原版：视频轨清空时删除）。写入失败（配额满）返回 false */
export function saveRecreateDraft(projectId: number, state: EditorState, storage = defaultStorage()): boolean {
  if (!projectId || !storage) return false
  const key = getRecreateDraftKey(projectId)
  try {
    if (!state.videoSegments.length) {
      storage.removeItem(key)
      return true
    }
    storage.setItem(key, JSON.stringify({ ...state, savedAt: state.savedAt || Date.now() }))
    return true
  } catch {
    return false
  }
}

export function removeRecreateDraft(projectId: number, storage = defaultStorage()) {
  storage?.removeItem(getRecreateDraftKey(projectId))
}

/** 清理过期草稿（两个前缀都清，解析失败的也删）；返回删掉的 key */
export function cleanExpiredDrafts(storage = defaultStorage(), now = Date.now()): string[] {
  if (!storage) return []
  const keys: string[] = []
  for (let i = 0; i < storage.length; i += 1) {
    const k = storage.key(i)
    if (k && (k.startsWith(RECREATE_DRAFT_STORAGE_PREFIX) || k.startsWith(HIGHLIGHT_DRAFT_STORAGE_PREFIX))) keys.push(k)
  }
  const removed: string[] = []
  for (const k of keys) {
    let expired = true
    try {
      const d = JSON.parse(storage.getItem(k) || 'null')
      expired = !d || typeof d.savedAt !== 'number' || now - d.savedAt > DRAFT_EXPIRE_MS
    } catch {
      expired = true
    }
    if (expired) {
      storage.removeItem(k)
      removed.push(k)
    }
  }
  return removed
}
