<script setup lang="ts">
/**
 * 前贴库（原 /campaign/material/preroll）：列表筛选、上传 / 编辑前贴、详情（含前贴分析与 AI 视频组）、上传 AI 视频、标签管理。
 * 权限：查看 content:patchLibrary:view；上传 / 编辑 / 删除 / 标签 content:patchLibrary:edit（编辑删除另限本人或管理员）。
 */
import { NButton, NDataTable, NEmpty, NInput, NPagination, NPopconfirm, NPopover, NResult, NSelect, NSpace, NTag, useMessage, type DataTableColumns } from 'naive-ui'
import { PATCH_CONTENT_TYPES, type DurationLevel, type PatchContentTypeFilter, type PatchTagItem, type PrerollDetail, type PrerollListItem } from '#shared/aivideo'
import { usePatchLibrary } from '~/composables/aivideo/usePatchLibrary'
import AiVideoUploadModal from '~/components/patch-library/AiVideoUploadModal.vue'
import PatchDetailModal from '~/components/patch-library/PatchDetailModal.vue'
import PatchFormModal from '~/components/patch-library/PatchFormModal.vue'
import TagManageModal from '~/components/patch-library/TagManageModal.vue'

const message = useMessage()
const { can, user } = useAuth()
const lib = usePatchLibrary()
const canView = computed(() => can('content:patchLibrary:view'))
const canEdit = computed(() => can('content:patchLibrary:edit'))
const isAdmin = computed(() => user.value?.role === 'admin' || user.value?.permissions.includes('*'))

const filters = reactive({ prerollName: '', patchCode: '', tagIds: [] as number[], durationLevel: 'ALL' as DurationLevel, patchContentType: 'ALL' as PatchContentTypeFilter, uploadById: null as number | null })
const pageNum = ref(1)
const pageSize = ref(10)
const rows = ref<PrerollListItem[]>([])
const total = ref(0)
const loading = ref(false)
const tags = ref<PatchTagItem[]>([])
const uploaders = ref<Array<{ label: string; value: number }>>([])

async function load() {
  if (!canView.value) return
  loading.value = true
  try {
    const r = await lib.list({
      pageNum: pageNum.value, pageSize: pageSize.value, prerollName: filters.prerollName || undefined, patchCode: filters.patchCode || undefined,
      tagIds: filters.tagIds, durationLevel: filters.durationLevel, patchContentType: filters.patchContentType, uploadById: filters.uploadById ?? undefined
    })
    rows.value = r.rows
    total.value = r.total
  } catch (e) {
    message.error(errorText(e))
  } finally {
    loading.value = false
  }
}
async function loadTags() { try { tags.value = await lib.tags() } catch { /* 无权限时忽略 */ } }
async function searchUploader(q: string) {
  try { uploaders.value = (await lib.searchUploaders(q)).map(u => ({ label: u.nickname, value: u.id })) } catch { /* 忽略 */ }
}
function search() { pageNum.value = 1; void load() }
function reset() {
  Object.assign(filters, { prerollName: '', patchCode: '', tagIds: [], durationLevel: 'ALL', patchContentType: 'ALL', uploadById: null })
  search()
}

onMounted(() => { void load(); void loadTags(); void searchUploader('') })

// ---------------------------------------------------------------- 弹窗
const form = reactive<{ show: boolean; editing: PrerollDetail | null }>({ show: false, editing: null })
const detail = reactive<{ show: boolean; id: number | null }>({ show: false, id: null })
const aiUpload = reactive<{ show: boolean; presetId: number | null }>({ show: false, presetId: null })
const tagModal = ref(false)

async function openEdit(row: PrerollListItem) {
  try {
    form.editing = await lib.detail(row.id)
    form.show = true
  } catch (e) { message.error(errorText(e)) }
}
function openCreate() { form.editing = null; form.show = true }
const canMutate = (row: PrerollListItem) => canEdit.value && (isAdmin.value || row.uploadById === user.value?.id)

async function remove(row: PrerollListItem) {
  try { await lib.remove(row.id); message.success('已删除'); await load() } catch (e) { message.error(errorText(e)) }
}
async function copy(text: string, what: string) {
  try { await navigator.clipboard.writeText(text); message.success(`${what}已复制`) } catch { message.error('复制失败') }
}

const fmtTime = (iso: string) => new Date(iso).toLocaleString('zh-CN', { hour12: false }).slice(0, 16)
const typeText = (t: number | null) => PATCH_CONTENT_TYPES.find(x => x.value === t)?.label ?? '无'

const columns = computed<DataTableColumns<PrerollListItem>>(() => [
  { title: '预览', key: 'cover', width: 78, render: r => h('img', { src: r.coverUrl ?? '', alt: '', class: 'thumb', onClick: () => { detail.id = r.id; detail.show = true } }) },
  { title: '贴片 ID', key: 'patchCode', width: 136, render: r => h('span', { class: 'code' }, r.patchCode ?? r.id) },
  { title: '贴片名称', key: 'prerollName', minWidth: 150, ellipsis: { tooltip: true } },
  {
    title: '标签', key: 'tags', width: 150,
    render: r => h(NSpace, { size: 4 }, () => r.tags.slice(0, 6).map(t => h(NTag, { size: 'small', round: true }, () => (t.tagName.length > 8 ? `${t.tagName.slice(0, 8)}…` : t.tagName))))
  },
  { title: '类型', key: 'patchContentType', width: 84, render: r => typeText(r.patchContentType) },
  { title: '前贴文案', key: 'patchCopy', minWidth: 150, ellipsis: { tooltip: true }, render: r => r.patchCopy ?? '' },
  {
    title: 'AI 提示词', key: 'aiPrompts', width: 96,
    render: r => {
      const list = r.aiPrompts.filter(p => p.aiPrompt)
      if (!list.length) return h('span', { class: 'muted' }, '—')
      return h(NPopover, { trigger: 'hover', style: 'max-width: 420px' }, {
        trigger: () => h(NButton, { size: 'tiny', quaternary: true, type: 'primary' }, () => `${list.length} 条`),
        default: () => h('div', list.map(p => h('div', { class: 'ppt' }, [h('b', p.groupName), h('div', p.aiPrompt!), h(NButton, { size: 'tiny', onClick: () => copy(p.aiPrompt!, '提示词') }, () => '复制')])))
      })
    }
  },
  { title: 'AI 视频', key: 'aiVideoCount', width: 96, render: r => (r.aiVideoCount ? `${r.aiVideoCount} 条 / ${r.aiVideoGroupCount} 组` : '—') },
  { title: '时长', key: 'videoDuration', width: 70, render: r => (r.videoDuration ? `${r.videoDuration.toFixed(1)}s` : '—') },
  { title: '上传人', key: 'uploadBy', width: 100 },
  { title: '更新时间', key: 'updateTime', width: 128, render: r => fmtTime(r.updateTime) },
  {
    title: '操作', key: 'ops', width: 140, fixed: 'right',
    render: r => h(NSpace, { size: 2 }, () => [
      h(NButton, { size: 'tiny', quaternary: true, type: 'primary', onClick: () => { detail.id = r.id; detail.show = true } }, () => '查看'),
      canMutate(r) ? h(NButton, { size: 'tiny', quaternary: true, type: 'primary', onClick: () => openEdit(r) }, () => '编辑') : null,
      canMutate(r) ? h(NPopconfirm, { onPositiveClick: () => remove(r) }, { trigger: () => h(NButton, { size: 'tiny', quaternary: true, type: 'error' }, () => '删除'), default: () => `删除「${r.prerollName}」？它的 AI 视频也会一起删除。` }) : null
    ])
  }
])
</script>

<template>
  <div class="page">
    <NResult v-if="!canView" status="403" title="没有权限" description="需要权限 content:patchLibrary:view" />
    <template v-else>
      <div class="filters">
        <NInput v-model:value="filters.prerollName" clearable placeholder="贴片名称" style="width: 180px" @keyup.enter="search" />
        <NInput v-model:value="filters.patchCode" clearable placeholder="贴片 ID" style="width: 190px" @keyup.enter="search" />
        <NSelect v-model:value="filters.tagIds" multiple filterable clearable max-tag-count="responsive" placeholder="标签（命中任一）" :options="tags.map(t => ({ label: t.tagName, value: t.id }))" style="width: 200px" />
        <NSelect v-model:value="filters.durationLevel" style="width: 130px" :options="[{ label: '时长：全部', value: 'ALL' }, { label: '≤ 5 秒', value: 'LE_5' }, { label: '6 ~ 15 秒', value: 'GT_5_LE_15' }, { label: '15 ~ 30 秒', value: 'GT_15_LE_30' }, { label: '30 ~ 45 秒', value: 'GT_30_LE_45' }, { label: '45 秒以上', value: 'GT_45' }]" />
        <NSelect v-model:value="filters.patchContentType" style="width: 140px" :options="[{ label: '类型：全部', value: 'ALL' }, ...PATCH_CONTENT_TYPES.map(t => ({ label: t.label, value: t.value })), { label: '无', value: 0 }]" />
        <NSelect v-model:value="filters.uploadById" filterable remote clearable placeholder="上传人" :options="uploaders" style="width: 140px" @search="searchUploader" />
        <NButton type="primary" @click="search">搜索</NButton>
        <NButton @click="reset">重置</NButton>
        <div style="flex: 1" />
        <template v-if="canEdit">
          <NButton type="primary" @click="openCreate">上传贴片</NButton>
          <NButton @click="aiUpload.presetId = null; aiUpload.show = true">上传 AI 视频</NButton>
          <NButton @click="tagModal = true">标签管理</NButton>
        </template>
        <NButton v-else @click="tagModal = true">查看标签</NButton>
      </div>

      <div class="table">
        <NDataTable :columns="columns" :data="rows" :loading="loading" :row-key="(r: PrerollListItem) => r.id" :scroll-x="1380" flex-height style="height: 100%" size="small">
          <template #empty><NEmpty description="没有符合条件的前贴" /></template>
        </NDataTable>
      </div>
      <div class="pager">
        <NPagination v-model:page="pageNum" v-model:page-size="pageSize" :item-count="total" show-size-picker :page-sizes="[10, 20, 50]" show-quick-jumper @update:page="load" @update:page-size="search">
          <template #prefix>共 {{ total }} 条</template>
        </NPagination>
      </div>
    </template>

    <PatchFormModal v-model:show="form.show" :editing="form.editing" :tags="tags" @saved="() => { load(); loadTags() }" />
    <PatchDetailModal v-model:show="detail.show" :preroll-id="detail.id" :can-view="canView" @changed="load" />
    <AiVideoUploadModal v-model:show="aiUpload.show" :prerolls="rows" :preset-preroll-id="aiUpload.presetId" @saved="load" />
    <TagManageModal v-model:show="tagModal" :tags="tags" :can-edit="canEdit" @changed="() => { loadTags(); load() }" />
  </div>
</template>

<style scoped>
.page { height: 100%; display: flex; flex-direction: column; padding: 16px 20px; gap: 12px; background: #f7f8fa; }
.filters { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; background: #fff; padding: 12px; border-radius: 8px; }
.table { flex: 1; min-height: 0; background: #fff; border-radius: 8px; padding: 8px; }
.pager { display: flex; justify-content: flex-end; }
:deep(.thumb) { width: 36px; height: 64px; object-fit: cover; border-radius: 4px; background: #f2f3f5; cursor: pointer; display: block; }
:deep(.code) { font-family: ui-monospace, monospace; font-size: 12px; color: #4e5969; }
:deep(.muted) { color: #86909c; }
:deep(.ppt) { display: flex; flex-direction: column; gap: 4px; margin-bottom: 10px; font-size: 12px; white-space: pre-wrap; }
</style>
