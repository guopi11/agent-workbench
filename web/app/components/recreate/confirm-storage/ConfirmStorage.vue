<script setup lang="ts">
/**
 * 确认入库（二创工作台页签）：本人 + 同设计组的导出任务。页签 全部 / 处理中 / 待确认 / 已入库；
 * 有任务在渲染时每 3 秒自动刷新；可批量下载待确认任务的成片；点「确认入库」打开弹窗。
 */
import { NButton, NDataTable, NDatePicker, NEmpty, NInput, NPagination, NProgress, NSpace, NTabPane, NTabs, NTag, useMessage, type DataTableColumns } from 'naive-ui'
import {
  EXPORT_TABS, RENDER_STAGE_TEXT, type ExportReturnResp, type ExportStatus, type ExportTaskRow, type LanguageItem, type ProductLineItem
} from '#shared/lightedit'
import { leApi } from '~/composables/light-edit/api'
import ConfirmDialog from './ConfirmDialog.vue'

const props = defineProps<{ projectId?: number | null }>()
const emit = defineEmits<{ returned: [ExportReturnResp] }>()
const message = useMessage()

const tab = ref<(typeof EXPORT_TABS)[number]['key']>('all')
const filters = reactive({ shortPlayName: '', createBy: '', range: null as [number, number] | null })
const pageNum = ref(1)
const pageSize = ref(10)
const rows = ref<ExportTaskRow[]>([])
const total = ref(0)
const loading = ref(false)
const checked = ref<number[]>([])
const productLines = ref<ProductLineItem[]>([])
const languages = ref<LanguageItem[]>([])
const dlg = reactive<{ show: boolean; id: number | null }>({ show: false, id: null })
let timer: ReturnType<typeof setInterval> | null = null

const ymd = (ms: number) => { const d = new Date(ms + 8 * 3600_000); return d.toISOString().slice(0, 10) }

async function load(silent = false) {
  if (!silent) loading.value = true
  try {
    const statuses = EXPORT_TABS.find(t => t.key === tab.value)!.statuses
    const r = await leApi.exportPage({
      pageNum: pageNum.value, pageSize: pageSize.value, ...(statuses.length ? { exportStatuses: [...statuses] as ExportStatus[] } : {}),
      ...(filters.shortPlayName.trim() ? { shortPlayName: filters.shortPlayName.trim() } : {}), ...(filters.createBy.trim() ? { createBy: filters.createBy.trim() } : {}),
      ...(filters.range ? { startDate: ymd(filters.range[0]), endDate: ymd(filters.range[1]) } : {}), ...(props.projectId ? { recreateProjectId: props.projectId } : {})
    })
    rows.value = r.rows
    total.value = r.total
    checked.value = checked.value.filter(id => r.rows.some(x => x.id === id && x.exportStatus === 2))
  } catch (e) {
    if (!silent) message.error(errorText(e))
  } finally {
    loading.value = false
  }
}
function search() { pageNum.value = 1; void load() }
function reset() { Object.assign(filters, { shortPlayName: '', createBy: '', range: null }); search() }

/** 产品线 / 语言下拉的数据：分别请求，失败的那个在打开弹窗时再试一次 */
async function ensureDicts(notify = false) {
  if (!productLines.value.length) {
    try { productLines.value = await leApi.productLines() } catch (e) { if (notify) message.error(`产品线加载失败：${errorText(e)}`) }
  }
  if (!languages.value.length) {
    try { languages.value = await leApi.languages() } catch (e) { if (notify) message.error(`语言加载失败：${errorText(e)}`) }
  }
}
const rootEl = ref<HTMLElement | null>(null)
onMounted(() => {
  void load()
  void ensureDicts()
  // 页签被 v-show 隐藏时不轮询（offsetParent 为 null）
  timer = setInterval(() => {
    if (!rootEl.value || rootEl.value.offsetParent === null) return
    if (rows.value.some(r => r.exportStatus === 0 || r.exportStatus === 1)) void load(true)
  }, 3000)
})
onBeforeUnmount(() => { if (timer) clearInterval(timer) })
watch(tab, search)

function open(row: ExportTaskRow) { dlg.id = row.id; dlg.show = true; void ensureDicts(true) }
/** 页签再次切回来时由外层调用，刷新列表 */
defineExpose({ reload: () => load() })

async function batchDownload() {
  if (!checked.value.length) return
  try {
    const r = await $fetch<{ urls: Array<{ id: number; url: string; name: string }> }>('/api/recreate/export/batch-download-urls', { method: 'POST', body: { ids: checked.value } })
    if (!r.urls.length) return message.warning('选中的任务里没有可下载的成片')
    for (const u of r.urls) {
      const a = document.createElement('a')
      a.href = u.url
      a.download = u.name
      document.body.appendChild(a)
      a.click()
      a.remove()
      await new Promise(res => setTimeout(res, 400))
    }
    message.success(`已开始下载 ${r.urls.length} 个文件`)
  } catch (e) { message.error(errorText(e)) }
}

const fmt = (iso: string) => new Date(iso).toLocaleString('zh-CN', { hour12: false }).slice(0, 16)
const TYPE: Record<ExportStatus, 'default' | 'info' | 'success' | 'warning' | 'error'> = { 0: 'default', 1: 'info', 2: 'success', 3: 'error', 4: 'info', 5: 'warning' }
const columns = computed<DataTableColumns<ExportTaskRow>>(() => [
  { type: 'selection', disabled: r => r.exportStatus !== 2 },
  { title: '预览', key: 'cover', width: 70, render: r => (r.coverUrl ? h('img', { src: r.coverUrl, class: 'thumb', onClick: () => open(r) }) : h('div', { class: 'thumb blank' })) },
  { title: '任务', key: 'taskTitle', minWidth: 180, ellipsis: { tooltip: true }, render: r => h('div', [h('div', r.taskTitle), h('div', { class: 'sub' }, r.taskNo)]) },
  { title: '片段', key: 'segmentCount', width: 60 },
  {
    title: '状态', key: 'exportStatus', width: 170,
    render: r => h('div', [
      h(NTag, { size: 'small', type: TYPE[r.exportStatus], bordered: false }, () => r.exportStatusText),
      r.exportStatus === 1 || r.exportStatus === 0 ? h(NProgress, { type: 'line', percentage: r.progress, height: 8, showIndicator: false, style: 'margin-top:4px' }) : null,
      r.exportStatus === 1 || r.exportStatus === 0 ? h('div', { class: 'sub' }, `${r.renderStage ? (RENDER_STAGE_TEXT[r.renderStage] ?? r.renderStage) : '处理中'}${r.progress ? ` ${r.progress}%` : ''}`) : null,
      r.exportStatus === 3 && r.errorMessage ? h('div', { class: 'err', title: r.errorMessage }, r.errorMessage.slice(0, 40)) : null
    ])
  },
  { title: '素材名称', key: 'materialName', minWidth: 200, ellipsis: { tooltip: true }, render: r => r.materialName ?? '—' },
  { title: '产品线', key: 'productLines', width: 130, render: r => (r.productLines.length ? r.productLines.join('、') : '—') },
  { title: '创建人', key: 'createBy', width: 100 },
  { title: '提交时间', key: 'createTime', width: 130, render: r => fmt(r.createTime) },
  {
    title: '操作', key: 'ops', width: 130, fixed: 'right',
    render: r => h(NSpace, { size: 2 }, () => [
      r.exportStatus === 2 ? h(NButton, { size: 'tiny', type: 'primary', 'data-testid': `confirm-${r.id}`, onClick: () => open(r) }, () => '确认入库') : h(NButton, { size: 'tiny', quaternary: true, type: 'primary', onClick: () => open(r) }, () => '查看')
    ])
  }
])
</script>

<template>
  <div ref="rootEl" class="cs" data-testid="confirm-storage">
    <div class="filters">
      <NInput v-model:value="filters.shortPlayName" clearable placeholder="短剧名称" style="width: 180px" @keyup.enter="search" />
      <NInput v-model:value="filters.createBy" clearable placeholder="创建人" style="width: 140px" @keyup.enter="search" />
      <NDatePicker v-model:value="filters.range" type="daterange" clearable style="width: 250px" />
      <NButton type="primary" @click="search">搜索</NButton>
      <NButton @click="reset">重置</NButton>
      <div style="flex: 1" />
      <NButton :disabled="!checked.length" @click="batchDownload">批量下载（{{ checked.length }}）</NButton>
      <NButton quaternary @click="load()">刷新</NButton>
    </div>
    <NTabs v-model:value="tab" type="line" size="small" class="tabs">
      <NTabPane v-for="t in EXPORT_TABS" :key="t.key" :name="t.key" :tab="t.label" />
    </NTabs>
    <div class="table">
      <NDataTable v-model:checked-row-keys="checked" :columns="columns" :data="rows" :loading="loading" :row-key="(r: ExportTaskRow) => r.id" :scroll-x="1250" size="small" flex-height style="height: 100%">
        <template #empty><NEmpty description="没有导出任务；在「轻加工」里剪辑并导出后会出现在这里" /></template>
      </NDataTable>
    </div>
    <div class="pager"><NPagination v-model:page="pageNum" v-model:page-size="pageSize" :item-count="total" show-size-picker :page-sizes="[10, 20, 50]" @update:page="() => load()" @update:page-size="search"><template #prefix>共 {{ total }} 条</template></NPagination></div>
    <ConfirmDialog v-model:show="dlg.show" :task-id="dlg.id" :product-lines="productLines" :languages="languages" @changed="() => load()" @returned="r => emit('returned', r)" />
  </div>
</template>

<style scoped>
.cs { height: 100%; display: flex; flex-direction: column; gap: 8px; padding: 12px 16px; background: #f7f8fa; }
.filters { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; background: #fff; padding: 10px 12px; border-radius: 8px; }
.tabs { background: #fff; border-radius: 8px; padding: 0 12px; }
.table { flex: 1; min-height: 0; background: #fff; border-radius: 8px; padding: 8px; }
.pager { display: flex; justify-content: flex-end; }
:deep(.thumb) { width: 36px; height: 64px; object-fit: cover; border-radius: 4px; background: #f2f3f5; cursor: pointer; display: block; }
:deep(.sub) { font-size: 11px; color: #86909c; }
:deep(.err) { font-size: 11px; color: #d03050; }
</style>
