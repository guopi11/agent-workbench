@echo off
cd /d c:\project2\agent
call C:\wsl\bin\docker.cmd exec agent-redis-1 redis-cli -n 0 flushdb > verify\redis-flush.out 2>&1
cd /d c:\project2\agent\web
set BASE_URL=http://localhost:3000
set DATABASE_URL=postgresql://agent:agent@127.0.0.1:5432/agent
call npx.cmd tsx scripts/real-eval.ts > c:\project2\agent\verify\docker-real-eval2.log 2>&1
echo EVAL_DONE >> c:\project2\agent\verify\docker-real-eval2.log
