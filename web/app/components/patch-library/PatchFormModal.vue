<script setup lang="ts">
/** 上传 / 编辑前贴：视频先上传到站内（拿到 /media 地址），再提交表单；编辑时视频可以不动 */
import { NAlert, NButton, NForm, NFormItem, NInput, NInputNumber, NModal, NSelect, NSpace, useMessage } from 'naive-ui'
import { PATCH_CONTENT_TYPES, PATCH_LIBRARY_LIMITS, PATCH_LIBRARY_PRODUCT_LINES, USAGE_LEVELS, type PatchTagItem, type PrerollCreateReq, type PrerollDetail, type UsageLevel } from '#shared/aivideo'
import { usePatchLibrary } from '~/composables/aivideo/usePatchLibrary'

const props = defineProps<{ show: boolean; editing: PrerollDetail | null; tags: PatchTagItem[] }>()
const emit = defineEmits<{ 'update:show': [boolean]; saved: [id: number] }>()
const message = useMessage()
const lib = usePatchLibrary()
const { data: languages } = useFetch<Array<{ languageCode: string; languageName: string }>>('/api/languages', { default: () => [], lazy: true })

interface Form {
  prerollName: string
  patchContentType: number | null
  startSec: number | null
  endSec: number | null
  videoUrl: string
  videoName: string
  coverUrl: string | null
  tags: Array<number | string>
  patchCopy: string
  usageLevel: UsageLevel | null
  usageNotice: string
  productLine: string | null
  languageCode: string | null
}
const blank = (): Form => ({ prerollName: '', patchContentType: 1, startSec: null, endSec: null, videoUrl: '', videoName: '', coverUrl: null, tags: [], patchCopy: '', usageLevel: null, usageNotice: '', productLine: null, languageCode: 'en' })
const form = reactive<Form>(blank())
const uploading = ref(false)
const saving = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)

watch(() => props.show, v => {
  if (!v) return
  const e = props.editing
  Object.assign(form, blank())
  if (e) {
    Object.assign(form, {
      prerollName: e.prerollName, patchContentType: e.patchContentType, startSec: e.patchStartMs === null ? null : e.patchStartMs / 1000, endSec: e.patchEndMs === null ? null : e.patchEndMs / 1000,
      videoUrl: e.videoUrl, videoName: '当前视频', coverUrl: e.coverUrl, tags: e.tags.map(t => t.id), patchCopy: e.patchCopy ?? '', usageLevel: e.usageLevel, usageNotice: e.usageNotice ?? '',
      productLine: e.productLine, languageCode: e.languageCode
    })
  }
})

const tagOptions = computed(() => props.tags.map(t => ({ label: t.tagName, value: t.id })))
const noticeRequired = computed(() => USAGE_LEVELS.find(u => u.value === form.usageLevel)?.noticeRequired ?? false)

async function onFile(ev: Event) {
  const file = (ev.target as HTMLInputElement).files?.[0]
  ;(ev.target as HTMLInputElement).value = ''
  if (!file) return
  if (!/\.(mp4|mov)$/i.test(file.name)) return message.error('仅支持 MP4 / MOV 视频')
  if (file.size > PATCH_LIBRARY_LIMITS.videoSuggestMaxBytes) message.warning('视频超过建议的 200MB，上传可能较慢')
  uploading.value = true
  try {
    const r = await lib.upload(file)
    Object.assign(form, { videoUrl: r.url, videoName: file.name, coverUrl: r.coverUrl })
    if (!form.prerollName) form.prerollName = file.name.replace(/\.[^.]+$/, '').slice(0, PATCH_LIBRARY_LIMITS.nameMax)
    message.success(`视频上传完成（${r.videoDuration.toFixed(1)} 秒）`)
  } catch (e) {
    message.error(errorText(e))
  } finally {
    uploading.value = false
  }
}

function validate(): string | null {
  if (!form.prerollName.trim()) return '请填写贴片名称'
  if (!form.videoUrl) return '请上传贴片视频'
  if (form.tags.length < 1) return '请至少添加 1 个标签'
  if (form.tags.length > PATCH_LIBRARY_LIMITS.tagMaxCount) return '每个贴片最多 6 个标签'
  if (!form.patchCopy.trim()) return '请填写前贴文案'
  if (form.startSec !== null && form.endSec !== null && form.endSec <= form.startSec) return '结束时间必须大于开始时间'
  if (noticeRequired.value && !form.usageNotice.trim()) return '选择「建议修改」或「必须修改」时必须填写使用须知'
  return null
}

async function submit() {
  const err = validate()
  if (err) return message.warning(err)
  saving.value = true
  const body: PrerollCreateReq = {
    prerollName: form.prerollName.trim(), patchContentType: form.patchContentType, patchStartMs: form.startSec === null ? null : Math.round(form.startSec * 1000),
    patchEndMs: form.endSec === null ? null : Math.round(form.endSec * 1000), videoUrl: form.videoUrl, tags: form.tags, patchCopy: form.patchCopy.trim(),
    usageLevel: form.usageLevel, usageNotice: form.usageLevel && form.usageLevel !== 'ok' ? form.usageNotice.trim() : null, productLine: form.productLine, languageCode: form.languageCode
  }
  try {
    if (props.editing) {
      await lib.edit({ ...body, id: props.editing.id })
      message.success('已保存')
      emit('saved', props.editing.id)
    } else {
      const r = await lib.create(body)
      message.success('已创建')
      emit('saved', r.id)
    }
    emit('update:show', false)
  } catch (e) {
    message.error(errorText(e))
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <NModal :show="show" preset="card" :title="editing ? '编辑前贴' : '上传前贴'" style="width: 720px" :mask-closable="false" @update:show="v => emit('update:show', v)">
    <NForm label-placement="left" label-width="96" size="small">
      <NFormItem label="贴片视频" required>
        <div class="video-row">
          <div class="cover">
            <img v-if="form.coverUrl" :src="form.coverUrl" alt="封面">
            <span v-else>未上传</span>
          </div>
          <div class="video-meta">
            <div class="muted">{{ form.videoName || '支持 MP4 / MOV，建议不超过 200MB，选完立即上传' }}</div>
            <NButton size="small" :loading="uploading" @click="fileInput?.click()">{{ form.videoUrl ? '更换视频' : '选择视频' }}</NButton>
            <input ref="fileInput" type="file" accept=".mp4,.mov,video/mp4,video/quicktime" hidden @change="onFile">
          </div>
        </div>
      </NFormItem>
      <NFormItem label="贴片名称" required>
        <NInput v-model:value="form.prerollName" :maxlength="PATCH_LIBRARY_LIMITS.nameMax" show-count placeholder="例：替身新娘-婚礼反转" />
      </NFormItem>
      <NFormItem label="贴片类型">
        <NSelect v-model:value="form.patchContentType" clearable placeholder="不选 = 无" :options="PATCH_CONTENT_TYPES.map(t => ({ label: t.label, value: t.value }))" style="width: 200px" />
      </NFormItem>
      <NFormItem label="贴片区间（秒）">
        <NSpace align="center">
          <NInputNumber v-model:value="form.startSec" :min="0" :show-button="false" placeholder="开始" style="width: 110px" />
          <span>~</span>
          <NInputNumber v-model:value="form.endSec" :min="0" :show-button="false" placeholder="结束" style="width: 110px" />
          <span class="muted">只标记前贴在视频里的位置，可不填</span>
        </NSpace>
      </NFormItem>
      <NFormItem label="标签" required>
        <NSelect v-model:value="form.tags" multiple filterable tag clearable :options="tagOptions" placeholder="选择已有标签，或输入新标签后回车（≤ 7 字，最多 6 个）" />
      </NFormItem>
      <NFormItem label="前贴文案" required>
        <NInput v-model:value="form.patchCopy" type="textarea" :maxlength="PATCH_LIBRARY_LIMITS.copyMax" show-count :autosize="{ minRows: 3, maxRows: 6 }" />
      </NFormItem>
      <NFormItem label="使用须知">
        <NSpace vertical style="width: 100%">
          <NSelect v-model:value="form.usageLevel" clearable placeholder="使用等级（可不选）" :options="USAGE_LEVELS.map(u => ({ label: u.label, value: u.value }))" style="width: 200px" />
          <NInput v-if="form.usageLevel && form.usageLevel !== 'ok'" v-model:value="form.usageNotice" type="textarea" :maxlength="PATCH_LIBRARY_LIMITS.usageNoticeMax" show-count :autosize="{ minRows: 2 }" placeholder="说明需要修改什么（必填）" />
        </NSpace>
      </NFormItem>
      <NFormItem label="产品线 / 语言">
        <NSpace>
          <NSelect v-model:value="form.productLine" clearable placeholder="空 = 通用" :options="PATCH_LIBRARY_PRODUCT_LINES.map(p => ({ label: p, value: p }))" style="width: 200px" />
          <NSelect v-model:value="form.languageCode" clearable filterable placeholder="语言" :options="(languages ?? []).map(l => ({ label: `${l.languageName} (${l.languageCode})`, value: l.languageCode }))" style="width: 200px" />
        </NSpace>
      </NFormItem>
      <NAlert v-if="!editing" type="info" :show-icon="false" size="small">同一视频、同一产品线已在前贴库时，会覆盖更新原记录（保留编号）。</NAlert>
    </NForm>
    <template #footer>
      <NSpace justify="end">
        <NButton @click="emit('update:show', false)">取消</NButton>
        <NButton type="primary" :loading="saving" :disabled="uploading" @click="submit">{{ editing ? '保存' : '创建' }}</NButton>
      </NSpace>
    </template>
  </NModal>
</template>

<style scoped>
.video-row { display: flex; gap: 12px; align-items: center; }
.cover { width: 72px; height: 128px; border-radius: 6px; background: #f2f3f5; display: flex; align-items: center; justify-content: center; color: #86909c; font-size: 12px; overflow: hidden; flex: none; }
.cover img { width: 100%; height: 100%; object-fit: cover; }
.video-meta { display: flex; flex-direction: column; gap: 8px; align-items: flex-start; }
.muted { color: #86909c; font-size: 12px; }
</style>
