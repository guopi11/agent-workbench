// 结束正在运行的 fetch-runtime.mjs 进程（只匹配这个脚本名），然后按参数重新启动下载
import { execSync } from 'node:child_process'
const list = execSync('wmic process where "name=\'node.exe\'" get ProcessId,CommandLine /format:csv', { encoding: 'utf8' })
for (const line of list.split(/\r?\n/)) {
  if (!line.includes('fetch-runtime.mjs') || line.includes('kill-fetch')) continue
  const pid = line.trim().split(',').at(-1)
  try { execSync(`taskkill /PID ${pid} /F`, { stdio: 'ignore' }); console.log('killed', pid) } catch { /* 已退出 */ }
}
if (process.argv[2]) console.log(execSync(`node launch.mjs fetch-runtime.mjs ${process.argv.slice(2).join(' ')}`, { cwd: new URL('.', import.meta.url), encoding: 'utf8' }))
