# index.vue 13863-14363 初始化/退回重做恢复
- watch props.segments immediate 13862: 候选进入 → resetEditorState, buildMaterialItems, 铺第一个, 多素材停素材标签, clearDraft, refine, warmup, 自动识别字幕(auto, 不可撤销；仅二创场景生效)
- 退回重做恢复优先级（watch returnedTaskData immediate 14069）: 分辨率先回显 resolveExportOutputResolution；1 本地草稿 findMatchingDraftForReturnedTask（只扫高光前缀 DRAFT_STORAGE_PREFIX；有 candidateId 严格按它，否则按 highlightTaskId）→ 恢复（⚠ 不恢复 vocalsClips，14089-14101，疑似遗漏）；2 fontStyleJson 内联；3 styleMetadataUrl fetch；4 titles/pictures/bgmList 兜底
- 重建视频轨（非草稿路径）14112-14180: 按 highlightEpisode/Start/End + startEpisode/startTime/endEpisode/endTime；URL 取 taskData.segmentRanges[按 episodeNum].videoUrl || _candidateVideoMap；id=Date.now()+n；⚠ 不还原 sourceType/videoUrl 按段（placed/project 片段会按集号重建）—— 二创退回重做的非草稿路径如何还原外部素材 未确认
- restoreTransitionsFromSegmentRanges 13976: segmentRanges[i].transitionType → 右段 segs[i+1].id；只认火山 key
- applyStyleMetadataToEditor 13997: 文字组、image/bgm/mosaic；不用 meta.transitionClips；写一份本地草稿；50ms 后选中第一条文字
- 兜底 4: titles → TextClip（fontSize% ×480 反算，borderWidth%，region 由 fontAlignMargin/marginBottom 反算，w 90）；bgmList → BgmClip(volume×100, sourceOffset=audioStartTime, fade)；pictures → ImageClip（含文字 PNG 时提示「未找到本地样式草稿,文字动图将作为图片贴片显示…」）
- 提示：「已从本地草稿完整还原编辑状态(保存于 …)」「已恢复上次的样式配置」「已从远端恢复完整样式配置」
