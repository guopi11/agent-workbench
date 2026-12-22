// 查端口占用与 Windows 保留端口段，结果写 verify/port-info.txt
import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import net from 'node:net'

const run = cmd => { try { return execSync(cmd, { encoding: 'utf8', timeout: 20000 }) } catch (e) { return `ERR ${e.message}` } }
const out = []
out.push('--- netstat 3101/3102/3103/3002 ---')
out.push(run('netstat -ano | findstr /R ":3101 :3102 :3103 :3002"'))
out.push('--- excluded port ranges (tcp) ---')
out.push(run('netsh int ipv4 show excludedportrange protocol=tcp'))
for (const port of [3101, 3102, 3103]) {
  const r = await new Promise(res => {
    const s = net.createServer()
    s.once('error', e => res(`${port}: 绑定失败 ${e.code}`))
    s.listen(port, '127.0.0.1', () => s.close(() => res(`${port}: 可绑定`)))
  })
  out.push(r)
}
writeFileSync('C:/project2/agent/verify/port-info.txt', out.join('\n') + '\n')
console.log('done')
