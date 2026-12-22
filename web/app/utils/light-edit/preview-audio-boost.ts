/**
 * 网页预览的音量放大（高于 0dB）。
 *
 * HTMLMediaElement.volume 上限是 1，放大只能在 Web Audio 里做：
 * 把媒体元素接进 AudioContext（createMediaElementSource → GainNode → destination），用 GainNode 乘上放大倍数。
 * 元素自身的 volume 仍负责 0~1 部分（片段音量封顶 100%、淡入淡出、播放器音量），GainNode 只负责超出 100% 的倍数，
 * 两者相乘 = 片段音量 × 淡入淡出 × 播放器音量，原有各处设置 element.volume 的逻辑不用改。
 *
 * ⚠ 接入有两条不可逆的约束，调用方必须保证：
 *   1. 元素一旦接入就永远走 Web Audio：AudioContext 挂起或关闭时元素没有声音；
 *   2. 元素播放的媒体必须可跨域读取（同源，或 crossOrigin="anonymous" 且源站返回 CORS 头）。
 *      否则浏览器出于安全限制让这一路输出全 0，表现为「接入后整段静音」，没有报错。
 *   所以只在确实需要放大、且已确认地址可读时才接入，见 index.vue 的 resolveBoostPlaybackUrl。
 *
 * 每个编辑器实例一份（createPreviewAudioBoost），卸载时关闭，不与另一个页签的实例共用 AudioContext。
 */

/** 与片段音量上限一致：1000% = +20dB */
export const MAX_PREVIEW_BOOST = 10;

/** 片段音量（百分比，100 = 原音量）→ 需要 GainNode 补的放大倍数；不放大时为 1 */
export function getPreviewBoostFactor(percent: number | undefined): number {
  const value = Number(percent);
  if (!Number.isFinite(value)) return 1;
  return Math.min(MAX_PREVIEW_BOOST, Math.max(1, value / 100));
}

type AudioContextCtor = typeof AudioContext;

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as typeof window & { webkitAudioContext?: AudioContextCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

export interface PreviewAudioBoost {
  /** 当前浏览器是否支持 Web Audio */
  readonly supported: boolean;
  /** 元素是否已接入 */
  isRouted: (el: HTMLMediaElement) => boolean;
  /**
   * 把元素接入 Web Audio。调用方必须已保证约束 2（见文件头），否则这一路会静音。
   * 已接入直接返回 true；不支持或创建失败返回 false（元素保持原样，仍按 element.volume 出声）。
   */
  route: (el: HTMLMediaElement) => boolean;
  /** 设置已接入元素的放大倍数（1 ~ MAX_PREVIEW_BOOST）；未接入的元素忽略 */
  setBoost: (el: HTMLMediaElement, factor: number) => void;
  /** 浏览器自动播放策略可能让 AudioContext 处于挂起状态，开始播放前恢复，否则接入的元素没有声音 */
  resume: () => void;
  /** 组件卸载时关闭 AudioContext */
  dispose: () => void;
}

export function createPreviewAudioBoost(): PreviewAudioBoost {
  const Ctor = getAudioContextCtor();
  let ctx: AudioContext | null = null;
  const gains = new WeakMap<HTMLMediaElement, GainNode>();

  function getContext(): AudioContext | null {
    if (!Ctor) return null;
    if (!ctx || ctx.state === 'closed') ctx = new Ctor();
    return ctx;
  }

  function resume() {
    if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
  }

  function route(el: HTMLMediaElement): boolean {
    if (gains.has(el)) return true;
    const context = getContext();
    if (!context) return false;
    try {
      const source = context.createMediaElementSource(el);
      const gain = context.createGain();
      source.connect(gain);
      gain.connect(context.destination);
      gains.set(el, gain);
      resume();
      return true;
    } catch (err) {
      // 同一元素已被别的 AudioContext 接入等情况：保持原样，按原音量播放
      console.warn('[preview-audio-boost] 接入 Web Audio 失败', err);
      return false;
    }
  }

  function setBoost(el: HTMLMediaElement, factor: number) {
    const gain = gains.get(el);
    if (!gain || !ctx) return;
    const value = Math.min(MAX_PREVIEW_BOOST, Math.max(1, Number.isFinite(factor) ? factor : 1));
    // 逐帧都会调用，值没变就不写，避免反复排定 AudioParam 事件
    if (Math.abs(gain.gain.value - value) < 1e-3) return;
    gain.gain.setValueAtTime(value, ctx.currentTime);
  }

  function dispose() {
    const context = ctx;
    ctx = null;
    context?.close().catch(() => {});
  }

  return {
    supported: Boolean(Ctor),
    isRouted: el => gains.has(el),
    route,
    setBoost,
    resume,
    dispose
  };
}
