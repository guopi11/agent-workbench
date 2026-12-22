@echo off
rem 重置主库种子（容器内）后，对 Docker 里的 Web（3000）跑真实模型评测。结果：verify\docker-real-eval.log
cd /d c:\project2\agent
C:\wsl\bin\docker.cmd compose --env-file .env.windows-gpu -f docker-compose.yml -f docker-compose.windows-gpu.yml exec -T web npx tsx prisma/seed.ts > verify\seed-main4.out 2>&1
node verify\clear-rate.mjs 0
cd /d c:\project2\agent\web
set BASE_URL=http://localhost:3000
set DATABASE_URL=postgresql://agent:agent@127.0.0.1:5432/agent
call npx.cmd tsx scripts/real-eval.ts > ..\verify\docker-real-eval.log 2>&1
echo EVAL_DONE >> ..\verify\docker-real-eval.log
