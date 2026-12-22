// Nuxt 4 全栈配置：前端（Vue 3 + Naive UI，SPA）+ 后端（Nitro server routes）
export default defineNuxtConfig({
  compatibilityDate: '2026-11-01',
  devtools: { enabled: false },
  // 后台管理类应用，不需要 SSR；SPA 也避免 Naive UI 的 SSR 样式注入问题
  ssr: false,
  app: {
    head: {
      title: 'AI Agent 工作台',
      meta: [{ name: 'viewport', content: 'width=device-width, initial-scale=1' }]
    }
  },
  css: ['~/assets/main.css'],
  build: {
    transpile: ['naive-ui', 'vueuc', '@css-render/vue3-ssr']
  },
  vite: {
    optimizeDeps: {
      include: ['naive-ui', 'vueuc', 'date-fns-tz/formatInTimeZone', '@vue-flow/core', 'markdown-it']
    }
  },
  runtimeConfig: {
    // 以下均可被环境变量 NUXT_* 覆盖，例如 NUXT_OLLAMA_MODEL=qwen4:35b-a3b
    databaseUrl: process.env.DATABASE_URL || 'postgresql://agent:agent@localhost:5432/agent',
    redisUrl: process.env.REDIS_URL || 'redis://localhost:6379/0',
    ollamaBaseUrl: process.env.OLLAMA_BASE_URL || 'http://localhost:11434',
    ollamaModel: process.env.OLLAMA_MODEL || 'qwen3.5:9b',
    /** 轻量用途（意图、追问、标题）可单独配一个更小的模型；不配则与主模型相同 */
    ollamaFastModel: process.env.OLLAMA_FAST_MODEL || '',
    /** 本地模型是否开启思考模式（Qwen 支持），开启后更准但更慢 */
    ollamaThink: process.env.OLLAMA_THINK === 'true',
    ollamaNumCtx: Number(process.env.OLLAMA_NUM_CTX || 16384),
    agentEnabled: process.env.AGENT_ENABLED !== 'false',
    /** 免登录：没有会话时按 authDefaultUser 的身份处理请求。代码默认关闭；docker-compose 默认打开（NUXT_AUTH_DISABLED） */
    authDisabled: process.env.AUTH_DISABLED === 'true',
    authDefaultUser: process.env.AUTH_DEFAULT_USER || 'admin',
    /** 生成服务：mock = 本地占位图/占位视频（无外部依赖） */
    generateProvider: process.env.GENERATE_PROVIDER || 'mock',
    // 媒体与 FFmpeg（server/utils/media.ts、ffmpeg.ts 优先读运行时的 process.env，再回退到这里）
    // 生产环境用 NUXT_MEDIA_DIR / NUXT_MEDIA_UPLOAD_MAX_MB / NUXT_FFMPEG_PATH / NUXT_FFPROBE_PATH / NUXT_MEDIA_FONT_FILE 覆盖
    mediaDir: process.env.MEDIA_DIR || '.data/media',
    mediaUploadMaxMb: Number(process.env.MEDIA_UPLOAD_MAX_MB || 500),
    ffmpegPath: process.env.FFMPEG_PATH || '',
    ffprobePath: process.env.FFPROBE_PATH || '',
    mediaFontFile: process.env.MEDIA_FONT_FILE || '',
    public: {
      appName: 'AI Agent 工作台'
    }
  },
  nitro: {
    experimental: { tasks: false },
    // Prisma 生成的客户端与 pg 驱动不打包进产物，运行时从 node_modules 加载
    externals: {
      external: ['pg', '@prisma/client', '@prisma/adapter-pg']
    }
  },
  typescript: {
    strict: true
  }
})
