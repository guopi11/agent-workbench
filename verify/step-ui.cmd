@echo off
cd /d c:\project2\agent\web
call node scripts\dev-env.mjs s1 seed > c:\project2\agent\verify\seed2.out 2>&1
call C:\wsl\bin\docker.cmd exec agent-redis-1 redis-cli -n 1 flushdb >> c:\project2\agent\verify\seed2.out 2>&1
cd /d c:\project2\agent\verify
call node swap-llm.mjs fake >> seed2.out 2>&1
call node clear-rate.mjs 1 >> seed2.out 2>&1
set BASE_URL=http://localhost:3101
call node ui-test.mjs > ui-test.out 2>&1
set LLAMA_HOST=172.29.48.1
call node swap-llm.mjs >> seed2.out 2>&1
echo STEP_DONE >> seed2.out
