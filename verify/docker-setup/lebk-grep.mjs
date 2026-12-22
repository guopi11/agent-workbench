// lightedit-backend analysis helper. usage: node lebk-grep.mjs <outfile> <root;root2> <regex> [extRegex]
import fs from 'fs';
import path from 'path';
const [,, out, root, pat, ext = '\\.(java|xml|sql|ts|vue|yml|yaml|py|go|json|properties)$'] = process.argv;
const re = new RegExp(pat);
const extRe = new RegExp(ext);
const res = [];
function walk(d) {
  let ents;
  try {
    if (fs.statSync(d).isFile()) {
      fs.readFileSync(d, 'utf8').split('\n').forEach((l, i) => { if (re.test(l)) res.push(`${d}:${i + 1}: ${l.trim().slice(0, 220)}`); });
      return;
    }
    ents = fs.readdirSync(d, { withFileTypes: true });
  } catch { return; }
  for (const e of ents) {
    if (['node_modules', '.git', 'target', 'dist', '.idea'].includes(e.name)) continue;
    const q = path.join(d, e.name);
    if (e.isDirectory()) walk(q);
    else if (extRe.test(e.name)) {
      let s;
      try { s = fs.readFileSync(q, 'utf8'); } catch { continue; }
      if (s.length > 3_000_000) continue;
      s.split('\n').forEach((l, i) => { if (re.test(l)) res.push(`${q}:${i + 1}: ${l.trim().slice(0, 220)}`); });
    }
  }
}
for (const r of root.split(';')) walk(r);
fs.writeFileSync(path.resolve('c:/project2/agent/verify/docker-setup', out), res.join('\n') + `\n#count=${res.length}\n`);
