import { execFileSync } from 'child_process';
const g = (out, re, ...files) => execFileSync('node', ['c:/project2/agent/verify/docker-setup/av-grep.mjs', out, re, ...files]);
g('c:/project2/agent/verify/docker-setup/o-g7.txt', 'header\\(|Header|X-External|Authorization|timeout|Timeout|retry|Retry|code\\s*[!=]=|ServiceException\\(',
  'backend/putin/aivideo/client/AiVideoMediaWorkflowClient.java');
g('c:/project2/agent/verify/docker-setup/o-g8.txt', 'stage|STAGE|"[A-Z_]{6,}"',
  'backend/media-workflow/service/aivideo/orchestrator/TencentNarrationHandler.java', 'backend/media-workflow/service/aivideo/orchestrator/VolcanoSubtitleEraseHandler.java', 'backend/media-workflow/service/aivideo/VolcanoNarrationPersistenceService.java', 'backend/media-workflow/service/aivideo/orchestrator/VolcanoNarrationHandler.java');
g('c:/project2/agent/verify/docker-setup/o-g9.txt', 'canSave|VITE_|save|Save', 'frontend/views/content/deliver/material-recreation/modules/pre-roll-workbench.vue', 'frontend/views/content/deliver/patch-library/index.vue');
