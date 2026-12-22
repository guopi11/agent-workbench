import { createTaskHandler } from '../../../aivideo/api'

/** 创建前贴视频任务（POST /api/ai-video/pre-roll/seedance-tasks）：mock 合成视频，计每日额度 */
export default createTaskHandler('SEEDANCE_VIDEO')
