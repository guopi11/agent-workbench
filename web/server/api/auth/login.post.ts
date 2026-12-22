import { z } from 'zod'

const schema = z.object({ username: z.string().min(1).max(64), password: z.string().min(1).max(128) })

export default defineEventHandler(async event => {
  await rateLimit(event, 'login', 10, 60)
  const { username, password } = await readValidatedBody(event, b => schema.parse(b))
  const user = await prisma.user.findUnique({ where: { username } })
  // 用户不存在与密码错误返回同一提示，避免枚举账号
  if (!user || user.status !== 'active' || !verifyPassword(password, user.passwordHash)) {
    throw createError({ statusCode: 401, statusMessage: '用户名或密码错误' })
  }
  const session = {
    id: user.id,
    username: user.username,
    nickname: user.nickname,
    role: user.role,
    permissions: user.permissions,
    groupId: user.groupId,
    optimizerCode: user.optimizerCode
  }
  await createSession(event, session)
  return session
})
