/**
 * 不用 Docker 在本机跑起全部依赖（使用 fetch-runtime.mjs 下载到 agent/.runtime 的免安装组件）：
 *   PostgreSQL :5432（trust 认证，仅监听 127.0.0.1）、Redis :6379、Ollama :11434，
 *   然后拉取模型、迁移、写种子数据、启动 Nuxt 生产构建 :3000。
 * 每一步写入 .runtime/start.log；服务进程分离运行，脚本退出后继续运行。停止：node stop-local.mjs
 */
import { spawn, execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, openSync, writeFileSync } from 'node:fs'
import { createConnection } from 'node:net'
import { fileURLToPath } from 'node:url'

const p = rel => fileURLToPath(new URL(rel, import.meta.url))
const RT = p('../.runtime/')
const WEB = p('../web/')
const logFile = `${RT}start.log`
writeFileSync(logFile, '')
const log = s => appendFileSync(logFile, `[${new Date().toISOString().slice(11, 19)}] ${s}\n`)
const MODEL = process.env.OLLAMA_MODEL || 'qwen3.5:9b'

const portOpen = port => new Promise(r => { const s = createConnection({ port, host: '127.0.0.1' }); s.on('connect', () => { s.destroy(); r(true) }); s.on('error', () => r(false)) })
async function waitPort(port, name, seconds = 60) {
  for (let i = 0; i < seconds; i++) { if (await portOpen(port)) return log(`${name} 已就绪 :${port}`); await new Promise(r => setTimeout(r, 1000)) }
  throw new Error(`${name} 启动超时`)
}
function daemon(name, exe, args, env = {}, cwd = RT) {
  const out = openSync(`${RT}${name}.log`, 'a')
  const child = spawn(exe, args, { cwd, env: { ...process.env, ...env }, detached: true, stdio: ['ignore', out, out], windowsHide: true })
  child.unref()
  writeFileSync(`${RT}${name}.pid`, String(child.pid))
  log(`${name} 已启动 pid=${child.pid}`)
}
function run(name, cmd, args, opts = {}) {
  log(`${name}…`)
  const out = execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], shell: true, ...opts })
  appendFileSync(logFile, out.split('\n').map(l => `    ${l}`).join('\n') + '\n')
}

const env = {
  DATABASE_URL: 'postgresql://agent:agent@127.0.0.1:5432/agent',
  REDIS_URL: 'redis://127.0.0.1:6379/0',
  OLLAMA_BASE_URL: 'http://127.0.0.1:11434',
  OLLAMA_MODEL: MODEL
}

// node start-local.mjs web：只（重新）启动应用，依赖服务保持不动
const WEB_ONLY = process.argv[2] === 'web'

try {
  if (!WEB_ONLY) await startDeps()
  if (!WEB_ONLY) {
    run('数据库迁移', 'npx', ['prisma', 'migrate', 'deploy'], { cwd: WEB, env: { ...process.env, ...env } })
    run('写入种子数据', 'npx', ['tsx', 'prisma/seed.ts'], { cwd: WEB, env: { ...process.env, ...env } })
  }
  if (!(await portOpen(3000))) {
    daemon('web', process.execPath, ['.output/server/index.mjs'], { ...env, PORT: '3000', HOST: '127.0.0.1', NUXT_DATABASE_URL: env.DATABASE_URL, NUXT_REDIS_URL: env.REDIS_URL, NUXT_OLLAMA_BASE_URL: env.OLLAMA_BASE_URL, NUXT_OLLAMA_MODEL: MODEL }, WEB)
    await waitPort(3000, 'Web')
  } else log('Web 已在运行')
  log('ALL_READY http://localhost:3000')
} catch (e) {
  log(`FAILED ${e.message}\n${(e.stdout ?? '').toString()}\n${(e.stderr ?? '').toString()}`)
  process.exit(1)
}

async function startDeps() {
  // ---------------- PostgreSQL
  const pgBin = `${RT}postgres\\pgsql\\bin\\`
  const pgData = `${RT}pgdata`
  if (!(await portOpen(5432))) {
    if (!existsSync(`${pgData}\\PG_VERSION`)) run('初始化数据库目录', `"${pgBin}initdb.exe"`, ['-D', `"${pgData}"`, '-U', 'agent', '--auth=trust', '-E', 'UTF8', '--locale=C'])
    daemon('postgres', `${pgBin}postgres.exe`, ['-D', pgData, '-p', '5432', '-c', 'listen_addresses=127.0.0.1'])
    await waitPort(5432, 'PostgreSQL')
    try { run('创建数据库 agent', `"${pgBin}createdb.exe"`, ['-h', '127.0.0.1', '-U', 'agent', 'agent']) } catch { log('数据库 agent 已存在') }
  } else log('PostgreSQL 已在运行')

  // ---------------- Redis
  if (!(await portOpen(6379))) {
    daemon('redis', `${RT}redis\\redis-server.exe`, ['--port', '6379', '--bind', '127.0.0.1', '--save', '""', '--appendonly', 'no'])
    await waitPort(6379, 'Redis')
  } else log('Redis 已在运行')

  // ---------------- Ollama + 模型
  const ollama = `${RT}ollama\\ollama.exe`
  const ollamaEnv = { OLLAMA_HOST: '127.0.0.1:11434', OLLAMA_MODELS: `${RT}models`, OLLAMA_KEEP_ALIVE: '30m', OLLAMA_FLASH_ATTENTION: '1', OLLAMA_KV_CACHE_TYPE: 'q8_0' }
  mkdirSync(`${RT}models`, { recursive: true })
  if (process.env.LOCAL_LLAMA === '1') {
    // 下载不到 Ollama 时：用 node-llama-cpp 运行 ModelScope 下载的同一份 Qwen GGUF，对外提供 Ollama 兼容接口
    if (!(await portOpen(11434))) {
      daemon('ollama', process.execPath, [p('./llama-ollama.mjs')], { OLLAMA_MODEL: MODEL })
      await waitPort(11434, 'node-llama-cpp（Ollama 兼容）', 300)
    } else log('11434 已被占用，沿用现有服务')
  } else if (process.env.FAKE_LLM === '1') {
    // 没有真实模型时：用按剧本应答的假 Ollama 验证整条链路
    if (!(await portOpen(11434))) {
      daemon('ollama', process.execPath, [p('./fake-ollama.mjs')])
      await waitPort(11434, '假 Ollama')
    } else log('11434 已被占用，沿用现有服务')
  } else {
    if (!(await portOpen(11434))) {
      daemon('ollama', ollama, ['serve'], ollamaEnv)
      await waitPort(11434, 'Ollama')
    } else log('Ollama 已在运行')
    log(`拉取模型 ${MODEL}（首次约 7GB）…`)
    execFileSync(`"${ollama}"`, ['pull', MODEL], { env: { ...process.env, ...ollamaEnv }, stdio: ['ignore', openSync(`${RT}pull.log`, 'a'), openSync(`${RT}pull.log`, 'a')], shell: true })
    log('模型就绪')
  }
}
