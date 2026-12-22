// usage: node av-cat.mjs out.txt file1 file2 ... (paths relative to extracted/aivideo or absolute)
import fs from 'fs'; import p from 'path';
const [out, ...files] = process.argv.slice(2);
const root = 'c:/project2/agent/extracted/aivideo';
let s = '';
for (const f of files) {
  const x = p.isAbsolute(f) ? f : p.join(root, f);
  s += `\n===== ${f} =====\n`;
  try { s += fs.readFileSync(x, 'utf8').split('\n').map((l, i) => `${i + 1}: ${l}`).join('\n'); } catch (e) { s += 'ERR ' + e.message; }
}
fs.writeFileSync(out, s);
