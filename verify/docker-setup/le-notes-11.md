# index.vue 10460-11404 转场预览/内联转场
- playerControlState 10468: 素材预览中显示预览的时间
- BGM 试听 useBgmPreview 10491: 与播放器互斥；离开 BGM 标签暂停试听（保留进度）
- 降级：WebGL 不可用或 CORS 不可读 → CSS 交叉淡化(transitionBlendProgress)
- probeCorsReadable 10527 按 origin 缓存；probeVideoProxyPlayable 10581；resolveTransitionSource 10621: OSS(二创/已投放) 无 CORS → 同源视频代理 getVideoProxyUrl
- 内联转场 10631-11147: 主播放到切点自动出效果。时间对齐「xfade 重叠语义」：progress 0→1 对应 左片 currentTime (endTime-duration)→endTime，右片从 startTime 播 duration；blendStart = max(start, end-duration)；原声交叉淡化；WebGL 渲染 from/to 两个隐藏 video 到 canvas；失败退 CSS；未就绪不等待，段尾普通切
  - 交接期 handoff: to 层继续播，主 video 后台 load+seek，就位后切回，超时 4s
  - 预加载：进入片段即预加载下一段（watch currentSegmentIndex & 下一段变化, flush post），兜底提前 3s (INLINE_PRELOAD_LEAD)
- startTransitionPreview 11242: 「专门预览」切点前约 1s(VOLC_TRANSITION_PREVIEW_PADDING) → 转场 → 切点后约 1s；phase lead/blend/tail；结束后从预览结束位置继续播 (finishTransitionPreview)
- ⚠ 预览为 gl-transitions 近似，不等于火山成片；UI 需保留「以火山成片为准」提示
