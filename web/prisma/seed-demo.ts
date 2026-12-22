/**
 * 种子数据：二创工作台调试用的演示项目与真实视频。
 *
 * 做了什么：
 * 1. 把 prisma/sample-videos 里下载的真实视频（许可见 CREDITS.md）用 FFmpeg 裁成竖屏 540×960 的短片段，并抽帧当图片；
 * 2. 这些片段分别接到二创工作台能取到素材的三个地方：来源剧正片（DramaEpisode）、已投放素材（Material.videoUrl）、
 *    admin 的个人资产库（PersonalAsset，画布「选择素材」和创作助手 @ 引用都用它）；
 * 3. 新建 6 个演示项目，每个项目 3 条「文案 → 参考图 → 图片 → 视频」流程，结果节点指向上面的真实图片和视频。
 *
 * 所有数据都建在 admin 名下：免登录默认身份是 admin，而画布、生成、导出到轻加工只认项目创建人。
 *
 * 缓存：片段与抽帧按名字缓存在 MEDIA_SEED_CACHE_DIR（带 DEMO_VERSION），第二次 seed 只重新写库、不重新转码。
 * 没有 FFmpeg、或者 sample-videos 目录不存在时整步跳过，其余种子数据不受影响。
 */
import { existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import type { PrismaClient } from '../server/generated/prisma/client'
import type { Canvas, CopyNode, DraftNode, MaterialNode, ReferenceResource, ResultNode } from '../shared/canvas'
import { ffTime, probe, runFfmpeg } from '../server/utils/ffmpeg'
import { keyToPath, linkIntoMedia, probeAndRecord, seedCacheDir, type MediaFileDto } from '../server/utils/media'
import { renderCover } from '../server/utils/media-synth'
import type { SeedContext } from './seed-context'

/** 改了裁剪参数、需要让缓存失效时调大 */
const DEMO_VERSION = 1
const CLIP_W = 540
const CLIP_H = 960
const CLIP_MAX_SEC = 8

interface SourceDef {
  id: string
  file: string
  title: string
  credit: string
  /** 从这个源视频里裁几段 */
  clips: number
}

const SOURCES: SourceDef[] = [
  { id: 'sintel', file: 'sintel_trailer-480p.mp4', title: 'Sintel', credit: '© Blender Foundation | durian.blender.org（CC BY 3.0）', clips: 4 },
  { id: 'bbb', file: 'bigbuckbunny_trailer.m4v', title: 'Big Buck Bunny', credit: '© 2008 Blender Foundation / www.bigbuckbunny.org（CC BY 3.0）', clips: 4 },
  { id: 'flower', file: 'flower.mp4', title: '花朵', credit: 'CC0（MDN）', clips: 2 }
]

interface Clip {
  /** 视频片段 */
  video: MediaFileDto
  /** 视频封面（片段第 1 秒） */
  cover: MediaFileDto
  /** 片段中间一帧，当作「图片」用 */
  frame: MediaFileDto
  title: string
  credit: string
}

interface DemoFlow {
  /** 用途（画布节点上显示） */
  purpose: string
  /** 前贴文案 */
  copy: string
  imagePrompt: string
  videoPrompt: string
}

interface DemoProject {
  name: string
  dramaCode: string
  description: string
  flows: DemoFlow[]
}

const PROJECTS: DemoProject[] = [
  {
    name: '【演示】替身新娘-婚礼前贴', dramaCode: '860282', description: '婚礼反转：三条前贴流程，带参考图、图片和视频结果',
    flows: [
      { purpose: '身份反转', copy: '她替姐姐嫁进豪门，所有人都等着看她出丑。婚礼当天，冷面总裁却当众宣布：这才是我要娶的人。', imagePrompt: '豪华婚礼现场，新娘身穿白色婚纱站在台上，新郎握住她的手面向宾客，暖金色灯光，电影感，竖屏构图', videoPrompt: '婚礼现场，镜头缓慢推近，新郎牵起新娘的手，宾客震惊' },
      { purpose: '雨夜告白', copy: '雨夜，他撑着伞站在她面前：契约到期了，可我不想放手。', imagePrompt: '雨夜街头，男主撑伞站在女主面前，霓虹倒映在积水里，冷蓝色调，电影感', videoPrompt: '雨夜街头，男主把伞倾向女主，雨滴慢动作落下' },
      { purpose: '打脸名场面', copy: '姐姐带着律师冲进婚礼现场，却被一份亲子鉴定打得哑口无言。', imagePrompt: '宴会厅，一位女士手持文件站在中央，周围宾客议论，紧张氛围，竖屏', videoPrompt: '宴会厅，女士手中的文件被抽走，全场安静，镜头横移' }
    ]
  },
  {
    name: '【演示】复仇千金-重生开场', dramaCode: '861010', description: '重生开场：三条前贴流程',
    flows: [
      { purpose: '重生醒来', copy: '她死在二十五岁，再睁眼，回到了十年前。这一次，轮到你们了。', imagePrompt: '少女在老旧卧室里醒来，窗外晨光，镜子里是十年前的自己，怀旧色调', videoPrompt: '少女猛然睁眼，镜头拉近她的瞳孔，窗外光线渐亮' },
      { purpose: '复仇宣言', copy: '宴会上，她端起酒杯，微笑着说：从今天起，你们欠我的，一笔一笔还。', imagePrompt: '奢华宴会厅，女主端着红酒杯微笑，身后是惊慌的人群，戏剧性灯光', videoPrompt: '宴会厅，女主举杯转身，镜头环绕，众人表情变化' },
      { purpose: '反派落网', copy: '最后一刻，所有证据同时曝光，他的笑容僵在脸上。', imagePrompt: '大屏幕上滚动着证据截图，男反派脸色惨白，会议室冷光', videoPrompt: '会议室，大屏幕亮起，男反派后退，镜头推近他的脸' }
    ]
  },
  {
    name: '【演示】甜宠邻居-影帝日常', dramaCode: '862350', description: '甜宠：三条前贴流程',
    flows: [
      { purpose: '邻居相遇', copy: '新邻居长得和她海报上的影帝一模一样——等等，他是不是正在看我？', imagePrompt: '公寓走廊，女孩抱着纸箱，对门男人戴着口罩和帽子，暖色灯光，轻松喜剧感', videoPrompt: '公寓走廊，女孩手中的纸箱掉落，男人伸手接住' },
      { purpose: '身份败露', copy: '粉丝的尖叫声从楼下传来，他摘下口罩，对她笑了笑：嘘，替我保密。', imagePrompt: '阳台上，男人摘下口罩露出笑容，楼下是人群和闪光灯，黄昏光线', videoPrompt: '阳台，男人摘下口罩，对镜头比出噤声手势' },
      { purpose: '甜蜜互动', copy: '他把外套披在她肩上：下次下雨，记得叫我。', imagePrompt: '雨中屋檐下，男人把外套披在女孩肩上，温暖色调，浅景深', videoPrompt: '屋檐下，外套被披上女孩肩头，镜头缓慢上摇' }
    ]
  },
  {
    name: '【演示】战神归来-身份曝光', dramaCode: '862201', description: '战神：三条前贴流程',
    flows: [
      { purpose: '隐忍入赘', copy: '三年入赘，被人当作废物。没人知道，他是北境的战神。', imagePrompt: '深夜厨房，男人在洗碗，背影宽阔，窗外隐约有军车灯光，冷色调', videoPrompt: '厨房，男人放下碗，转头望向窗外，神情变得锐利' },
      { purpose: '身份曝光', copy: '十辆军车停在别墅门口，将军单膝跪地：属下来迟，请战神归位。', imagePrompt: '别墅门口整齐的军车车队，将军单膝跪地，路人惊呆，逆光', videoPrompt: '别墅门口，将军下跪，镜头从军车拉升到俯瞰' },
      { purpose: '岳家震惊', copy: '岳母手里的茶杯掉在地上，她终于明白自己得罪了谁。', imagePrompt: '客厅里，中年女人手中茶杯坠落，表情惊恐，慢动作瞬间', videoPrompt: '客厅，茶杯坠落到地面碎裂，镜头特写岳母的脸' }
    ]
  },
  {
    name: '【演示】午夜狼人-契约之夜', dramaCode: '863001', description: '狼人：三条前贴流程',
    flows: [
      { purpose: '契约成立', copy: '为了救弟弟，她签下了狼王的契约：做他一年的新娘。', imagePrompt: '古堡书房，女孩在羊皮契约上签名，壁炉火光，神秘氛围', videoPrompt: '书房，羽毛笔落下，墨迹晕开，镜头推近契约' },
      { purpose: '满月变身', copy: '满月升起，他的眼睛变成金色：别怕，我不会伤害你。', imagePrompt: '森林里满月当空，男人的眼睛泛着金光，身后是狼影，蓝色调', videoPrompt: '森林，满月升起，男人转头，眼睛亮起金光' },
      { purpose: '守护', copy: '敌人包围城堡的那一夜，他挡在她身前，没有回头。', imagePrompt: '城堡大门前，男人张开双臂挡在女孩身前，对面是黑压压的敌人，火把', videoPrompt: '城堡门前，火把摇曳，男人向前一步，镜头低角度仰拍' }
    ]
  },
  {
    name: '【演示】萌宝-爹地追妻', dramaCode: '863120', description: '萌宝：三条前贴流程',
    flows: [
      { purpose: '萌宝出场', copy: '三岁的天才萌宝，用一条短信把总裁爹地约到了幼儿园门口。', imagePrompt: '幼儿园门口，小女孩背着小书包拿着手机，身后是一辆黑色豪车，明亮色调', videoPrompt: '幼儿园门口，豪车车门打开，西装男人走下，小女孩挥手' },
      { purpose: '认亲', copy: '他蹲下身，看着和自己一模一样的眉眼，声音发颤：你叫什么名字？', imagePrompt: '男人蹲在小女孩面前，两人眉眼相似，背景是夕阳下的操场，温暖光线', videoPrompt: '操场，男人蹲下，小女孩踮脚摸他的脸，镜头拉近' },
      { purpose: '追妻开始', copy: '从那天起，总裁每天都出现在幼儿园接送时间，只为偶遇孩子的妈妈。', imagePrompt: '幼儿园门口，西装男人抱着一大束花站在人群中，显得格格不入，喜剧感', videoPrompt: '幼儿园门口，男人举着花，被一群家长围观，尴尬挠头' }
    ]
  }
]

// ------------------------------------------------------------------ 工具

const pad2 = (n: number) => String(n).padStart(2, '0')
const cachePath = (name: string) => path.join(seedCacheDir(), `demo-v${DEMO_VERSION}-${name}`)

function sampleDir() {
  return path.resolve(process.env.SAMPLE_VIDEO_DIR || path.join(process.cwd(), 'prisma', 'sample-videos'))
}

/** 把缓存文件放进 MEDIA_DIR/seed/ 并写 MediaFile */
async function register(prisma: PrismaClient, cacheFile: string, key: string, opts: { ext: string; ownerId: number; originalName: string; meta?: Record<string, unknown> }) {
  await linkIntoMedia(cacheFile, key)
  return probeAndRecord(keyToPath(key)!, { ext: opts.ext, source: 'seed', ownerId: opts.ownerId, originalName: opts.originalName, meta: opts.meta, db: prisma })
}

/** 裁成竖屏短片段：居中裁成 9:16 → 缩放到 540×960；源视频没有音轨时补一段静音，保证后面的轻加工（人声分离等）有音轨可用 */
async function renderClip(src: string, out: string, startSec: number, lenSec: number, hasAudio: boolean) {
  const vf = `crop='min(iw,ih*9/16)':ih,scale=${CLIP_W}:${CLIP_H}:flags=lanczos,setsar=1,fps=30`
  const enc = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '27', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-ar', '44100', '-ac', '2', '-movflags', '+faststart', '-y', out]
  const args = hasAudio
    ? ['-ss', ffTime(startSec), '-t', ffTime(lenSec), '-i', src, '-vf', vf, ...enc]
    : ['-ss', ffTime(startSec), '-t', ffTime(lenSec), '-i', src, '-f', 'lavfi', '-t', ffTime(lenSec), '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100', '-map', '0:v:0', '-map', '1:a:0', '-vf', vf, '-shortest', ...enc]
  await runFfmpeg(args, { timeoutMs: 5 * 60_000, logLevel: 'error' })
}

/** 原片转成 mp4 容器（m4v 之类上传白名单和播放器都不认）：先试流拷贝，不行再重编码 */
async function renderOriginal(src: string, out: string) {
  try {
    await runFfmpeg(['-i', src, '-c', 'copy', '-movflags', '+faststart', '-y', out], { timeoutMs: 5 * 60_000, logLevel: 'error' })
  } catch {
    await runFfmpeg(['-i', src, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', '-y', out], { timeoutMs: 5 * 60_000, logLevel: 'error' })
  }
}

// ------------------------------------------------------------------ 画布

interface Pools {
  clips: Clip[]
  /** admin 个人资产：与 clips 的抽帧一一对应的图片资产 */
  imageAssets: Array<{ id: number; url: string; name: string }>
  /** 原片（横屏）视频资产 */
  videoAssets: Array<{ id: number; url: string; cover: string | null; name: string }>
}

interface BuiltProject {
  canvas: Canvas
  tasks: Array<{
    id: string; kind: 'image' | 'video'; prompt: string; purpose: string; materialNodeId: string; points: number; model: string
    params: Record<string, unknown>; results: Array<{ nodeId: string; url: string; cover: string | undefined }>
  }>
}

/** 为一个项目搭画布：每条流程 = 文案 → 素材组（2 个参考资源）→ 图片草稿 + 2 张图片结果 → 视频草稿 + 2 个视频结果 */
function buildCanvas(pi: number, project: DemoProject, pools: Pools): BuiltProject {
  const { clips, imageAssets } = pools
  const pick = <T>(arr: T[], n: number) => arr[((n % arr.length) + arr.length) % arr.length]!
  let copySeq = 0
  let materialSeq = 0
  let imageDraftSeq = 0
  let videoDraftSeq = 0
  const tasks: BuiltProject['tasks'] = []

  const copies: CopyNode[] = project.flows.map((flow, fi) => {
    const y = 80 + fi * 640
    copySeq++
    materialSeq++
    imageDraftSeq++
    videoDraftSeq++
    const tag = `p${pi + 1}f${fi + 1}`
    const materialNodeId = `mat_demo_${tag}`
    // 两个视频结果取不同片段；图片结果是这两个片段的抽帧，图和视频在画面上能对上
    const clipA = pick(clips, pi * 3 + fi * 2)
    const clipB = pick(clips, pi * 3 + fi * 2 + 1)
    // 参考图：取另外两个片段的抽帧（个人资产里的图片）
    const refAssets = [pick(imageAssets, pi * 3 + fi * 2 + 5), pick(imageAssets, pi * 3 + fi * 2 + 7)]
    const referenceResources: ReferenceResource[] = refAssets.map((a, k) => ({ id: `res_demo_${tag}_${k}`, type: 'image', url: a.url, name: a.name, cover: a.url, assetId: a.id }))

    const imageResults: ResultNode[] = [clipA, clipB].map((c, k) => ({
      id: `demo-${tag}-img-${k + 1}`, kind: 'image', status: 'succeeded', taskId: `demo-${tag}-img`, label: `图片${pad2(k + 1)}`, purpose: flow.purpose,
      url: c.frame.url, cover: c.frame.url, position: { x: 900 + k * 230, y }, prompt: flow.imagePrompt
    }))
    const videoResults: ResultNode[] = [clipA, clipB].map((c, k) => ({
      id: `demo-${tag}-vid-${k + 1}`, kind: 'video', status: 'succeeded', taskId: `demo-${tag}-vid`, label: `视频${pad2(k + 1)}`, purpose: flow.purpose,
      url: c.video.url, cover: c.cover.url, position: { x: 1380 + k * 230, y }, prompt: flow.videoPrompt
    }))
    const drafts: DraftNode[] = [
      { id: `draft_demo_${tag}_img`, kind: 'image', label: `图片草稿${imageDraftSeq}`, purpose: flow.purpose, position: { x: 900, y: y + 340 }, status: 'draft', prompt: flow.imagePrompt, params: { model: 'mock-image-v1', ratio: '9:16', resolution: '1080p', count: 2 }, promptSource: 'user' },
      { id: `draft_demo_${tag}_vid`, kind: 'video', label: `视频草稿${videoDraftSeq}`, purpose: flow.purpose, position: { x: 1380, y: y + 340 }, status: 'draft', prompt: flow.videoPrompt, params: { model: 'mock-video-v1', ratio: '9:16', resolution: '720p', count: 1, duration: 5 }, promptSource: 'user' }
    ]
    const material: MaterialNode = {
      materialNodeId, label: `素材组${materialSeq}`, purpose: flow.purpose, position: { x: 500, y }, referenceResources, drafts,
      nextGenerateImages: imageResults, nextGenerateVideos: videoResults, imageSeq: imageResults.length, videoSeq: videoResults.length
    }
    tasks.push(
      { id: `demo-${tag}-img`, kind: 'image', prompt: flow.imagePrompt, purpose: flow.purpose, materialNodeId, points: 10 * imageResults.length, model: 'mock-image-v1', params: { ratio: '9:16', resolution: '1080p', count: imageResults.length }, results: imageResults.map(r => ({ nodeId: r.id, url: r.url!, cover: r.cover })) },
      { id: `demo-${tag}-vid`, kind: 'video', prompt: flow.videoPrompt, purpose: flow.purpose, materialNodeId, points: 30 * 5 * videoResults.length, model: 'mock-video-v1', params: { ratio: '9:16', resolution: '720p', count: videoResults.length, duration: 5 }, results: videoResults.map(r => ({ nodeId: r.id, url: r.url!, cover: r.cover })) }
    )
    return { copyNodeId: `copy_demo_${tag}`, label: `文案${copySeq}`, purpose: flow.purpose, content: flow.copy, position: { x: 80, y }, materialNextNodes: [material] }
  })

  // 一个还没连到文案的素材组，演示「未绑定」的状态
  materialSeq++
  const loose = pick(imageAssets, pi + 3)
  const unbound: MaterialNode = {
    materialNodeId: `mat_demo_p${pi + 1}_loose`, label: `素材组${materialSeq}`, purpose: '待连线的参考素材', position: { x: 500, y: 80 + project.flows.length * 640 },
    referenceResources: [{ id: `res_demo_p${pi + 1}_loose`, type: 'image', url: loose.url, name: loose.name, cover: loose.url, assetId: loose.id }],
    drafts: [], nextGenerateImages: [], nextGenerateVideos: [], imageSeq: 0, videoSeq: 0
  }
  return {
    canvas: { schemaVersion: 3, production: { copySeq, materialSeq, imageDraftSeq, videoDraftSeq, copies, unboundMaterials: [unbound], unboundNodes: [] } },
    tasks
  }
}

// ------------------------------------------------------------------ 入口

export async function seedDemo(prisma: PrismaClient, ctx: SeedContext) {
  if (!ctx.media.ready) return
  const dir = sampleDir()
  const present = SOURCES.filter(s => existsSync(path.join(dir, s.file)))
  if (!present.length) {
    console.warn(`  [seed-demo] 没找到示例视频（${dir}），跳过演示项目。把 prisma/sample-videos 放回来再 seed 即可。`)
    return
  }
  mkdirSync(seedCacheDir(), { recursive: true })
  const ownerId = ctx.adminId
  const started = Date.now()

  // ---------------- 1. 裁剪片段、抽帧、原片转 mp4
  const clips: Clip[] = []
  const originals: Array<{ title: string; credit: string; video: MediaFileDto; cover: MediaFileDto; durationSec: number }> = []
  for (const s of present) {
    const src = path.join(dir, s.file)
    const info = await probe(src)
    const totalMs = info.durationMs ?? 0
    if (!totalMs) { console.warn(`  [seed-demo] 无法读取 ${s.file} 的时长，跳过`); continue }
    const total = totalMs / 1000

    const origCache = cachePath(`${s.id}-original.mp4`)
    if (!existsSync(origCache)) await renderOriginal(src, origCache)
    const origVideo = await register(prisma, origCache, `seed/demo-v${DEMO_VERSION}-${s.id}-original.mp4`, { ext: 'mp4', ownerId, originalName: `${s.title}-原片.mp4`, meta: { credit: s.credit, sample: s.id } })
    const origCoverCache = cachePath(`${s.id}-original-cover.jpg`)
    if (!existsSync(origCoverCache)) await renderCover(origCache, origCoverCache, Math.min(1, total / 2))
    const origCover = await register(prisma, origCoverCache, `seed/demo-v${DEMO_VERSION}-${s.id}-original-cover.jpg`, { ext: 'jpg', ownerId, originalName: `${s.title}-原片封面.jpg`, meta: { credit: s.credit } })
    originals.push({ title: s.title, credit: s.credit, video: origVideo, cover: origCover, durationSec: Math.round(total) })

    // 片段长度：不超过 8 秒，也不超过「总长 / (片段数 + 1)」，保证几段不重叠
    const len = Math.max(2, Math.min(CLIP_MAX_SEC, Math.floor((total / (s.clips + 1)) * 10) / 10))
    for (let i = 0; i < s.clips; i++) {
      const start = s.clips === 1 ? 0 : Math.max(0, ((total - len) * i) / (s.clips - 1))
      const n = i + 1
      const clipCache = cachePath(`${s.id}-clip${n}.mp4`)
      if (!existsSync(clipCache)) await renderClip(src, clipCache, start, len, info.hasAudio)
      const video = await register(prisma, clipCache, `seed/demo-v${DEMO_VERSION}-${s.id}-clip${n}.mp4`, { ext: 'mp4', ownerId, originalName: `${s.title}-片段${n}.mp4`, meta: { credit: s.credit, sample: s.id, clip: n, startSec: Math.round(start * 10) / 10 } })
      const coverCache = cachePath(`${s.id}-clip${n}-cover.jpg`)
      if (!existsSync(coverCache)) await renderCover(clipCache, coverCache, Math.min(1, len / 2))
      const cover = await register(prisma, coverCache, `seed/demo-v${DEMO_VERSION}-${s.id}-clip${n}-cover.jpg`, { ext: 'jpg', ownerId, originalName: `${s.title}-片段${n}-封面.jpg`, meta: { credit: s.credit } })
      const frameCache = cachePath(`${s.id}-clip${n}-frame.jpg`)
      if (!existsSync(frameCache)) await renderCover(clipCache, frameCache, len / 2)
      const frame = await register(prisma, frameCache, `seed/demo-v${DEMO_VERSION}-${s.id}-clip${n}-frame.jpg`, { ext: 'jpg', ownerId, originalName: `${s.title}-片段${n}-画面.jpg`, meta: { credit: s.credit } })
      clips.push({ video, cover, frame, title: `${s.title}-片段${n}`, credit: s.credit })
    }
  }
  if (!clips.length) return

  // ---------------- 2. admin 个人资产：画面抽帧（图片）+ 原片与片段（视频）
  const imageAssets: Pools['imageAssets'] = []
  for (const c of clips) {
    const row = await prisma.personalAsset.create({ data: { userId: ownerId, type: 'image', name: `${c.title}-画面`, url: c.frame.url, source: 'upload' } })
    imageAssets.push({ id: row.id, url: row.url, name: row.name })
  }
  const videoAssets: Pools['videoAssets'] = []
  for (const o of originals) {
    const row = await prisma.personalAsset.create({ data: { userId: ownerId, type: 'video', name: `${o.title}-原片（横屏）`, url: o.video.url, cover: o.cover.url, durationSec: o.durationSec, source: 'upload' } })
    videoAssets.push({ id: row.id, url: row.url, cover: row.cover, name: row.name })
  }
  for (const c of clips) {
    const row = await prisma.personalAsset.create({ data: { userId: ownerId, type: 'video', name: c.title, url: c.video.url, cover: c.cover.url, durationSec: Math.round((c.video.durationMs ?? 0) / 1000), source: 'upload' } })
    videoAssets.push({ id: row.id, url: row.url, cover: row.cover, name: row.name })
  }

  // ---------------- 3. 来源剧正片：给之前没有正片的几部剧各 4 集
  const episodeDramas = ['862350', '862201', '863001', '863120']
  let episodeCount = 0
  for (const [di, code] of episodeDramas.entries()) {
    const dramaId = ctx.dramaIds.get(code)
    if (!dramaId) continue
    await prisma.drama.update({ where: { id: dramaId }, data: { hookEpisode: 2 } })
    for (let ep = 1; ep <= 4; ep++) {
      const c = clips[(di * 4 + ep - 1) % clips.length]!
      await prisma.dramaEpisode.create({
        data: { dramaId, episodeNum: ep, videoUrl: c.video.url, durationMs: c.video.durationMs ?? 0, coverUrl: c.cover.url, width: c.video.width, height: c.video.height, mediaFileId: c.video.id }
      })
      episodeCount++
    }
  }

  // ---------------- 4. 已投放素材：这几部剧里还没有视频的素材，消耗最高的前 3 条各配一个片段
  const spendRows = await prisma.materialDailyReport.groupBy({ by: ['materialId'], _sum: { spend: true } })
  const spendOf = new Map(spendRows.map(r => [r.materialId, Number(r._sum.spend ?? 0)]))
  let materialCount = 0
  for (const [di, code] of episodeDramas.entries()) {
    const dramaId = ctx.dramaIds.get(code)
    if (!dramaId) continue
    const list = (await prisma.material.findMany({ where: { dramaId, videoUrl: null }, orderBy: { id: 'asc' } }))
      .filter(m => spendOf.get(m.id)).sort((a, b) => (spendOf.get(b.id) ?? 0) - (spendOf.get(a.id) ?? 0)).slice(0, 3)
    for (const [k, m] of list.entries()) {
      const c = clips[(di * 3 + k + 5) % clips.length]!
      await prisma.material.update({
        where: { id: m.id },
        data: {
          videoUrl: c.video.url, mediaFileId: c.video.id, coverUrl: c.cover.url, durationSec: Math.round((c.video.durationMs ?? 0) / 1000), durationMs: c.video.durationMs,
          width: c.video.width, height: c.video.height, sizeBytes: BigInt(c.video.sizeBytes), fileMd5: c.video.md5
        }
      })
      materialCount++
    }
  }

  // ---------------- 5. 演示项目与生成任务记录
  const pools: Pools = { clips, imageAssets, videoAssets }
  let flowCount = 0
  for (const [pi, p] of PROJECTS.entries()) {
    const dramaId = ctx.dramaIds.get(p.dramaCode)
    if (!dramaId) continue
    const built = buildCanvas(pi, p, pools)
    const project = await prisma.recreateProject.create({ data: { userId: ownerId, name: p.name, dramaId, description: p.description, canvas: built.canvas as never, canvasVersion: 1 } })
    flowCount += p.flows.length
    for (const t of built.tasks) {
      await prisma.generateTask.create({
        data: {
          id: t.id, userId: ownerId, projectId: project.id, kind: t.kind, model: t.model, prompt: t.prompt, params: t.params as never, source: 1, purpose: t.purpose,
          materialNodeId: t.materialNodeId, pointsFrozen: t.points, status: 'finished',
          results: { create: t.results.map(r => ({ id: r.nodeId, nodeId: r.nodeId, status: 'succeeded', url: r.url, cover: r.cover, placed: true, attempts: 1, finishedAt: new Date() })) }
        }
      })
    }
  }

  const seconds = ((Date.now() - started) / 1000).toFixed(1)
  console.log(`  演示项目 ${PROJECTS.length} 个（共 ${flowCount} 条图文视频流程），真实视频片段 ${clips.length} 个、原片 ${originals.length} 个；新增正片 ${episodeCount} 集、素材视频 ${materialCount} 条、admin 个人资产 ${imageAssets.length + videoAssets.length} 个；耗时 ${seconds} 秒`)
}
