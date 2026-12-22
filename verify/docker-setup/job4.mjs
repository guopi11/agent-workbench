import fs from 'fs'; import p from 'path';
const root = 'c:/project2/agent/web';
const skip = new Set(['node_modules', '.git', '.nuxt', '.output', 'dist', '.data', '.cache']);
const o = [];
function w(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const x = p.join(d, e.name); if (e.isDirectory()) { if (!skip.has(e.name)) w(x); } else { let n = 0; try { n = fs.readFileSync(x, 'utf8').split('\n').length } catch { } o.push(p.relative(root, x) + ' ' + n) } } }
w(root);
fs.writeFileSync('c:/project2/agent/verify/docker-setup/o-web.txt', o.join('\n'));
