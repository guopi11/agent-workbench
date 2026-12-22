@echo off
cd /d c:\project2\agent\web
call node scripts\dev-env.mjs s1 seed > c:\project2\agent\verify\seed3.out 2>&1
call C:\wsl\bin\docker.cmd exec agent-redis-1 redis-cli -n 1 flushdb >> c:\project2\agent\verify\seed3.out 2>&1
cd /d c:\project2\agent\verify
call node swap-llm.mjs fake >> seed3.out 2>&1
call node clear-rate.mjs 1 >> seed3.out 2>&1
cd /d c:\project2\agent\web
set BASE_URL=http://localhost:3101
call npx.cmd tsx scripts\e2e-extra.ts > c:\project2\agent\verify\e2e-extra.out 2>&1
cd /d c:\project2\agent\verify
set LLAMA_HOST=172.29.48.1
call node swap-llm.mjs >> seed3.out 2>&1
echo STEP_DONE >> seed3.out
