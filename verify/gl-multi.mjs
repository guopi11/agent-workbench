/** 多文件 grep：参数从 verify/gl-multi-job.json 读：{ "root": "...", "exts": [".ts"], "pattern": "正则", "out": "...", "skip": ["node_modules"] } */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
const { root, exts, pattern, out, skip = ['node_modules', '.git', '.nuxt', '.output', 'generated', '.data'] } = JSON.parse(readFileSync('C:/project2/agent/verify/gl-multi-job.json', 'utf8'))
const re = new RegExp(pattern)
const res = []
const walk = dir => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (skip.includes(e.name)) continue
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p)
    else if (exts.some(x => e.name.endsWith(x))) {
      readFileSync(p, 'utf8').split(/\r?\n/).forEach((l, i) => { if (re.test(l)) res.push(`${path.relative(root, p)}:${i + 1}: ${l.trim().slice(0, 200)}`) })
    }
  }
}
walk(root)
writeFileSync(out, res.join('\n') + '\n')
