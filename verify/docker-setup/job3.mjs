import { execFileSync } from 'child_process';
const g = (out, re, ...files) => execFileSync('node', ['c:/project2/agent/verify/docker-setup/av-grep.mjs', out, re, ...files]);
const f = (root, nameRe, out, contentRe) => execFileSync('node', ['c:/project2/agent/verify/docker-setup/av-find.mjs', root, nameRe, out, contentRe]);
g('c:/project2/agent/verify/docker-setup/o-g6.txt', 'import|fetch|emit\\(|defineEmits|defineProps|label|title|placeholder|NButton|message\\.|copy|复制|插入|apply|使用',
  'c:/project2/agent/extracted/recreate/frontend/views/content/deliver/derivative-work/components/preroll-reference-panel.vue');
f('C:/project2/shorttv-adsputin-manager/shorttv-adsputin-manager-admin/ruoyi-modules/ruoyi-putin/src/main/java', '\\.java$', 'c:/project2/agent/verify/docker-setup/o-f2.txt', 'recreate/preroll|preroll/references|class RecreatePreroll|PrerollReference');
f('c:/project2/agent/extracted/recreate', '\\.(vue|ts|java)$', 'c:/project2/agent/verify/docker-setup/o-f3.txt', 'preroll-reference-panel|PrerollReferencePanel|patchLibrary|fetchGetPreAdList|material/preroll');
