import fs from 'node:fs';
const V = 'c:/project2/agent/extracted/lightedit/frontend/views/tool/highlight/light-edit-volc/index.vue';
const CS = 'c:/project2/agent/extracted/lightedit/frontend/views/tool/highlight/confirm-store/index.vue';
const HL = 'c:/project2/agent/extracted/lightedit/frontend/service/api/tool/highlight.ts';
const out = [];
function find(file, pats) {
  const L = fs.readFileSync(file, 'utf8').split('\n');
  for (const p of pats) {
    const hits = [];
    L.forEach((l, i) => { if (l.includes(p)) hits.push(i + 1); });
    out.push(`${file.split('/').pop()} | ${p} | ${hits.slice(0, 8).join(',')}`);
  }
}
find(V, ['图片不透明度需后端支持', '模糊强度需后端支持', 'AI MediaKit 处理 BGM', 'Q-03', 'Q-04', 'Q-05', 'Q-06', 'Q-08', 'Q-09', 'Q-10', 'Q-11', 'Q-12', 'Q-13', 'Q-14', 'gradualIn', "label: '弹入'", 'transitionConfig:', 'function getSelectedClipRef', 'findMatchingDraftForReturnedTask(taskData: ', 'const highlightEp = ']);
find(CS, ['const pendingCount', 'async function loadLanguageOptions', "import { fetchLanguageList }", 'fetchCandidateList', 'function handleConfirmStore', 'async function handleReturn', 'function handleCancelConfirm', 'const exportStatusMap', 'const PRODUCT_LINE_ID_MAP', 'function getTaskTitle', 'EXPORTING_POLL_INTERVAL =', 'async function checkReturnPermission']);
find(HL, ['线性增益，默认 1', '不透明度 0~1', '模糊强度 0~20', '/system/langManger/list', 'fadeInDuration?: number;']);
fs.writeFileSync('c:/project2/agent/verify/docker-setup/le-verify.txt', out.join('\n'));
const doc = fs.readFileSync('c:/project2/agent/docs/analysis/lightedit-frontend.md', 'utf8');
fs.appendFileSync('c:/project2/agent/verify/docker-setup/le-verify.txt', `\nDOC lines ${doc.split('\n').length} chars ${doc.length}\n`);
console.log('ok');
