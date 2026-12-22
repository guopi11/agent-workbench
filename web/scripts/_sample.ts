import 'dotenv/config'
import { renderCover, renderImage, renderVideo } from '../server/utils/media-synth'
const out = 'c:/project2/agent/verify/sample'
await import('node:fs').then(fs => fs.mkdirSync(out, { recursive: true }))
await renderVideo(`${out}/v.mp4`, {
  width: 540, height: 960, durationSec: 6, title: '自检：替身新娘 EP01', subtitle: "Self-test: it's 50% [ok], a;b",
  voiceLines: [{ startMs: 500, endMs: 3000, text: "她替姐姐嫁进豪门：所有人都在看 He said: 'Don't go.' 100% \\ ok" }], musicStyle: 'romantic'
})
await renderCover(`${out}/v.mp4`, `${out}/cover.jpg`, 1.5)
await renderImage(`${out}/i.png`, { width: 720, height: 1280, title: '图片自检：婚礼现场', subtitle: 'PNG: 50% ok' })
console.log('ok')
