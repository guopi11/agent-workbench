<script setup lang="ts">
/** 给一条前贴上传一组 AI 视频：每次 ≤ 50 条，组名可留空自动生成，可附本批次的 AI 提示词。 */
import { NAlert, NButton, NForm, NFormItem, NInput, NModal, NSelect, NSpace, NTag, useMessage } from 'naive-ui'
import { PATCH_LIBRARY_LIMITS, type PrerollListItem } from '#shared/aivideo'
import { usePatchLibrary } from '~/composables/aivideo/usePatchLibrary'

const props = defineProps<{ show: boolean; prerolls: PrerollListItem[]; presetPrerollId?: number | null }>()
const emit = defineEmits<{ 'update:show': [boolean]; saved: [] }>()
const message = useMessage()
const lib = usePatchLibrary()

const prerollId = ref<number | null>(null)
const groupName = ref('')
const aiPrompt = ref('')
const files = ref<Array<{ name: string; url?: string; coverUrl?: string | null; status: 'uploading' | 'done' | 'error'; error?: string }>>([])
const saving = ref(false)
const input = ref<HTMLInputElement | null>(null)

watch(() => props.show, v => {
  if (!v) return
  prerollId.value = props.presetPrerollId ?? null
  groupName.value = ''
  aiPrompt.value = ''
  files.value = []
})

const options = computed(() => props.prerolls.map(p => ({ label: `${p.patchCode ?? p.id} · ${p.prerollName}`, value: p.id })))
const ready = computed(() => files.value.filter(f => f.status === 'done'))
const uploading = computed(() => files.value.some(f => f.status === 'uploading'))

async function onFiles(ev: Event) {
  const list = Array.from((ev.target as HTMLInputElement).files ?? [])
  ;(ev.target as HTMLInputElement).value = ''
  const room = PATCH_LIBRARY_LIMITS.aiVideosPerUpload - files.value.length
  if (list.length > room) message.warning(`每次最多 ${PATCH_LIBRARY_LIMITS.aiVideosPerUpload} 条，已忽略多出的 ${list.length - room} 个`)
  for (const file of list.slice(0, Math.max(0, room))) {
    if (!/\.(mp4|mov)$/i.test(file.name)) { message.error(`${file.name}：仅支持 MP4 / MOV`); continue }
    const item = reactive<(typeof files.value)[number]>({ name: file.name, status: 'uploading' })
    files.value.push(item)
    lib.upload(file).then(r => Object.assign(item, { status: 'done', url: r.url, coverUrl: r.coverUrl }))
      .catch(e => Object.assign(item, { status: 'error', error: errorText(e) }))
  }
}

async function submit() {
  if (!prerollId.value) return message.warning('请选择要关联的前贴')
  if (!ready.value.length) return message.warning('请至少上传 1 条视频')
  saving.value = true
  try {
    await lib.createGroup({
      prerollId: prerollId.value, groupName: groupName.value.trim() || undefined, aiPrompt: aiPrompt.value.trim() || undefined,
      videos: ready.value.map(f => ({ videoUrl: f.url!, firstFrameUrl: f.coverUrl ?? undefined }))
    })
    message.success(`已上传 ${ready.value.length} 条 AI 视频`)
    emit('saved')
    emit('update:show', false)
  } catch (e) {
    message.error(errorText(e))
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <NModal :show="show" preset="card" title="上传 AI 视频" style="width: 640px" :mask-closable="false" @update:show="v => emit('update:show', v)">
    <NForm label-placement="left" label-width="84" size="small">
      <NFormItem label="关联前贴" required>
        <NSelect v-model:value="prerollId" filterable placeholder="选择前贴" :options="options" :disabled="!!presetPrerollId" />
      </NFormItem>
      <NFormItem label="组名">
        <NInput v-model:value="groupName" :maxlength="PATCH_LIBRARY_LIMITS.groupNameMax" show-count placeholder="留空 = 上传人-MMdd HH:mm" />
      </NFormItem>
      <NFormItem label="AI 提示词">
        <NInput v-model:value="aiPrompt" type="textarea" :maxlength="5000" show-count :autosize="{ minRows: 2, maxRows: 5 }" placeholder="这批视频用的生成提示词（可选）" />
      </NFormItem>
      <NFormItem label="视频" required>
        <div class="files">
          <NButton size="small" :disabled="files.length >= PATCH_LIBRARY_LIMITS.aiVideosPerUpload" @click="input?.click()">选择视频（MP4 / MOV，可多选）</NButton>
          <input ref="input" type="file" multiple accept=".mp4,.mov,video/mp4,video/quicktime" hidden @change="onFiles">
          <span class="muted">{{ ready.length }} / {{ PATCH_LIBRARY_LIMITS.aiVideosPerUpload }}</span>
          <div class="list">
            <div v-for="(f, i) in files" :key="i" class="row">
              <img v-if="f.coverUrl" :src="f.coverUrl" alt="">
              <span class="name">{{ f.name }}</span>
              <NTag v-if="f.status === 'uploading'" size="small" type="info" :bordered="false">上传中…</NTag>
              <NTag v-else-if="f.status === 'error'" size="small" type="error" :bordered="false">{{ f.error }}</NTag>
              <NTag v-else size="small" type="success" :bordered="false">已上传</NTag>
              <NButton size="tiny" quaternary @click="files.splice(i, 1)">移除</NButton>
            </div>
          </div>
        </div>
      </NFormItem>
      <NAlert type="info" :show-icon="false">每个前贴最多 {{ PATCH_LIBRARY_LIMITS.groupsPerPreroll }} 组 AI 视频；一次提交算一组。</NAlert>
    </NForm>
    <template #footer>
      <NSpace justify="end">
        <NButton @click="emit('update:show', false)">取消</NButton>
        <NButton type="primary" :loading="saving" :disabled="uploading || !ready.length" @click="submit">提交（{{ ready.length }} 条）</NButton>
      </NSpace>
    </template>
  </NModal>
</template>

<style scoped>
.files { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; width: 100%; }
.muted { color: #86909c; font-size: 12px; }
.list { width: 100%; display: flex; flex-direction: column; gap: 4px; max-height: 220px; overflow: auto; }
.row { display: flex; align-items: center; gap: 8px; font-size: 12px; }
.row img { width: 24px; height: 42px; object-fit: cover; border-radius: 3px; }
.name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
