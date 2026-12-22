// 一次性：把原版轻加工里可原样移植的纯计算模块和花字资源拷到 web/app/utils/light-edit/（S2）
import { cpSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = 'C:/project2/agent/extracted/lightedit/frontend/views/tool/highlight'
const DST = 'C:/project2/agent/web/app/utils/light-edit'
mkdirSync(join(DST, 'word-arts/maps'), { recursive: true })
const files = ['volume-db.ts', 'text-animation.ts', 'segment-anchor.ts', 'combo-switch.ts', 'preview-audio-boost.ts',
  'volc-transition-renderer.ts', 'volc-transitions.ts', 'word-art.ts', 'apng-encoder.ts', 'subtitle-recognition.ts']
for (const f of files) cpSync(join(SRC, 'light-edit-volc', f), join(DST, f))
cpSync(join(SRC, 'confirm-store/material-tag.ts'), join(DST, 'material-tag.ts'))
for (const f of readdirSync(join(SRC, 'light-edit-volc/word-arts'))) {
  if (f.endsWith('.json')) cpSync(join(SRC, 'light-edit-volc/word-arts', f), join(DST, 'word-arts', f))
}
for (const f of readdirSync(join(SRC, 'light-edit-volc/word-arts/maps'))) cpSync(join(SRC, 'light-edit-volc/word-arts/maps', f), join(DST, 'word-arts/maps', f))
writeFileSync('C:/project2/agent/verify/s2-port.out', 'ok ' + readdirSync(DST).join(','))
