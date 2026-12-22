<script setup lang="ts">
import { NButton, NCard, NForm, NFormItem, NInput, NTag, useMessage } from 'naive-ui'

definePageMeta({ layout: false })
const message = useMessage()
const { login } = useAuth()
const form = reactive({ username: 'zzj', password: 'Agent@123' })
const loading = ref(false)

const demoAccounts = [
  { username: 'zzj', desc: '优化师（福州春风组）· 数据分析助手' },
  { username: 'ops', desc: '观察者 · 看全部数据' },
  { username: 'designer', desc: '二创设计师 · 创作助手' },
  { username: 'admin', desc: '管理员 · 全部功能' }
]

async function submit() {
  loading.value = true
  try {
    await login(form.username, form.password)
    await navigateTo('/')
  } catch (e) {
    message.error(errorText(e))
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div class="login">
    <NCard title="AI Agent 工作台" style="width: 400px">
      <NForm @submit.prevent="submit">
        <NFormItem label="用户名"><NInput v-model:value="form.username" /></NFormItem>
        <NFormItem label="密码"><NInput v-model:value="form.password" type="password" show-password-on="click" @keyup.enter="submit" /></NFormItem>
        <NButton type="primary" block :loading="loading" attr-type="submit" @click="submit">登录</NButton>
      </NForm>
      <div class="demo">
        <div class="muted">调试账号（密码均为 Agent@123）：</div>
        <div v-for="a in demoAccounts" :key="a.username" class="demo-row" @click="form.username = a.username">
          <NTag size="small" :bordered="false" type="info">{{ a.username }}</NTag>
          <span class="muted">{{ a.desc }}</span>
        </div>
      </div>
    </NCard>
  </div>
</template>

<style scoped>
.login { height: 100%; display: flex; align-items: center; justify-content: center; background: linear-gradient(135deg, #e8f0ff, #f5f6f8); }
.demo { margin-top: 16px; display: flex; flex-direction: column; gap: 6px; }
.demo-row { display: flex; gap: 8px; align-items: center; cursor: pointer; }
</style>
