<script setup lang="ts">
/** 虚拟人像库：上传人像图片 / 视频，查看处理状态，删除。存在处理中的记录时每 15 秒自动刷新。 */
import { NAlert, NButton, NDataTable, NInput, NModal, NPagination, NPopconfirm, NSelect, NSpace, NTag, useMessage, type DataTableColumns } from 'naive-ui'
import { VIRTUAL_PORTRAIT_DELETABLE, VIRTUAL_PORTRAIT_LIMITS, VIRTUAL_PORTRAIT_STATUS_TEXT, type VirtualPortrait, type VirtualPortraitStatus } from '#shared/aivideo'

const message = useMessage()
const rows = ref<VirtualPortrait[]>([])
const total = ref(0)
const pageNo = ref(1)
const pageSize = ref(10)
const filters = reactive({ status: null as string | null, assetType: null as string | null })
const loading = ref(false)
const uploading = ref(false)
const name = ref('')
const imageInput = ref<HTMLInputElement | null>(null)
const videoInput = ref<HTMLInputElement | null>(null)
const preview = reactive({ show: false, url: '' })
let timer: ReturnType<typeof setInterval> | null = null

const TAG: Record<VirtualPortraitStatus, 'default' | 'info' | 'success' | 'warning' | 'error'> = {
  CREATING: 'info', CREATE_UNKNOWN: 'warning', PROCESSING: 'info', ACTIVE: 'success', FAILED: 'error', DELETING: 'default', DELETE_UNKNOWN: 'warning', DELETE_FAILED: 'error'
}
const PENDING: VirtualPortraitStatus[] = ['CREATING', 'PROCESSING', 'DELETING']

async function load(silent = false) {
  if (!silent) loading.value = true
  try {
    const r = await $fetch<{ items: VirtualPortrait[]; total: number }>('/api/ai-video/virtual-portraits', {
      query: { pageNo: pageNo.value, pageSize: pageSize.value, ...(filters.status ? { status: filters.status } : {}), ...(filters.assetType ? { assetType: filters.assetType } : {}) }
    })
    rows.value = r.items
    total.value = r.total
  } catch (e) {
    if (!silent) message.error(errorText(e))
  } finally {
    loading.value = false
  }
}
onMounted(() => {
  void load()
  timer = setInterval(() => { if (rows.value.some(r => PENDING.includes(r.status))) void load(true) }, VIRTUAL_PORTRAIT_LIMITS.refreshIntervalMs / 3)
})
onBeforeUnmount(() => { if (timer) clearInterval(timer) })

/** 读视频时长（浏览器本地），超过 15 秒在上传前就拒绝 */
function videoDuration(file: File): Promise<number> {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video')
    const url = URL.createObjectURL(file)
    v.preload = 'metadata'
    v.onloadedmetadata = () => { URL.revokeObjectURL(url); resolve(v.duration) }
    v.onerror = () => { URL.revokeObjectURL(url); reject(new Error('无法读取视频信息')) }
    v.src = url
  })
}

async function upload(kind: 'image' | 'video', ev: Event) {
  const file = (ev.target as HTMLInputElement).files?.[0]
  ;(ev.target as HTMLInputElement).value = ''
  if (!file) return
  if (file.size > VIRTUAL_PORTRAIT_LIMITS.maxBytes) return message.error('文件不能超过 100MB')
  const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
  const allowed = kind === 'image' ? VIRTUAL_PORTRAIT_LIMITS.imageExts : VIRTUAL_PORTRAIT_LIMITS.videoExts
  if (!(allowed as readonly string[]).includes(ext)) return message.error(`仅支持 ${allowed.join(' / ').toUpperCase()}`)
  uploading.value = true
  try {
    if (kind === 'video') {
      const d = await videoDuration(file)
      if (d > VIRTUAL_PORTRAIT_LIMITS.videoMaxSeconds) return message.error(`人像视频不能超过 ${VIRTUAL_PORTRAIT_LIMITS.videoMaxSeconds} 秒（当前 ${d.toFixed(1)} 秒）`)
    }
    const fd = new FormData()
    if (name.value.trim()) fd.append('name', name.value.trim())
    fd.append('file', file, file.name)
    const p = await $fetch<VirtualPortrait>('/api/ai-video/virtual-portraits/upload', { method: 'POST', body: fd })
    if (p.status === 'ACTIVE') message.success('素材可用')
    else if (p.status === 'FAILED' || p.status === 'CREATE_UNKNOWN') message.error(p.errorMessage ?? VIRTUAL_PORTRAIT_STATUS_TEXT[p.status])
    else message.info('已提交，正在处理…')
    name.value = ''
    pageNo.value = 1
    await load()
  } catch (e) {
    message.error(errorText(e))
  } finally {
    uploading.value = false
  }
}

async function remove(p: VirtualPortrait) {
  try { await $fetch(`/api/ai-video/virtual-portraits/${p.id}`, { method: 'DELETE' }); message.success('已删除'); await load() } catch (e) { message.error(errorText(e)) }
}

const fmt = (ms: number) => new Date(ms).toLocaleString('zh-CN', { hour12: false })
const columns: DataTableColumns<VirtualPortrait> = [
  {
    title: '预览', key: 'preview', width: 80,
    render: p => (p.assetType === 'Image'
      ? h('img', { src: p.previewUrl, class: 'thumb', onClick: () => { preview.url = p.previewUrl; preview.show = true } })
      : h(NButton, { size: 'tiny', onClick: () => { preview.url = p.previewUrl; preview.show = true } }, () => '查看视频'))
  },
  { title: '名称', key: 'name', minWidth: 140, render: p => p.name ?? '（未命名）' },
  { title: '类型', key: 'assetType', width: 70, render: p => (p.assetType === 'Image' ? '图片' : '视频') },
  { title: '时长', key: 'durationMs', width: 70, render: p => (p.durationMs ? `${(p.durationMs / 1000).toFixed(1)}s` : '—') },
  { title: '素材 ID', key: 'sourceAssetId', width: 90 },
  { title: '状态', key: 'status', width: 110, render: p => h(NTag, { size: 'small', type: TAG[p.status], bordered: false }, () => VIRTUAL_PORTRAIT_STATUS_TEXT[p.status]) },
  { title: '失败原因', key: 'errorMessage', minWidth: 160, ellipsis: { tooltip: true }, render: p => p.errorMessage ?? '' },
  { title: '创建时间', key: 'createTime', width: 150, render: p => fmt(p.createTime) },
  {
    title: '操作', key: 'ops', width: 110,
    render: p => ((VIRTUAL_PORTRAIT_DELETABLE as readonly string[]).includes(p.status)
      ? h(NPopconfirm, { onPositiveClick: () => remove(p) }, { trigger: () => h(NButton, { size: 'tiny', quaternary: true, type: 'error' }, () => (p.status === 'DELETE_FAILED' ? '重试删除' : '删除')), default: () => '删除这个虚拟人像？' })
      : h('span', { class: 'muted' }, p.status === 'DELETING' ? '删除中' : '请等待'))
  }
]
</script>

<template>
  <div class="lib">
    <section class="card">
      <h4>上传人像素材</h4>
      <NSpace align="center">
        <NInput v-model:value="name" :maxlength="VIRTUAL_PORTRAIT_LIMITS.frontendNameMax" show-count placeholder="展示名称（可选）" style="width: 260px" />
        <NButton type="primary" :loading="uploading" @click="imageInput?.click()">上传人像图片</NButton>
        <NButton :loading="uploading" @click="videoInput?.click()">上传人像视频（≤ {{ VIRTUAL_PORTRAIT_LIMITS.videoMaxSeconds }} 秒）</NButton>
      </NSpace>
      <input ref="imageInput" type="file" accept=".jpg,.jpeg,.png,.webp,.gif,.bmp" hidden @change="upload('image', $event)">
      <input ref="videoInput" type="file" accept=".mp4,.mov" hidden @change="upload('video', $event)">
      <NAlert type="info" :show-icon="false" style="margin-top: 8px">图片宽高比需在 0.4 ~ 2.5 之间，单个文件 ≤ 100MB。这里登记的素材可在「前贴生成」第 3 步作为参考图 / 参考视频使用。</NAlert>
    </section>
    <section class="card">
      <NSpace style="margin-bottom: 8px">
        <NSelect v-model:value="filters.assetType" clearable placeholder="类型" style="width: 110px" :options="[{ label: '图片', value: 'Image' }, { label: '视频', value: 'Video' }]" @update:value="() => { pageNo = 1; load() }" />
        <NSelect v-model:value="filters.status" clearable placeholder="状态" style="width: 140px" :options="Object.entries(VIRTUAL_PORTRAIT_STATUS_TEXT).map(([value, label]) => ({ label, value }))" @update:value="() => { pageNo = 1; load() }" />
        <NButton @click="load()">刷新</NButton>
      </NSpace>
      <NDataTable :columns="columns" :data="rows" :loading="loading" :row-key="(r: VirtualPortrait) => r.id" size="small" />
      <div class="pager"><NPagination v-model:page="pageNo" v-model:page-size="pageSize" :item-count="total" show-size-picker :page-sizes="[10, 20, 50, 100]" @update:page="() => load()" @update:page-size="() => { pageNo = 1; load() }"><template #prefix>共 {{ total }} 条</template></NPagination></div>
    </section>
    <NModal v-model:show="preview.show" preset="card" title="预览" style="width: 420px">
      <video v-if="/\.(mp4|mov)$/i.test(preview.url)" :src="preview.url" controls autoplay style="width: 100%" />
      <img v-else :src="preview.url" style="width: 100%" alt="">
    </NModal>
  </div>
</template>

<style scoped>
.lib { display: flex; flex-direction: column; gap: 12px; }
.card { background: #fff; border-radius: 8px; padding: 16px; }
h4 { margin: 0 0 10px; font-size: 14px; }
.pager { display: flex; justify-content: flex-end; margin-top: 10px; }
:deep(.thumb) { width: 36px; height: 48px; object-fit: cover; border-radius: 4px; cursor: pointer; display: block; }
:deep(.muted) { color: #86909c; font-size: 12px; }
</style>
