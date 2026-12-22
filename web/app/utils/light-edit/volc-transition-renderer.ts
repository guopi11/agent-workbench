/**
 * 火山转场预览：GLSL 着色器 + WebGL 渲染器 + 面板缩略图（火山页专用）
 *
 * ⭐ 为什么独立一份，不复用 ../light-edit/transitions：
 *   腾讯页的那份要求「预览与成片一致」——后端腾讯云 MPS 用的就是 gl-transitions 那套
 *   着色器，所以前端跑同一份 GLSL 就是所见即所得，任何改动都会直接影响腾讯生产效果。
 *   火山这边的诉求完全不同（见下），共享一个文件只会让两边互相牵制。这里彻底隔离，
 *   火山可以自由调参、增删效果，腾讯页不受任何影响。
 *
 * ⚠️ 一致性声明：本文件的效果【不等于】火山成片。
 *   火山 DirectEdit 的转场是云端资源（资源 ID 由后端 VolcEditResources 按 region 映射），
 *   官方没有公开这些资源的浏览器端算法或着色器，无法在前端复刻。
 *   所以这里用 gl-transitions 里语义最接近的开源效果做近似，目标只有两个：
 *     1. 转场的【时机和时长】与成片一致（这部分是准确的，由 blend 进度驱动）；
 *     2. 11 种转场在面板和播放器里【互相可区分】，用户能分辨自己选了什么。
 *   运动细节、色彩和缓动曲线都不保证与成片相同。UI 必须保留「以火山成片为准」的提示。
 *
 * 着色器来源：https://github.com/gl-transitions/gl-transitions (v1.71.0)
 *   swap / cube / flyeye / circleopen        Author: gre               License: MIT
 *   rotate_scale_fade / hexagonalize         Author: Fernando Kuteken  License: MIT
 *   Radial                                   Author: Xaychru           License: MIT
 *   GlitchMemories                           Author: Gunnar Roth (based on work from natewave)  License: MIT
 *   DreamyZoom                               Author: Zeh Fernando      License: MIT
 *   CrossZoom                                Author: rectalogic        License: MIT
 *   undulatingBurnOut                        Author: pthrasher         License: MIT
 *
 * 对原文做了三类适配，除此之外保持原样：
 *   1. uniform 参数改成 const 并填入官方注释给的默认值——渲染器不再需要为每个效果
 *      单独传参，未设置的 uniform 在 WebGL 里默认是 0，会导致除零或画面全黑。
 *   2. 少数参数按火山效果名做了调整（如「晚霞转场」的烧穿色改成暖橙），逐处注明。
 *   3. 重命名会遮蔽 host uniform 的局部变量（CrossZoom 的 strength、
 *      undulatingBurnOut 的 ratio），避免「用自身初始化」这种未定义行为。
 *
 * ⚠️ 必须用 WebGL1（GLSL ES 1.00）。
 */

import type { VolcTransitionType } from './volc-transitions';

// ─── 业务常量（火山自己一份，不从腾讯页导入）─────────────────────────

/** 转场时长（秒）范围与默认值 */
export const VOLC_TRANSITION_MIN_DURATION = 0.2;
export const VOLC_TRANSITION_MAX_DURATION = 3;
export const VOLC_TRANSITION_DEFAULT_DURATION = 0.5;

/** 预览时切点前/后各多播的秒数 */
export const VOLC_TRANSITION_PREVIEW_PADDING = 1;

/** 把任意输入夹到合法转场时长，并保留 1 位小数 */
export function clampVolcTransitionDuration(value: number, max = VOLC_TRANSITION_MAX_DURATION): number {
  const upper = Math.max(VOLC_TRANSITION_MIN_DURATION, Math.min(VOLC_TRANSITION_MAX_DURATION, max));
  const clamped = Math.min(Math.max(value, VOLC_TRANSITION_MIN_DURATION), upper);
  return Number.parseFloat(clamped.toFixed(1));
}

// ─── GLSL 着色器源码 ────────────────────────────────────────────────

/** 交替出场 ← gl-transitions / swap.glsl（Author: gre, MIT） */
const GLSL_SWAP = `
const float reflection = 0.4;
const float perspective = 0.2;
const float depth = 3.0;
const vec4 black = vec4(0.0, 0.0, 0.0, 1.0);
const vec2 boundMin = vec2(0.0, 0.0);
const vec2 boundMax = vec2(1.0, 1.0);
bool inBounds (vec2 p) {
  return all(lessThan(boundMin, p)) && all(lessThan(p, boundMax));
}
vec2 project (vec2 p) {
  return p * vec2(1.0, -1.2) + vec2(0.0, -0.02);
}
vec4 bgColor (vec2 p, vec2 pfr, vec2 pto) {
  vec4 c = black;
  pfr = project(pfr);
  if (inBounds(pfr)) {
    c += mix(black, getFromColor(pfr), reflection * mix(1.0, 0.0, pfr.y));
  }
  pto = project(pto);
  if (inBounds(pto)) {
    c += mix(black, getToColor(pto), reflection * mix(1.0, 0.0, pto.y));
  }
  return c;
}
vec4 transition(vec2 p) {
  vec2 pfr, pto = vec2(-1.);
  float size = mix(1.0, depth, progress);
  float persp = perspective * progress;
  pfr = (p + vec2(-0.0, -0.5)) * vec2(size/(1.0-perspective*progress), size/(1.0-size*persp*p.x)) + vec2(0.0, 0.5);
  size = mix(1.0, depth, 1.-progress);
  persp = perspective * (1.-progress);
  pto = (p + vec2(-1.0, -0.5)) * vec2(size/(1.0-perspective*(1.0-progress)), size/(1.0-size*persp*(0.5-p.x))) + vec2(1.0, 0.5);
  if (progress < 0.5) {
    if (inBounds(pfr)) {
      return getFromColor(pfr);
    }
    if (inBounds(pto)) {
      return getToColor(pto);
    }
  }
  if (inBounds(pto)) {
    return getToColor(pto);
  }
  if (inBounds(pfr)) {
    return getFromColor(pfr);
  }
  return bgColor(p, pfr, pto);
}
`;

/**
 * 旋转放大 ← gl-transitions / rotate_scale_fade.glsl（Author: Fernando Kuteken, MIT）
 *
 * scale 官方默认 8：progress=0.5 时画面缩到 1/8，只剩中间一小块，和「旋转放大」这个
 * 名字给人的预期相差太远。这里压到 2.0，保留旋转 + 适度缩放的观感。
 */
const GLSL_ROTATE_SCALE_FADE = `
#define PI 3.14159265359
const vec2 center = vec2(0.5, 0.5);
const float rotations = 1.0;
const float scale = 2.0;
const vec4 backColor = vec4(0.15, 0.15, 0.15, 1.0);
vec4 transition (vec2 uv) {
  vec2 difference = uv - center;
  vec2 dir = normalize(difference);
  float dist = length(difference);
  float angle = 2.0 * PI * rotations * progress;
  float c = cos(angle);
  float s = sin(angle);
  float currentScale = mix(scale, 1.0, 2.0 * abs(progress - 0.5));
  vec2 rotatedDir = vec2(dir.x  * c - dir.y * s, dir.x * s + dir.y * c);
  vec2 rotatedUv = center + rotatedDir * dist / currentScale;
  if (rotatedUv.x < 0.0 || rotatedUv.x > 1.0 ||
      rotatedUv.y < 0.0 || rotatedUv.y > 1.0)
    return backColor;
  return mix(getFromColor(rotatedUv), getToColor(rotatedUv), progress);
}
`;

/** 泛开 ← gl-transitions / Radial.glsl（Author: Xaychru, MIT）：绕中心扫开 */
const GLSL_RADIAL = `
const float smoothness = 1.0;
const float PI = 3.141592653589;
vec4 transition(vec2 p) {
  vec2 rp = p*2.-1.;
  return mix(
    getToColor(p),
    getFromColor(p),
    smoothstep(0., smoothness, atan(rp.y,rp.x) - (progress-.5) * PI * 2.5)
  );
}
`;

/** 六角形 ← gl-transitions / hexagonalize.glsl（Author: Fernando Kuteken, MIT） */
const GLSL_HEXAGONALIZE = `
const int steps = 50;
const float horizontalHexagons = 20.0;
struct Hexagon {
  float q;
  float r;
  float s;
};
Hexagon createHexagon(float q, float r){
  Hexagon hex;
  hex.q = q;
  hex.r = r;
  hex.s = -q - r;
  return hex;
}
Hexagon roundHexagon(Hexagon hex){
  float q = floor(hex.q + 0.5);
  float r = floor(hex.r + 0.5);
  float s = floor(hex.s + 0.5);
  float deltaQ = abs(q - hex.q);
  float deltaR = abs(r - hex.r);
  float deltaS = abs(s - hex.s);
  if (deltaQ > deltaR && deltaQ > deltaS)
    q = -r - s;
  else if (deltaR > deltaS)
    r = -q - s;
  else
    s = -q - r;
  return createHexagon(q, r);
}
Hexagon hexagonFromPoint(vec2 point, float size) {
  point.y /= ratio;
  point = (point - 0.5) / size;
  float q = (sqrt(3.0) / 3.0) * point.x + (-1.0 / 3.0) * point.y;
  float r = 0.0 * point.x + 2.0 / 3.0 * point.y;
  Hexagon hex = createHexagon(q, r);
  return roundHexagon(hex);
}
vec2 pointFromHexagon(Hexagon hex, float size) {
  float x = (sqrt(3.0) * hex.q + (sqrt(3.0) / 2.0) * hex.r) * size + 0.5;
  float y = (0.0 * hex.q + (3.0 / 2.0) * hex.r) * size + 0.5;
  return vec2(x, y * ratio);
}
vec4 transition (vec2 uv) {
  float dist = 2.0 * min(progress, 1.0 - progress);
  dist = steps > 0 ? ceil(dist * float(steps)) / float(steps) : dist;
  float size = (sqrt(3.0) / 3.0) * dist / horizontalHexagons;
  vec2 point = dist > 0.0 ? pointFromHexagon(hexagonFromPoint(uv, size), size) : uv;
  return mix(getFromColor(point), getToColor(point), progress);
}
`;

/** 故障转换 ← gl-transitions / GlitchMemories.glsl（Author: Gunnar Roth, MIT） */
const GLSL_GLITCH_MEMORIES = `
vec4 transition(vec2 p) {
  vec2 block = floor(p.xy / vec2(16));
  vec2 uv_noise = block / vec2(64);
  uv_noise += floor(vec2(progress) * vec2(1200.0, 3500.0)) / vec2(64);
  vec2 dist = progress > 0.0 ? (fract(uv_noise) - 0.5) * 0.3 *(1.0 -progress) : vec2(0.0);
  vec2 red = p + dist * 0.2;
  vec2 green = p + dist * .3;
  vec2 blue = p + dist * .5;
  return vec4(
    mix(getFromColor(red), getToColor(red), progress).r,
    mix(getFromColor(green), getToColor(green), progress).g,
    mix(getFromColor(blue), getToColor(blue), progress).b,
    1.0
  );
}
`;

/** 飞眼 ← gl-transitions / flyeye.glsl（Author: gre, MIT） */
const GLSL_FLYEYE = `
const float size = 0.04;
const float zoom = 50.0;
const float colorSeparation = 0.3;
vec4 transition(vec2 p) {
  float inv = 1. - progress;
  vec2 disp = size*vec2(cos(zoom*p.x), sin(zoom*p.y));
  vec4 texTo = getToColor(p + inv*disp);
  vec4 texFrom = vec4(
    getFromColor(p + progress*disp*(1.0 - colorSeparation)).r,
    getFromColor(p + progress*disp).g,
    getFromColor(p + progress*disp*(1.0 + colorSeparation)).b,
    1.0);
  return texTo*progress + texFrom*inv;
}
`;

/** 梦幻放大 ← gl-transitions / DreamyZoom.glsl（Author: Zeh Fernando, MIT） */
const GLSL_DREAMY_ZOOM = `
#define DEG2RAD 0.03926990816987241548078304229099
const float rotation = 6.0;
const float scale = 1.2;
vec4 transition(vec2 uv) {
  float phase = progress < 0.5 ? progress * 2.0 : (progress - 0.5) * 2.0;
  float angleOffset = progress < 0.5 ? mix(0.0, rotation * DEG2RAD, phase) : mix(-rotation * DEG2RAD, 0.0, phase);
  float newScale = progress < 0.5 ? mix(1.0, scale, phase) : mix(scale, 1.0, phase);
  vec2 center = vec2(0, 0);
  vec2 p = (uv.xy - vec2(0.5, 0.5)) / newScale * vec2(ratio, 1.0);
  float angle = atan(p.y, p.x) + angleOffset;
  float dist = distance(center, p);
  p.x = cos(angle) * dist / ratio + 0.5;
  p.y = sin(angle) * dist + 0.5;
  vec4 c = progress < 0.5 ? getFromColor(p) : getToColor(p);
  return c + (progress < 0.5 ? mix(0.0, 1.0, phase) : mix(1.0, 0.0, phase));
}
`;

/** 立方转换 ← gl-transitions / cube.glsl（Author: gre, MIT） */
const GLSL_CUBE = `
const float persp = 0.7;
const float unzoom = 0.3;
const float reflection = 0.4;
const float floating = 3.0;
vec2 project (vec2 p) {
  return p * vec2(1.0, -1.2) + vec2(0.0, -floating/100.);
}
bool inBounds (vec2 p) {
  return all(lessThan(vec2(0.0), p)) && all(lessThan(p, vec2(1.0)));
}
vec4 bgColor (vec2 p, vec2 pfr, vec2 pto) {
  vec4 c = vec4(0.0, 0.0, 0.0, 1.0);
  pfr = project(pfr);
  if (inBounds(pfr)) {
    c += mix(vec4(0.0), getFromColor(pfr), reflection * mix(1.0, 0.0, pfr.y));
  }
  pto = project(pto);
  if (inBounds(pto)) {
    c += mix(vec4(0.0), getToColor(pto), reflection * mix(1.0, 0.0, pto.y));
  }
  return c;
}
vec2 xskew (vec2 p, float persp, float center) {
  float x = mix(p.x, 1.0-p.x, center);
  return (
    (
      vec2( x, (p.y - 0.5*(1.0-persp) * x) / (1.0+(persp-1.0)*x) )
      - vec2(0.5-distance(center, 0.5), 0.0)
    )
    * vec2(0.5 / distance(center, 0.5) * (center<0.5 ? 1.0 : -1.0), 1.0)
    + vec2(center<0.5 ? 0.0 : 1.0, 0.0)
  );
}
vec4 transition(vec2 op) {
  float uz = unzoom * 2.0*(0.5-distance(0.5, progress));
  vec2 p = -uz*0.5+(1.0+uz) * op;
  vec2 fromP = xskew(
    (p - vec2(progress, 0.0)) / vec2(1.0-progress, 1.0),
    1.0-mix(progress, 0.0, persp),
    0.0
  );
  vec2 toP = xskew(
    p / vec2(progress, 1.0),
    mix(pow(progress, 2.0), 1.0, persp),
    1.0
  );
  if (inBounds(fromP)) {
    return getFromColor(fromP);
  }
  else if (inBounds(toP)) {
    return getToColor(toP);
  }
  return bgColor(op, fromP, toP);
}
`;

/**
 * 透镜变换 ← gl-transitions / CrossZoom.glsl（Author: rectalogic, MIT）
 *
 * 原文里 `float strength = Sinusoidal_easeInOut(0.0, strength, ...)` 用自身初始化，
 * 这在 GLSL 里是未定义行为（局部变量已进入作用域），这里把局部量改名为 easedStrength。
 */
const GLSL_CROSS_ZOOM = `
const float strength = 0.4;
const float PI = 3.141592653589793;
float Linear_ease(in float begin, in float change, in float duration, in float time) {
  return change * time / duration + begin;
}
float Exponential_easeInOut(in float begin, in float change, in float duration, in float time) {
  if (time == 0.0)
    return begin;
  else if (time == duration)
    return begin + change;
  time = time / (duration / 2.0);
  if (time < 1.0)
    return change / 2.0 * pow(2.0, 10.0 * (time - 1.0)) + begin;
  return change / 2.0 * (-pow(2.0, -10.0 * (time - 1.0)) + 2.0) + begin;
}
float Sinusoidal_easeInOut(in float begin, in float change, in float duration, in float time) {
  return -change / 2.0 * (cos(PI * time / duration) - 1.0) + begin;
}
float rand (vec2 co) {
  return fract(sin(dot(co.xy ,vec2(12.9898,78.233))) * 43758.5453);
}
vec4 crossFade(in vec2 uv, in float dissolve) {
  return mix(getFromColor(uv), getToColor(uv), dissolve);
}
vec4 transition(vec2 uv) {
  vec2 texCoord = uv.xy / vec2(1.0).xy;
  vec2 center = vec2(Linear_ease(0.25, 0.5, 1.0, progress), 0.5);
  float dissolve = Exponential_easeInOut(0.0, 1.0, 1.0, progress);
  float easedStrength = Sinusoidal_easeInOut(0.0, strength, 0.5, progress);
  vec4 color = vec4(0.0);
  float total = 0.0;
  vec2 toCenter = center - texCoord;
  float offset = rand(uv);
  for (float t = 0.0; t <= 40.0; t++) {
    float percent = (t + offset) / 40.0;
    float weight = 4.0 * (percent - percent * percent);
    color += crossFade(texCoord + toCenter * percent * easedStrength, dissolve) * weight;
    total += weight;
  }
  return color / total;
}
`;

/**
 * 晚霞转场 ← gl-transitions / undulatingBurnOut.glsl（Author: pthrasher, MIT）
 *
 * 两处调整：
 *   1. 烧穿处的 color 官方默认是黑色 vec3(0.0)，这里改成暖橙，贴合「晚霞」的名字；
 *   2. getWave 内的局部 `ratio` 会遮蔽 host 的 ratio uniform，改名为 degRatio。
 */
const GLSL_UNDULATING_BURN_OUT = `
const float smoothness = 0.03;
const vec2 center = vec2(0.5, 0.5);
const vec3 color = vec3(1.0, 0.45, 0.1);
const float M_PI = 3.14159265358979323846;
float quadraticInOut(float t) {
  float p = 2.0 * t * t;
  return t < 0.5 ? p : -p + (4.0 * t) - 1.0;
}
float getGradient(float r, float dist) {
  float d = r - dist;
  return mix(
    smoothstep(-smoothness, 0.0, r - dist * (1.0 + smoothness)),
    -1.0 - step(0.005, d),
    step(-0.005, d) * step(d, 0.01)
  );
}
float getWave(vec2 p){
  vec2 _p = p - center;
  float rads = atan(_p.y, _p.x);
  float degs = degrees(rads) + 180.0;
  float degRatio = (M_PI * 30.0) / 360.0;
  degs = degs * degRatio;
  float x = progress;
  float magnitude = mix(0.02, 0.09, smoothstep(0.0, 1.0, x));
  float offset = mix(40.0, 30.0, smoothstep(0.0, 1.0, x));
  float ease_degs = quadraticInOut(sin(degs));
  float deg_wave_pos = (ease_degs * magnitude) * sin(x * offset);
  return x + deg_wave_pos;
}
vec4 transition(vec2 p) {
  float dist = distance(center, p);
  float m = getGradient(getWave(p), dist);
  vec4 cfrom = getFromColor(p);
  vec4 cto = getToColor(p);
  return mix(mix(cfrom, cto, m), mix(cfrom, vec4(color, 1.0), 0.75), step(m, -2.0));
}
`;

/** 圆形交替 ← gl-transitions / circleopen.glsl（Author: gre, MIT） */
const GLSL_CIRCLE_OPEN = `
const float smoothness = 0.3;
const bool opening = true;
const vec2 center = vec2(0.5, 0.5);
const float SQRT_2 = 1.414213562373;
vec4 transition (vec2 uv) {
  float x = opening ? progress : 1.-progress;
  float m = smoothstep(-smoothness, 0.0, SQRT_2*distance(center, uv) - x*(1.+smoothness));
  return mix(getFromColor(uv), getToColor(uv), opening ? 1.-m : m);
}
`;

/**
 * 火山转场 → 近似着色器。
 *
 * 每个火山转场都有独立效果，不再出现「多个名字同一张画面」。
 * 选型依据是火山官方效果名的语义，不是逐帧比对——见文件头的一致性声明。
 */
const VOLC_TRANSITION_GLSL: Record<VolcTransitionType, string> = {
  alternateExit: GLSL_SWAP,
  rotateZoom: GLSL_ROTATE_SCALE_FADE,
  spreadOpen: GLSL_RADIAL,
  hexagon: GLSL_HEXAGONALIZE,
  glitchTransition: GLSL_GLITCH_MEMORIES,
  flyingEye: GLSL_FLYEYE,
  dreamZoom: GLSL_DREAMY_ZOOM,
  cubeTransition: GLSL_CUBE,
  lensTransition: GLSL_CROSS_ZOOM,
  sunsetTransition: GLSL_UNDULATING_BURN_OUT,
  circleAlternate: GLSL_CIRCLE_OPEN
};

/**
 * 各转场预览渲染的最长边上限（像素）。
 * CrossZoom 每片元要跑 40 次采样，1080P 会掉帧，压到 480 才能稳住帧率。
 */
const VOLC_TRANSITION_MAX_RENDER_SIZE: Record<VolcTransitionType, number> = {
  alternateExit: 720,
  rotateZoom: 960,
  spreadOpen: 960,
  hexagon: 720,
  glitchTransition: 960,
  flyingEye: 960,
  dreamZoom: 960,
  cubeTransition: 720,
  lensTransition: 480,
  sunsetTransition: 720,
  circleAlternate: 960
};

// ─── WebGL 渲染器 ───────────────────────────────────────────────────

const VERTEX_SHADER_SOURCE = `
attribute vec2 _p;
varying vec2 _uv;
void main() {
  gl_Position = vec4(_p, 0.0, 1.0);
  _uv = vec2(0.5, 0.5) * (_p + vec2(1.0, 1.0));
}
`;

/** 套上 gl-transitions 约定的 host 代码（getFromColor / getToColor / progress / ratio） */
function buildFragmentShaderSource(transitionSource: string): string {
  return `precision highp float;
varying vec2 _uv;
uniform sampler2D from;
uniform sampler2D to;
uniform float progress;
uniform float ratio;
uniform float _fromR;
uniform float _toR;

vec4 getFromColor(vec2 uv) {
  return texture2D(from, 0.5 + (uv - 0.5) * vec2(min(ratio / _fromR, 1.0), min(_fromR / ratio, 1.0)));
}
vec4 getToColor(vec2 uv) {
  return texture2D(to, 0.5 + (uv - 0.5) * vec2(min(ratio / _toR, 1.0), min(_toR / ratio, 1.0)));
}

${transitionSource}

void main() {
  gl_FragColor = transition(_uv);
}
`;
}

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('无法创建着色器');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`着色器编译失败: ${log}`);
  }
  return shader;
}

function createVideoTexture(gl: WebGLRenderingContext): WebGLTexture {
  const texture = gl.createTexture();
  if (!texture) throw new Error('无法创建纹理');
  gl.bindTexture(gl.TEXTURE_2D, texture);
  // 视频尺寸非 2 的幂，必须 CLAMP_TO_EDGE + LINEAR（且不能生成 mipmap）。
  // cube / swap 会用越界 uv 采样，CLAMP_TO_EDGE 正好给出边缘拉伸而不是重复。
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  return texture;
}

/**
 * 可作为转场纹理的来源。
 * 预览时是 <video>；生成面板缩略图时用离屏 <canvas>（同源，不会污染画布）。
 */
export type VolcTransitionSource = HTMLVideoElement | HTMLCanvasElement | HTMLImageElement;

/** 纹理源是否已经有可用像素 */
function isSourceReady(source: VolcTransitionSource): boolean {
  if (source instanceof HTMLVideoElement) return source.readyState >= 2;
  if (source instanceof HTMLImageElement) return source.complete && source.naturalWidth > 0;
  return source.width > 0 && source.height > 0;
}

function getSourceSize(source: VolcTransitionSource): { w: number; h: number } {
  if (source instanceof HTMLVideoElement) return { w: source.videoWidth, h: source.videoHeight };
  if (source instanceof HTMLImageElement) return { w: source.naturalWidth, h: source.naturalHeight };
  return { w: source.width, h: source.height };
}

/** 一帧转场的渲染参数 */
export interface VolcTransitionFrame {
  /** 转场前的画面来源 */
  from: VolcTransitionSource;
  /** 转场后的画面来源 */
  to: VolcTransitionSource;
  type: VolcTransitionType;
  /** 进度 0~1 */
  progress: number;
}

interface CompiledProgram {
  program: WebGLProgram;
  uniforms: {
    from: WebGLUniformLocation | null;
    to: WebGLUniformLocation | null;
    progress: WebGLUniformLocation | null;
    ratio: WebGLUniformLocation | null;
    fromR: WebGLUniformLocation | null;
    toR: WebGLUniformLocation | null;
  };
}

/**
 * 把两个 <video> 作为 from/to 纹理，按指定火山转场的近似着色器渲染到 canvas。
 *
 * 用法：
 *   const renderer = new VolcTransitionRenderer(canvas);
 *   renderer.render({ from: videoA, to: videoB, type: 'hexagon', progress: 0.4 });
 *   renderer.dispose();
 */
export class VolcTransitionRenderer {
  private gl: WebGLRenderingContext | null = null;

  private buffer: WebGLBuffer | null = null;

  private fromTexture: WebGLTexture | null = null;

  private toTexture: WebGLTexture | null = null;

  /** 着色器按类型懒编译并缓存，切换转场类型不用重新编译 */
  private programs = new Map<VolcTransitionType, CompiledProgram>();

  private currentType: VolcTransitionType | null = null;

  private failed = false;

  constructor(private canvas: HTMLCanvasElement) {
    try {
      const gl =
        (canvas.getContext('webgl', {
          premultipliedAlpha: false,
          preserveDrawingBuffer: false
        }) as WebGLRenderingContext | null) ||
        (canvas.getContext('experimental-webgl') as WebGLRenderingContext | null);
      if (!gl) throw new Error('当前浏览器不支持 WebGL');
      this.gl = gl;

      // 视频像素是上->下，WebGL 纹理坐标是下->上，交给驱动翻转最省事
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);

      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
      this.buffer = buffer;

      this.fromTexture = createVideoTexture(gl);
      this.toTexture = createVideoTexture(gl);
    } catch (err) {
      console.warn('[light-edit-volc] 转场渲染器初始化失败:', err);
      this.failed = true;
      this.gl = null;
    }
  }

  /** WebGL 是否可用（不可用时调用方应回退到 CSS 淡化预览） */
  get available(): boolean {
    return !this.failed && Boolean(this.gl);
  }

  /** 该转场类型预览渲染的最长边上限 */
  static maxRenderSize(type: VolcTransitionType): number {
    return VOLC_TRANSITION_MAX_RENDER_SIZE[type] ?? 720;
  }

  private getProgram(type: VolcTransitionType): CompiledProgram | null {
    const gl = this.gl;
    if (!gl) return null;

    const cached = this.programs.get(type);
    if (cached) return cached;

    try {
      const vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SOURCE);
      const fragment = compileShader(gl, gl.FRAGMENT_SHADER, buildFragmentShaderSource(VOLC_TRANSITION_GLSL[type]));
      const program = gl.createProgram();
      if (!program) throw new Error('无法创建 WebGL program');
      gl.attachShader(program, vertex);
      gl.attachShader(program, fragment);
      gl.linkProgram(program);
      gl.deleteShader(vertex);
      gl.deleteShader(fragment);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        const log = gl.getProgramInfoLog(program);
        gl.deleteProgram(program);
        throw new Error(`WebGL program 链接失败: ${log}`);
      }

      const compiled: CompiledProgram = {
        program,
        uniforms: {
          from: gl.getUniformLocation(program, 'from'),
          to: gl.getUniformLocation(program, 'to'),
          progress: gl.getUniformLocation(program, 'progress'),
          ratio: gl.getUniformLocation(program, 'ratio'),
          fromR: gl.getUniformLocation(program, '_fromR'),
          toR: gl.getUniformLocation(program, '_toR')
        }
      };
      this.programs.set(type, compiled);
      return compiled;
    } catch (err) {
      // ⚠️ 单个着色器编译失败不能让整个渲染器报废：其他转场还能正常预览。
      //   这里只记录并让本次 render 返回 false，由调用方对该转场降级成 CSS 淡化。
      console.warn(`[light-edit-volc] 转场着色器 ${type} 编译失败:`, err);
      return null;
    }
  }

  /**
   * 渲染一帧。
   * @returns 是否渲染成功（false 表示调用方应降级为 CSS 淡化）
   */
  render(frame: VolcTransitionFrame): boolean {
    const { from, to, type, progress } = frame;
    const gl = this.gl;
    if (!gl || this.failed) return false;
    // video 还没解出第一帧时 texImage2D 会抛错
    if (!isSourceReady(from) || !isSourceReady(to)) return false;

    const compiled = this.getProgram(type);
    if (!compiled) return false;

    const fromSize = getSourceSize(from);
    const toSize = getSourceSize(to);
    const fromW = fromSize.w || 1080;
    const fromH = fromSize.h || 1920;
    const toW = toSize.w || fromW;
    const toH = toSize.h || fromH;

    // 画布分辨率按 from 的宽高比 + 该转场的性能上限推导
    const limit = VolcTransitionRenderer.maxRenderSize(type);
    const scale = Math.min(1, limit / Math.max(fromW, fromH));
    const width = Math.max(2, Math.round(fromW * scale));
    const height = Math.max(2, Math.round(fromH * scale));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }

    if (this.currentType !== type) {
      gl.useProgram(compiled.program);
      this.currentType = type;
      // 顶点属性只跟 program 绑定有关，切 program 时重设即可
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
      const location = gl.getAttribLocation(compiled.program, '_p');
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0);
    } else {
      gl.useProgram(compiled.program);
    }

    try {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.fromTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, from);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.toTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, to);
    } catch (err) {
      // 跨域视频没带 CORS 头时会污染画布，texImage2D 抛 SecurityError
      console.warn('[light-edit-volc] 转场纹理上传失败（可能是视频缺少 CORS 头）:', err);
      this.failed = true;
      return false;
    }

    gl.uniform1i(compiled.uniforms.from, 0);
    gl.uniform1i(compiled.uniforms.to, 1);
    gl.uniform1f(compiled.uniforms.progress, Math.max(0, Math.min(1, progress)));
    gl.uniform1f(compiled.uniforms.ratio, width / height);
    gl.uniform1f(compiled.uniforms.fromR, fromW / fromH);
    gl.uniform1f(compiled.uniforms.toR, toW / toH);

    gl.viewport(0, 0, width, height);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return true;
  }

  dispose() {
    const gl = this.gl;
    if (!gl) return;
    this.programs.forEach(({ program }) => gl.deleteProgram(program));
    this.programs.clear();
    if (this.fromTexture) gl.deleteTexture(this.fromTexture);
    if (this.toTexture) gl.deleteTexture(this.toTexture);
    if (this.buffer) gl.deleteBuffer(this.buffer);
    this.fromTexture = null;
    this.toTexture = null;
    this.buffer = null;
    this.currentType = null;
    this.gl = null;
  }
}

// ─── 面板缩略图 ─────────────────────────────────────────────────────

/**
 * 造一张缩略图用的示意画面。
 *
 * 带横向条纹是刻意的：飞眼、六角形这类效果是局部位移/切块，
 * 只有画面上有参考线才看得出形变，纯色块会和淡化长得一样。
 */
interface ThumbSourceSpec {
  /** 渐变起始色 */
  hueFrom: string;
  /** 渐变结束色 */
  hueTo: string;
  /** 横线颜色 */
  stripe: string;
  w: number;
  h: number;
}

function makeThumbSource({ hueFrom, hueTo, stripe, w, h }: ThumbSourceSpec): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, hueFrom);
  grad.addColorStop(1, hueTo);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = stripe;
  const gap = Math.max(3, Math.round(h / 7));
  for (let y = Math.round(gap * 0.5); y < h; y += gap) {
    ctx.fillRect(0, y, w, Math.max(1, Math.round(gap * 0.3)));
  }
  return c;
}

/** 缩略图动画帧数（0 → 1 均分） */
export const VOLC_TRANSITION_THUMB_FRAMES = 13;
/** 静态定格用第几帧：progress = 0.5，各效果的形态差异在这里最大 */
export const VOLC_TRANSITION_THUMB_STILL_INDEX = 6;

export interface VolcTransitionThumbnailOptions {
  width?: number;
  height?: number;
  /** 帧数，默认 VOLC_TRANSITION_THUMB_FRAMES */
  frames?: number;
  /** 要生成的转场类型；不传则生成全部（11 种） */
  types?: VolcTransitionType[];
}

/**
 * 用近似着色器逐帧渲染每种火山转场的缩略图，返回 PNG dataURL 数组（progress 0 → 1）。
 *
 * 缩略图和播放器预览跑的是同一份着色器，所以卡片上看到的就是预览里会看到的。
 * ⚠️ 但两者都只是近似，不代表火山成片，见文件头声明。
 *
 * 纹理源用离屏 canvas（同源），所以不受视频 CORS 限制，一定能出图；
 * 一次性渲染完就 dispose，不常驻 WebGL 上下文。
 *
 * @returns 每种转场的帧序列；WebGL 完全不可用时返回 null（调用方回退到 CSS 样式）。
 *   个别着色器编译失败时只跳过那一种，其余照常返回。
 */
export function renderVolcTransitionThumbnails(
  options: VolcTransitionThumbnailOptions = {}
): Partial<Record<VolcTransitionType, string[]>> | null {
  const width = options.width ?? 168;
  const height = options.height ?? 96;
  const frames = Math.max(2, options.frames ?? VOLC_TRANSITION_THUMB_FRAMES);
  const types = options.types ?? (Object.keys(VOLC_TRANSITION_GLSL) as VolcTransitionType[]);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const renderer = new VolcTransitionRenderer(canvas);
  if (!renderer.available) {
    renderer.dispose();
    return null;
  }

  // from 冷色、to 暖色，对比强，转场形态一眼可辨
  const from = makeThumbSource({ hueFrom: '#38bdf8', hueTo: '#0369a1', stripe: 'rgba(255,255,255,0.92)', w: width, h: height });
  const to = makeThumbSource({ hueFrom: '#fb923c', hueTo: '#be123c', stripe: 'rgba(255,255,255,0.9)', w: width, h: height });

  const result: Partial<Record<VolcTransitionType, string[]>> = {};
  try {
    for (const type of types) {
      const seq: string[] = [];
      let ok = true;
      for (let i = 0; i < frames; i += 1) {
        if (!renderer.render({ from, to, type, progress: i / (frames - 1) })) {
          ok = false;
          break;
        }
        seq.push(canvas.toDataURL('image/png'));
      }
      // 渲染器整体不可用（如上下文丢失）就直接放弃，个别效果失败只跳过它
      if (!renderer.available) {
        renderer.dispose();
        return Object.keys(result).length > 0 ? result : null;
      }
      if (ok) result[type] = seq;
    }
  } catch (err) {
    console.warn('[light-edit-volc] 转场缩略图生成失败:', err);
    renderer.dispose();
    return null;
  }

  renderer.dispose();
  return result;
}
