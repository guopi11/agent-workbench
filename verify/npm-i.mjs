// 安装 node-llama-cpp（npmmirror，跳过源码编译，只用预编译二进制），结果写到 npm-i.log
import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
let out = ''
try {
  out += execSync('npm install node-llama-cpp@3.22.4 --no-audit --no-fund --registry=https://registry.npmmirror.com', {
    cwd: new URL('.', import.meta.url), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, NODE_LLAMA_CPP_SKIP_DOWNLOAD: 'true' }
  })
} catch (e) { out += 'INSTALL_FAILED ' + (e.stdout ?? '') + (e.stderr ?? e.message) }
writeFileSync(new URL('./npm-i.log', import.meta.url), out + '\nDONE')
