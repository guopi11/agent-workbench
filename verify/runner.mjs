/**
 * 常驻任务执行器：扫描 jobs/*.job（内容为一行命令，工作目录为 verify/），按文件名顺序逐个执行，
 * 输出写 jobs/<名字>.out，结束写 jobs/<名字>.done（含退出码与耗时）。每秒写一次心跳 jobs/_heartbeat。
 * 用锁文件保证只有一个实例；已有 .done 的任务不会重复执行。
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const DIR = fileURLToPath(new URL('./jobs/', import.meta.url))
const HERE = fileURLToPath(new URL('.', import.meta.url))
mkdirSync(DIR, { recursive: true })
const LOCK = `${DIR}_runner.lock`
if (existsSync(LOCK)) {
  const pid = Number(readFileSync(LOCK, 'utf8'))
  try { process.kill(pid, 0); console.log(`runner already running pid=${pid}`); process.exit(0) } catch { /* 旧锁已失效 */ }
}
writeFileSync(LOCK, String(process.pid))

let busy = false
setInterval(() => writeFileSync(`${DIR}_heartbeat`, `${new Date().toISOString()} pid=${process.pid} busy=${busy}`), 1000)

function next() {
  if (busy) return
  const job = readdirSync(DIR).filter(f => f.endsWith('.job')).sort().find(f => !existsSync(`${DIR}${f.replace(/\.job$/, '.done')}`))
  if (!job) return
  const name = job.replace(/\.job$/, '')
  const cmd = readFileSync(`${DIR}${job}`, 'utf8').trim()
  busy = true
  const t0 = Date.now()
  const out = openSync(`${DIR}${name}.out`, 'w')
  const child = spawn(cmd, { cwd: HERE, shell: true, stdio: ['ignore', out, out], windowsHide: true, env: { ...process.env } })
  child.on('exit', code => {
    writeFileSync(`${DIR}${name}.done`, `exit=${code} seconds=${((Date.now() - t0) / 1000).toFixed(1)} at=${new Date().toISOString()}`)
    busy = false
  })
}
setInterval(next, 1000)
