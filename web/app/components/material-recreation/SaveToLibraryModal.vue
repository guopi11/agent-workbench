<script setup lang="ts">
/** 把成功的前贴视频保存到前贴库：名称（≤200）、语言、产品线、可选关联剧目。需要前贴库编辑权限。 */
import { NAlert, NButton, NForm, NFormItem, NInput, NModal, NSelect, NSpace, useMessage } from 'naive-ui'
import type { SavePreRollToLibraryResult } from '#shared/aivideo'

const props = defineProps<{ show: boolean; taskId: string; defaultDramaCode?: string }>()
const emit = defineEmits<{ 'update:show': [boolean]; saved: [SavePreRollToLibraryResult] }>()
const message = useMessage()
const { can } = useAuth()
const { data: languages } = useFetch<Array<{ languageCode: string; languageName: string }>>('/api/languages', { default: () => [], lazy: true })

const form = reactive({ prerollName: '', languageCode: 'en', productLine: null as string | null, dramaCode: '' })
const saving = ref(false)
const result = ref<SavePreRollToLibraryResult | null>(null)

watch(() => props.show, v => {
  if (!v) return
  Object.assign(form, { prerollName: `AI 前贴-${props.taskId}`, languageCode: 'en', productLine: null, dramaCode: props.defaultDramaCode ?? '' })
  result.value = null
})

async function submit() {
  if (!form.prerollName.trim()) return message.warning('请填写贴片名称')
  saving.value = true
  try {
    result.value = await $fetch<SavePreRollToLibraryResult>('/api/ai-video/pre-roll/save-to-library', {
      method: 'POST',
      body: { taskId: props.taskId, prerollName: form.prerollName.trim(), languageCode: form.languageCode || 'en', productLine: form.productLine, dramaCode: form.dramaCode.trim() || undefined }
    })
    message.success('已保存到前贴库')
    emit('saved', result.value)
  } catch (e) {
    message.error(errorText(e))
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <NModal :show="show" preset="card" title="保存到前贴库" style="width: 520px" :mask-closable="false" @update:show="v => emit('update:show', v)">
    <NAlert v-if="!can('content:patchLibrary:edit')" type="warning" :show-icon="false" style="margin-bottom: 12px">你没有前贴库的编辑权限（content:patchLibrary:edit），无法保存。</NAlert>
    <NAlert v-if="result" type="success" :show-icon="false" style="margin-bottom: 12px">已保存，前贴库记录 ID：{{ result.prerollId }}。同一视频再次保存会覆盖更新这条记录。</NAlert>
    <NForm label-placement="left" label-width="84" size="small">
      <NFormItem label="贴片名称" required><NInput v-model:value="form.prerollName" :maxlength="200" show-count /></NFormItem>
      <NFormItem label="语言" required>
        <NSelect v-model:value="form.languageCode" filterable :options="(languages ?? []).map(l => ({ label: `${l.languageName} (${l.languageCode})`, value: l.languageCode }))" />
      </NFormItem>
      <NFormItem label="产品线">
        <NSelect v-model:value="form.productLine" clearable placeholder="空 = 通用" :options="['shortmax', 'dramarush', 'vibeshort', 'storyreel'].map(p => ({ label: p, value: p }))" />
      </NFormItem>
      <NFormItem label="关联剧目">
        <NInput v-model:value="form.dramaCode" :maxlength="40" placeholder="剧目编码，例如 860282（可选）" />
      </NFormItem>
    </NForm>
    <template #footer>
      <NSpace justify="end">
        <NButton @click="emit('update:show', false)">{{ result ? '关闭' : '取消' }}</NButton>
        <NButton type="primary" :loading="saving" :disabled="!can('content:patchLibrary:edit') || !!result" @click="submit">{{ result ? '已保存' : '保存' }}</NButton>
      </NSpace>
    </template>
  </NModal>
</template>
