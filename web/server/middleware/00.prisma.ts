/** 每个请求前确保 Prisma 已加载完成（启动后的第一个请求可能早于插件里的异步初始化） */
export default defineEventHandler(async () => {
  await initPrisma()
})
