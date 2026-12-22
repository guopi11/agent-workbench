/** 列目录树（带文件大小）写到文件：node verify/ls-tree.mjs <目录> <输出文件> [最大深度] */
import { readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
const [root, out, depthArg] = process.argv.slice(2)
const maxDepth = Number(depthArg ?? 6)
const lines = []
const walk = (dir, depth) => {
  if (depth > maxDepth) return
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '.git') continue
    const p = path.join(dir, e.name)
    if (e.isDirectory()) { lines.push(`${'  '.repeat(depth)}${e.name}/`); walk(p, depth + 1) }
    else lines.push(`${'  '.repeat(depth)}${e.name}  ${Math.round(statSync(p).size / 1024)}K`)
  }
}
walk(root, 0)
writeFileSync(out, lines.join('\n'))
