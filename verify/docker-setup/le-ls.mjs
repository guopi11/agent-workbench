// usage: node le-ls.mjs <outfile> <root> <nameRegex>
import fs from 'fs';
import path from 'path';
const [,, out, root, pat] = process.argv;
const re = new RegExp(pat, 'i');
const r = [];
function w(d) {
  let ents;
  try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
  for (const f of ents) {
    if (['node_modules', '.git', 'target', 'dist'].includes(f.name)) continue;
    const q = path.join(d, f.name);
    if (f.isDirectory()) w(q);
    else if (re.test(q)) {
      let n = 0;
      try { n = fs.readFileSync(q, 'utf8').split('\n').length; } catch {}
      r.push(q + '\t' + n);
    }
  }
}
w(root);
fs.writeFileSync(out, r.join('\n') + `\n#count=${r.length}\n`);
