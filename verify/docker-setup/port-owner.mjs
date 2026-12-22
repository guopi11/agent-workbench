// 查看占用某端口的进程：node port-owner.mjs 3101  → verify/port-owner.txt
import { execSync } from 'node:child_process'
import fs from 'node:fs'
const port = process.argv[2] || '3101'
const out = []
const ns = execSync('netstat -ano', { encoding: 'utf8' }).split('\n').filter(l => l.includes(`:${port} `) && /LISTENING/.test(l))
out.push(...ns)
for (const pid of new Set(ns.map(l => l.trim().split(/\s+/).pop()))) {
  try {
    out.push(execSync(`powershell -NoProfile -Command "(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}') | Select-Object ProcessId,ParentProcessId,Name,CommandLine | Format-List"`, { encoding: 'utf8' }))
  } catch (e) { out.push(`pid ${pid}: ${e.message}`) }
}
fs.writeFileSync('c:/project2/agent/verify/port-owner.txt', out.join('\n') || 'free')
