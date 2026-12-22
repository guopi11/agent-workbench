// 完整回归：类型检查 → 停应用 → 构建 → 启动应用 → final.mjs（重置数据 + 冒烟测试 + 扩展测试）
// 结果写入 cycle.log；测试明细在 final.log
import { execSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const here = p => fileURLToPath(new URL(p, import.meta.url))
const LOG = here('./cycle.log')
writeFileSync(LOG, `开始 ${new Date().toISOString()}\n`)
const log = s => appendFileSync(LOG, s + '\n')
const sh = (name, cmd, cwd) => {
  log(`== ${name}`)
  try {
    const out = execSync(cmd, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, FAKE_LLM: '1' } })
    log(out.split('\n').filter(l => !l.includes('vue-router/volar')).slice(-15).join('\n'))
    return true
  } catch (e) {
    log(`FAILED\n${(e.stdout ?? '').toString().split('\n').slice(-40).join('\n')}\n${(e.stderr ?? '').toString().split('\n').filter(l => /error TS|Error:/.test(l)).slice(0, 40).join('\n')}`)
    return false
  }
}

const WEB = here('../web/')
if (!sh('类型检查', 'npx nuxt typecheck', WEB)) process.exit(1)
const pidFile = here('../.runtime/web.pid')
if (existsSync(pidFile)) {
  try { execSync(`taskkill /PID ${readFileSync(pidFile, 'utf8').trim()} /T /F`, { stdio: 'ignore' }) } catch { /* 已退出 */ }
  log('== 已停止旧的 web 进程')
}
if (!sh('构建', 'npx nuxt build', WEB)) process.exit(1)
sh('测试', 'node final.mjs', here('.'))
log(readFileSync(here('./final.log'), 'utf8').split('\n').filter(l => /✗|全部通过|失败|FAILED|FINAL_DONE|==/.test(l)).join('\n'))
log('CYCLE_DONE')
