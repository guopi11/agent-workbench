/** 当前登录用户；未登录返回 null（200），避免每次打开登录页都在浏览器控制台留下 401 报错 */
export default defineEventHandler(async event => {
  const user = await getSessionUser(event)
  if (!user) return null
  const row = await prisma.user.findUnique({ where: { id: user.id }, select: { points: true, group: { select: { name: true } } } })
  // authDisabled：前端据此隐藏用户信息和退出按钮，并且不再跳转登录页
  return { ...user, points: row?.points ?? 0, groupName: row?.group?.name ?? null, authDisabled: event.context.autoLogin === true }
})
