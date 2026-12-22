<script setup lang="ts">
/** 模板面板：字体模板（系统 + 我的）。点模板应用到选中的文字（没选中就新建一条）；把选中的文字存为我的模板。 */
import { NButton, NEmpty, NInput, NPopconfirm, NSpin, NTag, useMessage } from 'naive-ui'
import type { FontTemplateItem, PersonalTemplateStyle, TextClip } from '#shared/lightedit'
import { leApi } from '~/composables/light-edit/api'
import { useEditor } from '~/composables/light-edit/useEditorStore'

const store = useEditor()
const message = useMessage()
const list = ref<FontTemplateItem[]>([])
const loading = ref(false)
const name = ref('')

async function load() {
  loading.value = true
  try { list.value = (await leApi.fontTemplatePage({ pageNum: 1, pageSize: 100 })).rows } catch (e) { message.error(errorText(e)) } finally { loading.value = false }
}
onMounted(load)

function styleOf(t: FontTemplateItem): PersonalTemplateStyle | null {
  try { return JSON.parse(t.fontStyleJson) as PersonalTemplateStyle } catch { return null }
}
/** 模板里的样式字段 → 文字片段（不带内容、位置、时间） */
function patchOf(s: PersonalTemplateStyle): Partial<TextClip> {
  const { content: _content, flowerText, ...rest } = s
  return { ...rest, flowerText: (flowerText || '') as TextClip['flowerText'] }
}
function apply(t: FontTemplateItem) {
  const s = styleOf(t)
  if (!s) return message.error('这个模板的样式数据已损坏')
  if (store.total.value <= 0) return message.warning('先把视频素材放到时间线上')
  const ids = store.selection.text
  if (ids.length) {
    store.updateTexts(ids, { ...patchOf(s), templateId: t.id }, '应用模板')
  } else {
    store.addText(s.content || '模板文字', { ...patchOf(s), templateId: t.id })
  }
}

async function saveCurrent() {
  const id = store.selection.text[0]
  const clip = store.content.value.textClips.find(c => c.id === id)
  if (!clip) return message.warning('请先在时间线上选中一条文字')
  if (!name.value.trim()) return message.warning('请输入模板名称')
  const style: PersonalTemplateStyle = {
    content: clip.content, font: clip.font, fontSize: clip.fontSize, fontColor: clip.fontColor, fontOpacity: clip.fontOpacity, letterSpacing: clip.letterSpacing,
    lineSpacing: clip.lineSpacing, align: clip.align, bold: clip.bold, underline: clip.underline, italic: clip.italic, stroke: clip.stroke, shadow: clip.shadow,
    background: clip.background, animation: clip.animation, flowerText: clip.flowerText ?? ''
  }
  try {
    await leApi.fontTemplateSave({ templateName: name.value.trim(), fontStyleJson: JSON.stringify(style) })
    message.success('已保存为模板')
    name.value = ''
    await load()
  } catch (e) { message.error(errorText(e)) }
}
async function remove(t: FontTemplateItem) {
  try { await leApi.fontTemplateDelete(t.id); await load() } catch (e) { message.error(errorText(e)) }
}
</script>

<template>
  <div class="panel">
    <div class="save">
      <NInput v-model:value="name" size="small" :maxlength="100" placeholder="把选中的文字存为模板，输入名称" @keyup.enter="saveCurrent" />
      <NButton size="small" type="primary" @click="saveCurrent">保存</NButton>
    </div>
    <NSpin :show="loading">
      <NEmpty v-if="!list.length && !loading" description="没有模板" size="small" />
      <div v-for="t in list" :key="t.id" class="item" @click="apply(t)">
        <span class="name" :title="t.templateName">{{ t.templateName }}</span>
        <NTag v-if="t.isSystem" size="tiny" :bordered="false">系统</NTag>
        <NPopconfirm v-if="t.canDelete" @positive-click="remove(t)">
          <template #trigger><NButton size="tiny" quaternary type="error" @click.stop>删除</NButton></template>
          删除模板「{{ t.templateName }}」？
        </NPopconfirm>
      </div>
    </NSpin>
  </div>
</template>

<style scoped>
.panel { padding: 8px; display: flex; flex-direction: column; gap: 8px; }
.save { display: flex; gap: 6px; }
.item { display: flex; align-items: center; gap: 6px; padding: 8px; border: 1px solid #e5e6eb; border-radius: 6px; margin-bottom: 6px; cursor: pointer; font-size: 13px; }
.item:hover { border-color: #3370ff; }
.name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
