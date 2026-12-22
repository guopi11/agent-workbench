/**
 * 调试：单独验证某段滤镜图。npx tsx scripts/lightedit-debug.ts
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'

for (const line of readFileSync(path.resolve('.env.s1'), 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line)
  if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!
}

async function main() {
  const { runFfmpeg } = await import('../server/utils/ffmpeg')
  const png = path.resolve('.data/lightedit-try/t1.png')
  const variants: Record<string, string> = {
    a: `[1:v]format=rgba,scale=600:120,loop=loop=-1:size=1:start=0,setpts=N/30/TB+1/TB,trim=end=4[p];[0:v][p]overlay=x=100:y=100:eof_action=pass:enable='between(t,1,4)'[v]`,
    b: `[1:v]format=rgba,scale=600:120,loop=loop=-1:size=1:start=0,setpts=N/30/TB,trim=end=4[p];[0:v][p]overlay=x=100:y=100:eof_action=pass[v]`,
    c: `[1:v]format=rgba,scale=600:120,loop=loop=-1:size=1:start=0[p];[0:v][p]overlay=x=100:y=100:shortest=1[v]`
  }
  for (const [k, g] of Object.entries(variants)) {
    try {
      const r = await runFfmpeg(['-f', 'lavfi', '-i', 'color=c=red:s=1080x1920:r=30:d=5', '-i', png, '-filter_complex', g, '-map', '[v]', '-ss', '2', '-frames:v', '1', '-update', '1', '-y', path.resolve(`.data/dbg-${k}.png`)], { logLevel: 'warning', timeoutMs: 60000 })
      console.log(k, 'ok', r.stderrTail.slice(-500))
    } catch (e) { console.log(k, 'ERR', (e as Error).message.slice(-800)) }
  }
}
main()
