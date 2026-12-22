import type { Canvas } from '#shared/canvas'

export interface RecreateProjectInfo {
  id: number
  name: string
  description: string | null
  drama: { code: string; name: string } | null
  /** 创建人昵称 */
  createByName: string
  /** 当前用户是否是创建人；同设计组成员和管理员只能只读查看 */
  isOwner: boolean
  editable: boolean
}

/**
 * 项目画布状态：加载、编辑操作、按版本号补拉变更（生成结果状态更新、助手的画布操作）。
 * 原项目用全局 SSE 推送 + 合并补丁；这里简化为每 2 秒按版本号轮询，有变化时整块替换画布。
 */
export function useRecreateProject(projectId: number) {
  const project = ref<RecreateProjectInfo | null>(null)
  const canvas = ref<Canvas | null>(null)
  const version = ref(0)
  const highlight = ref<string[]>([])
  /** 正在提交的画布操作数（项目栏显示「保存中」） */
  const pending = ref(0)
  const savedAt = ref<number | null>(null)
  let timer: ReturnType<typeof setInterval> | null = null

  async function load() {
    const p = await $fetch<any>(`/api/recreate/projects/${projectId}`)
    project.value = p
    canvas.value = p.canvas
    version.value = p.canvasVersion
  }

  async function sync() {
    const r = await $fetch<any>(`/api/recreate/projects/${projectId}/changes`, { query: { after: version.value } })
    if (!r.changed) return
    canvas.value = r.canvas
    version.value = r.version
    const ids = (r.changes ?? []).filter((c: any) => c.source === 'agent').flatMap((c: any) => c.nodeIds)
    if (ids.length) {
      highlight.value = ids
      setTimeout(() => { highlight.value = [] }, 3000)
    }
  }

  async function op(o: Record<string, unknown>) {
    pending.value++
    try {
      const r = await $fetch<any>(`/api/recreate/projects/${projectId}/canvas/ops`, { method: 'POST', body: { op: o } })
      canvas.value = r.canvas
      version.value = r.toVersion
      savedAt.value = Date.now()
      return r
    } finally {
      pending.value--
    }
  }

  /** @param isActive 返回 false 时跳过本轮轮询（页签被切走时不必拉取） */
  function startSync(isActive: () => boolean = () => true) {
    timer ??= setInterval(() => { if (isActive()) sync().catch(() => {}) }, 2000)
  }
  onBeforeUnmount(() => { if (timer) clearInterval(timer) })

  return { project, canvas, version, highlight, pending, savedAt, load, sync, op, startSync }
}
