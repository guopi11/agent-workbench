import { createTaskHandler } from '../../../aivideo/api'

/** 创建前贴文案任务（POST /api/ai-video/pre-roll/text-tasks）：本地 Qwen 逐个候选生成 */
export default createTaskHandler('PRE_ROLL_TEXT')
