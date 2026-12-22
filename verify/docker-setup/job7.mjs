import { execFileSync } from 'child_process';
const g = (out, re, ...files) => execFileSync('node', ['c:/project2/agent/verify/docker-setup/av-grep.mjs', out, re, ...files]);
const mr = 'frontend/views/content/deliver/material-recreation/';
g('c:/project2/agent/verify/docker-setup/o-g10.txt',
  'const defaultStoryboardRequirements|const defaultVideoRequirements|const textForm|const imageForm|const videoForm|seedanceTargetModelOptions =|voiceStyleOptions =|canAddImageReference =|async function handleCreateText|model: .gpt-5.6-terra|function handleSelectText|async function handleCreateImage|function handleSelectStoryboard|async function handleRetryImage|function buildVideoRequest|async function validateSelectedVirtualPortraits|async function handleCreateVideo|function invalidateAfterText|function restoreTask|const textPolling|const imagePolling|const videoPolling|intervalMs|const canSaveToLibrary|<NStep|resolveInitialSeedanceModel|dreamina-seedance-2.5. : 15|storyboardDescription.value =',
  mr + 'modules/pre-roll-workbench.vue');
g('c:/project2/agent/verify/docker-setup/o-g11.txt',
  'tencentMaxInputCount|tencentMaxTotalDurationMs|const defaultVolcanoRequirements|const defaultTencentRequirements|const volcanoForm|const tencentForm|function validateInputs|function validateTencentScript|function validateTencentVoiceSettings|function buildTaskSubmission|async function handleSubmit|async function handleRetrySegment|function handleReplaceOriginalAsset|intervalMs|watch\\(|20000 \\|\\| durationMs > 1800000|capabilityOptions =',
  mr + 'modules/drama-recap-workbench.vue');
g('c:/project2/agent/verify/docker-setup/o-g12.txt',
  'maxPortrait|deletableStatuses|pollingStatuses|15000\\)|async function handleImageUpload|async function handleVideoUpload|function handleDelete|const columns',
  mr + 'modules/virtual-portrait-library.vue');
g('c:/project2/agent/verify/docker-setup/o-g13.txt',
  'NTabPane|activeModule|TaskHistoryDrawer|function handleRestore',
  mr + 'index.vue');
g('c:/project2/agent/verify/docker-setup/o-g14.txt',
  'export function|const commonAiVideoRules|const backendCodeFallbackMap|const stableTaskErrorMessages|const retryableSubmissionBackendMessages|const capabilityErrorTitles',
  'frontend/service/api/content/deliver/ai-video/error-message.ts');
g('c:/project2/agent/verify/docker-setup/o-g15.txt',
  'public |private static final|throw exception',
  'backend/media-workflow/service/aivideo/AiVideoTaskServiceImpl.java');
