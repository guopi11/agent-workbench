import { execFileSync } from 'child_process';
const g = (out, re, ...files) => execFileSync('node', ['c:/project2/agent/verify/docker-setup/av-grep.mjs', out, re, ...files]);
const s = 'backend/media-workflow/service/aivideo/';
g('c:/project2/agent/verify/docker-setup/o-g23.txt',
  'export const|export function|syntheticProgressProfiles|taskStageMap',
  'frontend/views/content/deliver/material-recreation/config.ts');
g('c:/project2/agent/verify/docker-setup/o-g24.txt',
  'public boolean tryDispatch|public int dispatchBatch|private int dispatchRetries|private boolean dispatch\\(|catch \\(ProviderSubmitUnknownException|private int concurrency|private String gateKey',
  s + 'orchestrator/AiVideoTaskOrchestrator.java');
g('c:/project2/agent/verify/docker-setup/o-g25.txt',
  'private void recoverExisting|private void validate\\(SeedanceVideoCreateReqDTO|public AiVideoCreateResultDTO create\\(|private SeedanceVideoCreateReqDTO resolve|validate\\(shots, durationSeconds\\)|AiVideoShotValidator.validate',
  s + 'orchestrator/PreRollTextHandler.java', s + 'SeedanceVideoTaskCreator.java', s + 'provider/uuroute/PreRollTextResponseParser.java');
g('c:/project2/agent/verify/docker-setup/o-g26.txt',
  '失败测试|USER_MAX_RUNNING|MOCK_IMAGE_MS|export async function tickGenerateWorker|时间由应用传入|maxCopyChars|CANVAS_LIMITS = |format: opts|export function createChatModel',
  'c:/project2/agent/web/server/recreate/generate.ts', 'c:/project2/agent/web/shared/canvas.ts', 'c:/project2/agent/web/server/utils/llm.ts');
g('c:/project2/agent/verify/docker-setup/o-g27.txt',
  'function getQuotaForCapability|请填写短剧信息|镜头数量必须|function validate',
  'frontend/views/content/deliver/material-recreation/modules/drama-recap-workbench.vue', 'frontend/views/content/deliver/material-recreation/modules/pre-roll-workbench.vue', 'frontend/views/content/deliver/material-recreation/components/shot-editor.vue');
