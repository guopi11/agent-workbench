<script setup lang="ts">
/** 文字面板：添加文字、识别字幕（选中片段，没选则全部）、系统花字（点一下应用到选中的文字，没选中就新建）。 */
import { NButton, NSpace, NTag, useMessage } from 'naive-ui'
import { FLOWER_TEXTS, type FlowerTextKey } from '#shared/lightedit'
import { useEditor } from '~/composables/light-edit/useEditorStore'

defineProps<{ recognizing: boolean }>()
const emit = defineEmits<{ recognize: [] }>()
const store = useEditor()
const message = useMessage()

function addPlain() {
  if (store.total.value <= 0) return message.warning('先把视频素材放到时间线上，再添加文字')
  store.addText('输入文字')
}
function applyFlower(key: FlowerTextKey) {
  if (store.total.value <= 0) return message.warning('先把视频素材放到时间线上，再添加文字')
  const ids = store.selection.text
  if (ids.length) store.updateTexts(ids, { flowerText: key === 'basic' ? '' : key }, '应用花字')
  else store.addText('花字文字', { flowerText: key === 'basic' ? '' : key })
}
const selected = computed(() => store.selection.text.length)
</script>

<template>
  <div class="panel">
    <NSpace vertical>
      <NButton type="primary" block @click="addPlain">添加文字</NButton>
      <NButton block :loading="recognizing" :disabled="store.total.value <= 0" @click="emit('recognize')">
        识别字幕{{ store.selection.video.length ? `（已选 ${store.selection.video.length} 段）` : '（全部片段）' }}
      </NButton>
      <div class="hint">识别结果会按片段入出点截取，生成可编辑的字幕条；重新识别只替换该片段范围内的旧字幕，手动文字不动。</div>
    </NSpace>
    <div class="title">系统花字 <NTag v-if="selected" size="tiny" :bordered="false" type="info">应用到选中的 {{ selected }} 条文字</NTag></div>
    <div class="grid">
      <button v-for="f in FLOWER_TEXTS" :key="f.key" class="flower" type="button" @click="applyFlower(f.key)">{{ f.name }}</button>
    </div>
  </div>
</template>

<style scoped>
.panel { padding: 10px; display: flex; flex-direction: column; gap: 12px; }
.hint { font-size: 12px; color: #86909c; line-height: 1.6; }
.title { font-size: 13px; font-weight: 500; display: flex; align-items: center; gap: 6px; }
.grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px; }
.flower { border: 1px solid #e5e6eb; background: #fff; border-radius: 6px; padding: 8px 4px; font-size: 12px; cursor: pointer; }
.flower:hover { border-color: #3370ff; color: #3370ff; }
</style>
