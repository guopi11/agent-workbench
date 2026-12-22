/**
 * 音量 dB 与内部百分比的换算（需求「音量调整」3.2 / 3.5）。
 *
 * 内部仍按百分比存（100 = 原音量，0 = 静音），与草稿、导出（volume / 100 即线性增益）保持同一口径：
 *   - 老草稿不用迁移：原 0% 自然显示为 -∞dB，其余按 20·log10(百分比 / 100) 换算
 *   - +20dB 对应 1000%（线性增益 10）
 * 界面只认 dB：滑杆范围 [VOLUME_DB_MIN, VOLUME_DB_MAX]，拖到最左端即静音（-∞dB）。
 */

/** 滑杆最左端；小于等于它一律视为静音（-∞dB）。有限负值与 -∞ 的映射待产品确认（Q-03 / Q-08） */
export const VOLUME_DB_MIN = -60;
/** 音量上限 +20dB */
export const VOLUME_DB_MAX = 20;
/** 步长 0.1dB：滑杆、上下箭头都按它走 */
export const VOLUME_DB_STEP = 0.1;
/** 拖滑杆离 0dB 不到 0.5 时自动停在 0dB */
export const VOLUME_DB_SNAP = 0.5;

/** 保留一位小数，避免 0.1 步长累加出 2.9999999 */
function roundDb(db: number): number {
  return Math.round(db * 10) / 10;
}

/** 夹到合法范围：超过上限取上限，到达或低于下限视为静音 */
export function clampDb(db: number): number {
  if (!Number.isFinite(db)) return db > 0 ? VOLUME_DB_MAX : Number.NEGATIVE_INFINITY;
  if (db <= VOLUME_DB_MIN) return Number.NEGATIVE_INFINITY;
  return Math.min(VOLUME_DB_MAX, roundDb(db));
}

/** 内部百分比 → dB（0% 为 -∞dB） */
export function dbFromPercent(percent: number): number {
  if (!Number.isFinite(percent) || percent <= 0) return Number.NEGATIVE_INFINITY;
  return clampDb(20 * Math.log10(percent / 100));
}

/** dB → 内部百分比（-∞dB 为 0%） */
export function percentFromDb(db: number): number {
  const clamped = clampDb(db);
  if (!Number.isFinite(clamped)) return 0;
  return 100 * 10 ** (clamped / 20);
}

/** 滑杆位置：静音停在最左端 */
export function sliderFromDb(db: number): number {
  return Number.isFinite(db) ? db : VOLUME_DB_MIN;
}

/** 滑杆读数 → dB：最左端为静音，靠近 0dB 时吸附到 0dB */
export function dbFromSlider(value: number): number {
  if (value <= VOLUME_DB_MIN) return Number.NEGATIVE_INFINITY;
  if (Math.abs(value) < VOLUME_DB_SNAP) return 0;
  return clampDb(value);
}

/** 显示文字：-∞dB / 0dB / +3dB / -6.5dB */
export function formatDb(db: number): string {
  if (!Number.isFinite(db)) return '-∞dB';
  const rounded = roundDb(db);
  if (rounded === 0) return '0dB';
  const text = Number.isInteger(rounded) ? String(Math.abs(rounded)) : Math.abs(rounded).toFixed(1);
  return `${rounded > 0 ? '+' : '-'}${text}dB`;
}

/**
 * 解析输入框文字：带不带单位都可以（"3"、"+3dB"、"-6.5 db"），"-∞" / "-inf" 视为静音。
 * 无效内容返回 null，由调用方恢复原值。
 */
export function parseDbInput(text: string): number | null {
  const normalized = text.trim().toLowerCase().replace(/db$/, '').trim();
  if (!normalized) return null;
  if (['-∞', '∞', '-inf', '-infinity'].includes(normalized)) return Number.NEGATIVE_INFINITY;
  if (!/^[+-]?\d+(\.\d+)?$/.test(normalized)) return null;
  return clampDb(Number(normalized));
}

/**
 * 网页预览用的媒体元素音量（0~1）。
 * HTMLMediaElement.volume 不能超过 1，放大（> 0dB）在网页里只能听到原音量，成片以导出为准。
 */
export function toElementVolume(percent: number, gain = 1): number {
  return Math.max(0, Math.min(1, (percent / 100) * gain));
}

/** 线性淡入淡出增益（0~1）：片段内第 progressSec 秒，淡入优先（两者重叠时先保证淡入） */
export function getLinearFadeGain(input: {
  fadeInSec: number;
  fadeOutSec: number;
  durationSec: number;
  progressSec: number;
}): number {
  const { durationSec, progressSec } = input;
  const fadeIn = Math.max(0, Math.min(input.fadeInSec, durationSec));
  const fadeOut = Math.max(0, Math.min(input.fadeOutSec, durationSec - fadeIn));
  let gain = 1;
  if (fadeIn > 0) gain = Math.min(gain, Math.max(0, progressSec / fadeIn));
  if (fadeOut > 0) gain = Math.min(gain, Math.max(0, (durationSec - progressSec) / fadeOut));
  return gain;
}
