# index.vue 13143-13863 导入/自动保存/提交
- appendImportedVideos 13139-13181: importedVideoItems = 本批 videos(替换不累加)；allSettled buildProjectVideoSegment；全失败「无法获取所选视频的时长，未导入」；切到 material 标签 + 子页签 ec；时间线已有视频 → replaceVideoTrackKeepingEdits(可撤销)「已导入 N 个视频，替换了时间线上原有的视频；文字、BGM、贴片和打码已保留（M 个取不到时长已跳过）」；否则直接铺「已导入 N 个视频到时间线」；不识别字幕
- watch draftRestoreChecked+seq 13183 → 先恢复草稿再导入
- 二创自动保存 13198-13246: deep watch 视频/文字/图片/BGM/人声/打码/转场/导入视频/分辨率，防抖 1000ms；视频轨为空时删草稿；pagehide 与卸载时 flush
- 外部预览 startExternalPreview / handlePlacedPick(取地址，失败「视频地址为空，无法预览」) / handleEpisodesPick(「所选集数没有可用的正片」)
- 空时间线拖放 handleEmptyTimelineDragOver 落点 0
- watch shortPlayCode → loadRecreateMaterials (分类开时)
- confirmExportTextModeScope 13383: 另一模式有文字时 dialog「仅导出当前文字样式」(当前模式恒 flower 时 normal 组已并入，基本不触发)
- 提交前校验 13437-13525: SEGMENT_END_OVERFLOW_TOLERANCE .5s(兜底集时长时 1s)；探测超时 12s；最多列 3 条；findInvalidSegmentRanges(end<=start)；findSegmentsBeyondVideoDuration；findForeignTaskCandidate(_taskId≠任务)
- toRecreateExportReq 13527: 删 exportSource，加 recreateProjectId；segmentRanges: placed/project 保留 sourceType，placed 的 materialId 转数字，其余删 sourceType/materialId
- handleSubmitExport 13546-13860 流程:
  1 高光场景无任务 ID「缺少任务信息，无法提交导出」；二创无项目 ID「缺少二创项目信息，无法提交导出」；无片段「没有视频片段可导出」
  2 时间无效 error 8s；外来候选「当前素材不属于该识别任务…」；字幕识别中「字幕识别中，请等识别完成后再提交导出」
  3 confirmExportTextModeScope；syncAllTextBoxHeightsForSubmit；submitLoading
  4 超出视频时长校验；persistDraftSnapshot
  5 processTextClipsForSubmit(当前模式组，文字轨禁用则空)
  6 bgmConfigs: BGM+人声(禁用除外) {audioUrl, volume=(vol/100) 4位, startTime 2位, duration=可见时长 2位, loop:false, audioStartTime?(sourceOffset>0, 3位), fadeInDuration?(>0), fadeOutDuration?}
  7 imageConfigs: {url, xPos `${xPos}%`, yPos, width `${sizePercent}%`, startTime, endTime, opacity?(<100 时 0-1 2位)}
  8 transitionByLeftIndex: boundary.index-1
  9 hasAppend=片段>1：startEpisode=第2段 episodeNum, startTime=第2段 startTime, endEpisode=末段 episodeNum, endTime=末段 endTime
  10 reqData: jobId(二创且已用过则 undefined，否则 returnedTaskData.jobId), dramaId=shortPlayCode, candidateId, highlightTaskId, highlightEpisode/Start/End=首段, start/endEpisode/Time, removeEndingTransition=候选._removeEndingTransition!==false, uploadToS3:true, titles?, pictures?=[...images, ...textPictures], bgmList?, mosaics?{coordinateOrigin:'TopLeft', x,y,width,height (toFixed(2) 字符串), startTime,endTime, blurStrength?}, resolution, composeEngine:'volcengine', segmentRanges[{episodeNum,startTime,endTime(2位), volume(4位), fadeInDuration?(1位), fadeOutDuration?, transitionType?, transitionDuration?, placed/project: sourceType,videoUrl,materialId; 二创正片: videoUrl}], fontStyleJson
  11 二创 fetchSubmitRecreateExport(toRecreateExportReq) / 高光 fetchSubmitHighlightExportVolc；error 抛出；成功「已提交导出，可在“确认入库”查看」；不清草稿；二创 jobId 已用；emit('submit')；停留剪辑页
  12 埋点 MATERIAL_EXPORTED success/fail（transitionType/Duration 取 reqData 顶层，实际未赋值 → 未确认/恒 undefined 13820）
