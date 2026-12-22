import { execFileSync } from 'child_process';
const f = (root, nameRe, out, contentRe) => execFileSync('node', ['c:/project2/agent/verify/docker-setup/av-find.mjs', root, nameRe, out, contentRe]);
f('c:/project2/agent/web', '\\.(vue|ts|md)$', 'c:/project2/agent/verify/docker-setup/o-f5.txt', '前贴|preroll|Preroll|prerollCopy|copies|layout|menu|NMenu|nav');
f('c:/project2/agent/docs', '\\.md$', 'c:/project2/agent/verify/docker-setup/o-f6.txt', '^#');
