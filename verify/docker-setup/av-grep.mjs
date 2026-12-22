// usage: node av-grep.mjs <out> <regex> <file1> [file2...]  (paths relative to extracted/aivideo or absolute)
import fs from 'fs'; import p from 'path';
const [out, re, ...files] = process.argv.slice(2);
const root = 'c:/project2/agent/extracted/aivideo';
const r = new RegExp(re);
let s = '';
for (const f of files) {
  const x = p.isAbsolute(f) ? f : p.join(root, f);
  let t; try { t = fs.readFileSync(x, 'utf8') } catch (e) { s += `ERR ${f}\n`; continue }
  t.split('\n').forEach((l, i) => { if (r.test(l)) s += `${p.basename(f)}:${i + 1}: ${l.trim().slice(0, 240)}\n` });
}
fs.writeFileSync(out, s);
