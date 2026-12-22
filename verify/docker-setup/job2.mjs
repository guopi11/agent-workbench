import { execFileSync } from 'child_process';
const g = (out, re, ...files) => execFileSync('node', ['c:/project2/agent/verify/docker-setup/av-grep.mjs', out, re, ...files]);
const pl = 'frontend/views/content/deliver/patch-library/';
g('c:/project2/agent/verify/docker-setup/o-g5.txt', 'label=|title:|title=|tab=|placeholder=|<NButton|message\\.(warning|error|success)|fetch[A-Z]\\w+\\(|create[A-Z]\\w+\\(|update[A-Z]\\w+\\(|delete[A-Z]\\w+\\(|max|MAX',
  pl + 'index.vue', pl + 'config.ts', pl + 'modules/upload-patch-modal.vue', pl + 'modules/patch-edit-modal.vue', pl + 'modules/upload-ai-video-modal.vue', pl + 'modules/ai-video-group-list.vue', pl + 'modules/patch-detail-modal.vue', pl + 'modules/add-tag-modal.vue', pl + 'modules/patch-analysis-section.vue');
