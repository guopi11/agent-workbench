import type { PrismaClient } from '../generated/prisma/client'

/**
 * Prisma 客户端（pg 驱动适配器）。
 *
 * 用动态 import 延迟加载：Prisma 7 生成的客户端在模块顶层用 import.meta.url 计算 __dirname，
 * 而 Nitro 打包后静态 import 的模块会先于入口文件给 import.meta 赋值执行，拿到的是占位地址
 * file:///_entry.js，在 Windows 上 fileURLToPath 会直接抛错导致服务起不来（Linux 下不报错）。
 * 动态 import 会被拆成独立 chunk，在服务启动后才执行，就没有这个问题。
 */
const globalForPrisma = globalThis as unknown as { __prisma?: PrismaClient; __prismaInit?: Promise<PrismaClient> }

export function initPrisma(): Promise<PrismaClient> {
  globalForPrisma.__prismaInit ??= (async () => {
    const [{ PrismaClient }, { PrismaPg }] = await Promise.all([import('../generated/prisma/client'), import('@prisma/adapter-pg')])
    const client = new PrismaClient({ adapter: new PrismaPg({ connectionString: useRuntimeConfig().databaseUrl }) })
    globalForPrisma.__prisma = client
    return client
  })()
  return globalForPrisma.__prismaInit
}

/** 同步访问入口：服务启动时（server/plugins/00.prisma.ts）与每个请求前（server/middleware/00.prisma.ts）都已确保初始化 */
export const prisma = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    const client = globalForPrisma.__prisma
    if (!client) throw new Error('Prisma 客户端尚未初始化')
    const value = Reflect.get(client, prop, client)
    return typeof value === 'function' ? value.bind(client) : value
  }
})
