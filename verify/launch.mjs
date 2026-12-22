// 通过 WMI 创建进程运行 node 脚本：新进程不属于当前终端的作业对象，终端关闭或复用都不会把它带走。
// 输出写到 <脚本名>.out。用法：node launch.mjs final.mjs [参数...]
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const dir = fileURLToPath(new URL('.', import.meta.url))
const [script, ...args] = process.argv.slice(2)
const env = Object.entries(process.env).filter(([k]) => ['FAKE_LLM', 'LOCAL_LLAMA', 'OLLAMA_MODEL'].includes(k)).map(([k, v]) => `set ${k}=${v}&& `).join('')
const cmdline = `cmd /c "${env}cd /d ${dir} && "${process.execPath}" ${script} ${args.join(' ')} > ${script}.out 2>&1"`
const out = execFileSync('powershell', ['-NoProfile', '-Command',
  `$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '${cmdline.replace(/'/g, "''")}'; CurrentDirectory = '${dir}' }; "pid=$($r.ProcessId) rc=$($r.ReturnValue)"`
], { encoding: 'utf8' })
console.log(`launched ${script} ${out.trim()}`)
