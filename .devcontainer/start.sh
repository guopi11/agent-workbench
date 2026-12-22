#!/usr/bin/env bash
# 启动（或重启）整套服务。postCreateCommand 与 postStartCommand 都会调用，重复执行是安全的。
set -euo pipefail
cd "$(dirname "$0")/.."

# Codespaces 没有 GPU，默认用 4B 模型。
# 先导出变量：docker-compose.cpu.yml 只覆盖了 web 的 OLLAMA_MODEL，没有覆盖 web 实际读取的
# NUXT_OLLAMA_MODEL，不导出的话 web 会去找 qwen3.5:9b，而拉取的是 4b。
export OLLAMA_MODEL="${OLLAMA_MODEL:-qwen3.5:4b}"

docker compose -f docker-compose.yml -f docker-compose.cpu.yml up -d --build

echo "等待 web 服务启动…"
for i in $(seq 1 60); do
  if curl -fs http://localhost:3000/api/health > /dev/null; then
    echo "web 已就绪：端口 3000"
    echo "模型 ${OLLAMA_MODEL} 在后台下载，下载完成前聊天功能不可用。进度：docker compose logs -f ollama-pull"
    exit 0
  fi
  sleep 5
done

echo "web 服务 5 分钟内未就绪，请运行 docker compose logs web 排查" >&2
exit 1
