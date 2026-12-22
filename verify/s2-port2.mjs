// 一次性：移植原版参数行组件、试听条到 web/app/components/light-edit/params（S2）
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const SRC = 'C:/project2/agent/extracted/lightedit/frontend/views/tool/highlight'
const DST = 'C:/project2/agent/web/app/components/light-edit/params'
mkdirSync(DST, { recursive: true })
const map = { 'param-number-row.vue': 'ParamNumberRow.vue', 'param-volume-row.vue': 'ParamVolumeRow.vue', 'param-anim-duration-row.vue': 'ParamAnimDurationRow.vue' }
for (const [from, to] of Object.entries(map)) {
  let c = readFileSync(`${SRC}/light-edit-volc/${from}`, 'utf8')
  c = c.replace("from './volume-db'", "from '~/utils/light-edit/volume-db'").replace("from './text-animation'", "from '~/utils/light-edit/text-animation'")
  c = c.replace(/class="min-w-0 flex-1"/g, 'style="flex: 1; min-width: 0"')
  writeFileSync(`${DST}/${to}`, c)
}
writeFileSync('C:/project2/agent/verify/s2-port2.out', 'ok')
