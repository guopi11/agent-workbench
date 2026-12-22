import fs from 'node:fs';
const CS = 'c:/project2/agent/extracted/lightedit/frontend/views/tool/highlight/confirm-store/index.vue';
const V = 'c:/project2/agent/extracted/lightedit/frontend/views/tool/highlight/light-edit-volc/index.vue';
const out = [];
function find(file, pats) {
  const L = fs.readFileSync(file, 'utf8').split('\n');
  for (const p of pats) {
    const hits = [];
    L.forEach((l, i) => { if (l.includes(p)) hits.push(i + 1); });
    out.push(`${file.split('/').pop()} | ${p} | ${hits.slice(0, 8).join(',')}`);
  }
}
find(CS, ['params.exportStatus = 1', 'function buildListParams', 'function requestExportPage', 'function requestCancelConfirmExport', 'const filterStatusMap', 'function handleCardClick', 'async function handleOpenReview', '<NModal', 'class="task-list"', 'function handleMaterialTagUpdate', 'function handleProductLinesUpdate', 'watch(materialName', 'const MATERIAL_NAME_LANGUAGE_PATTERN', 'const emit = defineEmits', 'const props = defineProps', 'const PRODUCT_LINE_MATERIAL_TOKEN_MAP', 'function resolveMaterialNameProductLine', 'onBeforeUnmount(stopExportingPoll)', 'function startReturnCheck', 'function fillProjectFromDetail', 'const hasExportingTask', '(active, wasActive)', 'v-for="task in tableData"', 'class="modal-footer-actions"', 'let loadSeq']);
find(V, ['已提交导出，可在', "window.$message?.error((err as Error)?.message", 'reqData.fontStyleJson = buildFontStyleJson', 'const { error } = isRecreateScene.value', 'jobId: isRecreateScene.value', 'removeEndingTransition: sourceCandidate', 'composeEngine: ', 'segmentRanges: editableVideoSegments.value.map', 'const transitionByLeftIndex', 'const hasAppend', 'const imageConfigs', 'const bgmConfigs', 'mosaics:', 'resolution: buildExportResolutionPayload()', 'function toRecreateExportReq', 'async function handleSubmitExport', 'findForeignTaskCandidate(effectiveTaskId)', 'isSubtitleRecognizing.value) {', 'const invalidRangeText', 'const beyondDurationText', 'persistDraftSnapshot();', "if (isRecreateScene.value && !props.recreateProjectId)", 'loop: false', 'syncAllTextBoxHeightsForSubmit();']);
fs.writeFileSync('c:/project2/agent/verify/docker-setup/le-verify2.txt', out.join('\n'));
console.log('ok');
