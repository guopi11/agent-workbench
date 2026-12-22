import { execFileSync } from 'child_process';
const g = (out, re, ...files) => execFileSync('node', ['c:/project2/agent/verify/docker-setup/av-grep.mjs', out, re, ...files]);
g('c:/project2/agent/verify/docker-setup/o-g3.txt', 'createPreroll|patchCopy|PatchCopy|patchContentType|PatchContentType|prerollType|patchCode|fileMd5|duplicate|重复|tagIds|usageLevel|aiVideoGroup|firstFrame|uploadGroup|maxVideo|MAX_|throw new ServiceException',
  'backend/putin/service/impl/MaterialPrerollServiceImpl.java', 'backend/putin/service/impl/MaterialPrerollAiVideoServiceImpl.java');
g('c:/project2/agent/verify/docker-setup/o-g4.txt', 'url:|export function|export async function|interface |type ',
  'frontend/service/api/content/deliver/patchLibrary.ts');
