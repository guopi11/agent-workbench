/**
 * AI 视频（素材二创）前端：接口封装、任务创建与轮询。
 * 创建只返回 { taskId, status }，页面按 POLL_INTERVAL_MS 轮询详情直到终态；失败退避 interval × 2^min(n,2)，上限 120 秒。
 */
import {
  POLL_INTERVAL_MS, POLL_MAX_BACKOFF_MS, TERMINAL_STATUSES, AI_VIDEO_ERROR_TEXT, CAPABILITY_FALLBACK_ERROR, ENGLISH_WORD_RE,
  type CapabilityType, type CreateTaskResult, type DramaSearchItem, type QuotaResp, type TaskDetail, type TaskStatus
} from '#shared/aivideo'

/** 创建任务的路径 / 详情路径（与 server/api/ai-video 一一对应） */
export const TASK_PATHS: Record<CapabilityType, string> = {
  PRE_ROLL_TEXT: '/api/ai-video/pre-roll/text-tasks',
  STORYBOARD_IMAGE: '/api/ai-video/pre-roll/image-tasks',
  SEEDANCE_VIDEO: '/api/ai-video/pre-roll/seedance-tasks',
  VOLCANO_NARRATION: '/api/ai-video/drama-recap/volcano-narration-tasks',
  TENCENT_NARRATION: '/api/ai-video/drama-recap/tencent-narration-tasks',
  VOLCANO_SUBTITLE_ERASE: '/api/ai-video/drama-recap/volcano-subtitle-erase-tasks'
}

/** requestId：前缀-uuid（≤ 64） */
export const newRequestId = (prefix: string) => `${prefix}-${crypto.randomUUID()}`.slice(0, 64)

/** 英文词数（与后端 countEnglishWords 同一个正则） */
export const countWords = (text: string) => text.match(ENGLISH_WORD_RE)?.length ?? 0

export const isTerminal = (s: TaskStatus | string) => (TERMINAL_STATUSES as readonly string[]).includes(s)

/**
 * requestId 策略（对齐原版 use-request-id）：每次提交 ensure(payload) 取 id；成功后 settle() 清空；
 * 失败只有「结果不确定」（没有 HTTP 状态、408、≥500）才保留 id，下次提交若参数没变就复用同一个 id（幂等重放），参数变了换新 id。
 * settle 返回「本次是否结果不确定」，界面据此提示「本次提交未确认成功，保留原请求 ID」。
 */
export function useRequestId(prefix: string) {
  let cur: { id: string; sig: string } | null = null
  return {
    ensure(payload: unknown) {
      const sig = JSON.stringify(payload)
      if (!cur || cur.sig !== sig) cur = { id: newRequestId(prefix), sig }
      return cur.id
    },
    settle(err?: unknown): boolean {
      const status = (err as { statusCode?: number; status?: number } | undefined)?.statusCode ?? (err as { status?: number } | undefined)?.status
      const uncertain = !!err && (!status || status === 408 || status >= 500)
      if (!uncertain) cur = null
      return uncertain
    }
  }
}

/** 任务失败文案：稳定错误码 → 文案；未知错误码按能力兜底，不直接展示英文供应商消息 */
export function taskErrorText(t: { capabilityType: CapabilityType; errorCode: string | null; errorMessage: string | null }) {
  if (t.errorCode && AI_VIDEO_ERROR_TEXT[t.errorCode]) return AI_VIDEO_ERROR_TEXT[t.errorCode]
  const m = t.errorMessage ?? ''
  if (m && /[\u4e00-\u9fa5]/.test(m)) return m
  return CAPABILITY_FALLBACK_ERROR[t.capabilityType]
}

/** 剧目完整信息 → 多行文本（剧名、题材、标签、AI 分析要点、梗概），填进「短剧信息」后用户可继续改 */
export function formatDramaInfo(d: DramaSearchItem): string {
  const lines: string[] = [`剧名：${d.title ?? d.dramaId}（${d.dramaId}）`]
  if (d.cmsCategories?.level1) lines.push(`题材：${d.cmsCategories.level1}`)
  if (d.cmsLabels?.length) lines.push(`标签：${d.cmsLabels.join('、')}`)
  const f = d.understanding?.drama_features
  if (f && typeof f === 'object') {
    for (const [k, v] of Object.entries(f)) if (typeof v === 'string' && v.trim()) lines.push(`${k}：${v.trim()}`)
  }
  const summary = d.understanding?.overall_summary ?? d.synopsis
  if (typeof summary === 'string' && summary.trim()) lines.push(`剧情梗概：${summary.trim()}`)
  return lines.join('\n')
}

export function useAiVideoApi() {
  const quota = useState<QuotaResp | null>('aivideo-quota', () => null)
  async function loadQuota() {
    try { quota.value = await $fetch<QuotaResp>('/api/ai-video/quota') } catch { /* 无权限时忽略 */ }
    return quota.value
  }
  const create = (capability: CapabilityType, body: Record<string, unknown>) =>
    $fetch<CreateTaskResult>(TASK_PATHS[capability], { method: 'POST', body })
  const detail = <T extends TaskDetail = TaskDetail>(capability: CapabilityType, taskId: string) =>
    $fetch<T>(`${TASK_PATHS[capability]}/get`, { query: { taskId } })
  const cancel = (taskId: string) => $fetch<any>('/api/ai-video/tasks/cancel', { method: 'POST', body: { taskId } })
  const retryItem = (taskId: string, itemId: string) =>
    $fetch<any>('/api/ai-video/tasks/items/retry', { method: 'POST', body: { taskId, itemId, requestId: newRequestId('retry') } })
  return { quota, loadQuota, create, detail, cancel, retryItem }
}

/**
 * 轮询一个任务到终态。start(capability, taskId) 开始；换任务或卸载时自动停止。
 * 每次详情返回都会更新 task；终态后停止并触发 onDone（额度会变，调用方通常在这里刷新额度）。
 */
export function useTaskPolling<T extends TaskDetail = TaskDetail>(onDone?: (t: T) => void) {
  const api = useAiVideoApi()
  const task = ref<T | null>(null)
  const polling = ref(false)
  const error = ref('')
  let token = 0
  let timer: ReturnType<typeof setTimeout> | null = null

  function stop() {
    token++
    if (timer) clearTimeout(timer)
    timer = null
    polling.value = false
  }

  function start(capability: CapabilityType, taskId: string) {
    stop()
    const mine = token
    polling.value = true
    error.value = ''
    task.value = null
    let failures = 0
    const base = POLL_INTERVAL_MS[capability]
    const tick = async () => {
      try {
        const t = await api.detail<T>(capability, taskId)
        if (mine !== token) return
        failures = 0
        task.value = t
        if (isTerminal(t.status)) {
          polling.value = false
          onDone?.(t)
          return
        }
      } catch (e) {
        if (mine !== token) return
        failures++
        error.value = errorText(e)
        // 任务不存在 / 无权限：重试没有意义
        if ((e as { statusCode?: number })?.statusCode === 404) { polling.value = false; return }
      }
      // 首轮更快一点，让「排队中」很快变成实际进度
      const delay = failures ? Math.min(POLL_MAX_BACKOFF_MS, base * 2 ** Math.min(failures, 2)) : (task.value ? base : 1500)
      timer = setTimeout(tick, Math.min(delay, base))
    }
    void tick()
  }

  /** 手动刷新一次（重试候选后立即看到状态） */
  async function refresh(capability: CapabilityType, taskId: string) {
    task.value = await api.detail<T>(capability, taskId)
    return task.value
  }

  onBeforeUnmount(stop)
  return { task, polling, error, start, stop, refresh }
}

/** 状态 → Naive UI Tag 类型 */
export function statusTagType(s: TaskStatus): 'default' | 'info' | 'success' | 'warning' | 'error' {
  if (s === 'SUCCEEDED') return 'success'
  if (s === 'PARTIAL_FAILED') return 'warning'
  if (s === 'FAILED' || s === 'TIMEOUT' || s === 'SUBMIT_UNKNOWN') return 'error'
  if (s === 'CANCELED') return 'default'
  return 'info'
}
