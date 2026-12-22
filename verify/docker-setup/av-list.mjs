import fs from 'fs'; import p from 'path';
const root = process.argv[2] || 'c:/project2/agent/extracted/aivideo';
const out = process.argv[3] || 'c:/project2/agent/verify/docker-setup/av-files.txt';
const o = [];
function w(d) { for (const f of fs.readdirSync(d)) { const x = p.join(d, f); const s = fs.statSync(x); if (s.isDirectory()) w(x); else { let n = 0; try { n = fs.readFileSync(x, 'utf8').split('\n').length } catch { } o.push(p.relative(root, x) + ' ' + n) } } }
w(root);
fs.writeFileSync(out, o.join('\n'));
