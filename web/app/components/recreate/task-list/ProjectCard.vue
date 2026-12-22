<script setup lang="ts">
import { NDropdown } from 'naive-ui'
import type { RecreateProjectRow } from '#shared/recreate-list'

/** 任务列表里的一张项目卡：9:16 封面 + 三行信息，右上「…」菜单 */
const props = defineProps<{ row: RecreateProjectRow }>()
const emit = defineEmits<{ open: []; edit: []; copy: []; remove: [] }>()

const options = computed(() => props.row.isOwner
  ? [{ label: '编辑项目信息', key: 'edit' }, { label: '复制项目', key: 'copy' }, { label: '删除项目', key: 'remove', props: { style: 'color: #f53f3f' } }]
  : [{ label: '复制项目', key: 'copy' }])
function onSelect(key: 'edit' | 'copy' | 'remove') {
  if (key === 'edit') emit('edit')
  else if (key === 'copy') emit('copy')
  else emit('remove')
}
</script>

<template>
  <div class="card" data-testid="project-card" :data-project-id="row.projectId" @click="emit('open')">
    <div class="cover">
      <img v-if="row.coverUrl" :src="row.coverUrl" loading="lazy" alt="">
      <div v-else class="no-cover">暂无封面</div>
      <span v-if="row.isCopy" class="badge">复制</span>
      <div class="hover-info">
        <template v-if="row.isCopy">
          <div>来源项目 ID：{{ row.sourceProjectId }}</div>
          <div v-if="row.sourceDesignerName">来源设计师：{{ row.sourceDesignerName }}</div>
        </template>
        <div>项目 ID：{{ row.projectId }}</div>
      </div>
    </div>
    <div class="info">
      <div class="line">
        <span class="name" :title="row.projectName">{{ row.projectName }}</span>
        <NDropdown trigger="click" :options="options" placement="bottom-end" @select="onSelect">
          <button type="button" class="more" aria-label="更多操作" data-testid="project-menu" @click.stop>…</button>
        </NDropdown>
      </div>
      <div class="line sub">
        <span class="ellipsis" :title="row.shortPlayName ?? ''">{{ row.shortPlayCode ? `剧ID ${row.shortPlayCode}` : '未关联剧目' }}</span>
        <span class="points" title="已消耗积分">💎 {{ row.pointsConsumed }}</span>
      </div>
      <div class="line sub">
        <span class="ellipsis">{{ row.createByName }}</span>
        <span>{{ formatMinute(row.contentUpdateTime) }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.card { background: #fff; border: 1px solid #e5e6eb; border-radius: 10px; overflow: hidden; cursor: pointer; transition: box-shadow .15s, border-color .15s; display: flex; flex-direction: column; }
.card:hover { border-color: #b4c9ff; box-shadow: 0 4px 14px rgba(51, 112, 255, .14); }
.cover { position: relative; aspect-ratio: 9 / 16; background: #f2f3f5; overflow: hidden; }
.cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
.no-cover { height: 100%; display: flex; align-items: center; justify-content: center; color: #a9aeb8; font-size: 12px; }
.badge { position: absolute; left: 8px; top: 8px; background: rgba(0, 0, 0, .6); color: #fff; border-radius: 4px; padding: 1px 6px; font-size: 11px; }
.hover-info { position: absolute; left: 0; right: 0; bottom: 0; padding: 22px 8px 8px; background: linear-gradient(transparent, rgba(0, 0, 0, .72)); color: #fff; font-size: 11px; line-height: 1.6; opacity: 0; transition: opacity .15s; pointer-events: none; }
.card:hover .hover-info { opacity: 1; }
.info { padding: 8px 10px 10px; display: flex; flex-direction: column; gap: 4px; }
.line { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; }
.name { font-weight: 600; font-size: 13px; color: #1f2329; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sub { font-size: 12px; color: #86909c; }
.sub > span:last-child { flex: none; white-space: nowrap; }
.sub:last-child { font-size: 11px; }
.ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.points { flex: none; color: #4e5969; }
.more { flex: none; border: 0; background: transparent; cursor: pointer; font-size: 16px; line-height: 1; color: #86909c; border-radius: 4px; padding: 0 4px 4px; }
.more:hover { background: #f2f3f5; color: #1f2329; }
</style>
