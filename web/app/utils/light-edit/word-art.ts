// ─── 火山花字配置 → 网页预览样式 ─────────────────────────────────────
//
// ./word-arts/<花字key>.json 是火山花字资源包里的 content.json 原文件，./word-arts/maps/<花字key>.png 是包里的纹理；
// 资源包来自《VEVEditor 预览SDK接入指南》资源列表（与 veveditor-preview.ts 的 VEV_WORD_ARTS 同一批地址）。
// 文件名就是花字语义 key（flowerTextOptions 的 value，也是后端 VolcEditResources.FLOWER_TEXT 的 key）。
// 原实现按 json 里的 name 字段对应 key，资源包里的 name 多是内部名（bloomBlue、yellowCube…）对不上，改按文件名。
//
// 各层含义按资源包里的 shader（wordart.frag）还原，绘制顺序自下而上：
//   投影3 → 投影2 → 投影1 → 描边3 → 描边2 → 描边1 → 填充
//   - u_*OpacityFillLinear：[不透明度, 是否绘制(>0.5), 渐变方向(>0.5 水平，否则垂直), -]
//   - 描边：离字形边缘 lineWidth 像素内的环（以 u_fontSize 字号为基准），只用 rgb、不用颜色自带透明度
//   - 投影：字形整体平移 offset 并外扩 lineWidth；blurSize>0 时改为原位泛光（忽略 offset 与 lineWidth）
//   - 填充：纯色 / 2~3 段渐变（每个字号大小的格子重复一次）/ 纹理（每 2 倍字号平铺一次）
// 基础文字（basicWord）的填充色由文字颜色决定，其余花字一律用资源包颜色、忽略文字颜色（VEVEditor SDK usesNativeBasicWordColor）。
//
// ⚠️ 以下两点从 shader 推断、未对照成片逐像素验证：
//   1. 投影 offset 的屏幕方向按「纹理 y 轴朝上」换算：屏幕位移 = (-offset.x, +offset.y)；
//   2. 泛光的模糊半径按 200px 字号基准折算成 em，实际成片字号不同时引擎是否同比缩放未知。

/** 预览不支持、已忽略的效果（开发期提示用） */
type Unsupported = string[];

export interface WordArtGradient {
  /** 2~3 段 rgba，按 0% / 50% / 100% 排布 */
  colors: string[];
  /** true = 水平渐变，false = 垂直渐变 */
  horizontal: boolean;
}

export interface WordArtFill {
  color: string;
  gradient?: WordArtGradient;
  /** 纹理地址，按 2 倍字号平铺 */
  mapUrl?: string;
}

export interface WordArtOutline {
  color: string;
  /** 离字形边缘的距离 / 字号 */
  radiusRatio: number;
}

export interface WordArtShadow {
  color: string;
  gradient?: WordArtGradient;
  /** 屏幕位移 / 字号（x 向右、y 向下为正） */
  offsetX: number;
  offsetY: number;
  /** 外扩距离 / 字号 */
  spreadRatio: number;
  /** 泛光模糊半径 / 字号；0 = 不泛光 */
  blurRatio: number;
  /** 投影外围的描边环（只有投影1支持） */
  outline?: WordArtOutline;
}

export interface WordArtStyle {
  name: string;
  /** 填充层；undefined = 资源包没有启用填充，字身镂空 */
  fill?: WordArtFill;
  /** 填充色是否取文字颜色（基础文字） */
  usesFontColor: boolean;
  /** 按绘制顺序（先画在下） */
  outlines: WordArtOutline[];
  /** 按绘制顺序（先画在下） */
  shadows: WordArtShadow[];
  unsupported: Unsupported;
}

interface RawUniform {
  name?: unknown;
  data?: unknown;
}

interface RawWordArtConfig {
  name?: unknown;
  fUniforms?: unknown;
  fDefine?: unknown;
}

function readNumbers(value: unknown): number[] {
  return Array.isArray(value) ? value.filter((n): n is number => typeof n === 'number' && Number.isFinite(n)) : [];
}

/** vec4(0~1) → rgba()；资源包里偶有 1.0039 这类略大于 1 的值，按 GPU 一样夹到 0~1 */
function toRgba(rgba: number[], alpha: number): string | undefined {
  if (rgba.length < 3) return undefined;
  const [r = 0, g = 0, b = 0] = rgba;
  const channel = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255);
  const a = Math.max(0, Math.min(1, alpha));
  return `rgba(${channel(r)}, ${channel(g)}, ${channel(b)}, ${Number(a.toFixed(3))})`;
}

/** 解析期上下文：uniform（去掉 u_ 前缀）、启用的 define、基准字号 */
interface ParseContext {
  uniforms: Map<string, number[]>;
  defines: Set<string>;
  fontSize: number;
  unsupported: Unsupported;
}

const firstNumber = (ctx: ParseContext, name: string) => ctx.uniforms.get(name)?.[0] ?? 0;

/** 缺省的 OpacityFillLinear 按「不透明、绘制、水平」处理（与 SDK 基础文字的默认值一致） */
function readOpacityFillLinear(ctx: ParseContext, prefix: string) {
  const [opacity = 1, fill = 1, linear = 1] = ctx.uniforms.get(`${prefix}OpacityFillLinear`) ?? [];
  return { opacity, draw: fill > 0.5, horizontal: linear > 0.5 };
}

/** shader 的 bloom：半径 30 texel、方差 blurSize×900；超出半径的部分被截断，等效标准差最多约 30/√3 */
const BLOOM_RADIUS_TEXEL = 30;
function bloomBlurRatio(blurSize: number, fontSize: number): number {
  if (blurSize <= 0) return 0;
  const sigma = Math.sqrt((blurSize * BLOOM_RADIUS_TEXEL * BLOOM_RADIUS_TEXEL) / (2 * Math.LN2));
  const effective = Math.min(sigma, BLOOM_RADIUS_TEXEL / Math.sqrt(3));
  // CSS 模糊半径约等于 2 倍标准差
  return (2 * effective) / fontSize;
}

interface GradientSpec {
  /** uniform 前缀，如 inner1 / shadow1 */
  prefix: string;
  /** define 前缀，如 INLINE1 / SHAOW1 */
  defPrefix: string;
  horizontal: boolean;
  /** 颜色 → 实际透明度（填充、描边不用颜色自带透明度，投影用） */
  alphaOf: (color: number[]) => number;
}

/** 渐变色：COLOR2 / COLOR3 依次启用；只有 COLOR1 时返回 undefined（纯色） */
function readGradient(ctx: ParseContext, spec: GradientSpec): WordArtGradient | undefined {
  if (!ctx.defines.has(`${spec.defPrefix}_COLOR2`)) return undefined;
  const colors = [1, 2, 3]
    .filter(i => i === 1 || ctx.defines.has(`${spec.defPrefix}_COLOR${i}`))
    .map(i => ctx.uniforms.get(`${spec.prefix}Color_${i}`) ?? [])
    .map(c => toRgba(c, spec.alphaOf(c)))
    .filter((c): c is string => Boolean(c));
  return colors.length > 1 ? { colors, horizontal: spec.horizontal } : undefined;
}

/** 投影1 外围的描边环：环外沿 = 投影外扩 + 描边宽 */
function readShadowOutline(ctx: ParseContext, spread: number): WordArtOutline | undefined {
  if (!ctx.defines.has('SHAOW1_OUTLINE_COLOR1')) return undefined;
  const raw = ctx.uniforms.get('shadow1outline1Color_1') ?? [];
  const color = toRgba(raw, raw[3] ?? 1);
  const width = firstNumber(ctx, 'shadow1outline1lineWidth');
  return color && width > 0 ? { color, radiusRatio: (spread + width) / ctx.fontSize } : undefined;
}

function readShadow(ctx: ParseContext, n: number): WordArtShadow | null {
  if (!ctx.defines.has(`SHAOW${n}_COLOR1`)) return null;
  const prefix = `shadow${n}`;
  const ofl = readOpacityFillLinear(ctx, prefix);
  if (!ofl.draw) return null;
  // 投影用到颜色自带透明度（shader 里取 min(alpha, opacity × color.a)）
  const alphaOf = (c: number[]) => (c[3] ?? 1) * ofl.opacity;
  const raw = ctx.uniforms.get(`${prefix}Color_1`) ?? [];
  const color = toRgba(raw, alphaOf(raw));
  if (!color) {
    ctx.unsupported.push(`SHAOW${n}_COLOR1（缺少颜色）`);
    return null;
  }
  if (ctx.defines.has(`SHAOW${n}_MAP`)) ctx.unsupported.push(`SHAOW${n}_MAP`);
  // shader 的投影渐变统一看 SHAOW1LINEAR，线性与否都按三段处理
  const gradient = readGradient(ctx, { prefix, defPrefix: `SHAOW${n}`, horizontal: ofl.horizontal, alphaOf });
  const blurRatio = bloomBlurRatio(firstNumber(ctx, `${prefix}blurSize`), ctx.fontSize);
  // 泛光原位绘制：不平移、不外扩
  if (blurRatio > 0) return { color, gradient, offsetX: 0, offsetY: 0, spreadRatio: 0, blurRatio };
  const [ox = 0, oy = 0] = ctx.uniforms.get(`${prefix}offset`) ?? [];
  const spread = Math.max(0, firstNumber(ctx, `${prefix}lineWidth`));
  return {
    color,
    gradient,
    offsetX: -ox / ctx.fontSize,
    offsetY: oy / ctx.fontSize,
    spreadRatio: spread / ctx.fontSize,
    blurRatio: 0,
    outline: n === 1 ? readShadowOutline(ctx, spread) : undefined
  };
}

/** 描边只用 rgb，透明度只看 OpacityFillLinear */
function readOutline(ctx: ParseContext, n: number): WordArtOutline | null {
  if (!ctx.defines.has(`OUTLINE${n}_COLOR1`)) return null;
  const prefix = `outLine${n}`;
  const ofl = readOpacityFillLinear(ctx, prefix);
  const width = firstNumber(ctx, `${prefix}lineWidth`);
  if (!ofl.draw || width <= 0) return null;
  const color = toRgba(ctx.uniforms.get(`${prefix}Color_1`) ?? [], ofl.opacity);
  if (!color) {
    ctx.unsupported.push(`OUTLINE${n}_COLOR1（缺少颜色）`);
    return null;
  }
  if (ctx.defines.has(`OUTLINE${n}_COLOR2`)) ctx.unsupported.push(`OUTLINE${n}_COLOR2（描边渐变按首色显示）`);
  return { color, radiusRatio: width / ctx.fontSize };
}

function readFill(ctx: ParseContext, mapUrl: string | undefined): WordArtFill | undefined {
  if (!ctx.defines.has('INLINE1_COLOR1')) return undefined;
  const ofl = readOpacityFillLinear(ctx, 'inner1');
  const color = toRgba(ctx.uniforms.get('inner1Color_1') ?? [], ofl.opacity);
  if (!ofl.draw || !color) return undefined;
  const useMap = ctx.defines.has('INLINE1_MAP');
  if (useMap && !mapUrl) ctx.unsupported.push('INLINE1_MAP（缺少纹理图片）');
  return {
    color,
    gradient: readGradient(ctx, {
      prefix: 'inner1',
      defPrefix: 'INLINE1',
      horizontal: ofl.horizontal,
      alphaOf: () => ofl.opacity
    }),
    mapUrl: useMap ? mapUrl : undefined
  };
}

/** 解析单个 content.json；结构不对返回 null（外部文件，不信任格式） */
export function parseWordArtConfig(raw: unknown, mapUrl?: string): WordArtStyle | null {
  const config = (raw && typeof raw === 'object' ? raw : {}) as RawWordArtConfig;
  if (!Array.isArray(config.fUniforms)) return null;

  const uniforms = new Map<string, number[]>();
  for (const item of config.fUniforms as RawUniform[]) {
    if (typeof item?.name === 'string') uniforms.set(item.name.replace(/^u_/, ''), readNumbers(item.data));
  }
  const fontSize = uniforms.get('fontSize')?.[0];
  if (!fontSize || fontSize <= 0) return null;

  const defines = new Set(
    (Array.isArray(config.fDefine) ? config.fDefine : [])
      .filter((d): d is string => typeof d === 'string')
      .map(d => d.replace('#define', '').trim())
      .filter(Boolean)
  );
  const ctx: ParseContext = { uniforms, defines, fontSize, unsupported: [] };
  const name = typeof config.name === 'string' ? config.name : '';
  // 绘制顺序：投影 3→1、描边 3→1（先画的在下）
  const order = [3, 2, 1];
  return {
    name,
    usesFontColor: name === 'basicWord',
    shadows: order.map(n => readShadow(ctx, n)).filter((s): s is WordArtShadow => Boolean(s)),
    outlines: order.map(n => readOutline(ctx, n)).filter((o): o is WordArtOutline => Boolean(o)),
    fill: readFill(ctx, mapUrl),
    unsupported: ctx.unsupported
  };
}

const fileKey = (path: string) => path.replace(/^.*\//, '').replace(/\.[^.]+$/, '');

/** ./word-arts/*.json 与纹理在构建时打进来，按文件名（花字 key）建索引 */
const WORD_ART_STYLES: ReadonlyMap<string, WordArtStyle> = (() => {
  const modules = import.meta.glob('./word-arts/*.json', { eager: true, import: 'default' });
  const maps = import.meta.glob<string>('./word-arts/maps/*.png', { eager: true, import: 'default' });
  const mapByKey = new Map(Object.entries(maps).map(([path, url]) => [fileKey(path), url]));
  const map = new Map<string, WordArtStyle>();
  const problems: string[] = [];
  for (const [path, raw] of Object.entries(modules)) {
    const key = fileKey(path);
    const style = parseWordArtConfig(raw, mapByKey.get(key));
    if (!style) {
      problems.push(`${path}：格式不正确，已忽略`);
    } else {
      if (style.unsupported.length) problems.push(`${key}：暂不支持 ${style.unsupported.join('、')}`);
      map.set(key, style);
    }
  }
  if (import.meta.env.DEV && problems.length) {
    // 只在开发环境提示：新放进来的花字配置有解析不了的部分，方便接入时发现
    // eslint-disable-next-line no-console
    console.warn('[word-art] 花字配置提示：', problems);
  }
  return map;
})();

/** 取某个花字的配置样式；没有配置返回 undefined（调用方回退到 CSS 近似） */
export function getWordArtStyle(key: string | undefined): WordArtStyle | undefined {
  return key ? WORD_ART_STYLES.get(key) : undefined;
}

// ─── 生成 CSS（尺寸都用 em，跟随所在元素的字号） ──────────────────────

type CssStyle = Record<string, string | undefined>;

const em = (ratio: number) => `${Number(ratio.toFixed(4))}em`;

/** 渐变按每个字号大小的格子重复（shader 按 u_fontSize 网格取渐变坐标） */
function gradientLayer(gradient: WordArtGradient) {
  const stops = gradient.colors.map((c, i) => `${c} ${Math.round((i / (gradient.colors.length - 1)) * 100)}%`);
  return {
    image: `linear-gradient(${gradient.horizontal ? '90deg' : '180deg'}, ${stops.join(', ')})`,
    size: gradient.horizontal ? '1em 100%' : '100% 1em'
  };
}

/** 背景透过字形显示（渐变 / 纹理）；文字本身透明 */
function clipTextBackground(layers: Array<{ image: string; size: string }>): CssStyle {
  return {
    color: 'transparent',
    WebkitTextFillColor: 'transparent',
    backgroundImage: layers.map(l => l.image).join(', '),
    backgroundSize: layers.map(l => l.size).join(', '),
    backgroundRepeat: 'repeat',
    backgroundPosition: '0 0',
    backgroundClip: 'text',
    WebkitBackgroundClip: 'text'
  };
}

/** 清掉叠层可能从基础样式继承来的背景裁切 */
const NO_BACKGROUND: CssStyle = {
  backgroundImage: 'none',
  backgroundClip: 'border-box',
  WebkitBackgroundClip: 'border-box'
};

function solidText(color: string): CssStyle {
  return { ...NO_BACKGROUND, color, WebkitTextFillColor: color };
}

/**
 * 最上面的填充层样式。
 * @param fontColor 文字颜色（css 颜色），只有基础文字用它
 */
export function getWordArtFillStyle(style: WordArtStyle, fontColor: string | undefined): CssStyle {
  const reset: CssStyle = { WebkitTextStroke: '0', textShadow: 'none' };
  const fill = style.fill;
  if (!fill) return { ...reset, ...solidText('transparent') };
  const color = style.usesFontColor && fontColor ? fontColor : fill.color;
  if (!fill.gradient && !fill.mapUrl) return { ...reset, ...solidText(color) };
  const layers: Array<{ image: string; size: string }> = [];
  // 纹理按自身透明度盖在渐变 / 纯色上面（CSS 多背景先写的在上）
  if (fill.mapUrl) layers.push({ image: `url("${fill.mapUrl}")`, size: '2em 2em' });
  const solid = { image: `linear-gradient(${color}, ${color})`, size: '100% 100%' };
  layers.push(fill.gradient ? gradientLayer(fill.gradient) : solid);
  return { ...reset, ...clipTextBackground(layers) };
}

/**
 * 垫在填充层下面的叠层（投影、描边），按绘制顺序排列，先画的在下。
 *
 * 每层是一份与文字完全同排版的副本：描边宽 = 2 × 离边距离，以字形轮廓为中线向内外各扩一半，
 * 向内的一半被上面的层盖住，露出来的正好是「字形外扩 r」。投影用 translate 平移，不占用 transform（动画在用）。
 */
export function getWordArtLayerStyles(style: WordArtStyle): CssStyle[] {
  const layers: CssStyle[] = [];
  const base: CssStyle = { textShadow: 'none', WebkitTextStroke: '0', translate: undefined };

  for (const shadow of style.shadows) {
    layers.push(...getShadowLayerStyles(shadow, base));
  }

  // 镂空花字：描边层不填字身，字身里露出下面的投影
  const hollow = !style.fill;
  for (const outline of style.outlines) {
    layers.push({
      ...base,
      ...solidText(hollow ? 'transparent' : outline.color),
      WebkitTextStroke: `${em(2 * outline.radiusRatio)} ${outline.color}`
    });
  }
  return layers;
}

/** 单个投影的叠层：泛光一层；普通投影为「投影描边环（可选）+ 投影本体」 */
function getShadowLayerStyles(shadow: WordArtShadow, base: CssStyle): CssStyle[] {
  if (shadow.blurRatio > 0) {
    // 泛光：字身本身 + 两层同色模糊（shader 对泛光做了提亮）
    const blur = em(shadow.blurRatio);
    return [
      { ...base, ...solidText(shadow.color), textShadow: `0 0 ${blur} ${shadow.color}, 0 0 ${blur} ${shadow.color}` }
    ];
  }
  const layers: CssStyle[] = [];
  const translate = shadow.offsetX || shadow.offsetY ? `${em(shadow.offsetX)} ${em(shadow.offsetY)}` : undefined;
  if (shadow.outline) {
    layers.push({
      ...base,
      ...solidText(shadow.outline.color),
      WebkitTextStroke: `${em(2 * shadow.outline.radiusRatio)} ${shadow.outline.color}`,
      translate
    });
  }
  const stroke = shadow.spreadRatio > 0 ? `${em(2 * shadow.spreadRatio)} ${shadow.color}` : '0';
  layers.push({
    ...base,
    ...(shadow.gradient ? clipTextBackground([gradientLayer(shadow.gradient)]) : solidText(shadow.color)),
    WebkitTextStroke: stroke,
    translate
  });
  return layers;
}
