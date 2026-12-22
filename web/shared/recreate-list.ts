/** 二创任务列表（GET /api/recreate/projects/page）一行的数据 */
export interface RecreateProjectRow {
  projectId: number
  projectName: string
  shortPlayCode: string | null
  shortPlayName: string | null
  coverUrl: string | null
  /** 该项目累计消耗的积分（冻结 + 退回） */
  pointsConsumed: number
  createById: number
  createByName: string
  /** 当前用户是不是创建人；非创建人只能复制 */
  isOwner: boolean
  /** 是否由「复制项目」产生 */
  isCopy: boolean
  sourceProjectId: number | null
  sourceDesignerName: string | null
  contentUpdateTime: string
}

export interface RecreateProjectPage {
  total: number
  rows: RecreateProjectRow[]
}

export interface RecreateDesigner {
  id: number
  name: string
  isMe: boolean
}
