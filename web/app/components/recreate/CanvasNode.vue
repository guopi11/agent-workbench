<script setup lang="ts">
import { Handle, Position } from '@vue-flow/core'
import { NDropdown } from 'naive-ui'
import { CANVAS_LIMITS } from '#shared/canvas'
import CanvasIcon from './ai-production/CanvasIcon.vue'

/** 画布上的一个节点：前贴文案 / 素材组 / 草稿 / 生成结果。深色卡片，样式对齐原项目 */
const props = defineProps<{
  data: { nodeType: 'copy' | 'material' | 'draft' | 'result'; node: any; highlight?: boolean; readonly?: boolean; linkedCount?: number }
}>()
const emit = defineEmits<{ mention: [payload: any]; action: [name: string, payload?: any] }>()
const n = computed(() => props.data.node)
const ro = computed(() => !!props.data.readonly)
const statusText: Record<string, string> = { queued: '排队中…', generating: '生成中…', succeeded: '已完成', failed: '生成失败' }
const typeName = computed(() => ({ copy: '前贴文案', material: '素材组', draft: n.value.kind === 'video' ? '视频草稿' : '图片草稿', result: n.value.kind === 'video' ? '视频' : '图片' })[props.data.nodeType])

const hasIn = computed(() => props.data.nodeType !== 'copy')
const hasOut = computed(() => (props.data.nodeType === 'copy' || props.data.nodeType === 'material') && !ro.value)
const MAX_RESOURCES = CANVAS_LIMITS.maxResourcesPerMaterial

// ---- 文案：直接在节点里编辑，失焦时保存；正在输入时不被轮询回来的旧内容覆盖
const text = ref(props.data.nodeType === 'copy' ? (n.value.content ?? '') : '')
const focused = ref(false)
watch(() => n.value.content, v => { if (props.data.nodeType === 'copy' && !focused.value) text.value = v ?? '' })
function saveCopy() {
  focused.value = false
  if (text.value !== (n.value.content ?? '')) emit('action', 'save-copy', text.value)
}

const draftMenu = [{ label: '图片草稿', key: 'image' }, { label: '视频草稿', key: 'video' }]
</script>

<template>
  <div :class="['node', data.nodeType, { hl: data.highlight, ro }]">
    <Handle v-if="hasIn" type="target" :position="Position.Left" class="port-in" />
    <Handle v-if="hasOut" type="source" :position="Position.Right" class="port-out">
      <NDropdown v-if="data.nodeType === 'material'" trigger="click" :options="draftMenu" @select="(k: string) => emit('action', 'new-draft', k)">
        <span class="plus" title="新建草稿" data-testid="port-add">+</span>
      </NDropdown>
      <span v-else class="plus" title="新建素材组" data-testid="port-add" @click.stop="emit('action', 'add-material')">+</span>
    </Handle>

    <div class="head">
      <span :class="['tag', data.nodeType]">{{ n.label ?? typeName }}</span>
      <span class="purpose" :title="n.purpose">{{ n.purpose }}</span>
      <button v-if="!ro" type="button" class="at nodrag" title="在助手里引用" @click.stop="emit('mention', data)">@</button>
    </div>

    <!-- 前贴文案 -->
    <template v-if="data.nodeType === 'copy'">
      <textarea
        v-model="text" class="copy-input nodrag nowheel" :maxlength="CANVAS_LIMITS.maxCopyChars" :readonly="ro" rows="5"
        placeholder="输入前贴文案…" @focus="focused = true" @blur="saveCopy"
      />
      <div class="foot"><span>已关联 {{ data.linkedCount ?? 0 }} 个参考素材组</span><span>{{ text.length }}/{{ CANVAS_LIMITS.maxCopyChars }}</span></div>
      <div v-if="!ro" class="ops"><button type="button" class="btn" @click.stop="emit('action', 'delete')">删除</button></div>
    </template>

    <!-- 素材组 -->
    <template v-else-if="data.nodeType === 'material'">
      <div class="thumbs">
        <div v-for="r in n.referenceResources" :key="r.id" class="thumb" :title="r.name">
          <img :src="r.cover || r.url" alt="" draggable="false">
          <span v-if="r.type === 'video'" class="badge">视频</span>
        </div>
        <button v-if="!ro && n.referenceResources.length < MAX_RESOURCES" type="button" class="thumb add nodrag" title="添加参考素材" @click.stop="emit('action', 'add-assets')">+</button>
        <div v-if="!n.referenceResources.length && ro" class="muted">没有参考素材</div>
      </div>
      <div class="foot"><span>{{ n.referenceResources.length }}/{{ MAX_RESOURCES }} 个参考素材</span></div>
      <div v-if="!ro" class="ops">
        <button type="button" class="btn" @click.stop="emit('action', 'add-assets')">加素材</button>
        <button type="button" class="btn" @click.stop="emit('action', 'new-draft', 'image')">+图片草稿</button>
        <button type="button" class="btn" @click.stop="emit('action', 'new-draft', 'video')">+视频草稿</button>
        <button type="button" class="btn" @click.stop="emit('action', 'delete')">删除</button>
      </div>
    </template>

    <!-- 草稿 -->
    <template v-else-if="data.nodeType === 'draft'">
      <div class="meta"><CanvasIcon :name="n.kind === 'video' ? 'video' : 'image'" :size="14" />{{ n.kind === 'video' ? '视频' : '图片' }}草稿{{ n.promptSource === 'agent' ? ' · 助手编写' : '' }}</div>
      <div class="prompt">{{ n.prompt || '（还没有提示词）' }}</div>
      <div v-if="!ro" class="ops">
        <button type="button" class="btn primary" @click.stop="emit('action', 'generate')">生成</button>
        <button type="button" class="btn" @click.stop="emit('action', 'delete')">删除</button>
      </div>
    </template>

    <!-- 生成结果 -->
    <template v-else>
      <div class="res-box" @dblclick.stop="n.url && emit('action', 'preview')">
        <img v-if="n.url" :src="n.cover || n.url" alt="" draggable="false">
        <img v-else-if="n.placeholder" :src="n.placeholder" class="blur" alt="" draggable="false">
        <div v-if="n.status !== 'succeeded'" :class="['status', n.status]">
          <span v-if="n.status === 'queued' || n.status === 'generating'" class="spinner" />
          {{ statusText[n.status] }}
        </div>
        <span v-if="n.kind === 'video'" class="badge" data-testid="result-video-badge">视频</span>
      </div>
      <div v-if="n.failReason" class="fail">{{ n.failReason }}</div>
      <div v-if="!ro && n.status === 'failed'" class="ops">
        <button type="button" class="btn primary" data-testid="result-retry" @click.stop="emit('action', 'retry')"><CanvasIcon name="retry" :size="13" />重试</button>
        <button type="button" class="btn" @click.stop="emit('action', 'delete')">删除</button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.node { position: relative; width: 300px; padding: 10px 12px 12px; background: #102630; border: 1px solid #4b6574; border-radius: 12px; color: #fff; font-size: 12px; box-shadow: 0 6px 18px rgba(0, 0, 0, .35); }
.node.copy { width: 320px; }
.node.material { width: 320px; }
.node.draft { width: 280px; background: #0f222b; border-style: dashed; }
.node.result { width: 190px; padding: 8px; }
.node.hl { box-shadow: 0 0 0 3px rgba(47, 124, 246, .6), 0 6px 18px rgba(0, 0, 0, .35); }

.head { display: flex; align-items: center; gap: 6px; margin-bottom: 8px; min-height: 22px; }
.tag { flex: none; padding: 1px 8px; border-radius: 10px; font-size: 11px; line-height: 18px; background: #24404e; color: #c4d3dc; }
.tag.copy { background: #4a3a1c; color: #f0c674; }
.tag.material { background: #1d3a5e; color: #8ec1ff; }
.tag.result { background: #1c4630; color: #8fe0ae; }
.purpose { flex: 1; min-width: 0; color: #9eafc0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.at { flex: none; width: 22px; height: 22px; border: 0; border-radius: 6px; background: transparent; color: #9eafc0; cursor: pointer; font-size: 13px; line-height: 1; font-family: inherit; }
.at:hover { background: #ffffff1a; color: #fff; }

.copy-input { width: 100%; resize: none; padding: 8px 10px; background: #0c1f28; border: 1px solid #2f4855; border-radius: 8px; color: #e8f0f5; font: inherit; font-size: 13px; line-height: 1.6; outline: none; }
.copy-input:focus { border-color: #2f7cf6; }
.copy-input::placeholder { color: #6c8392; }
.copy-input[readonly] { cursor: default; }
.foot { display: flex; justify-content: space-between; margin-top: 6px; color: #9eafc0; font-size: 11px; }

.thumbs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
.thumb { position: relative; aspect-ratio: 9 / 16; border-radius: 6px; overflow: hidden; background: #0c1f28; }
.thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.thumb.add { border: 1px dashed #4b6574; color: #9eafc0; font-size: 22px; font-weight: 300; cursor: pointer; font-family: inherit; }
.thumb.add:hover { border-color: #2f7cf6; color: #2f7cf6; }
.muted { color: #9eafc0; }
.badge { position: absolute; right: 4px; bottom: 4px; background: rgba(0, 0, 0, .6); color: #fff; padding: 0 5px; border-radius: 3px; font-size: 10px; line-height: 16px; }

.meta { display: flex; align-items: center; gap: 4px; color: #9eafc0; margin-bottom: 6px; }
.prompt { white-space: pre-wrap; line-height: 1.6; color: #c4d3dc; display: -webkit-box; -webkit-line-clamp: 5; line-clamp: 5; -webkit-box-orient: vertical; overflow: hidden; word-break: break-all; }

.res-box { position: relative; aspect-ratio: 9 / 16; border-radius: 8px; overflow: hidden; background: #0c1f28; }
.res-box img { width: 100%; height: 100%; object-fit: cover; display: block; }
.blur { filter: blur(8px); opacity: .6; }
.status { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; color: #e8f0f5; background: rgba(8, 20, 26, .55); font-size: 13px; }
.status.queued, .status.generating { background: linear-gradient(110deg, rgba(8, 20, 26, .55) 30%, rgba(47, 124, 246, .28) 50%, rgba(8, 20, 26, .55) 70%); background-size: 220% 100%; animation: shimmer 1.6s linear infinite; }
.status.failed { background: rgba(90, 42, 42, .78); color: #ffd0d0; }
.spinner { width: 22px; height: 22px; border-radius: 50%; border: 2px solid #ffffff40; border-top-color: #fff; animation: spin .8s linear infinite; }
.fail { color: #ff9c9c; margin-top: 6px; line-height: 1.5; word-break: break-all; }
@keyframes shimmer { from { background-position: 120% 0; } to { background-position: -120% 0; } }
@keyframes spin { to { transform: rotate(360deg); } }

.ops { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.btn { display: inline-flex; align-items: center; gap: 4px; height: 24px; padding: 0 9px; border: 1px solid #3d5967; border-radius: 6px; background: #17333f; color: #c4d3dc; font-size: 12px; cursor: pointer; font-family: inherit; }
.btn:hover { border-color: #5b7d8f; color: #fff; }
.btn.primary { background: #2f7cf6; border-color: #2f7cf6; color: #fff; }
.btn.primary:hover { background: #4a8bf8; }

/* 端口：输出口 26px 蓝色圆带「+」，输入口 18px 圆 */
.port-in { width: 18px; height: 18px; left: -9px; background: #17333f; border: 2px solid #6f8795; border-radius: 50%; }
.port-in:hover { border-color: #2f7cf6; }
.port-out { width: 26px; height: 26px; right: -13px; background: #2f7cf6; border: 2px solid #0d0d0d; border-radius: 50%; display: flex; align-items: center; justify-content: center; cursor: crosshair; }
.plus { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; color: #fff; font-size: 18px; line-height: 1; font-weight: 400; cursor: pointer; user-select: none; }
.node.result .port-in, .node.draft .port-in { opacity: .85; }
</style>
