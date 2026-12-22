/** 种子数据的静态部分：账号、短剧、知识库、模型、技能。所有数据均为虚构，仅用于调试。 */

export const SEED_PASSWORD = 'Agent@123'

export const GROUPS = [
  { name: '福州春风组', line: 'putin' },
  { name: '杭州三组', line: 'putin' },
  { name: '设计一组', line: 'design' }
]

export const USERS = [
  { username: 'admin', nickname: '管理员', role: 'admin', permissions: ['*'], group: null, optimizerCode: null, points: 100000 },
  { username: 'zzj', nickname: '张之江', role: 'optimizer', permissions: ['putin:ai:chat'], group: '福州春风组', optimizerCode: 'zzj', points: 0 },
  { username: 'cpy', nickname: '陈佩云', role: 'optimizer', permissions: ['putin:ai:chat'], group: '福州春风组', optimizerCode: 'cpy', points: 0 },
  { username: 'lhm', nickname: '林浩铭', role: 'optimizer', permissions: ['putin:ai:chat'], group: '福州春风组', optimizerCode: 'lhm', points: 0 },
  { username: 'wjt', nickname: '王静婷', role: 'optimizer', permissions: ['putin:ai:chat'], group: '杭州三组', optimizerCode: 'wjt', points: 0 },
  { username: 'zxy', nickname: '赵星宇', role: 'optimizer', permissions: ['putin:ai:chat'], group: '杭州三组', optimizerCode: 'zxy', points: 0 },
  { username: 'ops', nickname: '运营小李', role: 'observer', permissions: ['putin:ai:chat', 'content:patchLibrary:view'], group: null, optimizerCode: null, points: 0 },
  // 轻加工 putin:recreate:lightedit；素材二创 putin:aivideo:use；前贴库 content:patchLibrary:view / edit（admin 为 *）
  { username: 'designer', nickname: '设计师小周', role: 'designer', permissions: ['putin:recreate:assistant', 'putin:recreate:lightedit', 'putin:aivideo:use', 'content:patchLibrary:view', 'content:patchLibrary:edit'], group: '设计一组', optimizerCode: null, points: 5000 },
  { username: 'designer2', nickname: '设计师小吴', role: 'designer', permissions: ['putin:recreate:assistant', 'putin:recreate:lightedit', 'putin:aivideo:use', 'content:patchLibrary:view'], group: '设计一组', optimizerCode: null, points: 300 }
]

/** 一期新增的权限码 */
export const NEW_PERMISSIONS = ['putin:recreate:lightedit', 'putin:aivideo:use', 'content:patchLibrary:view', 'content:patchLibrary:edit'] as const

/** 短剧：code, name, nameEn, genre, ipName, language, productLine, 上线距今天数, 基础日消耗, 基础 ROI */
export const DRAMAS: Array<[string, string, string, string, string | null, string, string, number, number, number, string]> = [
  ['860282', '闪婚总裁的替身新娘', 'The Substitute Bride', '霸总', 'IP-替身新娘', 'en', 'ShortTV', 80, 4200, 1.32, '女主代替姐姐嫁入豪门，与冷面总裁从契约婚姻走向真爱。'],
  ['860283', '闪婚总裁的替身新娘（西语版）', 'La Novia Sustituta', '霸总', 'IP-替身新娘', 'es', 'ShortTV', 60, 2100, 1.18, '西语配音版。'],
  ['860284', '闪婚总裁的替身新娘（葡语版）', 'A Noiva Substituta', '霸总', 'IP-替身新娘', 'pt', 'ShortTV', 45, 1500, 1.05, '葡语配音版。'],
  ['861010', '重生之复仇千金', 'Reborn for Revenge', '复仇', 'IP-复仇千金', 'en', 'ShortTV', 70, 3600, 1.21, '被害身亡的千金重生回十年前，步步为营向仇人复仇。'],
  ['861011', '重生之复仇千金（西语版）', 'Renacida para Vengarse', '复仇', 'IP-复仇千金', 'es', 'ShortTV', 40, 1300, 0.96, '西语配音版。'],
  ['862201', '战神归来', 'Return of the War God', '战神', null, 'en', 'ShortTV', 90, 2800, 0.88, '退役战神隐姓埋名做上门女婿，遭人羞辱后身份曝光。'],
  ['862350', '甜宠：隔壁的影帝', 'My Neighbor the Superstar', '甜宠', null, 'en', 'ReelShort', 55, 2400, 1.45, '普通女孩与隐居的影帝做了邻居。'],
  ['862351', '甜宠：隔壁的影帝（葡语版）', 'Meu Vizinho Famoso', '甜宠', null, 'pt', 'ReelShort', 30, 900, 1.12, '葡语配音版。'],
  ['863001', '午夜狼人契约', 'Midnight Alpha Contract', '狼人', null, 'en', 'ReelShort', 65, 3100, 1.08, '人类女孩被迫与狼人首领签下契约。'],
  ['863120', '豪门萌宝：爹地快追妈咪', 'Daddy, Chase Mommy!', '萌宝', null, 'en', 'ShortTV', 35, 1800, 1.27, '天才萌宝帮妈妈找回失散多年的总裁爹地。'],
  ['863500', '神医下山', 'The Divine Doctor', '神医', null, 'es', 'ShortTV', 50, 1600, 0.79, '隐世神医下山历练，一手医术震惊豪门。'],
  ['864001', '悬疑：第十三个房客', 'The Thirteenth Tenant', '悬疑', null, 'en', 'ReelShort', 12, 1200, 0.92, '公寓里接连发生怪事，第十三个房客身份成谜。'],
  ['864100', '离婚后前夫跪求复合', 'Ex-Husband Begs Back', '霸总', null, 'en', 'ShortTV', 8, 1500, 1.15, '离婚后女主身份揭晓，前夫追悔莫及。'],
  ['864200', '重生之复仇千金（葡语版）', 'Renascida para a Vingança', '复仇', 'IP-复仇千金', 'pt', 'ShortTV', 3, 0, 0, '即将上线的葡语版，用于新剧预测。']
]

export const CHANNELS: Array<[string, number]> = [['tt', 0.45], ['fb', 0.3], ['gg', 0.15], ['snap', 0.1]]

/** 国家、消耗占比、ROI 系数（不同语言的剧只投对应国家） */
export const COUNTRIES: Record<string, Array<[string, number, number]>> = {
  en: [['US', 0.55, 1.1], ['GB', 0.15, 1.0], ['CA', 0.12, 1.05], ['AU', 0.1, 0.95], ['PH', 0.08, 0.6]],
  es: [['MX', 0.45, 1.0], ['ES', 0.2, 1.15], ['CO', 0.2, 0.85], ['AR', 0.15, 0.8]],
  pt: [['BR', 0.85, 1.0], ['PT', 0.15, 1.2]]
}

export const KNOWLEDGE = [
  { title: '素材上传报错 40002：视频码率超限', category: '素材', keywords: ['40002', '上传', '码率'], content: '错误码 40002 表示视频码率超过渠道上限（TikTok 单视频码率不超过 20Mbps，Facebook 不超过 25Mbps）。处理：用剪辑工具导出时选择 H.264、码率 8~12Mbps、帧率 30fps；或在素材中心使用「一键转码」。转码后重新上传即可。' },
  { title: '素材上传报错 40007：时长不符合要求', category: '素材', keywords: ['40007', '时长'], content: 'TikTok 信息流素材时长需在 5~60 秒之间，Snapchat 需在 3~180 秒之间。超出范围会返回 40007。请裁剪后重新上传。' },
  { title: '创编报错 E1003：账户余额不足', category: '创编报错', keywords: ['E1003', '余额', '创编'], content: '创建广告时返回 E1003，说明投放账户余额低于日预算总和。请联系财务在「账户管理-充值申请」提交充值，或降低日预算后重试。' },
  { title: '创编报错 E2011：像素未绑定', category: '创编报错', keywords: ['E2011', '像素', 'pixel'], content: 'E2011 表示所选账户没有绑定该产品的像素。在「像素管理」页把像素授权给账户，等待 5 分钟同步后重新创编。' },
  { title: '如何申请投放账户权限', category: '权限', keywords: ['权限', '账户', '申请'], content: '在 OA 发起「投放账户权限申请」，填写账户 ID 与用途，组长审批后由投放平台管理员在「账户分配」中授权，一般 1 个工作日内生效。生效后需重新登录系统。' },
  { title: 'AI 助手看不到数据', category: '权限', keywords: ['看不到', '数据', '权限', 'AI'], content: 'AI 助手的数据范围与报表页一致：优化师只能看到本组数据，观察者可以看到全部。如果报表页能看到而 AI 助手看不到，请反馈具体问题和时间。' },
  { title: '关停与加量的规则口径', category: '制度', keywords: ['关停', '加量', '规则', 'ROI'], content: '默认规则：花费超过 300 美元且 ROI 低于 0.5 或没有出单的计划建议关停；ROI 低于 0.85 建议缩量；ROI 不低于 1.3 且 CTR 不低于 1% 建议加量。新剧上线前 3 天不做关停判断。' },
  { title: '新剧冷启动预算建议', category: '制度', keywords: ['新剧', '冷启动', '预算'], content: '新剧首日建议每个渠道预算 300~500 美元，测试 3~5 组素材；第 2~3 天保留 CTR 前 30% 的素材加量，其余关停。' }
]

export const GENERATE_MODELS = [
  { code: 'mock-image-v1', kind: 'image', name: '通用生图（模拟）', pointsPerUnit: 10, maxCount: 4, ratios: ['9:16', '1:1', '16:9', '3:4'], resolutions: ['1080p', '720p'], durations: [] as number[] },
  { code: 'mock-image-hd', kind: 'image', name: '高清生图（模拟）', pointsPerUnit: 20, maxCount: 4, ratios: ['9:16', '1:1', '16:9'], resolutions: ['2k', '1080p'], durations: [] as number[] },
  { code: 'mock-video-v1', kind: 'video', name: '图生视频（模拟）', pointsPerUnit: 30, maxCount: 2, ratios: ['9:16', '16:9'], resolutions: ['1080p', '720p'], durations: [5, 10] }
]

export const SKILLS = [
  { slug: 'preroll-idea', name: '前贴创意', icon: 'idea', description: '根据短剧剧情给出 3 个前贴创意方向，并写成文案', instruction: '用户想要前贴创意。先读画布了解现状，再结合短剧剧情给出 3 个不同方向（冲突开场、悬念反转、情绪共鸣），每个方向写成一条 60 字以内的前贴文案，用 create_copy 放到画布上。不要提交生成。' },
  { slug: 'storyboard', name: '分镜出图', icon: 'idea', description: '把一条前贴文案拆成 3~4 个分镜，写好生图提示词', instruction: '用户想把前贴文案做成分镜。找到对应文案，拆成 3~4 个镜头；为每个镜头在该文案的素材组下创建图片草稿并写好提示词（主体、动作、场景、镜头、光线、风格）。用户确认后再提交生成。' },
  { slug: 'video-from-image', name: '图生视频', icon: 'video', description: '用素材组里的图片生成 5 秒前贴视频', instruction: '用户想用图片生成视频。确认素材组里有参考图，用 list_models 查视频模型，写视频提示词（镜头运动、节奏、情绪），用户确认后提交生成。' }
]

// ============================================================ 一期新增：轻加工 / AI 视频 / 前贴库的静态数据

/** 语言表（确认入库下拉、字幕识别语种） */
export const LANGUAGES = [
  { code: 'en', name: '英语', nameEn: 'English', asrCode: 'en', sort: 1 },
  { code: 'zh', name: '中文', nameEn: 'Chinese', asrCode: 'zh', sort: 2 },
  { code: 'es', name: '西班牙语', nameEn: 'Spanish', asrCode: 'es', sort: 3 },
  { code: 'pt', name: '葡萄牙语', nameEn: 'Portuguese', asrCode: 'pt', sort: 4 },
  { code: 'id', name: '印尼语', nameEn: 'Indonesian', asrCode: 'id', sort: 5 },
  { code: 'th', name: '泰语', nameEn: 'Thai', asrCode: 'th', sort: 6 },
  { code: 'vi', name: '越南语', nameEn: 'Vietnamese', asrCode: 'vi', sort: 7 },
  { code: 'ja', name: '日语', nameEn: 'Japanese', asrCode: 'ja', sort: 8 },
  { code: 'ko', name: '韩语', nameEn: 'Korean', asrCode: 'ko', sort: 9 },
  { code: 'fr', name: '法语', nameEn: 'French', asrCode: 'fr', sort: 10 },
  { code: 'de', name: '德语', nameEn: 'German', asrCode: 'de', sort: 11 },
  { code: 'ar', name: '阿拉伯语', nameEn: 'Arabic', asrCode: 'ar', sort: 12 }
]

/** 有正片的剧：6 集，每集 40~60 秒，540×960；音频为可分离的「人声中置 + 音乐两侧」 */
export const EPISODE_SCRIPTS: Record<string, { hookEpisode: number; music: 'romantic' | 'tense'; durations: number[]; episodes: string[][] }> = {
  '860282': {
    hookEpisode: 4,
    music: 'romantic',
    durations: [48, 55, 42, 60, 51, 45],
    episodes: [
      ['My sister ran away the night before the wedding.', 'So they put me in her dress.', 'Nobody can know who I really am.', 'He is cold. He never smiles.', 'Smile, and walk down the aisle.', 'Tonight, I become Mrs. Gu.'],
      ['You are not the woman I agreed to marry.', 'Then send me back.', 'No. A contract is a contract.', 'One year. Then we sign the divorce.', 'Deal. Do not fall for me.', 'I would never.'],
      ['Who left these flowers on my desk?', 'The CEO ordered them himself.', 'Why is he being kind to me?', 'Because his grandmother is watching.', 'Or maybe not.'],
      ['My sister is back.', 'She wants her husband, and her life.', 'Get out of my house, fake bride.', 'This is my house now.', 'He walked in and took my hand.', 'She stays. You leave.', 'I did not see that coming.'],
      ['The party is a trap. Be careful.', 'Someone spilled wine on my dress.', 'Look at her. A nobody.', 'Watch your words. She is my wife.', 'The whole room went silent.', 'For the first time, I felt safe.'],
      ['The contract fell out of his drawer.', 'He tore it in half.', 'I do not want a year.', 'I want forever.', 'Then ask me properly this time.']
    ]
  },
  '861010': {
    hookEpisode: 3,
    music: 'tense',
    durations: [52, 44, 58, 47, 40, 56],
    episodes: [
      ['我死在了二十五岁那年。', '再睁眼，回到了十年前。', '这一次，我不会再信任何人。', '陆沉，你欠我的，一样一样还。', '游戏开始了。'],
      ['继母又在汤里下了药。', '我把汤换给了她的女儿。', '姐姐，你怎么脸色这么差？', '她们开始怕我了。', '很好。'],
      ['订婚宴上，陆沉向我求婚。', '上一世，我答应了。', '这一世，我当众把戒指扔进了酒杯。', '你配不上我。', '全场哗然。', '我只是拿回属于我的尊严。'],
      ['公司账本被人动了手脚。', '证据就在父亲的保险柜里。', '密码是我母亲的生日。', '原来她什么都留给了我。', '下一步，让他们身败名裂。'],
      ['陆沉找上门来。', '你变了。', '是你从来没看清我。', '出去。', '门关上的那一刻，我笑了。'],
      ['股东大会，我拿出了全部证据。', '继母当场瘫坐在地上。', '陆沉被警察带走。', '妈妈，我替你讨回来了。', '可是，真正的幕后人还没现身。', '下一集，见分晓。']
    ]
  }
}

/** 有视频的已投放素材：这两部剧取消耗最高的前 4 条，其余有投放的剧各取前 1 条（共 19 条），时长 15~30 秒 */
export const MATERIAL_VIDEO_TOP: Record<string, number> = { '860282': 4, '861010': 4 }
export const MATERIAL_VIDEO_TOP_DEFAULT = 1

/** 素材视频的台词（按钩子类型） */
export const HOOK_LINES: Record<string, string[]> = {
  冲突开场: ['你凭什么站在这里？', '因为今天，这里我说了算。', '她一句话，全场安静。'],
  身份反转: ['他们都以为她是个穷丫头。', '直到董事长亲自来接她。', '原来她才是真千金。'],
  悬念钩子: ['那封信里到底写了什么？', '她看完之后，脸色煞白。', '答案，在第一集。'],
  情绪爆发: ['我忍了三年，今天不忍了！', '这一巴掌，是替我母亲打的。', '所有人都愣住了。'],
  甜蜜互动: ['外套给你，别感冒了。', '你是在关心我吗？', '他耳朵红了。'],
  打脸名场面: ['就你也配进这扇门？', '保安，把他请出去。', '不好意思，这栋楼是我的。']
}

/** 系统 BGM（归属 admin，isSystem = true） */
export const SYSTEM_BGMS: Array<{ name: string; category: string; style: 'calm' | 'tense' | 'upbeat' | 'sad' | 'epic' | 'romantic' | 'suspense' | 'electronic'; durationSec: number }> = [
  { name: '清晨咖啡', category: '舒缓', style: 'calm', durationSec: 62 },
  { name: '暗流涌动', category: '紧张', style: 'tense', durationSec: 45 },
  { name: '阳光街道', category: '欢快', style: 'upbeat', durationSec: 38 },
  { name: '雨夜独白', category: '伤感', style: 'sad', durationSec: 75 },
  { name: '王者归来', category: '史诗', style: 'epic', durationSec: 52 },
  { name: '心动瞬间', category: '甜蜜', style: 'romantic', durationSec: 58 },
  { name: '迷雾疑云', category: '悬疑', style: 'suspense', durationSec: 90 },
  { name: '霓虹节拍', category: '电子', style: 'electronic', durationSec: 30 }
]

/** 设计师 designer 的个人 BGM */
export const PERSONAL_BGMS: typeof SYSTEM_BGMS = [
  { name: '小周的复仇鼓点', category: '紧张', style: 'tense', durationSec: 34 },
  { name: '小周的婚礼钢琴', category: '甜蜜', style: 'romantic', durationSec: 41 }
]

const baseStyle = {
  content: '标题文字', font: 'SY_Black', fontSize: 20, fontColor: '#FFFFFF', fontOpacity: 100, letterSpacing: 0, lineSpacing: 0, align: 'Center',
  bold: false, underline: false, italic: false,
  stroke: { enabled: false, color: '#000000', opacity: 100, width: 0.8 },
  shadow: { enabled: false, color: '#000000', opacity: 70, distance: 4, angle: 90, blur: 8 },
  background: { enabled: false, color: '#000000', opacity: 40, radius: 0, widthPercent: 100, heightPx: 60 },
  animation: { in: 'none', inDuration: 0.5, out: 'none', outDuration: 0.5 },
  flowerText: ''
}

/** 系统字体模板（createById = 1 = admin），fontStyleJson 形状 = PersonalTemplateStyle */
export const SYSTEM_FONT_TEMPLATES = [
  { templateName: '白字黑边字幕', style: { ...baseStyle, font: 'ARIALBD', fontSize: 15, bold: true, stroke: { enabled: true, color: '#000000', opacity: 100, width: 1 } } },
  { templateName: '黄色大标题', style: { ...baseStyle, fontSize: 32, fontColor: '#FFD400', bold: true, stroke: { enabled: true, color: '#000000', opacity: 100, width: 2 }, animation: { in: 'popIn', inDuration: 0.5, out: 'none', outDuration: 0.5 } } },
  { templateName: '黑底白字', style: { ...baseStyle, fontSize: 18, background: { enabled: true, color: '#000000', opacity: 60, radius: 8, widthPercent: 100, heightPx: 44 } } },
  { templateName: '红色警示', style: { ...baseStyle, fontSize: 26, fontColor: '#FF3B30', bold: true, shadow: { enabled: true, color: '#000000', opacity: 80, distance: 3, angle: 90, blur: 6 } } },
  { templateName: '花字-落日', style: { ...baseStyle, fontSize: 30, flowerText: 'sunset' } },
  { templateName: '渐显柔和', style: { ...baseStyle, fontSize: 22, fontOpacity: 90, letterSpacing: 2, animation: { in: 'gradualIn', inDuration: 0.8, out: 'gradualOut', outDuration: 0.8 } } }
]

/** designer 的个人模板 */
export const PERSONAL_FONT_TEMPLATES = [
  { templateName: '小周常用-粉色描边', style: { ...baseStyle, fontSize: 24, fontColor: '#FF85C0', stroke: { enabled: true, color: '#FFFFFF', opacity: 100, width: 1.5 } } }
]

/** 前贴库示例（真实视频，归 designer） */
export const PREROLL_SAMPLES = [
  { prerollName: '替身新娘-婚礼反转前贴', dramaCode: '860282', patchContentType: 1, productLine: null, languageCode: 'en', durationSec: 12, usageLevel: 'ok', tags: ['反转', '婚礼'], patchCopy: 'She was forced to marry in her sister\'s place. Nobody expected the groom to say this…', lines: ['She took her sister\'s place.', 'At the altar, he lifted the veil.', 'You are not her… and I am glad.'] },
  { prerollName: '复仇千金-重生开场前贴', dramaCode: '861010', patchContentType: 1, productLine: 'shortmax', languageCode: 'en', durationSec: 15, usageLevel: 'suggest', usageNotice: '结尾字幕建议换成本地化文案', tags: ['重生', '复仇'], patchCopy: '她死在二十五岁，再睁眼回到了十年前。这一次，她要所有人付出代价。', lines: ['我死在了二十五岁。', '再睁眼，回到了十年前。', '这一次，轮到你们了。'] },
  { prerollName: '影帝邻居-甜宠原片切片', dramaCode: '862350', patchContentType: 3, productLine: 'vibeshort', languageCode: 'en', durationSec: 10, usageLevel: null, tags: ['甜宠'], patchCopy: 'Her new neighbor looks exactly like the movie star on her poster.', lines: ['Wait… are you…', 'Shh. I am just your neighbor.'] }
]

