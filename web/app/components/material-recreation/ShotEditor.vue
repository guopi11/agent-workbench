<script setup lang="ts">
/** 镜头表编辑：镜号自动重排、总时长与目标时长实时对照。校验规则与后端 validateShots 一致，见 validateShots()。 */
import { NButton, NInput, NInputNumber } from 'naive-ui'
import { AI_VIDEO_MESSAGES, SHOT_LIMITS, type Shot } from '#shared/aivideo'

const props = defineProps<{ modelValue: Shot[]; targetSeconds: number; disabled?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [Shot[]] }>()

const total = computed(() => props.modelValue.reduce((a, s) => a + (Number(s.durationSeconds) || 0), 0))

function renumber(list: Shot[]): Shot[] {
  return list.map((s, i) => ({ ...s, shotNo: i + 1 }))
}
function update(i: number, patch: Partial<Shot>) {
  emit('update:modelValue', props.modelValue.map((s, idx) => (idx === i ? { ...s, ...patch } : s)))
}
function add() {
  if (props.modelValue.length >= SHOT_LIMITS.maxShots) return
  emit('update:modelValue', renumber([...props.modelValue, { shotNo: 0, shotSize: '中景', cameraMovement: '固定', durationSeconds: 1, visualContent: '', dialogueNarration: '（无）', soundBgm: null, notes: null }]))
}
function remove(i: number) {
  emit('update:modelValue', renumber(props.modelValue.filter((_, idx) => idx !== i)))
}
</script>

<script lang="ts">
/** 返回第一条不合规的原因；通过返回 null（与后端 validateShots 同口径：1~15 镜、单镜 1~30、总 4~30、必填项与长度） */
export function validateShots(shots: Shot[], expectedTotal?: number): string | null {
  if (shots.length < SHOT_LIMITS.minShots || shots.length > SHOT_LIMITS.maxShots) return AI_VIDEO_MESSAGES.shotCount
  for (const [i, s] of shots.entries()) {
    if (!s.shotSize?.trim() || !s.cameraMovement?.trim() || !s.visualContent?.trim()) return `第 ${i + 1} 镜的景别、运镜、画面内容都必须填写`
    if (!Number.isInteger(s.durationSeconds) || s.durationSeconds < SHOT_LIMITS.minShotSeconds || s.durationSeconds > SHOT_LIMITS.maxShotSeconds) return AI_VIDEO_MESSAGES.shotDuration
    if (s.shotSize.trim().length > SHOT_LIMITS.shotSizeMax) return `第 ${i + 1} 镜的景别不能超过 ${SHOT_LIMITS.shotSizeMax} 字`
    if (s.cameraMovement.trim().length > SHOT_LIMITS.cameraMovementMax) return `第 ${i + 1} 镜的运镜不能超过 ${SHOT_LIMITS.cameraMovementMax} 字`
    if (s.visualContent.trim().length > SHOT_LIMITS.visualContentMax) return `第 ${i + 1} 镜的画面内容不能超过 ${SHOT_LIMITS.visualContentMax} 字`
    for (const k of ['dialogueNarration', 'soundBgm', 'notes'] as const) if ((s[k] ?? '').length > SHOT_LIMITS.optionalFieldMax) return `第 ${i + 1} 镜的备注字段不能超过 ${SHOT_LIMITS.optionalFieldMax} 字`
  }
  const sum = shots.reduce((a, s) => a + s.durationSeconds, 0)
  if (sum < SHOT_LIMITS.minTotalSeconds || sum > SHOT_LIMITS.maxTotalSeconds) return AI_VIDEO_MESSAGES.shotsTotal
  if (expectedTotal !== undefined && sum !== expectedTotal) return `镜头总时长 ${sum} 秒，必须等于目标时长 ${expectedTotal} 秒`
  return null
}
</script>

<template>
  <div class="shots">
    <table>
      <thead>
        <tr><th style="width: 40px">镜号</th><th style="width: 90px">景别</th><th style="width: 100px">运镜</th><th style="width: 80px">时长(秒)</th><th>画面内容</th><th style="width: 160px">台词 / 旁白大意</th><th style="width: 120px">音效 BGM</th><th style="width: 120px">备注</th><th style="width: 50px" /></tr>
      </thead>
      <tbody>
        <tr v-for="(s, i) in modelValue" :key="i">
          <td class="no">{{ s.shotNo }}</td>
          <td><NInput size="small" :value="s.shotSize" :maxlength="SHOT_LIMITS.shotSizeMax" :disabled="disabled" @update:value="v => update(i, { shotSize: v })" /></td>
          <td><NInput size="small" :value="s.cameraMovement" :maxlength="SHOT_LIMITS.cameraMovementMax" :disabled="disabled" @update:value="v => update(i, { cameraMovement: v })" /></td>
          <td><NInputNumber size="small" :value="s.durationSeconds" :min="SHOT_LIMITS.minShotSeconds" :max="SHOT_LIMITS.maxShotSeconds" :precision="0" :show-button="false" :disabled="disabled" @update:value="v => update(i, { durationSeconds: v ?? 1 })" /></td>
          <td><NInput size="small" type="textarea" :autosize="{ minRows: 1, maxRows: 4 }" :value="s.visualContent" :maxlength="SHOT_LIMITS.visualContentMax" :disabled="disabled" @update:value="v => update(i, { visualContent: v })" /></td>
          <td><NInput size="small" type="textarea" :autosize="{ minRows: 1, maxRows: 3 }" :value="s.dialogueNarration ?? ''" :maxlength="SHOT_LIMITS.optionalFieldMax" :disabled="disabled" @update:value="v => update(i, { dialogueNarration: v })" /></td>
          <td><NInput size="small" :value="s.soundBgm ?? ''" :maxlength="SHOT_LIMITS.optionalFieldMax" :disabled="disabled" @update:value="v => update(i, { soundBgm: v || null })" /></td>
          <td><NInput size="small" :value="s.notes ?? ''" :maxlength="SHOT_LIMITS.optionalFieldMax" :disabled="disabled" @update:value="v => update(i, { notes: v || null })" /></td>
          <td><NButton size="tiny" quaternary type="error" :disabled="disabled || modelValue.length <= 1" @click="remove(i)">删除</NButton></td>
        </tr>
      </tbody>
    </table>
    <div class="foot">
      <NButton size="small" :disabled="disabled || modelValue.length >= SHOT_LIMITS.maxShots" @click="add">增加镜头</NButton>
      <span :class="['sum', { bad: total !== targetSeconds }]">镜头总时长 {{ total }} 秒 / 目标 {{ targetSeconds }} 秒</span>
      <span class="muted">{{ modelValue.length }} / {{ SHOT_LIMITS.maxShots }} 镜</span>
    </div>
  </div>
</template>

<style scoped>
.shots { display: flex; flex-direction: column; gap: 8px; overflow-x: auto; }
table { width: 100%; border-collapse: collapse; min-width: 880px; }
th { text-align: left; font-weight: 500; font-size: 12px; color: #86909c; padding: 4px; }
td { padding: 3px 4px; vertical-align: top; }
.no { text-align: center; color: #86909c; padding-top: 10px; }
.foot { display: flex; align-items: center; gap: 12px; }
.sum { font-size: 13px; color: #18a058; }
.sum.bad { color: #d03050; }
.muted { color: #86909c; font-size: 12px; }
</style>
