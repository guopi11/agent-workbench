import { execFileSync } from 'child_process';
const g = (out, re, ...files) => execFileSync('node', ['c:/project2/agent/verify/docker-setup/av-grep.mjs', out, re, ...files]);
const s = 'backend/media-workflow/service/aivideo/';
g('c:/project2/agent/verify/docker-setup/o-g16.txt',
  'PANEL_WIDTH|PANEL_HEIGHT|private Layout layout|private int panelWidth|imageSize = |public String buildPrompt|systemPrompt\\(|userPrompt\\(|targetShotCount\\(|minNarrationWords\\(|maxNarrationWords\\(|ENGLISH_WORD|public static void validate|ROOT_FIELDS|ITEM_FIELDS|REQUIRED_SHOT_FIELDS|array.size\\(\\) != expectedCount|warnings = |fallbackTextModel|normalizeTextModel\\(String|LEGACY_SEEDANCE|DEFAULT_SEEDANCE_MODEL =|DEFAULT_TEXT_MODEL =|response_format|mediaReferences|referenceVoiceDescription|参考音频旁白约束|requirements != null|attemptNo == 1|scheduleRetry\\(task, attempt|prepareRetry|completeSubmitting|terminalTransition|ensureInitialItems|tryAggregateInitial|aggregateExplicitRetry|IMAGE_PROGRESS|counts.succeeded == counts.total|validateImageInput|validateVideoInput|referenceFileCount > 12|参考音频不能作为唯一|15_000L|normalizeUrl|sourceAssetId\\(|voiceId|images.size\\(\\) > 9',
  s + 'StoryboardImagePromptService.java', s + 'PreRollTextPromptService.java', s + 'AiVideoShotValidator.java', s + 'provider/uuroute/PreRollTextResponseParser.java', s + 'model/AiVideoModelOptions.java', s + 'provider/uuroute/UURouteChatAdapter.java', s + 'SeedanceVideoPromptService.java', s + 'orchestrator/PreRollTextHandler.java', s + 'PreRollTextPersistenceService.java', s + 'StoryboardImagePersistenceService.java', s + 'SeedanceVideoTaskCreator.java');
g('c:/project2/agent/verify/docker-setup/o-g17.txt',
  'quotaConsumed =|isCancelable|NOT_SUPPORTED|TOO_LATE|dispatchTaskAfterCommit|String intent = |retryableItem|queueRetry|reopenNarrationRetry|endTime.minusMonths|pageSize \\+ 1|nextCursor|selectByOwnerAndId|withCreationLock|tryLock|findExisting|insertTask|validateMediaInput|DEFAULT_BLANK_DENSITY|detectTencentScriptLanguage|DEFAULT_SCRIPT_UNORDERED',
  s + 'AiVideoTaskServiceImpl.java');
g('c:/project2/agent/verify/docker-setup/o-g18.txt',
  'case PRE_ROLL_TEXT|case STORYBOARD_IMAGE|case SEEDANCE_VIDEO|case VOLCANO_NARRATION|case TENCENT_NARRATION|case VOLCANO_SUBTITLE_ERASE|private List<AiVideoTaskRespVO.TextCandidateRespVO>|private List<AiVideoTaskRespVO.ImageCandidateRespVO>|private List<AiVideoTaskRespVO.SegmentRespVO>|private AiVideoAssetDTO taskVideo',
  'backend/media-workflow/controller/admin/aivideo/AiVideoControllerMapper.java');
g('c:/project2/agent/verify/docker-setup/o-g19.txt',
  'public JsonNode postJson|public JsonNode getJson|public JsonNode cancelTask|UNTRUSTED_IDENTITY_FIELDS|REFUNDABLE_TASK_FAILURE_STATUSES|private void handleTaskFailureQuota|private AiVideoRoute resolveVideoCreateRoute|static boolean isRealPersonSourceError|private void stringifyLongIds|private void rewriteVoicePreviewUrls|LONG_ID_FIELDS =|MAX_IMAGE_BYTES =|MAX_VIDEO_BYTES =',
  'backend/putin/aivideo/service/impl/AiVideoProxyServiceImpl.java');
g('c:/project2/agent/verify/docker-setup/o-g20.txt',
  'VIDEO_CREATE_ROUTES|RESERVE_SCRIPT =|REFUND_NON_BILLABLE_SCRIPT =|public AiVideoQuotaReservation reserve|public CorrectionResult refundTaskQuota|private AiVideoQuotaReservation mapReserveResult|case [0-9] ->|private String quotaKey|private String requestKey|RESERVED_STALE_SECONDS =|REQUEST_TTL_SECONDS =|KEY_TTL_SECONDS =|private AiVideoQuotaVo.QuotaItem quotaItem|quotaItem\\(',
  'backend/putin/aivideo/service/impl/AiVideoVideoQuotaServiceImpl.java');
g('c:/project2/agent/verify/docker-setup/o-g21.txt',
  'public SaveAiVideoPrerollVo saveToLibrary|calculateMd5|setPatchType|saveWithLock|validateTask|SUPPORTED_PRODUCT_LINES',
  'backend/putin/aivideo/service/impl/AiVideoPrerollLibraryServiceImpl.java');
g('c:/project2/agent/verify/docker-setup/o-g22.txt',
  'public Long createPreroll|MD5|existing|prerollType|buildPatchCode',
  'backend/putin/service/impl/MaterialPrerollServiceImpl.java');
