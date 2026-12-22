#!/usr/bin/env bash
# 启动（或重启）整套服务。postCreateCommand 与 postStartCommand 都会调用，重复执行是安全的。
set -euo pipefail
cd "$(dirname "$0")/.."

# Codespaces 没有 GPU，默认用 4B 模型。
# 先导出变量：docker-compose.cpu.yml 只覆盖了 web 的 OLLAMA_MODEL，没有覆盖 web 实际读取的
# NUXT_OLLAMA_MODEL，不导出的话 web 会去找 qwen3.5:9b，而拉取的是 4b。
export OLLAMA_MODEL="${OLLAMA_MODEL:-qwen3.5:4b}"

# 只有首次创建（传入 --build）时才构建镜像。每次启动都重新构建既慢，又会占用几 GB 磁盘：
# Codespace 只有 32GB，构建缓存被清理后重建很容易把磁盘写满。
BUILD_FLAG=""
if [ "${1:-}" = "--build" ]; then BUILD_FLAG="--build"; fi

docker compose -f docker-compose.yml -f docker-compose.cpu.yml up -d $BUILD_FLAG

# 构建完成后回收构建缓存和被新镜像取代的旧镜像（共约 4~8GB），否则 32GB 的磁盘会被写满，
# 症状是 Redis 报 MISCONF（AOF 写入失败），登录接口返回 500。
if [ -n "$BUILD_FLAG" ]; then
  docker builder prune -af > /dev/null 2>&1 || true
  docker image prune -f > /dev/null 2>&1 || true
fi

echo "等待 web 服务启动…"
for i in $(seq 1 60); do
  if curl -fs http://localhost:3000/api/health > /dev/null; then
    echo "web 已就绪：端口 3000"
    echo "模型 ${OLLAMA_MODEL} 在后台下载，下载完成前聊天功能不可用。进度：docker compose logs -f ollama-pull"
    # 尽力而为：把端口 3000 设为 Public。Codespaces 内置 gh，但默认令牌的权限可能不够，失败不影响服务。
    if command -v gh > /dev/null 2>&1 && [ -n "${CODESPACE_NAME:-}" ]; then
      gh codespace ports visibility 3000:public -c "$CODESPACE_NAME" > /dev/null 2>&1 \
        || echo "未能自动把端口 3000 设为 Public，需要的话请在「端口」面板里手动设置。"
    fi
    exit 0
  fi
  sleep 5
done

echo "web 服务 5 分钟内未就绪，请运行 docker compose logs web 排查" >&2
exit 1
