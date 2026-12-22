export interface CurrentUser {
  id: number
  username: string
  nickname: string
  role: string
  permissions: string[]
  groupId: number | null
  groupName?: string | null
  optimizerCode: string | null
  points?: number
  /** 免登录模式：身份来自服务端的默认用户，没有登录会话 */
  authDisabled?: boolean
}

export function useAuth() {
  const user = useState<CurrentUser | null>('current-user', () => null)
  const loaded = useState('current-user-loaded', () => false)

  async function fetchMe() {
    try {
      user.value = await $fetch<CurrentUser | null>('/api/auth/me')
    } catch {
      user.value = null
    }
    loaded.value = true
    return user.value
  }

  async function login(username: string, password: string) {
    await $fetch('/api/auth/login', { method: 'POST', body: { username, password } })
    return fetchMe()
  }

  async function logout() {
    await $fetch('/api/auth/logout', { method: 'POST' })
    user.value = null
    await navigateTo('/login')
  }

  const can = (perm: string) => !!user.value && (user.value.role === 'admin' || user.value.permissions.includes('*') || user.value.permissions.includes(perm))

  return { user, loaded, fetchMe, login, logout, can }
}

/** 把接口错误转成可读文案 */
export function errorText(e: unknown): string {
  const err = e as { data?: { statusMessage?: string; message?: string }; statusMessage?: string; message?: string }
  return err?.data?.statusMessage || err?.data?.message || err?.statusMessage || err?.message || '请求失败'
}
