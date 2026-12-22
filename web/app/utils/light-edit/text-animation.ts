/**
 * 文字入场 / 出场动画时长规则（animation.doc 10.2 / 10.3）。
 *
 * 入场与出场共用一条时长条，条长 = 文字片段时长：
 *   - 入场时长从左端算，出场时长从右端算，两者之和不超过片段时长；
 *   - 步长 0.1s，每项通常最短 0.1s，不足时按剩余时长限制；
 *   - 首次选择动画默认 0.5s，切换同类效果保留已设置的时长。
 *
 * 内部一律换算成「十分之一秒」的整数计算，避免 0.1 步长的浮点误差（0.30000000000000004）。
 */

/** 首次选择动画时的默认时长（秒） */
export const TEXT_ANIM_DEFAULT_SEC = 0.5;
/** 单项动画通常的最短时长（秒） */
export const TEXT_ANIM_MIN_SEC = 0.1;
/** 时长调节步长（秒） */
export const TEXT_ANIM_STEP_SEC = 0.1;

/** 只用到动画的四个字段，避免依赖 index.vue 里的具体类型 */
export interface TextAnimLike {
  in: string;
  inDuration: number;
  out: string;
  outDuration: number;
}

export type TextAnimKind = 'in' | 'out';

const DEFAULT_TENTHS = Math.round(TEXT_ANIM_DEFAULT_SEC * 10);
const MIN_TENTHS = Math.round(TEXT_ANIM_MIN_SEC * 10);
/** 浮点容差：2.3 秒的片段不能因为算出 22.999999 被向下取成 2.2 秒 */
const EPS = 1e-6;

function toTenths(sec: number) {
  return Math.max(0, Math.round((Number.isFinite(sec) ? sec : 0) * 10));
}

/** 片段时长向下取到 0.1 秒网格，保证入场 + 出场不会超过片段 */
export function getTextAnimLimitTenths(clipDurSec: number) {
  return Math.max(0, Math.floor((Number.isFinite(clipDurSec) ? clipDurSec : 0) * 10 + EPS));
}

/** 片段时长对应的时长条上限（秒，已取到 0.1 网格） */
export function getTextAnimLimitSec(clipDurSec: number) {
  return getTextAnimLimitTenths(clipDurSec) / 10;
}

function hasAnim(preset: string | undefined) {
  return Boolean(preset) && preset !== 'none';
}

/**
 * 某一侧可设置的时长范围（秒）：上限 = 片段时长 - 另一侧已设置的时长；
 * 下限通常 0.1s，剩余不足 0.1s 时按剩余时长。
 */
export function getTextAnimRange(anim: TextAnimLike, kind: TextAnimKind, clipDurSec: number) {
  const limit = getTextAnimLimitTenths(clipDurSec);
  const otherSet = kind === 'in' ? hasAnim(anim.out) : hasAnim(anim.in);
  const otherTenths = otherSet ? toTenths(kind === 'in' ? anim.outDuration : anim.inDuration) : 0;
  const max = Math.max(0, limit - otherTenths);
  return { min: Math.min(MIN_TENTHS, max) / 10, max: max / 10 };
}

/**
 * 把动画时长限制在片段时长以内（裁短、分割、导出前调用）。
 * 本来就放得下时原样返回（不改旧草稿里不在 0.1 网格上的值）；放不下时先压出场、再压入场，
 * 两侧各至少保留 0.1s，片段不足 0.2s 时出场按剩余时长（可能为 0，导出时不下发）。
 */
export function clampTextAnimation<T extends TextAnimLike>(anim: T, clipDurSec: number): T {
  const hasIn = hasAnim(anim.in);
  const hasOut = hasAnim(anim.out);
  if (!hasIn && !hasOut) return anim;
  const inSec = hasIn ? Math.max(0, anim.inDuration || 0) : 0;
  const outSec = hasOut ? Math.max(0, anim.outDuration || 0) : 0;
  if (inSec + outSec <= clipDurSec + EPS) return anim;

  const limit = getTextAnimLimitTenths(clipDurSec);
  let inT = Math.min(toTenths(inSec), limit);
  let outT = Math.min(toTenths(outSec), limit);
  let over = inT + outT - limit;
  if (over > 0) {
    const cut = Math.min(over, Math.max(0, outT - MIN_TENTHS));
    outT -= cut;
    over -= cut;
  }
  if (over > 0) {
    const cut = Math.min(over, Math.max(0, inT - MIN_TENTHS));
    inT -= cut;
    over -= cut;
  }
  if (over > 0) outT = Math.max(0, outT - over);
  return {
    ...anim,
    ...(hasIn ? { inDuration: inT / 10 } : {}),
    ...(hasOut ? { outDuration: outT / 10 } : {})
  };
}

/**
 * 选择 / 取消某一侧的动画后得到的新动画设置：
 *   - 选「无」：只取消这一侧，时长不变（不再参与计算）；
 *   - 从「无」首次选择：默认 0.5s，片段剩余不足时按可用时长；剩余连 0.1s 都没有时，这一侧取 0.1s 并压缩另一侧；
 *   - 同类效果之间切换：保留已设置时长，只在超出片段时长时限制。
 */
export function applyTextAnimPreset<T extends TextAnimLike>(
  anim: T,
  change: { kind: TextAnimKind; preset: string },
  clipDurSec: number
): T {
  const { kind, preset } = change;
  const prev = kind === 'in' ? anim.in : anim.out;
  const next = { ...anim, [kind]: preset } as T;
  if (!hasAnim(preset)) return next;
  if (hasAnim(prev)) return clampTextAnimation(next, clipDurSec);

  const limit = getTextAnimLimitTenths(clipDurSec);
  const otherSet = kind === 'in' ? hasAnim(anim.out) : hasAnim(anim.in);
  let otherT = otherSet ? toTenths(kind === 'in' ? anim.outDuration : anim.inDuration) : 0;
  otherT = Math.min(otherT, limit);
  let selfT = Math.min(DEFAULT_TENTHS, limit - otherT);
  if (selfT < MIN_TENTHS) {
    selfT = Math.min(MIN_TENTHS, limit);
    otherT = Math.max(0, limit - selfT);
  }
  const selfKey = kind === 'in' ? 'inDuration' : 'outDuration';
  const otherKey = kind === 'in' ? 'outDuration' : 'inDuration';
  return {
    ...next,
    [selfKey]: selfT / 10,
    ...(otherSet ? { [otherKey]: otherT / 10 } : {})
  } as T;
}

/**
 * 设置某一侧的时长（拖滑块、输入数值、上下箭头）：按 0.1s 取整并限制在可设置范围内。
 */
export function setTextAnimDuration<T extends TextAnimLike>(
  anim: T,
  change: { kind: TextAnimKind; sec: number },
  clipDurSec: number
): T {
  const { kind, sec } = change;
  const { min, max } = getTextAnimRange(anim, kind, clipDurSec);
  const tenths = Math.min(Math.round(max * 10), Math.max(Math.round(min * 10), toTenths(sec)));
  return { ...anim, [kind === 'in' ? 'inDuration' : 'outDuration']: tenths / 10 } as T;
}

/**
 * 分割文字后的动画（animation.doc 10.3）：左段保留入场、右段保留出场，切口两侧不重复原首尾动画；
 * 时长再按各自的新片段时长限制。
 */
export function splitTextAnimation<T extends TextAnimLike>(anim: T, leftDurSec: number, rightDurSec: number) {
  return {
    left: clampTextAnimation({ ...anim, out: 'none' } as T, leftDurSec),
    right: clampTextAnimation({ ...anim, in: 'none' } as T, rightDurSec)
  };
}
