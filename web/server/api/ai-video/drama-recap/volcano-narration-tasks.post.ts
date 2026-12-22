import { createTaskHandler } from '../../../aivideo/api'

/** 创建火山解说任务（POST /api/ai-video/drama-recap/volcano-narration-tasks）：长视频分片解说，计每日额度 */
export default createTaskHandler('VOLCANO_NARRATION')
