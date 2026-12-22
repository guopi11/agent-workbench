/**
 * 初始化调试数据：npm run db:seed（可重复执行，会先清空业务表）。
 * 报表数据覆盖最近 90 天，用固定随机种子生成，每次结果一致，方便对照验证 AI 的回答。
 */
import 'dotenv/config'
import { randomBytes, scryptSync } from 'node:crypto'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../server/generated/prisma/client'
import { PRODUCT_LINES } from '../shared/lightedit'
import type { SeedContext, SeedUser } from './seed-context'
import { seedAivideo } from './seed-aivideo'
import { seedDemo } from './seed-demo'
import { CHANNELS, COUNTRIES, DRAMAS, GENERATE_MODELS, GROUPS, KNOWLEDGE, LANGUAGES, PERSONAL_FONT_TEMPLATES, SEED_PASSWORD, SKILLS, SYSTEM_FONT_TEMPLATES, USERS } from './seed-data'
import { seedLightedit } from './seed-lightedit'
import { cleanSeedCacheTemp, createSeedMedia, seedMedia } from './seed-media'

// 种子脚本顺序执行，一个连接就够；也兼容只支持单连接的临时数据库（PGlite）
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL!, max: 1 }) })

// 固定种子的伪随机数（mulberry32）
let seed = 20261201
function rnd() {
  seed |= 0
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const jitter = (base: number, pct: number) => base * (1 + (rnd() * 2 - 1) * pct)
const round2 = (n: number) => Math.round(n * 100) / 100

function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex')
  return `scrypt$${salt}$${scryptSync(password, salt, 64).toString('hex')}`
}

function daysAgo(n: number) {
  const d = new Date()
  d.setUTCHours(0, 0, 0, 0)
  d.setUTCDate(d.getUTCDate() - n)
  return d
}

const media = (id: string, label: string, kind: 'image' | 'video' = 'image') => `/mock-media/${id}.svg?kind=${kind}&label=${encodeURIComponent(label)}`

async function reset() {
  // 按外键依赖顺序清空；langgraph 检查点表在单独 schema 里，一并清掉
  await prisma.$executeRawUnsafe(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.schemata WHERE schema_name = 'langgraph') THEN
      EXECUTE 'DO $i$ DECLARE r record; BEGIN FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = ''langgraph'' AND tablename NOT LIKE ''%migrations'' LOOP EXECUTE ''TRUNCATE langgraph.'' || quote_ident(r.tablename); END LOOP; END $i$';
    END IF;
  END $$`)
  const tables = [
    // 一期新增：AI 视频 / 前贴库 / 轻加工 / 媒体
    'AiVideoVirtualPortraitUsage', 'AiVideoVirtualPortrait', 'AiVideoAsset', 'AiVideoProviderAttempt', 'AiVideoTaskItem', 'AiVideoTask',
    'MaterialPrerollAiVideo', 'MaterialPrerollAiVideoGroup', 'MaterialPrerollTag', 'PatchTag', 'MaterialPreroll',
    'SubtitleItem', 'SubtitleTask', 'SeparationTask', 'FontFavorite', 'FontTemplate', 'BgmFavorite', 'BgmPersonalRecord', 'BgmFile',
    'ExportTask', 'DramaEpisode', 'Language', 'ProductLine', 'MediaFile',
    'AssistantInteraction', 'AssistantRun', 'AssistantMessage', 'AssistantThread', 'AssistantSkill',
    'PointsLedger', 'GenerateResult', 'GenerateTask', 'GenerateModel', 'CanvasChange', 'RecreateProject',
    'PersonAsset', 'PersonalAsset', 'AiRunAudit', 'AiTrackEvent', 'AiFeedback', 'AiMessage', 'AiConversation',
    'KnowledgeDoc', 'HighlightPoint', 'MaterialDailyReport', 'Material', 'AdDailyReport', 'Drama', 'User', 'OptimizerGroup'
  ]
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map(t => `"${t}"`).join(', ')} RESTART IDENTITY CASCADE`)
}

async function main() {
  const started = Date.now()
  console.log('清空旧数据…')
  await reset()
  cleanSeedCacheTemp()

  // ---------------------------------------------------------------- 组织与账号
  const groups = new Map<string, number>()
  for (const g of GROUPS) groups.set(g.name, (await prisma.optimizerGroup.create({ data: g })).id)
  const passwordHash = hashPassword(SEED_PASSWORD)
  const users = new Map<string, SeedUser>()
  for (const u of USERS) {
    const row = await prisma.user.create({
      data: { username: u.username, passwordHash, nickname: u.nickname, role: u.role, permissions: u.permissions, optimizerCode: u.optimizerCode, groupId: u.group ? groups.get(u.group) : null, points: u.points }
    })
    users.set(u.username, { id: row.id, role: row.role, nickname: row.nickname })
    if (u.points) await prisma.pointsLedger.create({ data: { userId: row.id, change: u.points, type: 'grant', balanceAfter: u.points, remark: '初始积分' } })
  }
  const optimizers = USERS.filter(u => u.role === 'optimizer').map(u => ({ ...u, id: users.get(u.username)!.id }))
  // 优化师能力系数：影响 ROI，让排行与诊断有区分度
  const skill: Record<string, number> = { zzj: 1.15, cpy: 0.95, lhm: 0.78, wjt: 1.05, zxy: 0.9 }

  // ---------------------------------------------------------------- 短剧与投放日报
  console.log('生成短剧与 90 天投放日报…')
  const dramaIds = new Map<string, number>()
  const reportRows: Array<Record<string, unknown>> = []
  for (const [code, name, nameEn, genre, ipName, language, productLine, age, baseSpend, baseRoi, synopsis] of DRAMAS) {
    const drama = await prisma.drama.create({ data: { code, name, nameEn, genre, ipName, language, productLine, releaseDate: daysAgo(age), synopsis, episodes: 60 + Math.floor(rnd() * 40) } })
    dramaIds.set(code, drama.id)
    if (!baseSpend) continue
    // 每部剧分给 2~3 个优化师
    const owners = [...optimizers].sort(() => rnd() - 0.5).slice(0, 2 + Math.floor(rnd() * 2))
    const days = Math.min(age, 90)
    for (let n = days; n >= 1; n--) {
      const life = days - n // 上线第几天
      // 生命周期：前 7 天爬坡、之后平稳、30 天后缓慢衰减
      const curve = life < 7 ? 0.3 + life * 0.1 : life < 30 ? 1 : Math.max(0.35, 1 - (life - 30) * 0.012)
      const weekday = daysAgo(n).getUTCDay()
      const weekend = weekday === 0 || weekday === 6 ? 1.12 : 1
      // 最近两天制造一个可归因的波动：861010 昨天大幅下滑，862350 昨天放量
      const shock = n === 1 && code === '861010' ? 0.55 : n === 1 && code === '862350' ? 1.6 : 1
      const daySpend = baseSpend * curve * weekend * shock
      for (const owner of owners) {
        const share = 1 / owners.length
        for (const [channel, chShare] of CHANNELS) {
          for (const [country, coShare, coRoi] of COUNTRIES[language]!) {
            const spend = jitter(daySpend * share * chShare * coShare, 0.25)
            if (spend < 3) continue
            const roi = Math.max(0.05, jitter(baseRoi * coRoi * (skill[owner.optimizerCode!] ?? 1) * (channel === 'snap' ? 0.8 : 1) * (code === '861010' && n === 1 ? 0.7 : 1), 0.18))
            const cpi = jitter(country === 'US' ? 2.6 : country === 'PH' ? 0.6 : 1.6, 0.2)
            const installs = Math.max(1, Math.round(spend / cpi))
            const impressions = Math.round(spend * jitter(220, 0.3))
            const clicks = Math.round(impressions * jitter(0.018, 0.4))
            reportRows.push({
              statDate: daysAgo(n), dramaId: drama.id, optimizerId: owner.id, channel, country,
              spend: round2(spend), revenue: round2(spend * roi), impressions, clicks, installs, payUsers: Math.round(installs * jitter(0.06, 0.4) * Math.min(roi, 2))
            })
          }
        }
      }
    }
  }
  // 每批 2000 行：单条 INSERT 的绑定参数要远低于 PostgreSQL 上限 65535
  const BATCH = Number(process.env.SEED_BATCH) || 2000
  for (let i = 0; i < reportRows.length; i += BATCH) await prisma.adDailyReport.createMany({ data: reportRows.slice(i, i + BATCH) as never })
  console.log(`  投放日报 ${reportRows.length} 行`)

  // ---------------------------------------------------------------- 素材与素材日报
  console.log('生成素材…')
  const designerId = users.get('designer')!.id
  const hooks = ['冲突开场', '身份反转', '悬念钩子', '情绪爆发', '甜蜜互动', '打脸名场面']
  const materialRows: Array<Record<string, unknown>> = []
  let mIdx = 0
  for (const [code, name, , genre, , , , age, baseSpend, baseRoi] of DRAMAS) {
    if (!baseSpend) continue
    for (let k = 0; k < 6; k++) {
      mIdx++
      const hook = hooks[(mIdx + k) % hooks.length]!
      const quality = 0.6 + rnd() * 0.9
      const material = await prisma.material.create({
        data: {
          code: `M${String(100000 + mIdx)}`, name: `${name.slice(0, 8)}-${hook}-${k + 1}`, dramaId: dramaIds.get(code)!, designerId, type: 'video', durationSec: 15 + Math.floor(rnd() * 30),
          channel: CHANNELS[(mIdx + k) % CHANNELS.length]![0], productLines: ['shortmax'], appIds: [1],
          coverUrl: media(`m${mIdx}`, hook, 'video'),
          aiAnalysis: { conflict: `${genre}题材核心冲突：${hook}`, emotion: ['紧张', '愤怒', '心动', '爽感'][k % 4], narrative: k % 2 ? '倒叙：先给结果再回溯' : '顺叙：三秒内抛出矛盾', opening: `前 3 秒：${hook}镜头直给`, bgm: ['紧张鼓点', '抒情钢琴', '电子节拍'][k % 3], score: Math.round(quality * 60) }
        }
      })
      for (let n = Math.min(age, 30); n >= 1; n--) {
        const spend = jitter(baseSpend * 0.12 * quality * (k === 0 ? 2 : 1), 0.3)
        if (spend < 5) continue
        const roi = Math.max(0.05, jitter(baseRoi * quality, 0.2))
        const impressions = Math.round(spend * jitter(230, 0.3))
        const clicks = Math.round(impressions * jitter(0.02 * quality, 0.3))
        materialRows.push({ statDate: daysAgo(n), materialId: material.id, spend: round2(spend), revenue: round2(spend * roi), impressions, clicks, installs: Math.max(1, Math.round(spend / jitter(1.8, 0.2))) })
      }
    }
  }
  for (let i = 0; i < materialRows.length; i += BATCH) await prisma.materialDailyReport.createMany({ data: materialRows.slice(i, i + BATCH) as never })
  console.log(`  素材 ${mIdx} 个，素材日报 ${materialRows.length} 行`)

  // ---------------------------------------------------------------- 高光点与知识库
  const highlightSummaries = ['女主当众揭穿姐姐的阴谋', '总裁第一次为女主出头', '婚礼现场身份曝光', '雨夜告白', '反派被打脸', '重生醒来的第一幕', '宴会上的复仇宣言']
  for (const code of ['860282', '860283', '861010', '861011']) {
    for (let k = 0; k < 5; k++) {
      await prisma.highlightPoint.create({
        data: { dramaId: dramaIds.get(code)!, episode: 1 + Math.floor(rnd() * 20), startSec: Math.floor(rnd() * 60), endSec: 60 + Math.floor(rnd() * 60), score: 60 + Math.floor(rnd() * 40), summary: highlightSummaries[Math.floor(rnd() * highlightSummaries.length)]! }
      })
    }
  }
  await prisma.knowledgeDoc.createMany({ data: KNOWLEDGE })

  // ---------------------------------------------------------------- 二创：模型、技能、资产、人物、项目
  console.log('生成二创工作台数据…')
  await prisma.generateModel.createMany({ data: GENERATE_MODELS })
  await prisma.assistantSkill.createMany({ data: SKILLS })

  // 轻加工基础字典：语言、产品线、字体模板（createById = admin 的 id = 1 视为系统模板）
  await prisma.language.createMany({ data: LANGUAGES })
  await prisma.productLine.createMany({ data: PRODUCT_LINES.map((p, i) => ({ appId: p.appId, code: p.code, name: p.name, confirmSelectable: p.confirmSelectable, nameToken: p.nameToken, sort: i + 1 })) })
  const adminId = users.get('admin')!.id
  for (const t of SYSTEM_FONT_TEMPLATES) await prisma.fontTemplate.create({ data: { templateName: t.templateName, fontStyleJson: JSON.stringify(t.style), createBy: '系统', createById: adminId } })
  for (const t of PERSONAL_FONT_TEMPLATES) await prisma.fontTemplate.create({ data: { templateName: t.templateName, fontStyleJson: JSON.stringify(t.style), createBy: users.get('designer')!.nickname, createById: designerId } })
  await prisma.fontFavorite.createMany({ data: ['SY_Black', 'zcoolKuaiLe'].map(fontFile => ({ userId: designerId, fontFile })) })

  // 真实媒体（PNG / mp4，按内容哈希缓存，第二次 seed 不重新合成）
  console.log('准备种子媒体（首次需要合成，之后复用缓存）…')
  const mediaApi = await createSeedMedia(prisma)
  const assetDefs: Array<[string, 'image' | 'video', string[]]> = [
    ['女主-婚纱近景', 'image', []], ['总裁-办公室', 'image', []], ['豪宅外景', 'image', []], ['宴会厅', 'image', []], ['雨夜街道', 'image', []],
    ['正片片段-婚礼', 'video', ['婚礼就要开始了。', '新娘怎么换人了？', '这才是我要娶的人。']], ['正片片段-对峙', 'video', ['你到底是谁？', '我是你的妻子。', '契约上写得清清楚楚。']], ['女主-哭戏', 'image', []]
  ]
  const assetMedia = await Promise.all(assetDefs.map(([name, type, lines], i) => type === 'video'
    ? mediaApi.video({ width: 540, height: 960, durationSec: 12, title: name, subtitle: '闪婚总裁的替身新娘', voiceLines: lines, musicStyle: 'romantic' }, { ownerId: designerId, originalName: `${name}.mp4` })
    : mediaApi.image({ width: 720, height: 1280, title: name, subtitle: `个人素材 ${i + 1}` }, { ownerId: designerId, originalName: `${name}.png` })))
  const assets = []
  for (const [i, [name, type]] of assetDefs.entries()) {
    const m = assetMedia[i]!
    assets.push(await prisma.personalAsset.create({ data: { userId: designerId, type, name, url: m.url, cover: type === 'video' ? m.coverUrl : null, durationSec: type === 'video' ? Math.round((m.durationMs ?? 12000) / 1000) : null } }))
  }
  const wu = await mediaApi.image({ width: 720, height: 1280, title: '小吴的素材', subtitle: '越权测试' }, { ownerId: users.get('designer2')!.id })
  await prisma.personalAsset.create({ data: { userId: users.get('designer2')!.id, type: 'image', name: '小吴的素材', url: wu.url } })

  const persons: Array<[string, string, string]> = [['ACT-1001', '苏念（女主）', '860282'], ['ACT-1002', '顾景琛（总裁）', '860282'], ['ACT-1003', '苏婉（姐姐）', '860282'], ['ACT-2001', '沈清欢（重生千金）', '861010'], ['ACT-2002', '陆沉（反派）', '861010']]
  const personMedia = await Promise.all(persons.flatMap(([actorCode, roleName]) => ['closeup', 'three_view'].map(t => mediaApi.image({ width: 540, height: 960, title: roleName, subtitle: `${actorCode} · ${t === 'closeup' ? '近景' : '三视图'}` }))))
  for (const [pi, [actorCode, roleName, dramaCode]] of persons.entries()) {
    await prisma.personAsset.create({
      data: { actorCode, roleName, dramaId: dramaIds.get(dramaCode)!, images: ['closeup', 'three_view'].map((t, i) => ({ imageId: `${actorCode}-${i}`, imageType: t, url: personMedia[pi * 2 + i]!.url })) }
    })
  }

  // 示例画布里已完成的结果：2 张图片 + 2 个视频（视频供「导出到轻加工」测试）
  const resultImages = await Promise.all([0, 1].map(k => mediaApi.image({ width: 720, height: 1280, title: '婚礼现场', subtitle: `AI 图片 0${k + 1}（种子）` }, { ownerId: designerId })))
  const resultVideos = await Promise.all([0, 1].map(k => mediaApi.video({
    width: 720, height: 1280, durationSec: 5, title: k ? '婚礼对峙' : '婚礼现场', subtitle: `AI 视频 0${k + 1}（种子）`,
    voiceLines: k ? ['你不是她。', '可我才是你的新娘。'] : ['所有人都在等她出丑。', '他却牵起了她的手。'], musicStyle: 'romantic'
  }, { ownerId: designerId })))

  // 一个带内容的示例画布：1 条文案 + 1 个素材组（2 张参考图）+ 1 个草稿 + 2 个已完成图片 + 2 个已完成视频
  const res = (i: number) => ({ id: `res_seed${i}`, type: assets[i]!.type as 'image' | 'video', url: assets[i]!.url, cover: assets[i]!.cover ?? undefined, name: assets[i]!.name, assetId: assets[i]!.id })
  const canvas = {
    schemaVersion: 3,
    production: {
      copySeq: 1, materialSeq: 2, imageDraftSeq: 1, videoDraftSeq: 0,
      copies: [{
        copyNodeId: 'copy_seed1', label: '文案1', purpose: '身份反转', position: { x: 80, y: 80 },
        content: '她替姐姐嫁进豪门，所有人都等着看她出丑。婚礼当天，冷面总裁却当众宣布：这才是我要娶的人。',
        materialNextNodes: [{
          materialNodeId: 'mat_seed1', label: '素材组1', purpose: '婚礼场景', position: { x: 500, y: 80 },
          referenceResources: [res(0), res(1)],
          drafts: [{ id: 'draft_seed1', kind: 'image', label: '图片草稿1', purpose: '婚礼对峙', position: { x: 900, y: 600 }, status: 'draft', prompt: '豪华婚礼现场，女主身穿白色婚纱站在台上，冷面总裁握住她的手面向宾客，宾客震惊，暖金色灯光，电影感，竖屏构图', params: { model: 'mock-image-v1', ratio: '9:16', resolution: '1080p', count: 2 }, promptSource: 'user' }],
          nextGenerateImages: [0, 1].map(k => ({ id: `seed-result-${k}`, kind: 'image', taskId: 'seed-task', status: 'succeeded', label: `图片0${k + 1}`, url: resultImages[k]!.url, cover: resultImages[k]!.url, position: { x: 900 + k * 230, y: 80 }, prompt: '婚礼现场，女主与总裁并肩' })),
          nextGenerateVideos: [0, 1].map(k => ({ id: `seed-video-${k}`, kind: 'video', taskId: 'seed-task-video', status: 'succeeded', label: `视频0${k + 1}`, url: resultVideos[k]!.url, cover: resultVideos[k]!.coverUrl ?? undefined, position: { x: 1360 + k * 230, y: 80 }, prompt: '婚礼现场，镜头缓慢推近，新郎牵起新娘的手' })),
          imageSeq: 2, videoSeq: 2
        }]
      }],
      unboundMaterials: [{ materialNodeId: 'mat_seed2', label: '素材组2', purpose: '雨夜告白', position: { x: 500, y: 620 }, referenceResources: [res(4)], drafts: [], nextGenerateImages: [], nextGenerateVideos: [], imageSeq: 0, videoSeq: 0 }],
      unboundNodes: []
    }
  }
  const project = await prisma.recreateProject.create({ data: { userId: designerId, name: '替身新娘-前贴二创', dramaId: dramaIds.get('860282')!, description: '为《闪婚总裁的替身新娘》做 3 条前贴', canvas, canvasVersion: 1 } })
  await prisma.recreateProject.create({ data: { userId: designerId, name: '复仇千金-空白项目', dramaId: dramaIds.get('861010')!, canvas: { schemaVersion: 3, production: { copySeq: 0, materialSeq: 0, imageDraftSeq: 0, videoDraftSeq: 0, copies: [], unboundMaterials: [], unboundNodes: [] } } } })
  await prisma.recreateProject.create({ data: { userId: users.get('designer2')!.id, name: '小吴的项目（用于越权测试）', canvas: { schemaVersion: 3, production: { copySeq: 0, materialSeq: 0, imageDraftSeq: 0, videoDraftSeq: 0, copies: [], unboundMaterials: [], unboundNodes: [] } } } })

  // 示例画布里已完成结果对应的任务记录
  await prisma.generateTask.create({
    data: {
      id: 'seed-task', userId: designerId, projectId: project.id, kind: 'image', model: 'mock-image-v1', prompt: '婚礼现场，女主与总裁并肩',
      params: { ratio: '9:16', resolution: '1080p', count: 2 }, source: 1, purpose: '婚礼场景', materialNodeId: 'mat_seed1', pointsFrozen: 20, status: 'finished',
      results: { create: [0, 1].map(k => ({ id: `seed-result-${k}`, nodeId: `seed-result-${k}`, status: 'succeeded', url: resultImages[k]!.url, cover: resultImages[k]!.url, placed: true, attempts: 1, finishedAt: new Date() })) }
    }
  })
  await prisma.generateTask.create({
    data: {
      id: 'seed-task-video', userId: designerId, projectId: project.id, kind: 'video', model: 'mock-video-v1', prompt: '婚礼现场，镜头缓慢推近，新郎牵起新娘的手',
      params: { ratio: '9:16', resolution: '720p', count: 2, duration: 5 }, source: 1, purpose: '婚礼场景', materialNodeId: 'mat_seed1', pointsFrozen: 300, status: 'finished',
      results: { create: [0, 1].map(k => ({ id: `seed-video-${k}`, nodeId: `seed-video-${k}`, status: 'succeeded', url: resultVideos[k]!.url, cover: resultVideos[k]!.coverUrl, placed: true, attempts: 1, finishedAt: new Date() })) }
    }
  })

  // ---------------------------------------------------------------- 一期新增：媒体种子、轻加工、AI 视频
  const ctx: SeedContext = {
    users, dramaIds, adminId, designerId, designer2Id: users.get('designer2')!.id, projectId: project.id, rnd, daysAgo, media: mediaApi
  }
  console.log('生成正片、素材视频、BGM、前贴库示例…')
  await seedMedia(prisma, ctx)
  await seedLightedit(prisma, ctx)
  await seedAivideo(prisma, ctx)
  console.log('生成演示项目（真实视频片段、图文视频流程）…')
  try {
    await seedDemo(prisma, ctx)
  } catch (e) {
    // 演示项目是附加数据：失败只打印，不让整个 seed 失败（容器入口是 set -e，seed 失败会让 web 反复重启）
    console.error('  [seed-demo] 演示项目生成失败，已跳过，其余数据不受影响：', e)
  }

  // ---------------------------------------------------------------- 数据分析助手：一段示例会话
  const zzj = users.get('zzj')!.id
  const conv = await prisma.aiConversation.create({ data: { userId: zzj, title: '昨天消耗前 5 的短剧' } })
  await prisma.aiMessage.create({ data: { conversationId: conv.id, role: 'user', content: '昨天消耗前 5 的短剧' } })
  await prisma.aiMessage.create({ data: { conversationId: conv.id, role: 'assistant', content: '这是种子数据里的示例回答，重新提问即可得到本地模型的真实回答。', followUps: [] } })

  const totals = await prisma.adDailyReport.aggregate({ _sum: { spend: true, revenue: true } })
  console.log('完成。')
  console.log(`  账号 ${USERS.length} 个，统一密码 ${SEED_PASSWORD}`)
  console.log(`  短剧 ${DRAMAS.length} 部，总消耗 $${Number(totals._sum.spend).toFixed(2)}，总收入 $${Number(totals._sum.revenue).toFixed(2)}`)
  console.log(`  媒体文件 ${await prisma.mediaFile.count()} 个；耗时 ${((Date.now() - started) / 1000).toFixed(1)} 秒`)
}

main()
  .catch(e => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
