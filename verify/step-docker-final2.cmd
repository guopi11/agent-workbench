@echo off
rem 重名（zzj / 春风组）和节点层级修正之后重建 Docker 镜像，换容器，检查镜像里确实有新代码，再重跑 3000 上的回归。
cd /d c:\project2\agent
powershell -NoProfile -ExecutionPolicy Bypass -File verify\docker-setup\up-windows-gpu.ps1
call C:\wsl\bin\docker.cmd exec agent-web-1 grep -rl -e zzj /app/.output/public/_nuxt > verify\docker-img-check.out 2>&1
echo --- >> verify\docker-img-check.out
call C:\wsl\bin\docker.cmd exec agent-web-1 grep -rl -e yzf /app/.output/public/_nuxt >> verify\docker-img-check.out 2>&1
echo --- >> verify\docker-img-check.out
call C:\wsl\bin\docker.cmd exec agent-web-1 grep -rl -e canvas-empty /app/.output/public/_nuxt >> verify\docker-img-check.out 2>&1
echo IMG_CHECK_DONE >> verify\docker-img-check.out
call verify\step-docker.cmd
echo FINAL2_DONE >> verify\docker-img-check.out
