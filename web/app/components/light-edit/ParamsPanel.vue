<script setup lang="ts">
/**
 * 参数面板：随选中对象变化。优先级 文字 > 视频片段 > BGM / 人声 > 图片 > 模糊 > 接缝（转场时长）。
 * 数值参数都经 store 的 action 修改（带撤销），连续拖动用 mergeKey 合并成一步。
 */
import { NButton, NCheckbox, NColorPicker, NEmpty, NInput, NRadioButton, NRadioGroup, NSelect, NSwitch } from 'naive-ui'
import { LIGHTEDIT_LIMITS, TEXT_ANIM_IN_PRESETS, TEXT_ANIM_OUT_PRESETS, TRANSITIONS, type BgmClip, type TextAlign, type TextClip } from '#shared/lightedit'
import { useEditor } from '~/composables/light-edit/useEditorStore'
import { fontOptionsFor } from '~/utils/light-edit/fonts'
import { dbFromPercent, percentFromDb } from '~/utils/light-edit/volume-db'
import ParamNumberRow from './params/ParamNumberRow.vue'
import ParamVolumeRow from './params/ParamVolumeRow.vue'

const emit = defineEmits<{ separate: [segId: number] }>()
const store = useEditor()
const L = LIGHTEDIT_LIMITS

const c = computed(() => store.content.value)
const texts = computed(() => c.value.textClips.filter(t => store.selection.text.includes(t.id)))
const segs = computed(() => c.value.videoSegments.filter(s => store.selection.video.includes(s.id)))
const bgm = computed(() => c.value.bgmClips.find(x => x.id === store.selection.bgm[0]) ?? null)
const vocals = computed(() => c.value.vocalsClips.find(x => x.id === store.selection.vocals[0]) ?? null)
const image = computed(() => c.value.imageClips.find(x => x.id === store.selection.image) ?? null)
const mosaic = computed(() => c.value.mosaicClips.find(x => x.id === store.selection.mosaic) ?? null)
const boundary = computed(() => store.boundaries.value.find(b => b.id === store.selection.boundary) ?? null)
const transition = computed(() => c.value.transitionClips.find(t => t.rightSegId === store.selection.boundary) ?? null)

const kind = computed(() => (texts.value.length ? 'text' : segs.value.length ? 'video' : bgm.value ? 'bgm' : vocals.value ? 'vocals' : image.value ? 'image' : mosaic.value ? 'mosaic' : boundary.value ? 'boundary' : 'none'))
const title = computed(() => ({ text: `文字（${texts.value.length}）`, video: `视频片段（${segs.value.length}）`, bgm: 'BGM', vocals: '人声', image: '图片', mosaic: '模糊', boundary: '转场', none: '参数' })[kind.value])

// ---------------------------------------------------------------- 文字
const t0 = computed<TextClip | null>(() => texts.value[0] ?? null)
const ids = computed(() => texts.value.map(t => t.id))
function setText(patch: Partial<TextClip>, merge = true) {
  if (!ids.value.length) return
  store.updateTexts(ids.value, patch, '修改文字', merge ? `text-${Object.keys(patch).join(',')}-${ids.value[0]}` : undefined)
}
const fontOptions = computed(() => fontOptionsFor(!!t0.value?.flowerText).map(f => ({ label: f.label, value: f.value })))
const num = (key: 'fontSize' | 'letterSpacing' | 'lineSpacing' | 'fontOpacity') => ({ value: t0.value?.[key] ?? 0, 'onUpdate:value': (v: number) => setText({ [key]: v } as Partial<TextClip>) })
function setStroke(patch: Partial<TextClip['stroke']>) { setText({ stroke: { ...t0.value!.stroke, ...patch } }) }
function setShadow(patch: Partial<TextClip['shadow']>) { setText({ shadow: { ...t0.value!.shadow, ...patch } }) }
function setBg(patch: Partial<TextClip['background']>) { setText({ background: { ...t0.value!.background, ...patch } }) }
function setAnim(patch: Partial<TextClip['animation']>) { setText({ animation: { ...t0.value!.animation, ...patch } }) }

// ---------------------------------------------------------------- 视频片段
const s0 = computed(() => segs.value[0] ?? null)
const segVolumeDb = computed(() => dbFromPercent(s0.value?.volume ?? 100))
const segMixed = computed(() => segs.value.some(s => s.volume !== segs.value[0]!.volume))
let adjustBase: Map<number, number> | null = null
function setSegVolume(db: number) {
  const pct = percentFromDb(db)
  store.setSegmentProps(store.selection.video, () => ({ volume: pct, muted: pct === 0 }), '调整音量', `seg-volume-${store.selection.video.join(',')}`)
}
function adjustSegVolume(delta: number) {
  if (!adjustBase) adjustBase = new Map(segs.value.map(s => [s.id, s.volume]))
  const base = adjustBase
  store.setSegmentProps(store.selection.video, s => { const pct = percentFromDb(dbFromPercent(base.get(s.id) ?? s.volume) + delta); return { volume: pct, muted: pct === 0 } }, '调整音量', `seg-volume-${store.selection.video.join(',')}`)
}
const fadeMax = (dur: number, other: number) => Math.max(0, Math.min(L.fade.max, Math.round((dur - other) * 10) / 10))
function setSegFade(side: 'in' | 'out', v: number) {
  store.setSegmentProps(store.selection.video, s => (side === 'in' ? { fadeInSec: Math.min(v, fadeMax(s.duration, s.fadeOutSec ?? 0)) } : { fadeOutSec: Math.min(v, fadeMax(s.duration, s.fadeInSec ?? 0)) }), '设置淡入淡出', `seg-fade-${side}-${store.selection.video.join(',')}`)
}

// ---------------------------------------------------------------- BGM / 人声
const audio = computed<{ key: 'bgmClips' | 'vocalsClips'; clip: BgmClip } | null>(() => (bgm.value ? { key: 'bgmClips', clip: bgm.value } : vocals.value ? { key: 'vocalsClips', clip: vocals.value } : null))
function setAudio(patch: Partial<BgmClip>) {
  const a = audio.value
  if (a) store.updateClip(a.key, a.clip.id, patch, '修改音频', `audio-${Object.keys(patch).join(',')}-${a.clip.id}`)
}
const audioDur = computed(() => (audio.value ? (audio.value.clip.widthPercent / 100) * store.total.value : 0))
const mapTr = computed(() => (transition.value ? TRANSITIONS.find(t => t.key === transition.value!.type)?.name : ''))
</script>

<template>
  <div class="params">
    <div class="head"><b>{{ title }}</b></div>
    <NEmpty v-if="kind === 'none'" description="在时间线上选中一个片段，这里调整它的参数" size="small" style="margin-top: 40px" />

    <!-- 文字 -->
    <div v-else-if="kind === 'text' && t0" class="body">
      <label class="lab">内容</label>
      <NInput :value="t0.content" type="textarea" :autosize="{ minRows: 2, maxRows: 6 }" @update:value="v => setText({ content: v })" />
      <label class="lab">字体</label>
      <NSelect size="small" :value="t0.font" :options="fontOptions" filterable @update:value="v => setText({ font: v }, false)" />
      <ParamNumberRow label="字号" :min="L.fontSize.min" :max="L.fontSize.max" v-bind="num('fontSize')" />
      <ParamNumberRow label="不透明度" :min="0" :max="100" unit="%" v-bind="num('fontOpacity')" />
      <ParamNumberRow label="字间距" :min="L.letterSpacing.min" :max="L.letterSpacing.max" v-bind="num('letterSpacing')" />
      <ParamNumberRow label="行间距" :min="L.lineSpacing.min" :max="L.lineSpacing.max" v-bind="num('lineSpacing')" />
      <div class="row">
        <label class="lab">颜色</label>
        <NColorPicker size="small" :value="t0.fontColor" :modes="['hex']" :show-alpha="false" style="width: 90px" @update:value="(v: string) => setText({ fontColor: v.slice(0, 7).toUpperCase() })" />
        <NCheckbox :checked="t0.bold" @update:checked="v => setText({ bold: v }, false)">粗</NCheckbox>
        <NCheckbox :checked="t0.italic" @update:checked="v => setText({ italic: v }, false)">斜</NCheckbox>
        <NCheckbox :checked="t0.underline" @update:checked="v => setText({ underline: v }, false)">下划线</NCheckbox>
      </div>
      <NRadioGroup size="small" :value="t0.align" @update:value="(v: TextAlign) => setText({ align: v }, false)">
        <NRadioButton value="Left" label="左" /><NRadioButton value="Center" label="中" /><NRadioButton value="Right" label="右" />
      </NRadioGroup>

      <div class="sect"><NSwitch size="small" :value="t0.stroke.enabled" @update:value="v => setStroke({ enabled: v })" /> 描边</div>
      <template v-if="t0.stroke.enabled">
        <div class="row"><label class="lab">颜色</label><NColorPicker size="small" :value="t0.stroke.color" :modes="['hex']" :show-alpha="false" style="width: 90px" @update:value="(v: string) => setStroke({ color: v.slice(0, 7).toUpperCase() })" /></div>
        <ParamNumberRow sub label="粗细" :min="L.stroke.widthMin" :max="L.stroke.widthMax" :step="L.stroke.widthStep" :value="t0.stroke.width" @update:value="v => setStroke({ width: v })" />
      </template>

      <div class="sect"><NSwitch size="small" :value="t0.shadow.enabled" @update:value="v => setShadow({ enabled: v })" /> 阴影</div>
      <template v-if="t0.shadow.enabled">
        <div class="row"><label class="lab">颜色</label><NColorPicker size="small" :value="t0.shadow.color" :modes="['hex']" :show-alpha="false" style="width: 90px" @update:value="(v: string) => setShadow({ color: v.slice(0, 7).toUpperCase() })" /></div>
        <ParamNumberRow sub label="距离" :min="0" :max="L.shadow.distanceMax" :value="t0.shadow.distance" @update:value="v => setShadow({ distance: v })" />
        <ParamNumberRow sub label="模糊" :min="0" :max="L.shadow.blurMax" :value="t0.shadow.blur" @update:value="v => setShadow({ blur: v })" />
        <ParamNumberRow sub label="角度" :min="0" :max="L.shadow.angleMax" unit="°" :value="t0.shadow.angle" @update:value="v => setShadow({ angle: v })" />
        <ParamNumberRow sub label="不透明度" :min="0" :max="100" unit="%" :value="t0.shadow.opacity" @update:value="v => setShadow({ opacity: v })" />
      </template>

      <div class="sect"><NSwitch size="small" :value="t0.background.enabled" @update:value="v => setBg({ enabled: v })" /> 背景</div>
      <template v-if="t0.background.enabled">
        <div class="row"><label class="lab">颜色</label><NColorPicker size="small" :value="t0.background.color" :modes="['hex']" :show-alpha="false" style="width: 90px" @update:value="(v: string) => setBg({ color: v.slice(0, 7).toUpperCase() })" /></div>
        <ParamNumberRow sub label="不透明度" :min="0" :max="100" unit="%" :value="t0.background.opacity" @update:value="v => setBg({ opacity: v })" />
        <ParamNumberRow sub label="圆角" :min="0" :max="L.background.radiusMax" :value="t0.background.radius" @update:value="v => setBg({ radius: v })" />
        <ParamNumberRow sub label="宽度" :min="10" :max="100" unit="%" :value="t0.background.widthPercent" @update:value="v => setBg({ widthPercent: v })" />
        <ParamNumberRow sub label="高度" :min="10" :max="L.background.heightMax" :value="t0.background.heightPx" @update:value="v => setBg({ heightPx: v })" />
      </template>

      <div class="sect">动画</div>
      <label class="lab">入场</label>
      <NSelect size="small" :value="t0.animation.in" :options="TEXT_ANIM_IN_PRESETS.map(p => ({ label: p.label, value: p.value }))" @update:value="v => setAnim({ in: v, inDuration: v === 'none' ? 0 : (t0!.animation.inDuration || L.textAnimation.default) })" />
      <ParamNumberRow v-if="t0.animation.in !== 'none'" sub label="入场时长" unit="s" :min="L.textAnimation.minSide" :max="10" :step="L.textAnimation.step" :value="t0.animation.inDuration" @update:value="v => setAnim({ inDuration: v })" />
      <label class="lab">出场</label>
      <NSelect size="small" :value="t0.animation.out" :options="TEXT_ANIM_OUT_PRESETS.map(p => ({ label: p.label, value: p.value }))" @update:value="v => setAnim({ out: v, outDuration: v === 'none' ? 0 : (t0!.animation.outDuration || L.textAnimation.default) })" />
      <ParamNumberRow v-if="t0.animation.out !== 'none'" sub label="出场时长" unit="s" :min="L.textAnimation.minSide" :max="10" :step="L.textAnimation.step" :value="t0.animation.outDuration" @update:value="v => setAnim({ outDuration: v })" />
    </div>

    <!-- 视频片段 -->
    <div v-else-if="kind === 'video' && s0" class="body">
      <div class="info">{{ s0.label }}<template v-if="segs.length > 1"> 等 {{ segs.length }} 段</template><br>{{ s0.startTime.toFixed(2) }}s ~ {{ s0.endTime.toFixed(2) }}s（{{ s0.duration.toFixed(2) }} 秒）</div>
      <ParamVolumeRow :value="segVolumeDb" :mixed="segMixed" @set="setSegVolume" @adjust="adjustSegVolume" @adjust-end="adjustBase = null" />
      <ParamNumberRow label="淡入" unit="s" :min="0" :max="fadeMax(s0.duration, s0.fadeOutSec ?? 0)" :step="L.fade.step" step-arrows :value="s0.fadeInSec ?? 0" @update:value="v => setSegFade('in', v)" />
      <ParamNumberRow label="淡出" unit="s" :min="0" :max="fadeMax(s0.duration, s0.fadeInSec ?? 0)" :step="L.fade.step" step-arrows :value="s0.fadeOutSec ?? 0" @update:value="v => setSegFade('out', v)" />
      <NButton v-if="segs.length === 1" size="small" block :loading="store.separatingSegId.value === s0.id" :disabled="s0.muted && s0.volume === 0" @click="emit('separate', s0.id)">
        {{ s0.muted && s0.volume === 0 ? '已静音（已分离人声）' : '分离人声与 BGM' }}
      </NButton>
      <div class="hint">分离后原片段静音，人声和 BGM 各占一条音频轨，可以分别调音量、裁剪、删除。</div>
    </div>

    <!-- BGM / 人声 -->
    <div v-else-if="kind === 'bgm' || kind === 'vocals'" class="body">
      <template v-if="audio">
        <div class="info">{{ audio.clip.name }}<br>时长 {{ audioDur.toFixed(1) }} 秒（素材 {{ audio.clip.maxDuration.toFixed(1) }} 秒）</div>
        <ParamVolumeRow :value="dbFromPercent(audio.clip.volume)" @set="db => setAudio({ volume: percentFromDb(db) })" @adjust="d => setAudio({ volume: percentFromDb(dbFromPercent(audio!.clip.volume) + d) })" />
        <ParamNumberRow label="淡入" unit="s" :min="0" :max="Math.min(L.fade.max, audioDur)" :step="L.fade.step" step-arrows :value="audio.clip.fadeInSec ?? 0" @update:value="v => setAudio({ fadeInSec: v })" />
        <ParamNumberRow label="淡出" unit="s" :min="0" :max="Math.min(L.fade.max, audioDur)" :step="L.fade.step" step-arrows :value="audio.clip.fadeOutSec ?? 0" @update:value="v => setAudio({ fadeOutSec: v })" />
      </template>
    </div>

    <!-- 图片 -->
    <div v-else-if="kind === 'image' && image" class="body">
      <div class="info">{{ image.name }}</div>
      <ParamNumberRow label="大小" unit="%" :min="L.image.sizeMin" :max="L.image.sizeMax" :value="image.sizePercent" @update:value="v => store.updateClip('imageClips', image!.id, { sizePercent: v }, '调整图片大小', `image-size-${image!.id}`)" />
      <ParamNumberRow label="不透明度" unit="%" :min="0" :max="100" :value="image.opacity ?? 100" @update:value="v => store.updateClip('imageClips', image!.id, { opacity: v }, '调整图片透明度', `image-opacity-${image!.id}`)" />
      <div class="hint">在预览画面里拖动图片调整位置。</div>
    </div>

    <!-- 模糊 -->
    <div v-else-if="kind === 'mosaic' && mosaic" class="body">
      <ParamNumberRow label="模糊强度" :min="L.mosaic.strengthMin" :max="L.mosaic.strengthMax" :value="mosaic.blurStrength ?? L.mosaic.defaultStrength" @update:value="v => store.updateClip('mosaicClips', mosaic!.id, { blurStrength: v }, '调整模糊强度', `mosaic-strength-${mosaic!.id}`)" />
      <div class="hint">在预览画面里拖动 / 缩放模糊区域；区域宽高不小于 {{ L.mosaic.minSizePercent }}%。</div>
    </div>

    <!-- 转场 -->
    <div v-else-if="kind === 'boundary' && boundary" class="body">
      <div class="info">{{ transition ? `转场：${mapTr}` : '这个接缝还没有转场，到左侧「转场」里选一个' }}</div>
      <ParamNumberRow v-if="transition" label="转场时长" unit="s" :min="L.transition.min" :max="Math.max(L.transition.min, boundary.maxDuration)" :step="L.transition.step" :value="transition.duration" @update:value="v => store.setTransition(boundary!.id, transition!.type, v)" />
      <div class="hint">转场不会缩短成片总时长；时长不超过 {{ Math.min(3, boundary.maxDuration).toFixed(1) }} 秒（相邻两段中较短的一段）。</div>
    </div>
  </div>
</template>

<style scoped>
.params { height: 100%; overflow: auto; background: #fff; }
.head { padding: 10px 12px; border-bottom: 1px solid #f0f0f0; font-size: 13px; }
.body { padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; }
.lab { font-size: 12px; color: #86909c; }
.row { display: flex; align-items: center; gap: 8px; font-size: 12px; }
.sect { font-size: 13px; font-weight: 500; margin-top: 6px; display: flex; align-items: center; gap: 6px; }
.info { font-size: 12px; color: #4e5969; line-height: 1.7; background: #f7f8fa; border-radius: 6px; padding: 6px 8px; }
.hint { font-size: 12px; color: #86909c; line-height: 1.6; }
</style>
