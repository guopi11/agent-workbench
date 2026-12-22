@echo off
cd /d c:\project2\agent\web
set BASE_URL=http://localhost:3000
set DATABASE_URL=postgresql://agent:agent@127.0.0.1:5432/agent
call npx.cmd tsx scripts/real-eval.ts > c:\project2\agent\verify\docker-real-eval.log 2>&1
echo EVAL_DONE >> c:\project2\agent\verify\docker-real-eval.log
