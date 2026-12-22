<script setup lang="ts">
/** 特效面板：图片（上传 ≤ 5MB 的贴图放到图片轨）、模糊区域（在预览里拖拽调整位置和大小）。 */
import { NButton, NSpace, useMessage } from 'naive-ui'
import { LIGHTEDIT_LIMITS } from '#shared/lightedit'
import { leApi } from '~/composables/light-edit/api'
import { useEditor } from '~/composables/light-edit/useEditorStore'

const store = useEditor()
const message = useMessage()
const uploading = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)

async function onImage(ev: Event) {
  const file = (ev.target as HTMLInputElement).files?.[0]
  ;(ev.target as HTMLInputElement).value = ''
  if (!file) return
  if (store.total.value <= 0) return message.warning('先把视频素材放到时间线上')
  const ext = `.${file.name.split('.').pop()?.toLowerCase()}`
  if (!(LIGHTEDIT_LIMITS.image.accept as readonly string[]).includes(ext)) return message.error(`仅支持 ${LIGHTEDIT_LIMITS.image.accept.join(' / ')}`)
  if (file.size > LIGHTEDIT_LIMITS.image.maxUploadBytes) return message.error('图片不能超过 5MB')
  uploading.value = true
  try {
    const r = await leApi.mediaUpload(file, file.name)
    store.addImage(r.url, file.name.replace(/\.[^.]+$/, ''))
  } catch (e) { message.error(errorText(e)) } finally { uploading.value = false }
}
function addMosaic() {
  if (store.total.value <= 0) return message.warning('先把视频素材放到时间线上')
  store.addMosaic()
}
</script>

<template>
  <div class="panel">
    <NSpace vertical>
      <div class="title">图片</div>
      <NButton block :loading="uploading" @click="fileInput?.click()">上传图片</NButton>
      <input ref="fileInput" type="file" :accept="LIGHTEDIT_LIMITS.image.accept.join(',')" hidden @change="onImage">
      <div class="hint">PNG / JPG / GIF / WebP，≤ 5MB。添加后在预览里拖动位置，在参数里调大小和不透明度。</div>
      <div class="title">模糊</div>
      <NButton block @click="addMosaic">添加模糊区域</NButton>
      <div class="hint">用来遮挡原字幕、水印等。默认放在播放头位置，持续 {{ LIGHTEDIT_LIMITS.mosaic.defaultDurationSec }} 秒。</div>
    </NSpace>
  </div>
</template>

<style scoped>
.panel { padding: 10px; }
.title { font-size: 13px; font-weight: 500; margin-top: 4px; }
.hint { font-size: 12px; color: #86909c; line-height: 1.6; }
</style>
