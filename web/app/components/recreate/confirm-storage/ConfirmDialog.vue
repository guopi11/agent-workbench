<script setup lang="ts">
/**
 * 确认入库弹窗：成片预览、素材名称（带细分标签联动）、产品线、语言；退回重做、取消入库。
 * 规则：名称必须含 ztec 且全局唯一；细分标签必选；产品线至少 1 个（DramaRush 不可选）。后端再校验一次，这里只做提前提示。
 */
import { NAlert, NButton, NForm, NFormItem, NInput, NModal, NRadioButton, NRadioGroup, NSelect, NSpace, NTag, useDialog, useMessage } from 'naive-ui'
import { CONFIRM_MESSAGES, type ExportReturnResp, type ExportTaskDetail, type LanguageItem, type MaterialTag, type ProductLineItem } from '#shared/lightedit'
import { leApi } from '~/composables/light-edit/api'
import { applyMaterialTagToName, RECREATE_MATERIAL_TAG_OPTIONS, toRecreatePrefillName } from '~/utils/light-edit/material-tag'

const props = defineProps<{ show: boolean; taskId: number | null; productLines: ProductLineItem[]; languages: LanguageItem[] }>()
const emit = defineEmits<{ 'update:show': [boolean]; changed: []; returned: [ExportReturnResp] }>()
const message = useMessage()
const dialog = useDialog()

const detail = ref<ExportTaskDetail | null>(null)
const loading = ref(false)
const busy = ref(false)
const form = reactive({ name: '', tag: null as MaterialTag | null, productLines: ['shortmax'] as string[], languageCode: null as string | null })
const error = ref('')

async function load() {
  if (!props.taskId) return
  loading.value = true
  error.value = ''
  detail.value = null
  try {
    const d = await leApi.exportDetail(props.taskId)
    detail.value = d
    const confirmed = d.exportStatus === 4
    form.name = confirmed ? (d.materialName ?? d.defaultMaterialName) : toRecreatePrefillName(d.defaultMaterialName)
    form.tag = confirmed && (d.materialTag === 'aiyp' || d.materialTag === 'aiqt') ? d.materialTag : null
    form.productLines = confirmed && d.productLines.length ? [...d.productLines] : ['shortmax']
    form.languageCode = d.languageCode
  } catch (e) {
    error.value = errorText(e)
  } finally {
    loading.value = false
  }
}
watch(() => [props.show, props.taskId] as const, ([s]) => { if (s) void load() }, { immediate: true })

const d = computed(() => detail.value)
const editable = computed(() => d.value?.exportStatus === 2)
const lineOptions = computed(() => props.productLines.filter(p => p.confirmSelectable).map(p => ({ label: `${p.name}（${p.code}）`, value: p.code })))

function onTag(tag: MaterialTag | null) {
  form.tag = tag
  if (tag) form.name = applyMaterialTagToName(form.name, tag)
}

function validate(): string | null {
  if (!form.name.trim()) return CONFIRM_MESSAGES.nameRequired
  if (!/ztec/i.test(form.name)) return CONFIRM_MESSAGES.nameNeedZtec
  if (!form.tag) return CONFIRM_MESSAGES.tagRequired
  if (!form.productLines.length) return CONFIRM_MESSAGES.productLineRequired
  return null
}

async function confirm() {
  const err = validate()
  if (err) return message.warning(err)
  busy.value = true
  try {
    await leApi.exportConfirm({ exportTaskId: d.value!.id, actionType: 1, materialName: form.name.trim(), productLines: form.productLines, materialTag: form.tag!, ...(form.languageCode ? { languageCode: form.languageCode } : {}) })
    message.success('已确认入库')
    emit('changed')
    emit('update:show', false)
  } catch (e) {
    // 不重新加载：用户已填的名称 / 标签 / 产品线要保留，名称被占用时让他自己改
    message.error(errorText(e))
  } finally {
    busy.value = false
  }
}

function giveBack() {
  dialog.warning({
    title: '退回重做', content: '退回后这个任务不能再入库，并回到轻加工，按这次提交的时间线继续修改，再重新导出。确定吗？', positiveText: '退回', negativeText: '取消',
    onPositiveClick: async () => {
      try {
        const r = await leApi.exportReturn(d.value!.id)
        emit('changed')
        emit('update:show', false)
        emit('returned', r)
      } catch (e) { message.error(errorText(e)) }
    }
  })
}

function cancelConfirm() {
  dialog.warning({
    title: '取消入库', content: '会把已入库的素材下线（软删除），任务回到待确认。素材名称仍被占用，再次入库可以沿用。确定吗？', positiveText: '取消入库', negativeText: '返回',
    onPositiveClick: async () => {
      try {
        await leApi.exportCancelConfirm(d.value!.id)
        message.success('已取消入库')
        emit('changed')
        await load()
      } catch (e) { message.error(errorText(e)) }
    }
  })
}
const fmt = (iso: string) => new Date(iso).toLocaleString('zh-CN', { hour12: false })
const warnCount = computed(() => {
  const w = (d.value?.resultMeta as { warnings?: unknown[] } | null | undefined)?.warnings
  return Array.isArray(w) ? w.length : 0
})
const metaText = computed(() => {
  const m = d.value?.resultMeta
  return m ? [m.width && m.height ? `${m.width}×${m.height}` : '', m.durationMs ? `${(m.durationMs / 1000).toFixed(1)} 秒` : '', m.sizeBytes ? `${(m.sizeBytes / 1048576).toFixed(1)}MB` : ''].filter(Boolean).join(' · ') : ''
})
</script>

<template>
  <NModal :show="show" preset="card" title="确认入库" style="width: 820px" :mask-closable="false" @update:show="v => emit('update:show', v)">
    <div v-if="loading" class="state">加载中…</div>
    <NAlert v-else-if="error" type="error" :show-icon="false">{{ error }}</NAlert>
    <div v-else-if="d" class="wrap" data-testid="confirm-dialog">
      <div class="left">
        <video v-if="d.resultVideoUrl" :src="d.resultVideoUrl" :poster="d.resultCoverUrl ?? undefined" controls class="video" />
        <div v-else class="video empty">没有成片</div>
        <div class="muted">{{ metaText }}</div>
      </div>
      <div class="right">
        <div class="head">
          <b>{{ d.shortPlayName }}</b><span class="muted">{{ d.taskNo }}</span>
          <NTag size="small" :type="d.exportStatus === 2 ? 'success' : d.exportStatus === 4 ? 'info' : 'default'" :bordered="false">{{ d.exportStatusText }}</NTag>
        </div>
        <div class="muted">{{ d.createBy }} · 提交于 {{ fmt(d.createTime) }}<template v-if="warnCount"> · 渲染提示 {{ warnCount }} 条</template></div>
        <NAlert v-if="d.exportStatus === 4" type="info" :show-icon="false" size="small">已入库：{{ d.materialName }}（产品线 {{ d.productLines.join('、') }}）。</NAlert>
        <NAlert v-else-if="d.exportStatus !== 2" type="warning" :show-icon="false" size="small">{{ d.exportStatus === 3 ? `导出失败：${d.errorMessage ?? ''}` : '只有「待确认」的任务可以入库。' }}</NAlert>
        <NForm label-placement="top" size="small" :disabled="!editable">
          <NFormItem label="素材名称（必须包含 ztec，全局唯一）" required>
            <NInput v-model:value="form.name" data-testid="material-name" />
          </NFormItem>
          <NFormItem label="细分标签" required>
            <NRadioGroup :value="form.tag" @update:value="(v: MaterialTag) => onTag(v)">
              <NRadioButton v-for="o in RECREATE_MATERIAL_TAG_OPTIONS" :key="o.value" :value="o.value" :label="o.label" />
            </NRadioGroup>
          </NFormItem>
          <NFormItem label="产品线（DramaRush 不可选）" required>
            <NSelect v-model:value="form.productLines" multiple :options="lineOptions" />
          </NFormItem>
          <NFormItem label="语言">
            <NSelect v-model:value="form.languageCode" clearable filterable placeholder="默认取剧目语言" :options="languages.map(l => ({ label: `${l.languageName}（${l.languageCode}）`, value: l.languageCode }))" />
          </NFormItem>
        </NForm>
      </div>
    </div>
    <template #footer>
      <NSpace justify="space-between">
        <NSpace>
          <NButton v-if="d?.canReturn" quaternary type="warning" data-testid="return-redo" @click="giveBack">退回重做</NButton>
          <NButton v-if="d?.canCancelConfirm" quaternary type="error" data-testid="cancel-confirm" @click="cancelConfirm">取消入库</NButton>
        </NSpace>
        <NSpace>
          <NButton @click="emit('update:show', false)">关闭</NButton>
          <NButton v-if="editable" type="primary" :loading="busy" data-testid="confirm-submit" @click="confirm">确认入库</NButton>
        </NSpace>
      </NSpace>
    </template>
  </NModal>
</template>

<style scoped>
.state { padding: 40px; text-align: center; color: #86909c; }
.wrap { display: flex; gap: 20px; }
.left { width: 240px; flex: none; display: flex; flex-direction: column; gap: 6px; }
.video { width: 240px; aspect-ratio: 9 / 16; background: #000; border-radius: 8px; }
.video.empty { display: flex; align-items: center; justify-content: center; color: #86909c; }
.right { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
.head { display: flex; align-items: center; gap: 8px; }
.muted { color: #86909c; font-size: 12px; }
</style>
