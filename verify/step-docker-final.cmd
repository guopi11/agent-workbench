@echo off
rem Docker 的构建上下文走 WSL 挂载，前面两次构建没有拿到最后一处源码改动（画布空状态提示）。
rem 这里用 --no-cache 强制重建 web 镜像，再用 up 脚本换容器，最后在 3000 上重跑回归。
cd /d c:\project2\agent
call C:\wsl\bin\docker.cmd compose --env-file .env.windows-gpu -f docker-compose.yml -f docker-compose.windows-gpu.yml build --no-cache web > verify\docker-nocache.out 2>&1
echo BUILD_EXIT=%errorlevel% >> verify\docker-nocache.out
powershell -NoProfile -ExecutionPolicy Bypass -File verify\docker-setup\up-windows-gpu.ps1
call verify\step-docker.cmd
echo FINAL_DONE >> verify\docker-nocache.out
