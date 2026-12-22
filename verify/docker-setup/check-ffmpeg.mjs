// 检查本机 FFmpeg 构建：版本、所需滤镜与编码器、xfade 转场列表。结果写入 verify/ffmpeg-check.txt
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
const paths = JSON.parse(fs.readFileSync('c:/project2/agent/.runtime/ffmpeg/paths.json', 'utf8'))
const ff = paths.FFMPEG_PATH
const run = args => execFileSync(ff, args, { encoding: 'utf8', maxBuffer: 64 << 20 })
const out = []
out.push(run(['-hide_banner', '-version']).split('\n')[0])
const filters = run(['-hide_banner', '-filters'])
for (const f of ['drawtext', 'xfade', 'gblur', 'boxblur', 'alimiter', 'loudnorm', 'gradients', 'aevalsrc', 'anullsrc', 'amix', 'adelay', 'afade', 'tpad', 'colorchannelmixer', 'overlay', 'astats', 'volumedetect', 'pan', 'concat', 'geq', 'alphamerge', 'subtitles']) {
  out.push(`${f}: ${new RegExp(`\\s${f}\\s`).test(filters) ? 'yes' : 'NO'}`)
}
const enc = run(['-hide_banner', '-encoders'])
for (const e of ['libx264', 'aac', 'libmp3lame', 'png', 'mjpeg', 'pcm_s16le']) out.push(`enc ${e}: ${new RegExp(`\\s${e}\\s`).test(enc) ? 'yes' : 'NO'}`)
const cfg = run(['-hide_banner', '-buildconf'])
out.push(`libfreetype: ${cfg.includes('--enable-libfreetype')}`)
out.push(`libharfbuzz: ${cfg.includes('--enable-libharfbuzz')}`)
out.push(`fontconfig: ${cfg.includes('--enable-fontconfig') || cfg.includes('--enable-libfontconfig')}`)
const xf = run(['-hide_banner', '-h', 'filter=xfade'])
out.push('---- xfade help')
out.push(xf)
out.push('---- gradients help')
out.push(run(['-hide_banner', '-h', 'filter=gradients']))
fs.writeFileSync('c:/project2/agent/verify/ffmpeg-check.txt', out.join('\n'))
