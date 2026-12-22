<script setup lang="ts">
import { NButton, NForm, NFormItem, NInput, NModal, NSelect, useMessage } from 'naive-ui'

/** 新建 / 编辑项目信息。新建时名称可不填（服务端按「短剧名 + 时间」自动命名）；编辑时名称必填 */
const props = defineProps<{ show: boolean; project: { projectId: number; projectName: string; shortPlayCode: string | null; shortPlayName: string | null } | null }>()
const emit = defineEmits<{ 'update:show': [boolean]; created: [projectId: number]; saved: [] }>()
const message = useMessage()

const form = reactive({ name: '', dramaCode: null as string | null })
const saving = ref(false)
const dramas = ref<Array<{ code: string; name: string }>>([])
const dramaOptions = computed(() => {
  const list = [...dramas.value]
  // 接口只返回最近 100 部，当前项目关联的短剧不在其中时补上，避免下拉框显示成裸编码
  const cur = props.project
  if (cur?.shortPlayCode && !list.some(d => d.code === cur.shortPlayCode)) list.unshift({ code: cur.shortPlayCode, name: cur.shortPlayName ?? cur.shortPlayCode })
  return list.map(d => ({ label: `${d.name}（${d.code}）`, value: d.code }))
})
const isEdit = computed(() => !!props.project)

watch(() => props.show, async v => {
  if (!v) return
  form.name = props.project?.projectName ?? ''
  form.dramaCode = props.project?.shortPlayCode ?? null
  if (!dramas.value.length) dramas.value = await $fetch<Array<{ code: string; name: string }>>('/api/recreate/dramas').catch(() => [])
})

async function submit() {
  const name = form.name.trim()
  if (isEdit.value && !name) return message.warning('请填写项目名称')
  saving.value = true
  try {
    if (props.project) {
      await $fetch(`/api/recreate/projects/${props.project.projectId}/info`, { method: 'PUT', body: { name, dramaCode: form.dramaCode } })
      message.success('已保存')
      emit('saved')
    } else {
      const p = await $fetch<{ id: number }>('/api/recreate/projects', { method: 'POST', body: { name: name || undefined, dramaCode: form.dramaCode ?? undefined } })
      emit('created', p.id)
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
  <NModal :show="show" preset="card" :title="isEdit ? '编辑项目信息' : '新建项目'" style="width: 480px" :mask-closable="false" @update:show="emit('update:show', $event)">
    <NForm label-placement="left" label-width="80" @submit.prevent="submit">
      <NFormItem label="项目名称">
        <NInput v-model:value="form.name" maxlength="60" show-count :placeholder="isEdit ? '请输入项目名称' : '选填，不填则自动命名'" data-testid="project-name-input" />
      </NFormItem>
      <NFormItem label="关联剧目">
        <NSelect v-model:value="form.dramaCode" :options="dramaOptions" filterable clearable placeholder="搜索剧名或剧目 ID" data-testid="project-drama-select" />
      </NFormItem>
    </NForm>
    <template #footer>
      <div class="foot">
        <NButton @click="emit('update:show', false)">取消</NButton>
        <NButton type="primary" :loading="saving" data-testid="project-info-submit" @click="submit">{{ isEdit ? '保存' : '创建并进入' }}</NButton>
      </div>
    </template>
  </NModal>
</template>

<style scoped>
.foot { display: flex; justify-content: flex-end; gap: 8px; }
</style>
