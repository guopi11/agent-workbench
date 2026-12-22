// 用法：node replace-style.mjs <vue 文件> <新样式文件>；把 <style scoped> 之后的内容整体换成新样式文件的内容
import { readFileSync, writeFileSync } from 'node:fs'
const [file, styleFile] = process.argv.slice(2)
const src = readFileSync(file, 'utf8')
const i = src.indexOf('<style scoped>')
if (i < 0) throw new Error('没有找到 <style scoped>')
writeFileSync(file, src.slice(0, i) + readFileSync(styleFile, 'utf8'))
console.log('ok', file)
