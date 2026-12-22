/**
 * 调试：从视频里按时间点抽帧拼成一张横排缩略图。npx tsx scripts/lightedit-frames.ts <video> <out.png> <t1,t2,...> [envName=s1]
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'

const [video, out, times, envName = 's1'] = process.argv.slice(2)
for (const line of readFileSync(path.resolve(`.env.${envName}`), 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line)
  if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!
}

async function main() {
  const { runFfmpeg } = await import('../server/utils/ffmpeg')
  const ts = times!.split(',').map(Number)
  const sel = ts.map(t => `lt(abs(t-${t})\\,0.017)`).join('+')
  await runFfmpeg(['-i', video!, '-vf', `select='${sel}',scale=270:480,tile=${ts.length}x1`, '-frames:v', '1', '-update', '1', '-y', out!], { logLevel: 'error' })
  console.log('ok', out)
}
main().catch(e => { console.error(e); process.exit(1) })
