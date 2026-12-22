<script setup lang="ts">
/** 音频面板：BGM 库（全部 / 我的）、试听、收藏、上传、添加到 BGM 轨。人声分离在「参数」里对选中的视频片段做。 */
import { NButton, NEmpty, NInput, NSelect, NSpin, NTabPane, NTabs, useMessage } from 'naive-ui'
import type { BgmItem } from '#shared/lightedit'
import { leApi } from '~/composables/light-edit/api'
import { useEditor } from '~/composables/light-edit/useEditorStore'

const store = useEditor()
const message = useMessage()
const tab = ref<'global' | 'mine'>('global')
const keyword = ref('')
const duration = ref<string | null>(null)
const list = ref<BgmItem[]>([])
const total = ref(0)
const loading = ref(false)
const uploading = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)
const playingId = ref<number | null>(null)
let audio: HTMLAudioElement | null = null

async function load() {
  loading.value = true
  try {
    const req = { pageNum: 1, pageSize: 50, keyword: keyword.value.trim() || undefined, durationRange: (duration.value ?? undefined) as never }
    const r = tab.value === 'global' ? await leApi.bgmGlobalList(req) : await leApi.bgmList(req)
    list.value = r.rows
    total.value = r.total
  } catch (e) { message.error(errorText(e)) } finally { loading.value = false }
}
watch(tab, load)
onMounted(load)

function togglePlay(b: BgmItem) {
  if (playingId.value === b.id) { audio?.pause(); playingId.value = null; return }
  audio?.pause()
  audio = new Audio(b.url)
  audio.onended = () => { playingId.value = null }
  audio.play().then(() => { playingId.value = b.id }).catch(() => message.error('试听失败'))
}
onBeforeUnmount(() => audio?.pause())

function add(b: BgmItem) {
  if (store.total.value <= 0) return message.warning('先把视频素材放到时间线上')
  audio?.pause(); playingId.value = null
  store.addBgm({ id: b.id, name: b.name, url: b.url, duration: b.duration })
}
async function favorite(b: BgmItem) {
  try { await leApi.bgmFavorite(b.id, !b.favorited); b.favorited = !b.favorited } catch (e) { message.error(errorText(e)) }
}
async function onUpload(ev: Event) {
  const file = (ev.target as HTMLInputElement).files?.[0]
  ;(ev.target as HTMLInputElement).value = ''
  if (!file) return
  const name = file.name.replace(/\.[^.]+$/, '').slice(0, 100)
  uploading.value = true
  try {
    await leApi.bgmUpload(file, name)
    message.success('上传成功')
    tab.value = 'mine'
    await load()
  } catch (e) { message.error(errorText(e)) } finally { uploading.value = false }
}
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`
</script>

<template>
  <div class="panel">
    <div class="tools">
      <NInput v-model:value="keyword" size="small" clearable placeholder="搜索名称或 BGM ID" @keyup.enter="load" @clear="load" />
      <NSelect v-model:value="duration" size="small" clearable placeholder="时长" style="width: 90px" :options="['0-15', '15-30', '30-60', '60-180', '180-300', '300+'].map(v => ({ label: `${v}s`, value: v }))" @update:value="load" />
    </div>
    <NButton size="small" block :loading="uploading" @click="fileInput?.click()">上传 BGM（mp3 / wav / aac / m4a）</NButton>
    <input ref="fileInput" type="file" accept=".mp3,.wav,.aac,.m4a" hidden @change="onUpload">
    <NTabs v-model:value="tab" size="small" type="line">
      <NTabPane name="global" tab="全部" />
      <NTabPane name="mine" tab="我的" />
    </NTabs>
    <NSpin :show="loading">
      <NEmpty v-if="!list.length && !loading" description="没有 BGM" size="small" />
      <div v-for="b in list" :key="b.id" class="item">
        <button class="play" type="button" @click="togglePlay(b)">{{ playingId === b.id ? '❚❚' : '▶' }}</button>
        <div class="meta">
          <b :title="b.name">{{ b.name }}</b>
          <span>{{ fmt(b.duration) }}<template v-if="b.category"> · {{ b.category }}</template><template v-if="b.isSystem"> · 系统</template></span>
        </div>
        <button class="star" type="button" :title="b.favorited ? '取消收藏' : '收藏'" @click="favorite(b)">{{ b.favorited ? '★' : '☆' }}</button>
        <NButton size="tiny" circle type="primary" @click="add(b)">+</NButton>
      </div>
    </NSpin>
  </div>
</template>

<style scoped>
.panel { padding: 8px; display: flex; flex-direction: column; gap: 8px; }
.tools { display: flex; gap: 6px; }
.item { display: flex; align-items: center; gap: 6px; padding: 4px; border-radius: 6px; }
.item:hover { background: #f5f7fa; }
.play { width: 26px; height: 26px; border-radius: 50%; border: 1px solid #e5e6eb; background: #fff; cursor: pointer; font-size: 10px; flex: none; }
.meta { flex: 1; min-width: 0; display: flex; flex-direction: column; font-size: 12px; }
.meta b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
.meta span { color: #86909c; }
.star { border: none; background: none; cursor: pointer; font-size: 16px; color: #f5a623; }
</style>
