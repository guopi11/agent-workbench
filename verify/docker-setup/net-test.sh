#!/bin/bash
# 构建/容器进度
echo "== 时间 $(date +%T)"
echo "== docker images"
docker images --format '{{.Repository}}:{{.Tag}} {{.ID}} 创建于 {{.CreatedSince}} {{.Size}}'
echo "== 容器"
docker ps -a --format '{{.Names}} | {{.Status}}'
echo "== compose/buildx 进程"
pgrep -af 'docker-compose compose|docker-buildx' | cut -c1-110
echo "== web 容器启动时间和环境（只看 NUXT_ 与 OLLAMA 的非敏感项）"
docker inspect agent-web-1 --format '{{.State.StartedAt}}' 2>&1
docker exec agent-web-1 sh -c 'env | grep -E "^NUXT_(OLLAMA_BASE_URL|DATABASE_URL)" | sed "s#//[^@]*@#//***@#"' 2>&1
