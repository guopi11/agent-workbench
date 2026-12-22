/**
 * 字体：内置 9 款（原火山内置字体 key，契约 BUILTIN_FONTS）+ 常用系统字体 + 字幕 Arial-Bold。
 *
 * 新项目不再从腾讯云 COS 按需加载 85 款业务字体（原版 fontUrlMap，外网地址），也没有引入字体文件：
 * 每个 key 映射到一组本机字体栈，预览（CSS）和 PNG 烘焙（Canvas）用同一个 font-family，所见即所得。
 * 想要与原版字形一致，把字体文件放进 public/light-edit/fonts/ 并在 FONT_FILES 登记即可（FontFace 加载），见 todo-s2.md。
 */
import { BUILTIN_FONTS, SUBTITLE_FONT } from '../../../shared/lightedit'

export interface FontOption { value: string; label: string; family: string; group: 'builtin' | 'system' | 'subtitle' }

const CJK_SANS = '"Microsoft YaHei","PingFang SC","Noto Sans CJK SC","Source Han Sans SC",sans-serif'

const BUILTIN_FAMILY: Record<string, string> = {
  SY_Black: `"Source Han Sans SC","Noto Sans SC",${CJK_SANS}`,
  ALi_PuHui: `"Alibaba PuHuiTi","Alibaba PuHuiTi 2.0",${CJK_SANS}`,
  PM_ZhengDao: `"PangMenZhengDao","SimHei",${CJK_SANS}`,
  zcoolKuaiLe: '"ZCOOL KuaiLe","STXingkai","KaiTi","STKaiti",cursive',
  zcoolWenYi: '"ZCOOL XiaoWei","STSong","SimSun","Songti SC",serif',
  zcoolGaoDuanHei: `"ZCOOL QingKe HuangYou","SimHei",${CJK_SANS}`,
  zcoolKuHei: `"Microsoft YaHei UI","SimHei",${CJK_SANS}`,
  zcoolCangErYuYang: '"FangSong","STFangsong","FangSong_GB2312",serif',
  zcoolXiaoWeiLogo: '"STXinwei","KaiTi","STKaiti",serif'
}

const SYSTEM_FONTS: Array<[string, string, string]> = [
  ['SimHei', '黑体', '"SimHei","Heiti SC",sans-serif'],
  ['SimSun', '宋体', '"SimSun","Songti SC",serif'],
  ['KaiTi', '楷体', '"KaiTi","STKaiti",serif'],
  ['FangSong', '仿宋', '"FangSong","STFangsong",serif'],
  ['MicrosoftYaHei', '微软雅黑', CJK_SANS],
  ['Arial', 'Arial', 'Arial,"Helvetica Neue",sans-serif'],
  ['TimesNewRoman', 'Times New Roman', '"Times New Roman",Times,serif'],
  ['Georgia', 'Georgia', 'Georgia,serif'],
  ['Impact', 'Impact', 'Impact,"Arial Black",sans-serif'],
  ['Verdana', 'Verdana', 'Verdana,sans-serif'],
  ['Tahoma', 'Tahoma', 'Tahoma,sans-serif'],
  ['TrebuchetMS', 'Trebuchet MS', '"Trebuchet MS",sans-serif'],
  ['ComicSansMS', 'Comic Sans MS', '"Comic Sans MS",cursive'],
  ['CourierNew', 'Courier New', '"Courier New",monospace'],
  ['SegoeUI', 'Segoe UI', '"Segoe UI",sans-serif']
]

export const FONT_OPTIONS: FontOption[] = [
  ...BUILTIN_FONTS.map(f => ({ value: f.value, label: f.label, family: BUILTIN_FAMILY[f.value] ?? CJK_SANS, group: 'builtin' as const })),
  ...SYSTEM_FONTS.map(([value, label, family]) => ({ value, label, family, group: 'system' as const }))
]
export const SUBTITLE_FONT_OPTION: FontOption = { value: SUBTITLE_FONT, label: 'Arial-Bold（字幕）', family: 'Arial,"Helvetica Neue",sans-serif', group: 'subtitle' }

const byValue = new Map([...FONT_OPTIONS, SUBTITLE_FONT_OPTION].map(f => [f.value, f]))

/** 字体 key → CSS font-family（未知 key 当作字体名本身，再兜底中文无衬线） */
export function fontFamilyOf(font: string | undefined): string {
  if (!font) return byValue.get('SY_Black')!.family
  return byValue.get(font)?.family ?? `"${font}",${CJK_SANS}`
}

export function fontLabelOf(font: string) {
  return byValue.get(font)?.label ?? font
}

/** 套了系统花字时可选范围 = 内置 9 款 + 字幕字体（与原版一致：花字只认内置字体） */
export function fontOptionsFor(flower: boolean): FontOption[] {
  return flower ? [...FONT_OPTIONS.filter(f => f.group === 'builtin'), SUBTITLE_FONT_OPTION] : [...FONT_OPTIONS, SUBTITLE_FONT_OPTION]
}
