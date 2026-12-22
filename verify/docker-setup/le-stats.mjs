import fs from 'node:fs';
import path from 'node:path';
const P = 'c:/project2/agent/extracted/lightedit/frontend/views/tool/highlight/light-edit-volc/';
const out = [];
const cat = JSON.parse(fs.readFileSync(P + 'vev-resource-catalog.json', 'utf8'));
for (const [k, v] of Object.entries(cat)) out.push(`catalog ${k}: ${Array.isArray(v) ? v.length : typeof v}`);
out.push('catalog sample word_art: ' + JSON.stringify(cat.word_arts?.[0]));
out.push('catalog fonts: ' + cat.fonts.map(f => `${f.name}(${f.id})`).join(', '));
out.push('catalog effects: ' + cat.effects.map(f => f.name).join(', '));
out.push('catalog text_enter: ' + cat.text_enter_animations.map(f => f.name).join(', '));
out.push('catalog text_out: ' + cat.text_out_animations.map(f => f.name).join(', '));
out.push('catalog text_loop: ' + cat.text_loop_animations.map(f => f.name).join(', '));
const host = new Set();
for (const v of Object.values(cat)) if (Array.isArray(v)) v.forEach(i => { try { host.add(new URL(i.package_url).host); } catch {} });
out.push('catalog hosts: ' + [...host].join(', '));
// word arts
const dir = P + 'word-arts/';
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.json'))) {
  const j = JSON.parse(fs.readFileSync(dir + f, 'utf8'));
  const defs = (j.fDefine || []).map(d => String(d).replace('#define', '').trim());
  const uni = (j.fUniforms || []).map(u => u.name);
  out.push(`wordart ${f}: name=${j.name} keys=${Object.keys(j).join('|')} defines=[${defs.join(',')}] uniforms=${uni.length}`);
}
const one = JSON.parse(fs.readFileSync(dir + 'blackWhiteStroke.json', 'utf8'));
out.push('blackWhiteStroke full: ' + JSON.stringify(one));
// index.vue fonts
const idx = fs.readFileSync(P + 'index.vue', 'utf8').split('\n');
const s = idx.slice(4101, 4196).join('\n');
const fonts = [...s.matchAll(/label: '([^']+)', value: '([^']+)'/g)].map(m => `${m[1]}=${m[2]}`);
out.push(`BASE_FONT_OPTIONS count ${fonts.length}: ${fonts.join('; ')}`);
const fm = idx.slice(15042, 15140).join('\n');
const fmk = [...fm.matchAll(/^\s*'?([A-Za-z0-9_\-]+)'?\s*:/gm)].map(m => m[1]);
out.push(`fontUrlMap count ${fmk.length}`);
const missing = fonts.map(f => f.split('=')[1]).filter(v => !fmk.includes(v));
out.push('BASE fonts without url: ' + missing.join(', '));
fs.writeFileSync('c:/project2/agent/verify/docker-setup/le-stats.txt', out.join('\n'));
console.log('ok');
