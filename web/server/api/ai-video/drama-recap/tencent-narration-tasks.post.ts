import { createTaskHandler } from '../../../aivideo/api'

/** 创建腾讯解说任务（POST /api/ai-video/drama-recap/tencent-narration-tasks）：自动 / 脚本两种模式，计每日额度 */
export default createTaskHandler('TENCENT_NARRATION')
