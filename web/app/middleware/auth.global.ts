export default defineNuxtRouteMiddleware(async to => {
  const { user, loaded, fetchMe } = useAuth()
  if (!loaded.value) await fetchMe()
  if (to.path === '/login') return user.value ? navigateTo('/') : undefined
  if (!user.value) return navigateTo('/login')
})
