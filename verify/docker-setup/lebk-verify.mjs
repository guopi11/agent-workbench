// Verify a few citation line numbers for the lightedit backend doc
import fs from 'fs';
const out = [];
const show = (tag, file, re) => {
  fs.readFileSync(file, 'utf8').split('\n').forEach((l, i) => { if (re.test(l)) out.push(`${tag} ${i + 1}: ${l.trim().slice(0, 90)}`); });
};
show('res', 'C:/project2/shorttv-adsputin-manager/media-workflow/module-media-workflow-biz/src/main/java/cn/iocoder/yudao/module/media/workflow/vendor/volcengine/VolcEditResources.java', /toRegionId\(String|put\("1182355"|private static String lookup/);
show('ctl', 'c:/project2/agent/extracted/lightedit/backend/putin/controller/HighlightExportController.java', /复用素材删除权限码/);
show('svc', 'c:/project2/agent/extracted/lightedit/backend/putin/service/impl/HighlightExportServiceImpl.java', /listPushedMaterialIds|private void cleanupSysResourceQuietly|taskUpdate = new|syncAutoMaterialWaitingConfirm\(task/);
out.push('doc lines ' + fs.readFileSync('c:/project2/agent/docs/analysis/lightedit-backend.md', 'utf8').split('\n').length);
fs.writeFileSync('c:/project2/agent/verify/docker-setup/lebk-v.txt', out.join('\n'));
