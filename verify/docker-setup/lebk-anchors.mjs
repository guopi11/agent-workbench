// Print line numbers for anchor patterns per file (lightedit backend analysis)
import fs from 'fs';
const E = 'c:/project2/agent/extracted/lightedit/backend/';
const O = 'C:/project2/shorttv-adsputin-manager/';
const MW = O + 'media-workflow/module-media-workflow-biz/src/main/java/cn/iocoder/yudao/module/media/workflow/';
const files = {
  svc: [E + 'putin/service/impl/HighlightExportServiceImpl.java', [
    'HIGHLIGHT_CONFIRM_REMARK_PREFIX =', 'static List<String> mapConfirmProductLines', 'private Long doCreateExportTask',
    '二创工作台仅支持火山合成导出', '项目未关联剧目', '识别任务不存在', '识别任务所属剧目与项目关联剧目不一致',
    'List<HighlightExportSubmitReqVO.SegmentRange> episodeRanges', '视频地址不存在，无法导出', '候选片段不存在',
    'String taskNo = "EXP"', 'submitExportTaskVolc', '火山导出提交失败', 'highlightExportTaskMapper.insert(exportTask)',
    'public Long createExportTaskEasy', 'public TableDataInfo<HighlightExportTaskVO> pageList', 'public HighlightExportDetailVO getDetail',
    'srsf-own_yp-%d-auto', 'public HighlightExportSubmitReqVO confirm', '仅导出成功状态的任务', '必须包含 ztec', '请选择细分标签',
    '必须包含 auto', '确认入库时产品线不能为空', '素材名称已存在', '无导出结果视频URL', 'materialOriginService.save(origin)',
    'doConfirmHighlightSegment(', 'task.setExportStatus(HighlightExportStatusEnum.CONFIRMED', 'dispatchMaterialUploadSyncService.syncUploadedMaterials',
    'getActionType() == 2', 'REJECTED.getCode()', 'private void syncAutoMaterialStored', 'public void cancelConfirm', '仅已入库状态的任务可以取消入库',
    'assertOriginsOwnedByCurrentUser(originIds, task);', 'assertNotPushedToMedia(materialIds', 'deleteWithCascade(originIds)',
    'cleanupSysResourceQuietly(seg', 'set(HighlightExportTask::getExportStatus, HighlightExportStatusEnum.SUCCESS', 'private List<Long> resolveConfirmedOriginIds',
    'private void assertOriginsOwnedByCurrentUser', '只能取消本人入库的素材', 'private void assertNotPushedToMedia', '已推送到媒体侧',
    'private Long doConfirmHighlightSegment', 'materialCenterService.batchInsert', 'sysResourceMapper.insert', 'openSearchSyncHelper.syncToOpenSearch',
    'recordDistribute(', 'public void batchExport', 'public List<String> batchDownloadUrls', 'public void assertRecreateTasks',
    'private void validateRecreateSegmentRanges', 'private List<Long> resolveVisibleRecreateProjectIds', 'private JSONArray buildFullSegmentRanges',
    'private String buildVideoUrlV2', 'private String buildVideoUrl(', 'private int parseChannelCode', 'private int calcNextSeq', 'shortPlay.getId());'
  ]],
  ctl: [E + 'putin/controller/HighlightExportController.java', ['@RequestMapping', '@PostMapping("/create")', '@PostMapping("/create-volc")', '@PostMapping("/easy/create")', '@PostMapping("/page")', '@GetMapping("/detail', '@PostMapping("/confirm")', '@PostMapping("/cancelConfirm', '@PostMapping("/batchExport")', '@PostMapping("/batchDownloadUrls")']],
  rctl: [E + 'putin/recreate/controller/RecreateExportController.java', ['@RequestMapping', '@PostMapping("/create")', '@PostMapping("/page")', '@GetMapping("/detail', '@PostMapping("/confirm")', '@PostMapping("/cancelConfirm', '@PostMapping("/batchDownloadUrls")', '不挂菜单权限点']],
  vo: [E + 'putin/domain/vo/HighlightExportSubmitReqVO.java', ['private Long highlightTaskId', 'public static class SegmentRange', 'private Double fadeOutDuration;', 'private List<TitleConfig> titles', 'public static class TitleConfig', 'private String flowerText', 'public static class BgmConfig', 'private String transitionType;', 'public static class Resolution', 'public static class PictureConfig', 'public static class MosaicConfig', 'private Integer blurStrength', 'private String composeEngine']],
  volc: [MW + 'service/HighlightExportVolcServiceImpl.java', ['MAX_FAIL_COUNT =', 'ORPHAN_TIMEOUT_MINUTES =', 'PLAY_URL_WAIT_MINUTES =', 'S3_TRANSFER_TIMEOUT_MINUTES =', 'public String submitExport', '"ev_"', 'composeParams.put("bitrate"', 'composeParams.put("fps"', 'export.setStatus("pending")', 'public void pollPendingExports', 'LIMIT 8', 'public void reconcileExportingExports', 'resetOrphanForRetry(export);', 'private void doExecuteExport', 'fillSourceSize(clips)', 'workflowTaskService.submitTask', 'cloudState.set("overlayTaskId"', 'public boolean onExportTaskCompleted', 'refetchPlayInfo(task, vid)', 'transferCosToS3AndComplete(exportId, volcUrl)', 'done.setStatus("done")', 'private boolean claimS3Transfer', 'private void fillSourceSize', 'private List<Map<String, Object>> buildClips', 'private void buildTxtInfo', 'private void buildBgmInfo', 'private void buildPictureInfo', 'private void buildMosaicInfo', 'private String getEpisodeVideoUrl', 'private void markError(Long id, String msg, Integer attempt)', 'private void resetOrphanForRetry', 'private void retryOrFail']],
  vendor: [MW + 'vendor/volcengine/VolcengineVodVendor.java', ['DEFAULT_TRANSITION_DURATION =', 'DEFAULT_CANVAS_WIDTH =', 'DEFAULT_FONT_SIZE_PX =', 'DEFAULT_DELOGO_SIGMA =', 'private VendorSubmitResult submitDirectEdit', 'setApplication("VideoTrackHighlight")', 'private JSONObject buildEditParam', 'upload.set("SpaceName"', 'kbpsToBps(Integer', 'canvas.set("BackgroundColor"', 'editParam.set("Track", tracks)', 'private JSONArray buildVideoTrack', 'element.set("TargetTime", targetTime);', 'buildDelogoFilter(mosaic', 'buildAudioFadeFilter(clip.get', 'VolcEditResources.transition(', 'extra.add(buildFitTransform', 'private JSONObject buildDelogoFilter', 'private JSONArray buildImageTrack', 'resolveImageHeightPx(img', 'transform.set("Alpha"', 'private JSONArray buildTextTrack', 'element.set("TextRes"', 'resolveFontSizePx(text.get', 'double maxBw', 'BackgroundColor", text.get', 'posY = (int) Math.round(canvasHeight', 'mapAlignType(text.get', 'private JSONArray buildBgmTrack', 'private JSONObject buildVolumeFilter', 'private JSONObject buildAudioFadeFilter', 'private JSONObject buildTrimFilter', 'private JSONObject buildTransitionFilter', 'static String resolveFontType', 'SAME_RATIO_TOLERANCE = ', 'static JSONObject buildFitTransform', 'private JSONArray buildVideoAnimationsFilters', 'private JSONObject buildTextAnimationsFilter', 'double scale = (showMs * 0.9)', 'private String resolveSource', 'private Integer mapAlignType', 'private int resolveFontSizePx', 'private int resolveDelogoSigma', 'private int resolveImageHeightPx', 'private int kbpsToBps', 'private double parsePercent', 'public VendorTaskStatus queryStatus', 'normalized.startsWith("success")', 'private Map<String, Object> fetchPlayInfo(IVodService']],
  res: [MW + 'vendor/volcengine/VolcEditResources.java', ['TRANSITION.put("leafFlip"', 'VIDEO_IN_ANIM.put("slideInRight"', 'TEXT_IN_ANIM.put("circleIn"', 'TEXT_LOOP_ANIM.put("wave"', 'FLOWER_TEXT.put("basic"', 'FONT.put("fzLanTingDaHeiTraditional"', 'aliases.put("gradualIn"', 'static String flowerText']],
  wf: [MW + 'service/WorkflowTaskServiceImpl.java', ['vendor.queryStatus(credential, subTask', 'highlightExportVolcService.onExportTaskCompleted(taskId)', 'vendorParams.put("clips", clips)', '转换 txtInfo → textOverlays', '转换 pictureInfo → imageOverlays', 'vendorParams.put("mosaics"']],
  mwexp: [MW + 'service/HighlightExportServiceImpl.java', ['public void transferCosToS3AndComplete', 'private UploadAndMetadataResult uploadToS3WithMetadata', 'metadata.setFileMd5', 'coverFrameExtractionService.extractCoverFrame']],
  poll: [MW + 'job/HighlightExportPollJob.java', ['@Scheduled', 'tryLock(0, 100', 'pollPendingExports()', 'reconcileExportingExports()']],
  mwpoll: [MW + 'job/MediaWorkflowPollJob.java', ['@Scheduled']],
  adminPoll: [O + 'shorttv-adsputin-manager-admin/ruoyi-modules/ruoyi-job/src/main/java/org/dromara/job/snailjob/putin/highlight/HighlightExportStatusPollJob.java', ['@JobExecutor', 'queryExportStatus(exportId)', '"done".equals(status)', 'resultFileMd5', '"error".equals(status)', '部分片段导出失败', '全部片段导出失败']],
  timeout: [O + 'shorttv-adsputin-manager-admin/ruoyi-modules/ruoyi-job/src/main/java/org/dromara/job/snailjob/putin/highlight/HighlightExportTimeoutMonitorJob.java', ['TIMEOUT_MILLIS =', '@JobExecutor', 'DATE(export_time) = CURDATE()', 'FAIL_ALARM_TTL']],
  ai: [O + 'shorttv-adsputin-manager-admin/ruoyi-modules/ruoyi-putin/src/main/java/org/dromara/putin/service/HighlightAiClient.java', ['@Value("${ai.replication.base-url', 'READ_TIMEOUT_MS =', 'public JSONObject submitExportTaskVolc', 'public JSONObject queryExportStatus', 'public JSONObject createSeparationTask', 'public JSONObject getSeparationTask']],
  bgmCtl: [E + 'putin/controller/BgmController.java', ['@RequestMapping', '/upload', '"/list"', '/global/list', '/detail/{id}', '/replace/{id}', '/rename/{id}', '/delete/{id}', '@PostMapping("/favorite/{id}")', '@DeleteMapping("/favorite/{id}")']],
  bgmSvc: [E + 'putin/service/impl/BgmServiceImpl.java', ['ALLOWED_FORMATS =', 'MAX_NAME_LENGTH =', 'public BgmUploadResponse upload', 'DigestUtil.md5Hex(bytes)', '检测到该 BGM 与', 'String key = "bgm/"', 'probeAudioDuration(bgmFile', 'bgmAsyncService.generateAiName', 'public void rename', 'public void delete', 'public void favorite', 'public BgmUploadResponse replace', 'public BgmDetailVO detail']],
  bgmAsync: [E + 'putin/service/impl/BgmAsyncServiceImpl.java', ['SIMILARITY_THRESHOLD =', 'public void generateAiName', 'public void extractFingerprint', 'private void performGlobalFingerprintComparison', 'private double compareFingerprints']],
  mwBgm: [E + 'media-workflow/controller/admin/BgmController.java', ['@RequestMapping', '/extract-fingerprint', '/probe-duration', '/select', '/test-mix', '"fpcalc", "-raw"']],
  mix: [E + 'media-workflow/service/bgm/BgmMixService.java', ['public String mixBgm', 'afade=t=out', 'amix=inputs=2']],
  sep: [E + 'media-workflow/service/SeparationTaskServiceImpl.java', ['public String createTask', 'submitSeparateVoice(mp3CosUrl)', 'public SeparationTaskDO getTask', 'setIfAbsent(lockKey', 'computeWaveformFromUrl(result', 'private void ffmpegTrimToMp3', 'private String generateTaskId', 'private List<Float> computeRmsWaveform']],
  sepCtl: [E + 'putin/controller/SeparationTaskController.java', ['@RequestMapping', '@PostMapping("/create")', '@GetMapping("/get")']],
  subCtl: [E + 'putin/controller/SubtitleRecognizeController.java', ['@RequestMapping', '@PostMapping("/submit")', '@GetMapping("/get")']],
  subReq: [E + 'putin/domain/request/SubtitleRecognizeRequest.java', ['MAX_ITEMS =', 'private String shortPlayCode', 'private List<Item> items', 'private Long endMs']],
  subSvcP: [E + 'putin/service/impl/SubtitleRecognizeServiceImpl.java', ['private String resolveLanguage']],
  subSvc: [E + 'media-workflow/service/subtitle/SubtitleRecognizeServiceImpl.java', ['MAX_TOTAL_DURATION_MS =', 'public SubtitleRecognizeRespVO submit', 'multiGetCached(cacheKeys)', 'private void validateItems', 'public SubtitleRecognizeRespVO get']],
  subProc: [E + 'media-workflow/service/subtitle/SubtitleRecognizeProcessor.java', ['PADDING_MS =', 'CONCURRENCY =', 'EXTRACTING_TIMEOUT =', 'ASR_TIMEOUT =', 'CACHE_KEY_PREFIX =', 'void process(Long itemId)', 'submitFileTask(', 'public void pollAsrResults', 'SubtitleSentenceBuilder.build', 'public void handleTimeouts']],
  subPoll: [E + 'media-workflow/job/SubtitleRecognizePollJob.java', ['@Scheduled']],
  ftSvc: [E + 'putin/service/impl/HighlightFontTemplateServiceImpl.java', ['SYSTEM_TEMPLATE_CREATOR_ID =', 'public TableDataInfo<HighlightFontTemplateVO> pageList', 'public Long saveTemplate', '已存在同名模板', 'public void deleteTemplate', '系统模板不允许删除']],
  ftCtl: [E + 'putin/controller/HighlightFontTemplateController.java', ['@RequestMapping', '@PostMapping("/page")', '@GetMapping("/{id}")', '@PostMapping("/save")', '@DeleteMapping("/{id}")']],
  ffCtl: [E + 'putin/controller/HighlightFontFavoriteController.java', ['@RequestMapping', '@PostMapping("/favorite")', '@DeleteMapping("/favorite")', '@GetMapping("/favorite/list")']],
  fe: ['c:/project2/agent/extracted/lightedit/frontend/views/tool/highlight/light-edit-volc/index.vue', ['const ENABLE_VOLC_NATIVE_TEXT_EFFECTS', 'function needsBakedPicture', 'function buildTitlesFromClips', 'const fontSizePct =', 'const bgmConfigs: HighlightExportBgmConfig', 'const imageConfigs = exportImageClips', 'uploadToS3: true', 'resolution: buildExportResolutionPayload()', 'segmentRanges: editableVideoSegments.value.map', 'maxDuration: Number.parseFloat(Math.min(VOLC_TRANSITION_MAX_DURATION', 'function buildExportResolutionPayload', 'reqData.fontStyleJson = buildFontStyleJson']],
  tag: ['c:/project2/agent/extracted/lightedit/frontend/views/tool/highlight/confirm-store/material-tag.ts', ['PREFILL_TAIL =', 'TAG_TAIL =']],
  vtr: ['c:/project2/agent/extracted/lightedit/frontend/views/tool/highlight/light-edit-volc/volc-transitions.ts', ['export type VolcTransitionType', 'export const VOLC_TRANSITION_LIST']],
};
const out = [];
for (const [k, [f, pats]] of Object.entries(files)) {
  let lines;
  try { lines = fs.readFileSync(f, 'utf8').split('\n'); } catch (e) { out.push(`${k}: MISSING ${f}`); continue; }
  out.push(`## ${k} (${lines.length}) ${f}`);
  for (const p of pats) {
    const hits = [];
    lines.forEach((l, i) => { if (l.includes(p)) hits.push(i + 1); });
    out.push(`  ${p} => ${hits.slice(0, 6).join(',') || 'NOT FOUND'}`);
  }
}
fs.writeFileSync('c:/project2/agent/verify/docker-setup/lebk-anchors.txt', out.join('\n'));
