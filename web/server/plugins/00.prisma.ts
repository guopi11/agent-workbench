/** 服务启动时预先加载 Prisma 客户端（见 server/utils/prisma.ts 的说明） */
export default defineNitroPlugin(() => {
  initPrisma().catch(e => console.error('[prisma] init failed', e))
})
