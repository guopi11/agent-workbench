<script setup lang="ts">
import { NButton, NDatePicker, NEmpty, NInput, NPagination, NSelect, NSpin, useDialog, useMessage } from 'naive-ui'
import type { RecreateDesigner, RecreateProjectPage, RecreateProjectRow } from '#shared/recreate-list'
import ProjectCard from './ProjectCard.vue'
import ProjectInfoModal from './ProjectInfoModal.vue'

/** 任务列表页签：筛选摘要条 + 项目卡片网格 + 分页。非创建人的卡片只能复制 */
const props = defineProps<{ active: boolean }>()
const emit = defineEmits<{ open: [projectId: number] }>()

const message = useMessage()
const dialog = useDialog()
const { user } = useAuth()

interface Filter {
  range: [number, number] | null
  projectName: string
  projectId: string
  shortPlayName: string
  shortPlayCode: string
  designerIds: number[]
}

const DAY = 24 * 3600 * 1000
function last7Days(): [number, number] {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  return [today.getTime() - 6 * DAY, today.getTime()]
}
const defaults = (): Filter => ({ range: last7Days(), projectName: '', projectId: '', shortPlayName: '', shortPlayCode: '', designerIds: user.value ? [user.value.id] : [] })

/** form 是筛选面板里正在编辑的值，applied 是点了「查询」后真正生效的值 */
const form = reactive<Filter>(defaults())
const applied = ref<Filter>(structuredClone(toRaw(form)))
const open = ref(false)
const pageNum = ref(1)
const pageSize = ref(20)
const total = ref(0)
const rows = ref<RecreateProjectRow[]>([])
const loading = ref(false)
const designers = ref<RecreateDesigner[]>([])
const points = ref<number | null>(null)

const designerOptions = computed(() => designers.value.map(d => ({ label: d.isMe ? `${d.name}（我）` : d.name, value: d.id })))

const summary = computed(() => {
  const a = applied.value
  const parts: string[] = []
  if (!a.range) parts.push('全部时间')
  else {
    const [from, to] = a.range
    const [d0, d1] = last7Days()
    parts.push(from === d0 && to === d1 ? '最近7天' : `${formatYmd(from)} ~ ${formatYmd(to)}`)
  }
  const me = user.value?.id
  if (!a.designerIds.length) parts.push('全部设计师')
  else if (a.designerIds.length === 1 && a.designerIds[0] === me) parts.push('仅本人')
  else parts.push(a.designerIds.map(id => designers.value.find(d => d.id === id)?.name ?? `#${id}`).join('、'))
  if (a.projectName) parts.push(`项目名称：${a.projectName}`)
  if (a.projectId) parts.push(`项目ID：${a.projectId}`)
  if (a.shortPlayName) parts.push(`剧名：${a.shortPlayName}`)
  if (a.shortPlayCode) parts.push(`剧目ID：${a.shortPlayCode}`)
  return parts.join(' · ')
})

let seq = 0
async function load() {
  const mine = ++seq
  loading.value = true
  try {
    const a = applied.value
    const res = await $fetch<RecreateProjectPage>('/api/recreate/projects/page', {
      query: {
        pageNum: pageNum.value,
        pageSize: pageSize.value,
        startDate: a.range ? formatYmd(a.range[0]) : undefined,
        endDate: a.range ? formatYmd(a.range[1]) : undefined,
        projectName: a.projectName.trim() || undefined,
        projectId: a.projectId.trim() || undefined,
        shortPlayName: a.shortPlayName.trim() || undefined,
        shortPlayCode: a.shortPlayCode.trim() || undefined,
        designerIds: a.designerIds.length ? a.designerIds.join(',') : undefined
      }
    })
    if (mine !== seq) return
    // 删除后当前页可能已经空了，退回上一页
    if (!res.rows.length && res.total > 0 && pageNum.value > 1) {
      pageNum.value = Math.max(1, Math.ceil(res.total / pageSize.value))
      return load()
    }
    rows.value = res.rows
    total.value = res.total
  } catch (e) {
    if (mine === seq) message.error(errorText(e))
  } finally {
    if (mine === seq) loading.value = false
  }
  $fetch<{ points: number }>('/api/recreate/points').then(r => { points.value = r.points }).catch(() => {})
}

function search() {
  if (form.projectId.trim() && !/^\d+$/.test(form.projectId.trim())) return message.warning('项目ID 只能填数字')
  applied.value = structuredClone(toRaw(form))
  pageNum.value = 1
  open.value = false
  void load()
}
function reset() {
  Object.assign(form, defaults())
  search()
}

onMounted(async () => {
  if (props.active) void load()
  designers.value = await $fetch<RecreateDesigner[]>('/api/recreate/designers').catch(() => [])
})
// 从画布切回来时刷新（积分消耗、封面、更新时间都可能变了）
watch(() => props.active, v => { if (v) void load() })

// ---------------------------------------------------------------- 新建 / 编辑 / 复制 / 删除
const info = reactive<{ show: boolean; project: RecreateProjectRow | null }>({ show: false, project: null })
function openInfo(row: RecreateProjectRow | null) {
  info.project = row
  info.show = true
}

async function copyProject(row: RecreateProjectRow) {
  try {
    const r = await $fetch<{ id: number; name: string }>(`/api/recreate/projects/${row.projectId}/copy`, { method: 'POST' })
    message.success(`已复制为「${r.name}」`)
    // 复制出来的项目归当前用户：确保筛选里包含自己，再回到第一页
    if (user.value && applied.value.designerIds.length && !applied.value.designerIds.includes(user.value.id)) {
      form.designerIds = [...form.designerIds, user.value.id]
      applied.value = { ...applied.value, designerIds: [...applied.value.designerIds, user.value.id] }
    }
    pageNum.value = 1
    void load()
  } catch (e) {
    message.error(errorText(e))
  }
}

function removeProject(row: RecreateProjectRow) {
  dialog.warning({
    title: '删除项目',
    content: `确定删除「${row.projectName}」？删除后不会出现在任务列表里。`,
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: async () => {
      try {
        await $fetch(`/api/recreate/projects/${row.projectId}`, { method: 'DELETE' })
        message.success('已删除')
        void load()
      } catch (e) {
        message.error(errorText(e))
        return false
      }
    }
  })
}
</script>

<template>
  <div class="task-list">
    <div class="summary" data-testid="filter-summary">
      <span class="label">当前筛选</span>
      <span class="text" :title="summary">{{ summary }}</span>
      <span v-if="points !== null" class="points" data-testid="list-points">💎 剩余积分 {{ points }}</span>
      <NButton size="small" :type="open ? 'primary' : 'default'" data-testid="filter-toggle" @click="open = !open">{{ open ? '收起筛选' : '筛选' }}</NButton>
    </div>

    <div v-show="open" class="filter" data-testid="filter-panel">
      <label><span>更新日期</span><NDatePicker v-model:value="form.range" type="daterange" clearable size="small" /></label>
      <label><span>项目名称</span><NInput v-model:value="form.projectName" size="small" clearable placeholder="模糊匹配" @keyup.enter="search" /></label>
      <label><span>项目ID</span><NInput v-model:value="form.projectId" size="small" clearable placeholder="精确匹配" @keyup.enter="search" /></label>
      <label><span>剧名</span><NInput v-model:value="form.shortPlayName" size="small" clearable placeholder="模糊匹配" @keyup.enter="search" /></label>
      <label><span>剧目ID</span><NInput v-model:value="form.shortPlayCode" size="small" clearable placeholder="模糊匹配" @keyup.enter="search" /></label>
      <label><span>设计师</span><NSelect v-model:value="form.designerIds" :options="designerOptions" multiple filterable clearable size="small" max-tag-count="responsive" placeholder="全部" /></label>
      <div class="filter-ops">
        <NButton size="small" type="primary" data-testid="filter-search" @click="search">查询</NButton>
        <NButton size="small" @click="reset">重置</NButton>
      </div>
    </div>

    <NSpin :show="loading" class="spin">
      <div class="grid">
        <button v-if="pageNum === 1" type="button" class="new-card" data-testid="new-project-card" @click="openInfo(null)">
          <span class="plus">+</span>
          <span>新建项目</span>
        </button>
        <ProjectCard
          v-for="row in rows" :key="row.projectId" :row="row"
          @open="emit('open', row.projectId)" @edit="openInfo(row)" @copy="copyProject(row)" @remove="removeProject(row)"
        />
      </div>
      <NEmpty v-if="!rows.length && !loading" description="当前筛选条件下没有项目，可调整筛选后再查询" class="empty" />
    </NSpin>

    <div v-if="total > 0" class="pager">
      <NPagination
        :page="pageNum" :page-size="pageSize" :item-count="total" :page-sizes="[20, 40, 60]" show-size-picker show-quick-jumper
        @update:page="(p: number) => { pageNum = p; load() }" @update:page-size="(s: number) => { pageSize = s; pageNum = 1; load() }"
      >
        <template #prefix="{ itemCount }">共 {{ itemCount }} 个项目</template>
      </NPagination>
    </div>

    <ProjectInfoModal v-model:show="info.show" :project="info.project" @created="id => emit('open', id)" @saved="load" />
  </div>
</template>

<style scoped>
.task-list { height: 100%; overflow: auto; padding: 16px 24px 24px; background: #fff; }
.summary { display: flex; align-items: center; gap: 10px; padding: 8px 12px; background: #f7f8fa; border: 1px solid #e5e6eb; border-radius: 8px; font-size: 13px; }
.summary .label { color: #86909c; flex: none; }
.summary .text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #1f2329; }
.summary .points { flex: none; color: #4e5969; font-size: 12px; }
.filter { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 12px 20px; padding: 14px 12px 10px; border: 1px solid #e5e6eb; border-top: 0; border-radius: 0 0 8px 8px; margin-top: -4px; background: #fff; }
.filter label { display: flex; align-items: center; gap: 8px; font-size: 13px; color: #4e5969; }
.filter label > span { flex: none; width: 56px; text-align: right; }
.filter-ops { display: flex; gap: 8px; align-items: center; }
.spin { margin-top: 16px; min-height: 200px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(168px, 1fr)); gap: 16px; align-items: start; }
.new-card { aspect-ratio: 9 / 16; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; border: 1px dashed #c9cdd4; border-radius: 10px; background: #fafbfc; color: #4e5969; font-size: 13px; cursor: pointer; font-family: inherit; }
.new-card:hover { border-color: #3370ff; color: #3370ff; background: #f2f7ff; }
.new-card .plus { font-size: 32px; line-height: 1; font-weight: 300; }
.empty { margin-top: 60px; }
.pager { display: flex; justify-content: flex-end; margin-top: 20px; }
</style>
