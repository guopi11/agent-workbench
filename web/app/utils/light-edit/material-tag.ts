/**
 * 轻加工 V4 · 二创工作台确认入库：细分标签与素材名称联动（ING-01 / ING-02）。
 *
 * 素材名称格式：短剧ID_语言简称_渠道_设计师_日期_优化部门_ec-序号-细分标签-ztec
 * - 未选标签：…_srsf-own_ec-1-ztec
 * - 选 AI原片：…_srsf-own_ec-1-aiyp-ztec；改选 AI前贴：…_srsf-own_ec-1-aiqt-ztec（替换，不累加）
 */
import type { MaterialTag } from '../../../shared/lightedit';

/** 原版类型名（与契约 MaterialTag 相同） */
type RecreateMaterialTag = MaterialTag;

/** 细分标签选项：右侧灰字为写进名称的代码 */
export const RECREATE_MATERIAL_TAG_OPTIONS: { label: string; value: RecreateMaterialTag }[] = [
  { label: 'AI原片', value: 'aiyp' },
  { label: 'AI前贴', value: 'aiqt' }
];

/** 细分标签代码 → 名称 */
export const RECREATE_MATERIAL_TAG_LABEL: Record<RecreateMaterialTag, string> = Object.fromEntries(
  RECREATE_MATERIAL_TAG_OPTIONS.map(o => [o.value, o.label])
) as Record<RecreateMaterialTag, string>;

/**
 * 预填名称的结尾：后端沿用高光剪辑的命名（如 yp-3-auto），也可能已经是 ec 格式。
 * 序号沿用，结尾统一成 ec-序号-ztec（与原型一致）。
 */
const PREFILL_TAIL = /_(?:ec|yp|hj|tp)-(\d+)(?:-(?:aiyp|aiqt|hj|qt|js))?-(?:auto|ztec)$/;

/** 选择标签时只认约定结尾 ec-序号[-标签]-ztec；用户改过结尾就不再自动改名（ING-02，最终口径见 Q-11） */
const TAG_TAIL = /_ec-(\d+)(?:-(?:aiyp|aiqt))?-ztec$/;

/** 预填名称转成二创格式：…_ec-序号-ztec；不符合结构的保持原样 */
export function toRecreatePrefillName(name: string) {
  return name.replace(PREFILL_TAIL, '_ec-$1-ztec');
}

/** 按细分标签改写名称：在 ztec 前写入标签代码；结尾不是约定结构时返回原名称 */
export function applyMaterialTagToName(name: string, tag: RecreateMaterialTag) {
  const matched = name.match(TAG_TAIL);
  if (!matched) return name;
  return name.replace(TAG_TAIL, `_ec-${matched[1]}-${tag}-ztec`);
}

/** 是否合法的细分标签代码（详情回显用） */
export function isRecreateMaterialTag(value: unknown): value is RecreateMaterialTag {
  return value === 'aiyp' || value === 'aiqt';
}
