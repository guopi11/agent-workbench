<script setup lang="ts">
import { VueFlow, useVueFlow, type Edge, type Node } from '@vue-flow/core'
import { Background } from '@vue-flow/background'
import { NButton, NCheckbox, NCheckboxGroup, NConfigProvider, NEmpty, NModal, darkTheme, useDialog, useMessage, type GlobalThemeOverrides } from 'naive-ui'
import { allMaterials, findNode, type ReferenceResource } from '#shared/canvas'
import CanvasNode from '../CanvasNode.vue'
import GenerateModal from '../GenerateModal.vue'
import AssistantPanel from '../AssistantPanel.vue'
import PrerollTextDrawer from '../PrerollTextDrawer.vue'
import CanvasIcon from './CanvasIcon.vue'
import CanvasProjectBar from './CanvasProjectBar.vue'
import CanvasPointsBar from './CanvasPointsBar.vue'
import CanvasSideToolbar from './CanvasSideToolbar.vue'
import CanvasSelectionBar from './CanvasSelectionBar.vue'
import CanvasModeBar from './CanvasModeBar.vue'
import type { Mention } from '~/composables/useAssistant'

/**
 * AI 制作页签：深色画布 + 浮动工具条（项目条、积分条、左侧工具栏、多选条、模式条）+ 右侧创作助手停靠栏。
 * 项目数据由外层 ProjectWorkspace 加载好后传进来；同设计组成员打开别人的项目时是只读视图。
 */
const props = defineProps<{ projectId: number; p: ReturnType<typeof useRecreateProject>; active: boolean; canExport: boolean }>()
const emit = defineEmits<{ back: []; 'export-to-edit': [nodeIds: string[]] }>()

const message = useMessage()
const dialog = useDialog()
const { can } = useAuth()
const { project, canvas, version, highlight, pending, savedAt } = props.p
const editable = computed(() => project.value?.editable ?? false)
const drama = computed(() => project.value?.drama ?? null)
const canAssist = computed(() => can('putin:recreate:assistant') && editable.value)
const canAiVideo = computed(() => can('putin:aivideo:use') && editable.value)

const assistant = useAssistant(props.projectId, () => { props.p.sync().catch(() => {}) })
const mentions = ref<Mention[]>([])
// 选中状态直接取 Vue Flow 自己的 store（1.48 没有 selection-change 事件；给 <VueFlow> 同样的 id 才是同一个 store）
const flow = useVueFlow('recreate-canvas')
const selected = computed(() => flow.getSelectedNodes.value.map(n => n.id))
const zoom = computed(() => flow.viewport.value.zoom)

const darkOverrides: GlobalThemeOverrides = {
  common: {
    primaryColor: '#2f7cf6', primaryColorHover: '#4a8bf8', primaryColorPressed: '#1f5df5', primaryColorSuppl: '#4a8bf8',
    bodyColor: '#13232c', cardColor: '#1c2226', modalColor: '#1c2226', popoverColor: '#1c2a31', inputColor: '#0c1f28',
    borderColor: '#2f4855', borderRadius: '8px'
  }
}

// ---------------------------------------------------------------- 画布 → Vue Flow 节点与连线
const nodes = computed<Node[]>(() => {
  const c = canvas.value
  if (!c) return []
  const hl = new Set(highlight.value)
  const ro = !editable.value
  const out: Node[] = []
  const push = (id: string, nodeType: string, node: any, extra: Record<string, unknown> = {}) =>
    // 服务端放置生成结果时不避让已有节点，结果卡可能压在草稿 / 素材组上；让带操作按钮的节点始终在结果卡之上，按钮不会被盖住
    out.push({ id, type: 'canvas', position: node.position ?? { x: 0, y: 0 }, zIndex: nodeType === 'result' ? 1 : 2, data: { nodeType, node, highlight: hl.has(id), readonly: ro, ...extra } })
  for (const copy of c.production.copies) push(copy.copyNodeId, 'copy', copy, { linkedCount: copy.materialNextNodes.length })
  for (const m of allMaterials(c.production)) {
    push(m.materialNodeId, 'material', m)
    for (const d of m.drafts) push(d.id, 'draft', d)
    for (const r of [...m.nextGenerateImages, ...m.nextGenerateVideos]) push(r.id, 'result', r)
  }
  for (const d of c.production.unboundNodes) push(d.id, 'draft', d)
  return out
})
const LINE = { stroke: '#6f8795', strokeWidth: 2 }
const edges = computed<Edge[]>(() => {
  const c = canvas.value
  if (!c) return []
  const out: Edge[] = []
  for (const copy of c.production.copies) for (const m of copy.materialNextNodes) out.push({ id: `${copy.copyNodeId}-${m.materialNodeId}`, source: copy.copyNodeId, target: m.materialNodeId, style: LINE })
  for (const m of allMaterials(c.production)) {
    for (const d of m.drafts) out.push({ id: `${m.materialNodeId}-${d.id}`, source: m.materialNodeId, target: d.id, style: { ...LINE, strokeDasharray: '5 5' } })
    for (const r of [...m.nextGenerateImages, ...m.nextGenerateVideos]) out.push({ id: `${m.materialNodeId}-${r.id}`, source: m.materialNodeId, target: r.id, animated: r.status === 'generating', style: LINE })
  }
  return out
})

async function run(op: Record<string, unknown>) {
  try {
    return await props.p.op(op)
  } catch (e) {
    message.error(errorText(e))
  }
}

/** 新建的节点不在当前视野里时，把画布移过去，避免「点了没反应」 */
async function reveal(nodeIds: string[] | undefined) {
  const id = nodeIds?.[0]
  if (!id) return
  await nextTick()
  const n = flow.findNode(id)
  if (!n) return
  const { x, y, zoom: z } = flow.viewport.value
  const { width, height } = flow.dimensions.value
  const cx = n.position.x + 140
  const cy = n.position.y + 80
  const sx = cx * z + x
  const sy = cy * z + y
  if (sx < 60 || sy < 60 || sx > width - 60 || sy > height - 60) void flow.setCenter(cx, cy, { zoom: z, duration: 250 })
}
async function create(op: Record<string, unknown>) {
  const r = await run(op)
  void reveal(r?.nodeIds)
  return r
}

// 拖动结束保存位置；拖线连接：文案→素材组、素材组→草稿
function onDragStop(e: { node: Node }) {
  if (!editable.value) return
  void run({ type: 'node.move', nodeId: e.node.id, position: { x: Math.round(e.node.position.x), y: Math.round(e.node.position.y) } })
}
function onConnect(c: { source: string; target: string }) {
  if (!editable.value) return
  const prod = canvas.value!.production
  const s = findNode(prod, c.source)
  const t = findNode(prod, c.target)
  if (s?.type === 'copy' && t?.type === 'material') void run({ type: 'material.link', materialNodeId: c.target, copyNodeId: c.source })
  else if (s?.type === 'material' && t?.type === 'draft') void run({ type: 'draft.link', nodeId: c.target, materialNodeId: c.source })
  else message.warning('只能从文案连到素材组，或从素材组连到草稿')
}

// ---------------------------------------------------------------- 画布模式与缩放
const mode = ref<'select' | 'pan'>('select')
const zoomIn = () => flow.zoomIn({ duration: 150 })
const zoomOut = () => flow.zoomOut({ duration: 150 })
const fit = () => flow.fitView({ padding: 0.15, maxZoom: 1, duration: 200 })
const zoomReset = () => flow.zoomTo(1, { duration: 150 })
// 首次进入时适应画布；留 20% 边距，避开左侧工具栏和顶部浮条。页签在后台时画布没有尺寸，等切过来再补一次
let fitted = false
function initialFit() {
  if (fitted || !props.active) return
  fitted = true
  void flow.fitView({ padding: 0.15, maxZoom: 1 })
}
watch(() => props.active, v => { if (v) void nextTick(initialFit) })

// ---------------------------------------------------------------- 节点操作
const gen = reactive({ show: false, materialNodeId: null as string | null, draft: null as any, refs: [] as ReferenceResource[] })
const assetPicker = reactive({ show: false, materialNodeId: '', picked: [] as number[] })
const preview = reactive({ show: false, url: '', kind: 'image' as 'image' | 'video', title: '' })
const prerollDrawer = ref(false)
const { data: assets, refresh: refreshAssets } = useFetch<any[]>('/api/recreate/assets', { server: false, lazy: true })
const { data: points, refresh: refreshPoints } = useFetch<any>('/api/recreate/points', { server: false, lazy: true })

function confirmDelete(ids: string[], title: string, label: string) {
  dialog.warning({ title, content: `确定删除${label}？`, positiveText: '删除', negativeText: '取消', onPositiveClick: () => run({ type: 'node.delete', nodeIds: ids }) })
}

function openGenerate(materialNodeId: string, draft: any) {
  const m = findNode(canvas.value!.production, materialNodeId)
  gen.refs = m?.type === 'material' ? m.node.referenceResources : []
  gen.materialNodeId = materialNodeId
  gen.draft = draft
  gen.show = true
}

function onAction(data: { nodeType: string; node: any }, name: string, arg?: any) {
  if (!editable.value && name !== 'preview') return
  const n = data.node
  const id = n.copyNodeId ?? n.materialNodeId ?? n.id
  const prod = canvas.value!.production
  if (name === 'delete') confirmDelete([id], '删除节点', `「${n.label ?? id}」`)
  else if (name === 'save-copy') void run({ type: 'copy.update', nodeId: id, content: arg })
  else if (name === 'add-material') void create({ type: 'material.create', purpose: '新素材组', copyNodeId: id })
  else if (name === 'add-assets') Object.assign(assetPicker, { show: true, materialNodeId: id, picked: [] })
  else if (name === 'new-draft') void create({ type: 'draft.create', kind: arg, materialNodeId: id })
  else if (name === 'generate') {
    const ref = findNode(prod, id)
    const materialNodeId = ref?.type === 'draft' ? (ref.material?.materialNodeId ?? null) : null
    if (!materialNodeId) return message.warning('先把草稿连到素材组（从素材组右侧拖线到草稿）')
    openGenerate(materialNodeId, n)
  } else if (name === 'retry') {
    // 失败的结果：用原提示词重新打开生成面板（失败时积分已退回，重新提交会重新扣）
    const ref = findNode(prod, id)
    if (ref?.type !== 'result') return
    openGenerate(ref.material.materialNodeId, { kind: n.kind, prompt: n.prompt, purpose: n.purpose })
  } else if (name === 'preview') {
    Object.assign(preview, { show: true, url: n.url, kind: n.kind, title: n.label ?? '预览' })
  }
}

function onMention(data: { nodeType: string; node: any }) {
  const n = data.node
  const nodeId = n.copyNodeId ?? n.materialNodeId ?? n.id
  if (mentions.value.some(m => m.nodeId === nodeId)) return
  mentions.value.push({ type: data.nodeType, nodeId, label: n.label ?? nodeId, kind: n.kind })
}

/** 左侧工具栏：前三项直接新建节点，最后一项打开资产选择器新建素材组 */
function onSidePick(key: 'copy' | 'image' | 'video' | 'assets') {
  if (key === 'copy') void create({ type: 'copy.create', content: '', purpose: '新文案' })
  else if (key === 'image') void create({ type: 'draft.create', kind: 'image' })
  else if (key === 'video') void create({ type: 'draft.create', kind: 'video' })
  else Object.assign(assetPicker, { show: true, materialNodeId: '', picked: [] })
}
async function confirmAssets() {
  const r = assetPicker.materialNodeId
    ? await run({ type: 'material.addResources', materialNodeId: assetPicker.materialNodeId, assetIds: assetPicker.picked })
    : await create({ type: 'material.create', purpose: '新素材组', assetIds: assetPicker.picked })
  if (r) assetPicker.show = false
}

async function afterGenerate() {
  await props.p.sync()
  await refreshPoints()
}
watch(() => version.value, () => { refreshPoints(); refreshAssets() })

// ---------------------------------------------------------------- 多选条
const selectedResults = computed(() => {
  const c = canvas.value
  if (!c) return []
  const ids = new Set(selected.value)
  return allMaterials(c.production).flatMap(m => [...m.nextGenerateImages, ...m.nextGenerateVideos]).filter(r => ids.has(r.id))
})
const downloadable = computed(() => selectedResults.value.filter(r => r.status === 'succeeded' && r.url))
/** 选中的、已生成成功的视频结果节点：可以导出到轻加工 */
const exportableIds = computed(() => selectedResults.value.filter(r => r.kind === 'video' && r.status === 'succeeded').map(r => r.id))

function downloadSelected() {
  downloadable.value.forEach((r, i) => {
    setTimeout(() => {
      const a = document.createElement('a')
      a.href = r.url!
      a.download = `${r.label ?? r.id}.${r.kind === 'video' ? 'mp4' : 'png'}`
      a.rel = 'noopener'
      document.body.appendChild(a)
      a.click()
      a.remove()
    }, i * 250)
  })
}
function deleteSelected() {
  const ids = [...selected.value]
  if (ids.length) confirmDelete(ids, '删除节点', `选中的 ${ids.length} 个节点（连带其下游结果）`)
}
function clearSelection() {
  flow.removeSelectedNodes(flow.getSelectedNodes.value)
}

// Delete 键删除所选节点（焦点在输入框、弹窗里时不触发）
function onKeydown(e: KeyboardEvent) {
  if (!props.active || !editable.value || e.key !== 'Delete') return
  const t = e.target as HTMLElement | null
  if (t && (t.closest('input, textarea, [contenteditable="true"], .n-modal, .n-drawer, .n-dialog') || (t !== document.body && !t.closest('.ap-stage')))) return
  deleteSelected()
}
onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))

// ---------------------------------------------------------------- 创作助手停靠栏
const dockOpen = ref(true)
onMounted(async () => {
  dockOpen.value = localStorage.getItem('recreate-dock-open') !== '0'
  if (!canAssist.value) return
  try {
    await assistant.init()
  } catch (e) {
    message.error(errorText(e))
  }
})
watch(dockOpen, v => localStorage.setItem('recreate-dock-open', v ? '1' : '0'))
</script>

<template>
  <NConfigProvider :theme="darkTheme" :theme-overrides="darkOverrides" class="ap-config">
    <div class="ap" data-testid="ai-production">
      <div class="ap-stage">
        <ClientOnly>
          <VueFlow
            id="recreate-canvas" :nodes="nodes" :edges="edges" :min-zoom="0.2" :max-zoom="2"
            :default-viewport="{ zoom: 0.8 }" class="flow" @nodes-initialized="initialFit"
            :nodes-draggable="editable" :nodes-connectable="editable" :connect-on-click="false" :delete-key-code="null"
            :selection-key-code="mode === 'select'" :pan-on-drag="mode === 'select' ? [1, 2] : true"
            :multi-selection-key-code="['Shift', 'Control', 'Meta']"
            @node-drag-stop="onDragStop" @connect="onConnect"
          >
            <template #node-canvas="nodeProps">
              <CanvasNode :data="nodeProps.data" @mention="onMention" @action="(name, arg) => onAction(nodeProps.data, name, arg)" />
            </template>
            <Background :gap="24" :size="1.4" pattern-color="#262b2f" />
          </VueFlow>
        </ClientOnly>

        <CanvasProjectBar
          :name="project?.name ?? ''" :drama-code="drama?.code" :drama-name="drama?.name" :pending="pending" :saved-at="savedAt"
          :readonly="!editable" :creator="project?.createByName" @back="emit('back')"
        >
          <NButton v-if="canAiVideo" size="small" secondary data-testid="ai-preroll" @click="prerollDrawer = true">AI 写前贴</NButton>
        </CanvasProjectBar>
        <CanvasPointsBar :points="points?.points ?? 0" />
        <CanvasSideToolbar v-if="editable" @pick="onSidePick" />
        <CanvasSelectionBar
          v-if="selected.length"
          :count="selected.length" :download-count="downloadable.length" :export-count="exportableIds.length"
          :show-export="canExport && editable" :can-delete="editable"
          @download="downloadSelected" @export="emit('export-to-edit', exportableIds)" @delete="deleteSelected" @clear="clearSelection"
        />
        <CanvasModeBar v-model:mode="mode" :zoom="zoom" :editable="editable" @zoom-in="zoomIn" @zoom-out="zoomOut" @fit="fit" @zoom-reset="zoomReset" />

        <div v-if="canvas && !nodes.length" class="empty-hint" data-testid="canvas-empty">
          <b>画布还是空的</b>
          <span v-if="editable">从左侧工具栏新建前贴文案、图片 / 视频草稿，或从资产库添加素材组；也可以让右侧的创作助手帮你搭。</span>
          <span v-else>这个项目还没有内容。</span>
        </div>

        <button v-if="canAssist && !dockOpen" type="button" class="dock-toggle" data-testid="assistant-open" @click="dockOpen = true">
          <CanvasIcon name="chat" :size="17" />创作助手
        </button>
      </div>

      <div v-if="canAssist" v-show="dockOpen" class="ap-dock" data-testid="assistant-dock">
        <AssistantPanel :assistant="assistant" :mentions="mentions" :selected-node-ids="selected" @remove-mention="i => mentions.splice(i, 1)" @clear-mentions="mentions = []" @collapse="dockOpen = false" />
      </div>
    </div>

    <PrerollTextDrawer v-if="canAiVideo" v-model:show="prerollDrawer" :drama-name="drama?.name" :drama-code="drama?.code" @add="(x: { content: string; purpose: string }) => create({ type: 'copy.create', content: x.content, purpose: x.purpose })" />
    <GenerateModal v-model:show="gen.show" :project-id="projectId" :material-node-id="gen.materialNodeId" :draft="gen.draft" :references="gen.refs" @submitted="afterGenerate" />

    <NModal v-model:show="assetPicker.show" preset="card" :title="assetPicker.materialNodeId ? '从个人资产添加' : '从资产库新建素材组'" style="width: 640px">
      <NCheckboxGroup v-model:value="assetPicker.picked">
        <div class="asset-grid">
          <label v-for="a in assets ?? []" :key="a.id" class="asset">
            <img :src="a.cover || a.url" alt="">
            <NCheckbox :value="a.id" :label="a.name" />
          </label>
        </div>
      </NCheckboxGroup>
      <NEmpty v-if="!(assets ?? []).length" description="个人资产库还是空的" />
      <template #footer>
        <NButton type="primary" :disabled="assetPicker.materialNodeId ? !assetPicker.picked.length : false" @click="confirmAssets">
          {{ assetPicker.materialNodeId ? `添加 ${assetPicker.picked.length} 个` : (assetPicker.picked.length ? `创建素材组（${assetPicker.picked.length} 个素材）` : '创建空素材组') }}
        </NButton>
      </template>
    </NModal>

    <NModal v-model:show="preview.show" preset="card" :title="preview.title" style="width: 420px">
      <video v-if="preview.kind === 'video'" :src="preview.url" controls autoplay class="preview-media" />
      <img v-else :src="preview.url" alt="" class="preview-media">
    </NModal>
  </NConfigProvider>
</template>

<style scoped>
.ap-config { height: 100%; }
.ap {
  --ap-panel-bg: #102630e8; --ap-panel-border: #3d5967; --ap-primary: #2f7cf6;
  --ap-text: #e8f0f5; --ap-text-dim: #c4d3dc; --ap-text-mute: #9eafc0;
  height: 100%; display: flex; background: #0d0d0d; color: var(--ap-text);
}
.ap-stage { position: relative; flex: 1; min-width: 0; overflow: hidden; }
.flow { position: absolute; inset: 0; }
.ap-dock { flex: none; width: 400px; min-width: 0; }
.empty-hint { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); z-index: 5; max-width: 420px; display: flex; flex-direction: column; align-items: center; gap: 8px; text-align: center; color: var(--ap-text-mute); font-size: 13px; line-height: 1.7; pointer-events: none; }
.empty-hint b { color: var(--ap-text-dim); font-size: 15px; font-weight: 600; }
.dock-toggle { position: absolute; right: 16px; bottom: 16px; z-index: 20; display: inline-flex; align-items: center; gap: 6px; height: 36px; padding: 0 14px; background: #18324a; border: 1px solid #3f6a8f; border-radius: 18px; color: #e8f0f5; font-size: 13px; cursor: pointer; font-family: inherit; }
.dock-toggle:hover { background: #1f4062; }
.asset-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; }
.asset { display: flex; flex-direction: column; gap: 4px; cursor: pointer; }
.asset img { width: 100%; aspect-ratio: 9 / 16; object-fit: cover; border-radius: 6px; background: #0c1f28; }
.preview-media { width: 100%; max-height: 70vh; object-fit: contain; border-radius: 8px; background: #000; }
</style>

<style>
/* Vue Flow 深色皮肤（节点本身的样式在 CanvasNode.vue 里） */
.ap .vue-flow { background: #0d0d0d; }
.ap .vue-flow__edge-path { stroke: #6f8795; stroke-width: 2; }
.ap .vue-flow__edge.selected .vue-flow__edge-path { stroke: #2f7cf6; }
.ap .vue-flow__connection-path { stroke: #2f7cf6; stroke-width: 2; }
.ap .vue-flow__node.selected > .node { border-color: #2f7cf6; box-shadow: 0 0 0 2px rgba(47, 124, 246, .45), 0 6px 18px rgba(0, 0, 0, .35); }
.ap .vue-flow__selection, .ap .vue-flow__nodesselection-rect { background: rgba(47, 124, 246, .12); border: 1px solid #2f7cf6; border-radius: 4px; }
.ap .vue-flow__node { cursor: grab; }
.ap .vue-flow__node.dragging { cursor: grabbing; }
</style>
