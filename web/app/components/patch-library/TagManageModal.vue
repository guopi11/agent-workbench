<script setup lang="ts">
/** 标签管理：查看全部标签、新增（≤ 7 字，已存在则复用）、删除（本人创建的或管理员）。 */
import { NButton, NInput, NModal, NPopconfirm, NSpace, NTag, useMessage } from 'naive-ui'
import { PATCH_LIBRARY_LIMITS, type PatchTagItem } from '#shared/aivideo'
import { usePatchLibrary } from '~/composables/aivideo/usePatchLibrary'

const props = defineProps<{ show: boolean; tags: PatchTagItem[]; canEdit: boolean }>()
const emit = defineEmits<{ 'update:show': [boolean]; changed: [] }>()
const message = useMessage()
const lib = usePatchLibrary()
const name = ref('')
const busy = ref(false)

async function add() {
  const n = name.value.trim()
  if (!n) return
  busy.value = true
  try {
    await lib.addTag(n)
    name.value = ''
    emit('changed')
  } catch (e) { message.error(errorText(e)) } finally { busy.value = false }
}
async function remove(t: PatchTagItem) {
  try {
    await lib.removeTag(t.id)
    message.success(`已删除标签「${t.tagName}」`)
    emit('changed')
  } catch (e) { message.error(errorText(e)) }
}
</script>

<template>
  <NModal :show="show" preset="card" title="标签管理" style="width: 520px" @update:show="v => emit('update:show', v)">
    <NSpace v-if="canEdit" style="margin-bottom: 12px">
      <NInput v-model:value="name" :maxlength="PATCH_LIBRARY_LIMITS.tagNameMax" placeholder="新标签（≤ 7 字）" style="width: 260px" @keyup.enter="add" />
      <NButton type="primary" :loading="busy" :disabled="!name.trim()" @click="add">添加</NButton>
    </NSpace>
    <div class="tags">
      <NPopconfirm v-for="t in props.tags" :key="t.id" :disabled="!canEdit" @positive-click="remove(t)">
        <template #trigger><NTag :closable="canEdit" round @close.stop.prevent>{{ t.tagName }}</NTag></template>
        删除标签「{{ t.tagName }}」？已使用它的前贴会失去这个标签。
      </NPopconfirm>
      <span v-if="!props.tags.length" class="muted">还没有标签</span>
    </div>
  </NModal>
</template>

<style scoped>
.tags { display: flex; flex-wrap: wrap; gap: 8px; }
.muted { color: #86909c; }
</style>
