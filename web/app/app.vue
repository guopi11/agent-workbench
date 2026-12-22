<script setup lang="ts">
import { NConfigProvider, NDialogProvider, NMessageProvider, NNotificationProvider, zhCN, dateZhCN } from 'naive-ui'

const theme = { common: { primaryColor: '#3370ff', primaryColorHover: '#4e83fd', primaryColorPressed: '#245bdb', borderRadius: '6px' } }
</script>

<template>
  <!-- abstract：不额外渲染一层没有高度的 div，否则页面的 height: 100% 会失效 -->
  <NConfigProvider abstract :locale="zhCN" :date-locale="dateZhCN" :theme-overrides="theme">
    <NMessageProvider>
      <NDialogProvider>
        <NNotificationProvider>
          <NuxtLayout>
            <NuxtPage />
          </NuxtLayout>
        </NNotificationProvider>
      </NDialogProvider>
    </NMessageProvider>
  </NConfigProvider>
</template>
