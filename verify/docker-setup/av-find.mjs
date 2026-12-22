// usage: node av-find.mjs <root> <nameRegex> <out> [contentRegex]
import fs from 'fs'; import p from 'path';
const [root, nameRe, out, contentRe] = process.argv.slice(2);
const nr = new RegExp(nameRe, 'i'); const cr = contentRe ? new RegExp(contentRe) : null;
const res = [];
const skip = new Set(['node_modules', '.git', 'target', 'dist', '.nuxt', '.output', '.idea', 'build']);
function w(d) {
  let list; try { list = fs.readdirSync(d, { withFileTypes: true }) } catch { return }
  for (const e of list) {
    const x = p.join(d, e.name);
    if (e.isDirectory()) { if (!skip.has(e.name)) w(x); continue; }
    if (!nr.test(x)) continue;
    if (!cr) { res.push(x); continue; }
    let t; try { t = fs.readFileSync(x, 'utf8') } catch { continue }
    const lines = t.split('\n');
    lines.forEach((l, i) => { if (cr.test(l)) res.push(`${x}:${i + 1}: ${l.trim().slice(0, 220)}`) });
  }
}
w(root);
fs.writeFileSync(out, res.join('\n'));
