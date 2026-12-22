/**
 * 文字片段 → 静态 PNG 编码器（火山页专用）
 *
 * ⭐ 与 ../light-edit/apng-encoder.ts 内容一致，但刻意各自一份：
 *   两个轻加工页面（腾讯 / 火山）的媒体相关代码不共享，任一侧调参、改烘焙逻辑
 *   或适配自家合成引擎时都不会波及另一侧。公共基础能力（@/utils、组件库）仍然共用。
 *
 * 用途:轻加工功能里,把用户在文字面板配置好的所有样式(不透明度/字间距/行间距/对齐/BUI/描边/阴影/背景)
 *     烘焙成一张 PNG,然后当作贴片走 pictures[] 提交给后端,绕过云端文字合成能力对阴影的限制。
 *
 * 实现思路(v3 — 原生 Canvas 2D 绘制):
 *   html2canvas 在处理 letter-spacing 时存在严重 bug(空格被吞,字符粘连),
 *   无论截取离屏 DOM 还是真实 DOM 都会触发。
 *   彻底绕过:使用 Canvas 2D API 直接逐字符绘制文字,完全掌控字间距和空格宽度。
 *   所有样式(描边/阴影/背景/不透明度)通过 Canvas API 原生实现,不依赖任何第三方库。
 */

import type { WordArtGradient, WordArtStyle } from './word-art';

// ─── 类型定义 ────────────────────────────────────────────────────

export type TextAnimPreset =
  | 'none'
  | 'fadeIn' | 'fadeOut'
  | 'slideInLeft' | 'slideInRight' | 'slideInTop' | 'slideInBottom'
  | 'slideOutLeft' | 'slideOutRight' | 'slideOutTop' | 'slideOutBottom'
  | 'zoomIn' | 'zoomOut'
  | 'circleIn' | 'dissolveIn'
  | 'wipeInRight' | 'wipeInLeft' | 'wipeInBottom' | 'wipeInTop'
  | 'featherWipeInRight' | 'featherWipeInLeft' | 'featherWipeInTop' | 'featherWipeInBottom'
  | 'circleOut' | 'dissolveOut'
  | 'wipeOutRight' | 'wipeOutLeft' | 'wipeOutBottom' | 'wipeOutTop'
  | 'featherWipeOutRight' | 'featherWipeOutLeft' | 'featherWipeOutTop' | 'featherWipeOutBottom'
  // 火山文字特效扩充：渐入 / 渐出 / 弹出（与 index.vue 的 TextAnimationPreset 保持一致）
  | 'gradualIn'
  | 'gradualOut'
  | 'popOut'
  // 文字动画（animation.doc 10.1）：弹入（入场，由小变大并略微回弹）
  | 'popIn';

export interface TextAnimationSpec {
  in: TextAnimPreset;
  inDuration: number;
  out: TextAnimPreset;
  outDuration: number;
}

export interface ResolvedTextBackground {
  color: string;         // 已包含 alpha 的 rgba() 或 #hex
  radius: number;        // px
  widthPercent: number;  // 0~100,相对 boxWidth
  heightPx: number;      // px
  align: 'left' | 'center' | 'right';
}

/** 一份已解析好的文字样式(不再耦合到 vue 状态) */
export interface ResolvedTextStyle {
  content: string;
  fontFamily: string;
  fontSize: number;                       // px
  color: string;                          // 已含 alpha
  fontWeight: number;                     // 400/500/600/700
  fontStyle: 'normal' | 'italic';
  textDecoration: 'none' | 'underline';
  letterSpacing: number;                  // px
  lineHeight: number;                     // 比例数(1.2 之类)
  textAlign: 'left' | 'center' | 'right';
  textShadow?: string;                    // 已合成好的 CSS text-shadow
  webkitTextStroke?: string;              // CSS -webkit-text-stroke
  background?: ResolvedTextBackground;
  /**
   * 新项目：系统花字。设置后按 word-art.ts 解析出的投影 / 描边 / 填充分层绘制（替代火山 SDK 出图），
   * 忽略 color / textShadow / webkitTextStroke（基础文字 basicWord 的填充仍取 color）。
   */
  wordArt?: WordArtStyle;
  animation: TextAnimationSpec;
  /** 输出画布宽 px */
  boxWidth: number;
  /** 输出画布高 px */
  boxHeight: number;
  duration: number;
  fps?: number;
}

// ─── 主编码函数:静态 PNG ────────────────────────────────────────

export interface EncodedPng {
  blob: Blob;
  width: number;
  height: number;
  /** 文字框左上角在 PNG 内的位置（px）：PNG 四周为斜体 / 描边 / 阴影溢出留了白，定位时要扣掉 */
  offsetX: number;
  offsetY: number;
}

/**
 * 使用 Canvas 2D API 直接绘制文字 → PNG。
 * 完全不依赖 html2canvas,彻底避免 letter-spacing 空格丢失问题。
 */
export async function encodeTextClipToStaticPng(
  style: ResolvedTextStyle,
  _clipId?: string,
): Promise<EncodedPng> {
  // 等字体加载完成
  if (document.fonts?.load) {
    try {
      const weight = style.fontWeight || 400;
      const italic = style.fontStyle === 'italic' ? 'italic ' : '';
      const sample = style.content || 'AaBb中文测试';
      await Promise.all([
        document.fonts.load(`${weight} ${style.fontSize}px ${style.fontFamily}`, sample),
        document.fonts.load(`${italic}${weight} ${style.fontSize}px ${style.fontFamily}`, sample),
      ]);
    } catch { /* ignore */ }
  }
  if (document.fonts && (document.fonts as any).ready) {
    try { await (document.fonts as any).ready; } catch { /* ignore */ }
  }

  // 文字框尺寸与预览 .text-title-box 一致（region 换算到原片像素），排版都在这个框里进行。
  // 原写法：const canvasW = Math.round(style.boxWidth); PNG 就是文字框本身，斜体/描边溢出被裁掉，
  // 首行 baseline 固定在 fontSize 处，与 CSS 行盒不一致，成片文字比预览略低。
  const boxW = Math.max(1, Math.round(style.boxWidth));
  const fontSize = style.fontSize;
  const letterSpacing = style.letterSpacing || 0;
  const lineHeightPx = fontSize * (style.lineHeight || 1.2);
  const fontStr = `${style.fontStyle === 'italic' ? 'italic ' : ''}${style.fontWeight} ${fontSize}px ${style.fontFamily}`;

  const isItalic = style.fontStyle === 'italic';
  // 换行宽度 = 文字框宽，与预览 DOM 一致
  const effectiveWrapWidth = boxW;

  // ─── Step 1: 测量文本,手动分行(模拟 overflow-wrap: break-word + 字间距；原为 word-break: break-all) ───
  const measureCanvas = document.createElement('canvas');
  const measureCtx = measureCanvas.getContext('2d')!;
  measureCtx.font = fontStr;
  enableCanvasFontKerning(measureCtx);
  const measureUsesNativeLetterSpacing = setCanvasLetterSpacing(measureCtx, letterSpacing);

  const lines = wrapTextByWord(
    measureCtx,
    style.content || '',
    effectiveWrapWidth,
    letterSpacing,
    measureUsesNativeLetterSpacing,
  );

  // 纵向排版按 CSS 行盒规则：每行高 lineHeightPx，字体 ascent+descent 在行盒内上下居中（半行距），
  // 首行 baseline = 半行距 + ascent。fontBoundingBox* 与 CSS 行盒用的是同一组字体度量。
  const metrics = measureCtx.measureText('Hg中');
  const ascent = positiveOr(metrics.fontBoundingBoxAscent, fontSize * 0.88);
  const descent = positiveOr(metrics.fontBoundingBoxDescent, fontSize * 0.12);
  const halfLeading = (lineHeightPx - (ascent + descent)) / 2;
  const firstBaseline = halfLeading + ascent;

  const textBlockH = lines.length * lineHeightPx;
  // 文字框高：预览里框高取 region.h 与内容高的较大值（min-height），这里同口径，背景在框内垂直居中
  const boxH = Math.max(1, Math.round(style.boxHeight), Math.ceil(textBlockH));

  // 解析阴影
  const shadowParsed = parseShadowCss(style.textShadow);
  // 解析描边
  const strokeParsed = parseStrokeCss(style.webkitTextStroke);

  // 文字框四周留白：斜体右倾、描边外扩、阴影、字形超出行盒（行高小于字体内容高时）在预览里都会画到框外，
  // PNG 留出这部分空间避免被裁掉；留白量通过 offsetX/offsetY 返回，调用方据此把文字框对齐到 region。
  const wordArtOut = style.wordArt ? getWordArtExtent(style.wordArt, fontSize) : null;
  const strokeOut = Math.max(strokeParsed ? strokeParsed.width / 2 : 0, wordArtOut?.stroke ?? 0);
  const shadowOutX = Math.max(shadowParsed.reduce((max, s) => Math.max(max, Math.abs(s.x) + s.blur), 0), wordArtOut?.x ?? 0);
  const shadowOutY = Math.max(shadowParsed.reduce((max, s) => Math.max(max, Math.abs(s.y) + s.blur), 0), wordArtOut?.y ?? 0);
  const wordArtTexture = style.wordArt?.fill?.mapUrl ? await loadImage(style.wordArt.fill.mapUrl) : null;
  const padX = Math.ceil(Math.max((isItalic ? fontSize * 0.2 : 0) + strokeOut, shadowOutX));
  const padY = Math.ceil(Math.max(Math.max(0, -halfLeading) + strokeOut, shadowOutY));
  const canvasW = boxW + padX * 2;
  const canvasH = boxH + padY * 2;

  // ─── Step 2: 创建最终 Canvas 并绘制 ───
  // 2x 超采样绘制,最后降采样输出,字体边缘更平滑(对标之前 html2canvas scale=2 的清晰度)
  const SS = 2; // supersample factor
  const canvas = document.createElement('canvas');
  canvas.width = canvasW * SS;
  canvas.height = canvasH * SS;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(SS, SS); // 所有绘制操作自动放大 2x,坐标系仍然按原始尺寸写
  // 之后的坐标都以文字框左上角为原点
  ctx.translate(padX, padY);

  // 背景层（与预览 getTextBgStyle 一致：宽度相对文字框，框内垂直居中）
  if (style.background) {
    const bg = style.background;
    const bgW = boxW * (bg.widthPercent / 100);
    const bgH = bg.heightPx;
    let bgX = 0;
    if (bg.align === 'center') bgX = (boxW - bgW) / 2;
    else if (bg.align === 'right') bgX = boxW - bgW;
    const bgY = (boxH - bgH) / 2;

    ctx.save();
    ctx.globalAlpha = 1; // alpha 已经包含在 color 里了
    ctx.fillStyle = bg.color;
    if (bg.radius > 0) {
      roundRect(ctx, bgX, bgY, bgW, bgH, bg.radius);
      ctx.fill();
    } else {
      ctx.fillRect(bgX, bgY, bgW, bgH);
    }
    ctx.restore();
  }

  // 斜体右对齐：预览给 .text-title-content 加了 padding-inline-end: 0.15em，这里同口径
  const italicRightInset = isItalic && style.textAlign === 'right' ? fontSize * 0.15 : 0;

  ctx.font = fontStr;
  ctx.textBaseline = 'alphabetic';
  enableCanvasFontKerning(ctx);
  const renderUsesNativeLetterSpacing = setCanvasLetterSpacing(ctx, letterSpacing);
  const useNativeLineDrawing = measureUsesNativeLetterSpacing && renderUsesNativeLetterSpacing;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx]!;
    const y = firstBaseline + lineIdx * lineHeightPx;

    // 测量、换行、对齐和绘制必须使用同一种字间距口径。
    const lineWidth = measureLineWidth(measureCtx, line, letterSpacing, measureUsesNativeLetterSpacing);
    // 与 CSS text-align 一致：在文字框内左 / 中 / 右对齐（斜体溢出由四周留白承接，不再挪动文字）
    let x = 0;
    if (style.textAlign === 'center') x = (boxW - lineWidth) / 2;
    else if (style.textAlign === 'right') x = boxW - italicRightInset - lineWidth;

    const lineStartX = x;
    const lineEndX = x + lineWidth;

    /** 同一段文字统一绘制阴影、描边和填充，避免负字间距时相邻字符的描边重复叠加。 */
    const drawTextRun = (text: string, drawX: number) => {
      if (style.wordArt) {
        drawWordArtRun(ctx, style.wordArt, text, drawX, y, fontSize, style.color, wordArtTexture);
        return;
      }
      if (shadowParsed.length > 0) {
        for (const shadow of shadowParsed) {
          ctx.save();
          ctx.shadowColor = shadow.color;
          ctx.shadowOffsetX = shadow.x;
          ctx.shadowOffsetY = shadow.y;
          ctx.shadowBlur = shadow.blur;
          ctx.fillStyle = style.color;
          ctx.fillText(text, drawX, y);
          ctx.restore();
        }
      }

      if (strokeParsed) {
        ctx.save();
        ctx.strokeStyle = strokeParsed.color;
        ctx.lineWidth = strokeParsed.width;
        ctx.lineJoin = 'round';
        ctx.shadowColor = 'transparent';
        ctx.strokeText(text, drawX, y);
        ctx.restore();
      }

      ctx.save();
      ctx.fillStyle = style.color;
      ctx.shadowColor = 'transparent';
      ctx.fillText(text, drawX, y);
      ctx.restore();
    };

    if (useNativeLineDrawing) {
      // Chromium 原生 letterSpacing 会保留整行 kerning/ligature，与 CSS 预览最接近。
      drawTextRun(line, x);
    } else {
      // 兼容旧浏览器：仍逐字符绘制，但位置基于整段前缀宽度，保留已有 kerning 信息。
      const chars = Array.from(line);
      let prefix = '';
      for (let ci = 0; ci < chars.length; ci++) {
        const ch = chars[ci]!;
        const drawX = x + measureCtx.measureText(prefix).width + ci * letterSpacing;
        drawTextRun(ch, drawX);
        prefix += ch;
      }
    }

    // 整行下划线一次画完，避免逐字符端点抗锯齿产生虚线感。
    if (style.textDecoration === 'underline' && lineEndX > lineStartX) {
      ctx.save();
      ctx.strokeStyle = style.color;
      ctx.lineWidth = Math.max(1, fontSize * 0.05);
      ctx.lineCap = 'butt';
      ctx.shadowColor = 'transparent';
      // 让下划线的 y 落在整数像素上（结合 lineWidth 与 0.5 偏移），避免亚像素模糊；
      // 同时用 fillRect 而非 stroke 画,fillRect 是像素矩形,不会像 stroke 那样在端点做抗锯齿。
      const underlineY = Math.round(y + fontSize * 0.15);
      const underlineH = Math.max(1, Math.round(fontSize * 0.05));
      ctx.fillStyle = style.color;
      ctx.fillRect(lineStartX, underlineY, lineEndX - lineStartX, underlineH);
      ctx.restore();
    }
  }

  // 降采样:2x canvas → 目标尺寸,浏览器高质量插值让字体边缘更平滑
  const outputCanvas = document.createElement('canvas');
  outputCanvas.width = canvasW;
  outputCanvas.height = canvasH;
  const outCtx = outputCanvas.getContext('2d')!;
  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = 'high';
  outCtx.drawImage(canvas, 0, 0, canvasW, canvasH);

  return new Promise<EncodedPng>((resolve, reject) => {
    outputCanvas.toBlob(
      blob => {
        if (blob) {
          resolve({ blob, width: canvasW, height: canvasH, offsetX: padX, offsetY: padY });
        } else {
          reject(new Error('canvas.toBlob 返回 null'));
        }
      },
      'image/png',
    );
  });
}

// ─── 辅助函数 ────────────────────────────────────────────────────

/** 字体度量在部分浏览器 / 字体上可能缺失或为 0，此时用近似值 */
function positiveOr(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

/** 为支持的 Canvas 上启用与 CSS 一致的原生字间距。 */
function setCanvasLetterSpacing(ctx: CanvasRenderingContext2D, letterSpacing: number): boolean {
  const textContext = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
  if (!('letterSpacing' in textContext)) return false;
  textContext.letterSpacing = `${letterSpacing}px`;
  return true;
}

/** 显式启用字体 kerning，避免浏览器默认值差异影响英文字符间距。 */
function enableCanvasFontKerning(ctx: CanvasRenderingContext2D) {
  const textContext = ctx as CanvasRenderingContext2D & { fontKerning?: string };
  if ('fontKerning' in textContext) textContext.fontKerning = 'normal';
}

/**
 * 行宽容差（px）：编辑器已按 DOM 实际排版把文字分好行（\n），Canvas 与 DOM 的字宽可能差零点几像素，
 * 不留容差的话 DOM 刚好放下的一行在这里会被再折一次，成片比预览多一行。
 */
const WRAP_WIDTH_TOLERANCE_PX = 0.5;

/**
 * 模拟 white-space: pre-wrap + overflow-wrap: break-word 的换行逻辑（与编辑器预览一致）：
 * 优先在空格处折行，折行处的空格不留在行尾也不带到下一行；单个单词比整行还宽时才在单词内断开。
 * 中文等没有空格的文字整段当作一个词，逐字断开，效果与原来的 break-all 相同。
 * 每次按整段候选文本测量，保留字体 kerning，并与最终绘制共用字间距口径。
 *
 * 原实现 wrapTextBreakAll 逐字符折行（word-break: break-all），英文单词会被拆开（abandone / d）。
 */
function wrapTextByWord(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  letterSpacing: number,
  useNativeLetterSpacing: boolean,
): string[] {
  const lines: string[] = [];
  const paragraphs = text.split('\n');
  const limit = maxWidth + WRAP_WIDTH_TOLERANCE_PX;
  const fits = (line: string) => measureLineWidth(ctx, line, letterSpacing, useNativeLetterSpacing) <= limit;

  for (const para of paragraphs) {
    if (para.length === 0) {
      lines.push('');
      continue;
    }

    let currentLine = '';
    // 按「空白 / 非空白」切成词，空白单独成段，方便在空格处折行
    const tokens = para.match(/\s+|\S+/g) || [];
    for (const token of tokens) {
      const candidate = `${currentLine}${token}`;
      if (fits(candidate)) {
        currentLine = candidate;
        continue;
      }
      // 放不下：当前行收尾（去掉行尾空格）；放不下的空格直接丢掉，不带到下一行
      if (currentLine.trim().length > 0) lines.push(currentLine.replace(/\s+$/, ''));
      currentLine = '';
      if (/^\s+$/.test(token)) continue;
      if (fits(token)) {
        currentLine = token;
        continue;
      }
      // 单个词比整行还宽：逐字断开（overflow-wrap: break-word）
      for (const ch of Array.from(token)) {
        const next = `${currentLine}${ch}`;
        if (!fits(next) && currentLine.length > 0) {
          lines.push(currentLine);
          currentLine = ch;
        } else {
          currentLine = next;
        }
      }
    }
    if (currentLine.length > 0) lines.push(currentLine.replace(/\s+$/, ''));
  }

  return lines.length > 0 ? lines : [''];
}

/** 测量一行文字宽度；优先使用 Canvas 原生 letterSpacing，否则在整行 kerning 宽度上补字距。 */
function measureLineWidth(
  ctx: CanvasRenderingContext2D,
  line: string,
  letterSpacing: number,
  useNativeLetterSpacing: boolean,
): number {
  const charCount = Array.from(line).length;
  if (charCount === 0) return 0;
  const textWidth = ctx.measureText(line).width;
  return useNativeLetterSpacing ? textWidth : textWidth + (charCount - 1) * letterSpacing;
}

/** 绘制圆角矩形路径 */
function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, w: number, h: number, r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/** 解析 CSS text-shadow 字符串 → 结构化阴影数组 */
function parseShadowCss(shadow?: string): Array<{ x: number; y: number; blur: number; color: string }> {
  if (!shadow || shadow === 'none') return [];
  // text-shadow 可能有多个逗号分隔的值(描边模拟用 8 方向)
  const results: Array<{ x: number; y: number; blur: number; color: string }> = [];
  // 简单正则解析:color offsetX offsetY blur 或 offsetX offsetY blur color
  const parts = shadow.split(/,(?![^(]*\))/); // 不在括号内的逗号分割
  for (const part of parts) {
    const trimmed = part.trim();
    // 匹配 rgba(...) 或 #xxx 开头/结尾
    const colorMatch = trimmed.match(/(rgba?\([^)]+\)|#[0-9a-fA-F]{3,8})/);
    const nums = trimmed.replace(/(rgba?\([^)]+\)|#[0-9a-fA-F]{3,8})/, '').trim();
    const values = nums.split(/\s+/).map(parseFloat).filter(n => !isNaN(n));
    if (values.length >= 2) {
      results.push({
        x: values[0]!,
        y: values[1]!,
        blur: values[2] || 0,
        color: colorMatch?.[1] || 'rgba(0,0,0,0.5)',
      });
    }
  }
  return results;
}

// ─── 新项目：花字分层绘制（替代火山 VEVEditor SDK 出图） ─────────────────
//
// 层次与 word-art.ts 的 CSS 叠层一致，自下而上：投影 3→1（泛光 / 投影描边环 / 投影本体）→ 描边 3→1 → 填充。
// 描边宽 = 2 × 离边距离（以轮廓为中线向内外各扩一半，向内的一半被上层盖住）；尺寸都是「/ 字号」的比例。

/** 花字四周溢出量（px）：描边外扩、投影位移 + 外扩 + 泛光 */
function getWordArtExtent(art: WordArtStyle, fontSize: number) {
  let stroke = 0;
  let x = 0;
  let y = 0;
  for (const o of art.outlines) stroke = Math.max(stroke, o.radiusRatio * fontSize);
  for (const s of art.shadows) {
    const spread = Math.max(s.spreadRatio, s.outline?.radiusRatio ?? 0) * fontSize;
    const blur = s.blurRatio * fontSize * 1.5;
    x = Math.max(x, Math.abs(s.offsetX * fontSize) + spread + blur);
    y = Math.max(y, Math.abs(s.offsetY * fontSize) + spread + blur);
  }
  return { stroke, x: Math.max(x, stroke), y: Math.max(y, stroke) };
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/** 渐变：水平按每个字号宽重复（与 CSS background-size 1em 一致），垂直覆盖一行字高 */
function wordArtGradientPaint(ctx: CanvasRenderingContext2D, gradient: WordArtGradient, x: number, y: number, fontSize: number) {
  const n = gradient.colors.length - 1;
  if (gradient.horizontal) {
    const cell = document.createElement('canvas');
    cell.width = Math.max(1, Math.round(fontSize));
    cell.height = 1;
    const cctx = cell.getContext('2d')!;
    const g = cctx.createLinearGradient(0, 0, cell.width, 0);
    gradient.colors.forEach((c, i) => g.addColorStop(n > 0 ? i / n : 0, c));
    cctx.fillStyle = g;
    cctx.fillRect(0, 0, cell.width, 1);
    const pattern = ctx.createPattern(cell, 'repeat');
    if (pattern) {
      pattern.setTransform(new DOMMatrix().translate(x, 0));
      return pattern;
    }
  }
  const top = y - fontSize * 0.85;
  const g = ctx.createLinearGradient(0, top, 0, top + fontSize);
  gradient.colors.forEach((c, i) => g.addColorStop(n > 0 ? i / n : 0, c));
  return g;
}

function drawWordArtRun(
  ctx: CanvasRenderingContext2D,
  art: WordArtStyle,
  text: string,
  x: number,
  y: number,
  fontSize: number,
  fontColor: string,
  texture: HTMLImageElement | null
) {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;
  for (const shadow of art.shadows) {
    if (shadow.blurRatio > 0) {
      // 泛光：字身 + 两层同色模糊
      ctx.save();
      ctx.fillStyle = shadow.color;
      ctx.shadowColor = shadow.color;
      ctx.shadowBlur = shadow.blurRatio * fontSize;
      ctx.fillText(text, x, y);
      ctx.fillText(text, x, y);
      ctx.restore();
      continue;
    }
    const dx = shadow.offsetX * fontSize;
    const dy = shadow.offsetY * fontSize;
    if (shadow.outline) {
      ctx.save();
      ctx.strokeStyle = shadow.outline.color;
      ctx.fillStyle = shadow.outline.color;
      ctx.lineWidth = 2 * shadow.outline.radiusRatio * fontSize;
      ctx.strokeText(text, x + dx, y + dy);
      ctx.fillText(text, x + dx, y + dy);
      ctx.restore();
    }
    ctx.save();
    const paint = shadow.gradient ? wordArtGradientPaint(ctx, shadow.gradient, x + dx, y + dy, fontSize) : shadow.color;
    ctx.fillStyle = paint;
    ctx.strokeStyle = paint;
    if (shadow.spreadRatio > 0) {
      ctx.lineWidth = 2 * shadow.spreadRatio * fontSize;
      ctx.strokeText(text, x + dx, y + dy);
    }
    ctx.fillText(text, x + dx, y + dy);
    ctx.restore();
  }
  const hollow = !art.fill;
  for (const outline of art.outlines) {
    ctx.save();
    ctx.strokeStyle = outline.color;
    ctx.lineWidth = 2 * outline.radiusRatio * fontSize;
    ctx.strokeText(text, x, y);
    if (!hollow) {
      ctx.fillStyle = outline.color;
      ctx.fillText(text, x, y);
    }
    ctx.restore();
  }
  if (art.fill) {
    const color = art.usesFontColor && fontColor ? fontColor : art.fill.color;
    ctx.save();
    ctx.fillStyle = art.fill.gradient ? wordArtGradientPaint(ctx, art.fill.gradient, x, y, fontSize) : color;
    ctx.fillText(text, x, y);
    if (texture) {
      // 纹理按自身透明度盖在填充上，每 2 倍字号平铺一次
      const pattern = ctx.createPattern(texture, 'repeat');
      if (pattern) {
        const scale = (2 * fontSize) / Math.max(1, texture.width);
        pattern.setTransform(new DOMMatrix().translate(x, y - fontSize).scale(scale));
        ctx.fillStyle = pattern;
        ctx.fillText(text, x, y);
      }
    }
    ctx.restore();
  }
  ctx.restore();
}

/** 解析 -webkit-text-stroke CSS → { width, color } */
function parseStrokeCss(stroke?: string): { width: number; color: string } | null {
  if (!stroke) return null;
  // 格式: "2px rgba(0,0,0,1)" 或 "2px #000000"
  const match = stroke.match(/^([\d.]+)px\s+(.+)$/);
  if (!match) return null;
  const width = parseFloat(match[1]!);
  if (width <= 0) return null;
  return { width, color: match[2]! };
}
