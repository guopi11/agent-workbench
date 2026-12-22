// usage: node le-grep.mjs <file> <regex> [from] [to] [ctx] [outName]
import fs from 'node:fs';
const [, , file, re, from = '1', to = '1e9', ctx = '0', outName = 'le-grep-out'] = process.argv;
const L = fs.readFileSync(file, 'utf8').split('\n');
const r = new RegExp(re);
const out = [];
const c = Number(ctx);
const seen = new Set();
L.forEach((l, i) => {
  const n = i + 1;
  if (n < Number(from) || n > Number(to)) return;
  if (r.test(l)) {
    for (let k = Math.max(0, i - c); k <= Math.min(L.length - 1, i + c); k++) {
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(`${k + 1}: ${L[k].slice(0, 220)}`);
    }
    if (c) out.push('--');
  }
});
fs.writeFileSync(`c:/project2/agent/verify/docker-setup/${outName}.txt`, out.join('\n'));
console.log('lines', out.length);
