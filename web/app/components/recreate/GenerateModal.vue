<script setup lang="ts">
import { NInput, NInputNumber, NModal, NPopover, NRadioButton, NRadioGroup, NSelect, useMessage } from 'naive-ui'
import type { ReferenceResource } from '#shared/canvas'
import CanvasIcon from './ai-production/CanvasIcon.vue'

/**
 * 生成面板（深色输入框样式，对齐原项目 generate-composer）：
 * 上方是素材组的参考图缩略图，中间提示词，底部模型、规格、预计积分和圆形发送键。
 * 从草稿或素材组打开，提交手动生成。
 */
const props = defineProps<{
  show: boolean
  projectId: number
  materialNodeId: string | null
  /** 素材组里的参考素材，只用来展示 */
  references?: ReferenceResource[]
  draft?: { id?: string; kind: 'image' | 'video'; prompt?: string; params?: Record<string, any>; purpose?: string } | null
}>()
const emit = defineEmits<{ 'update:show': [boolean]; submitted: [] }>()
const message = useMessage()
// 不用 await：本组件在页签里按需挂载，异步 setup 需要外层 Suspense
const { data: options } = useFetch<any>('/api/recreate/generate/options', { server: false, lazy: true })
const form = reactive({ kind: 'image' as 'image' | 'video', model: '', prompt: '', ratio: '9:16', resolution: '1080p', count: 1, duration: 5, purpose: '' })
const loading = ref(false)

watch(() => props.show, v => {
  if (!v) return
  const d = props.draft
  form.kind = d?.kind ?? 'image'
  form.prompt = d?.prompt ?? ''
  form.purpose = d?.purpose ?? ''
  form.model = d?.params?.model ?? ''
  form.count = d?.params?.count ?? 1
  form.ratio = d?.params?.ratio ?? '9:16'
  form.resolution = d?.params?.resolution ?? '1080p'
  form.duration = d?.params?.duration ?? 5
})

const models = computed(() => (options.value?.[form.kind] ?? []) as Array<any>)
const model = computed(() => models.value.find(m => m.code === form.model) ?? models.value[0])
watch(model, m => {
  if (!m) return
  form.model = m.code
  if (!m.ratios.includes(form.ratio)) form.ratio = m.ratios[0]
  if (!m.resolutions.includes(form.resolution)) form.resolution = m.resolutions[0]
  if (m.kind === 'video' && !m.durations.includes(form.duration)) form.duration = m.durations[0]
  form.count = Math.min(form.count, m.maxCount)
}, { immediate: true })
const cost = computed(() => (model.value ? model.value.pointsPerUnit * form.count * (form.kind === 'video' ? form.duration : 1) : 0))
const modelOptions = computed(() => models.value.map(m => ({ label: `${m.name} · ${m.pointsPerUnit} 积分/${m.kind === 'video' ? '秒' : '张'}`, value: m.code })))
const specText = computed(() => [form.ratio, form.resolution, form.kind === 'video' ? `${form.duration}秒` : `${form.count}张`].join(' · '))

async function submit() {
  if (!props.materialNodeId) return message.warning('请先把草稿连到素材组')
  loading.value = true
  try {
    await $fetch('/api/recreate/generate/tasks', {
      method: 'POST',
      body: { projectId: props.projectId, kind: form.kind, model: form.model, prompt: form.prompt, ratio: form.ratio, resolution: form.resolution, count: form.count, duration: form.kind === 'video' ? form.duration : undefined, materialNodeId: props.materialNodeId, draftNodeId: props.draft?.id, purpose: form.purpose || undefined }
    })
    message.success(`已提交，消耗 ${cost.value} 积分`)
    emit('submitted')
    emit('update:show', false)
  } catch (e) {
    message.error(errorText(e))
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <NModal
    :show="show" preset="card" :bordered="false" :closable="false" class="composer-modal" style="width: 600px; background: #1c2226; border-radius: 20px"
    content-style="padding: 0" @update:show="emit('update:show', $event)"
  >
    <div class="composer" data-testid="generate-composer">
      <div class="top">
        <NRadioGroup v-model:value="form.kind" size="small" :disabled="!!draft?.id"><NRadioButton value="image">图片</NRadioButton><NRadioButton value="video">视频</NRadioButton></NRadioGroup>
        <span class="grow" />
        <button type="button" class="close" title="关闭" aria-label="关闭" @click="emit('update:show', false)"><CanvasIcon name="close" :size="16" /></button>
      </div>

      <div v-if="references?.length" class="refs" data-testid="composer-refs">
        <div v-for="r in references.slice(0, 9)" :key="r.id" class="ref" :title="r.name"><img :src="r.cover || r.url" alt="" draggable="false"></div>
        <span class="refs-tip">{{ references.length }} 个参考素材</span>
      </div>

      <NInput
        v-model:value="form.prompt" type="textarea" :autosize="{ minRows: 5, maxRows: 12 }" maxlength="18000" :bordered="false" class="prompt"
        placeholder="描述主体、动作、场景、镜头、光线、风格；提示词含「失败测试」可模拟失败"
      />

      <div class="purpose"><span>用途</span><NInput v-model:value="form.purpose" size="small" maxlength="20" placeholder="可选，如「婚礼对峙」" :bordered="false" /></div>

      <div class="foot">
        <NSelect v-model:value="form.model" :options="modelOptions" size="small" class="model" :consistent-menu-width="false" />
        <NPopover trigger="click" placement="top-start" :show-arrow="false">
          <template #trigger>
            <button type="button" class="spec" data-testid="composer-spec"><CanvasIcon name="sliders" :size="15" />{{ specText }}</button>
          </template>
          <div class="spec-panel">
            <label><span>比例</span><NSelect v-model:value="form.ratio" size="small" :options="(model?.ratios ?? []).map((r: string) => ({ label: r, value: r }))" /></label>
            <label><span>分辨率</span><NSelect v-model:value="form.resolution" size="small" :options="(model?.resolutions ?? []).map((r: string) => ({ label: r, value: r }))" /></label>
            <label v-if="form.kind === 'video'"><span>时长</span><NSelect v-model:value="form.duration" size="small" :options="(model?.durations ?? []).map((d: number) => ({ label: `${d} 秒`, value: d }))" /></label>
            <label><span>数量</span><NInputNumber v-model:value="form.count" size="small" :min="1" :max="model?.maxCount ?? 1" /></label>
          </div>
        </NPopover>
        <span class="grow" />
        <span class="tip">失败自动退回积分</span>
        <button type="button" class="send" aria-label="提交生成" title="提交生成" :disabled="loading || !form.prompt.trim()" data-testid="composer-send" @click="submit">
          <CanvasIcon name="send" :size="20" />
          <span class="pts">💎{{ cost }}</span>
        </button>
      </div>
    </div>
  </NModal>
</template>

<style scoped>
.composer { padding: 14px 16px 14px; color: #e8f0f5; font-weight: 400; }
.composer :deep(.n-input), .composer :deep(.n-input__textarea-el), .composer :deep(.n-input__input-el) { font-weight: 400; }
.top { display: flex; align-items: center; margin-bottom: 10px; }
.grow { flex: 1; }
.close { width: 28px; height: 28px; border: 0; border-radius: 8px; background: transparent; color: #9eafc0; cursor: pointer; display: flex; align-items: center; justify-content: center; }
.close:hover { background: #ffffff14; color: #fff; }
.refs { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; overflow-x: auto; }
.ref { flex: none; width: 44px; height: 62px; border-radius: 8px; overflow: hidden; background: #0c1f28; border: 1px solid #3a4349; }
.ref img { width: 100%; height: 100%; object-fit: cover; display: block; }
.refs-tip { flex: none; font-size: 12px; color: #9eafc0; }
.prompt { --n-color: transparent !important; --n-color-focus: transparent !important; font-size: 14px; }
.purpose { display: flex; align-items: center; gap: 8px; margin-top: 4px; font-size: 12px; color: #9eafc0; }
.purpose :deep(.n-input) { width: 220px; background: #262e33; border-radius: 8px; }
.foot { display: flex; align-items: center; gap: 8px; margin-top: 12px; padding-top: 12px; border-top: 1px solid #2d363b; }
.model { width: 250px; }
.spec { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px; border: 1px solid #3a4349; border-radius: 14px; background: #262e33; color: #c4d3dc; font-size: 12px; cursor: pointer; font-family: inherit; }
.spec:hover { border-color: #5b7d8f; color: #fff; }
.spec-panel { display: flex; flex-direction: column; gap: 10px; width: 220px; }
.spec-panel label { display: flex; align-items: center; gap: 8px; font-size: 12px; }
.spec-panel label > span { flex: none; width: 48px; color: #9eafc0; }
.tip { font-size: 12px; color: #6f8795; }
.send { position: relative; width: 40px; height: 40px; border: 0; border-radius: 50%; background: #2f7cf6; color: #fff; cursor: pointer; display: flex; align-items: center; justify-content: center; }
.send:hover:not(:disabled) { background: #4a8bf8; }
.send:disabled { background: #3a4349; color: #7c8a93; cursor: not-allowed; }
.pts { position: absolute; right: -6px; top: -8px; padding: 0 6px; border-radius: 9px; background: #0d0d0d; border: 1px solid #3d5967; color: #e8f0f5; font-size: 11px; line-height: 16px; white-space: nowrap; }
</style>
