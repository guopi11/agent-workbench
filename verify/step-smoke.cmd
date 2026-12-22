@echo off
cd /d c:\project2\agent\web
call node scripts\dev-env.mjs s1 seed > c:\project2\agent\verify\seed.out 2>&1
call C:\wsl\bin\docker.cmd exec agent-redis-1 redis-cli -n 1 flushdb >> c:\project2\agent\verify\seed.out 2>&1
call node c:\project2\agent\verify\clear-rate.mjs 1 >> c:\project2\agent\verify\seed.out 2>&1
set BASE_URL=http://localhost:3101
set SKIP_LLM=1
call npx.cmd tsx scripts\smoke-test.ts > c:\project2\agent\verify\smoke.out 2>&1
echo STEP_DONE >> c:\project2\agent\verify\smoke.out
