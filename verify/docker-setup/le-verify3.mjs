import fs from 'node:fs';
const V = 'c:/project2/agent/extracted/lightedit/frontend/views/tool/highlight/light-edit-volc/index.vue';
const L = fs.readFileSync(V, 'utf8').split('\n');
const pats = ['class="edit-preview"', 'class="play-controls"', 'class="tool-panel"', "editorTab === 'material'\" class", "v-show=\"editorTab === 'text'\"", "v-show=\"editorTab === 'bgm'\"", "v-show=\"editorTab === 'effect'\"", "v-show=\"editorTab === 'transition'\"", "v-show=\"editorTab === 'template'\"", 'class="param-panel"', 'class="timeline-panel"', "v-show=\"paramTextTab === 'basic'\"", "v-show=\"paramTextTab === 'anim'\"", "v-show=\"paramTextTab === 'flower'\"", "paramTarget === 'image'", "paramTarget === 'boundary'", '<!-- 特效轨', '<!-- 视频轨 -->', '<!-- 图片轨', ':show="vevPreviewVisible"', 'class="clip-context-menu"', '<!-- 时间线内容区', 'v-if="activePreview" class="material-preview-layer"', 'class="video-stage"', 'v-if="videoSegments.length === 0 && showRecreateCategories"', 'ref="editLayoutRef"', 'titleSize" label="字号"'];
const out = pats.map(p => `${p} | ${L.map((l, i) => (l.includes(p) ? i + 1 : 0)).filter(Boolean).join(',')}`);
fs.writeFileSync('c:/project2/agent/verify/docker-setup/le-verify3.txt', out.join('\n'));
console.log('ok');
