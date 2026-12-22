# ---------- 构建 ----------
FROM node:24-bookworm-slim AS build
# 国内网络可以传入镜像源（默认留空 = 官方源）：
#   NPM_REGISTRY=https://registry.npmmirror.com  APT_MIRROR=mirrors.tuna.tsinghua.edu.cn
ARG NPM_REGISTRY=
ARG APT_MIRROR=
WORKDIR /app
RUN if [ -n "$APT_MIRROR" ]; then sed -i "s#deb.debian.org#$APT_MIRROR#g; s#security.debian.org#$APT_MIRROR#g" /etc/apt/sources.list.d/debian.sources; fi
RUN if [ -n "$NPM_REGISTRY" ]; then npm config set registry "$NPM_REGISTRY"; fi
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json* ./
RUN npm ci --ignore-scripts
COPY . .
RUN npx prisma generate && npx nuxt build

# ---------- 运行 ----------
FROM node:24-bookworm-slim AS runtime
ARG APT_MIRROR=
WORKDIR /app
RUN if [ -n "$APT_MIRROR" ]; then sed -i "s#deb.debian.org#$APT_MIRROR#g; s#security.debian.org#$APT_MIRROR#g" /etc/apt/sources.list.d/debian.sources; fi
# ffmpeg：轻加工渲染、媒体合成、ffprobe（Debian bookworm 为 FFmpeg 5.1，xfade 转场比 7.x 少，渲染按 listXfadeTransitions() 降级）
# fonts-wqy-microhei：drawtext 用的中文字体（server/utils/ffmpeg.ts fontFile()）
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates curl ffmpeg fonts-wqy-microhei && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 MEDIA_DIR=/app/.data/media NUXT_MEDIA_DIR=/app/.data/media
# 运行时需要：构建产物、Prisma CLI 与迁移（启动时执行 migrate deploy）、种子脚本
COPY --from=build /app/.output ./.output
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json /app/prisma.config.ts ./
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/server/generated ./server/generated
COPY --from=build /app/shared ./shared
COPY --from=build /app/server/utils ./server/utils
COPY docker-entrypoint.sh ./
# 媒体目录（compose 挂命名卷 media）
RUN mkdir -p /app/.data/media && chmod +x docker-entrypoint.sh && chown -R node:node /app
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD curl -fs http://localhost:3000/api/health > /dev/null || exit 1
ENTRYPOINT ["./docker-entrypoint.sh"]
