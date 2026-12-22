# index.vue 6880-7580
- 剪切：Ctrl+X 只处理视频（至少保留一个）；右键剪切各轨；BGM 剪切/删除后右侧补位
- 删除 deleteClipAt 7028：视频至少保留 1 个；deleteSelectedTimelineClips 7070：全选视频时保留首段；文字多选一起删
- 人声分离 7117-7286: 右键视频片段「人声BGM分离」；同时只一个任务；fetchCreateSeparationTask({inputUrl: seg.videoUrl, fileType:'video', startTime, endTime}) -> taskId；pollSeparationTask 3s 间隔 5min 超时 fetchGetSeparationTask(taskId) -> status completed/failed, vocalsUrl, bgmUrl, vocalsWaveform(JSON string), bgmWaveform, error；结果：人声轨 clip(name `人声 ${label}`, volume100, 对齐片段)；BGM clip(id bgm-sep-*, volume 80, 对齐片段)，冲突 BGM 顺移到其后；原视频片段 volume=0 muted=true
- editorTab 7289: 'material'|'text'|'bgm'|'effect'|'transition'|'template'；recreate 默认 material，否则 text
- textSubType 'image'|'text'
- editBgm* 7295-7318
- loadClipToForm 7330 / writeFormToClip 7378 / handleTextClipSelect 7413（选中带入场动画时重放）/ handleAutoSaveTextClip 7461（表单变动即写回，1s 合并撤销）
- MULTI_TEXT_STYLE_KEYS 7476: 多选只同步改动的样式字段(font,fontSize,fontColor,fontOpacity,letterSpacing,lineSpacing,align,bold,underline,italic,stroke,shadow,background,flowerText,templateId,border*)
- applyTitleStyleDefaults 7527: flower 默认字体 SY_Black；size20 白色；动画默认 {none,1.0,none,1.0}
