import { createTaskHandler } from '../../../aivideo/api'

/** 创建分镜图任务（POST /api/ai-video/pre-roll/image-tasks）：mock 生成分镜拼图候选 */
export default createTaskHandler('STORYBOARD_IMAGE')
