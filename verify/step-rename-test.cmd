@echo off
cd /d c:\project2\agent\web
call node scripts\dev-env.mjs s1 seed > c:\project2\agent\verify\rename-seed.out 2>&1
call C:\wsl\bin\docker.cmd exec agent-redis-1 redis-cli -n 1 flushdb >> c:\project2\agent\verify\rename-seed.out 2>&1
call node c:\project2\agent\verify\clear-rate.mjs 1 >> c:\project2\agent\verify\rename-seed.out 2>&1
set BASE_URL=http://localhost:3101
set SKIP_LLM=1
call npx.cmd tsx scripts\smoke-test.ts > c:\project2\agent\verify\rename-smoke.out 2>&1
call npx.cmd tsx --env-file=.env.s1 scripts\verify-db.ts > c:\project2\agent\verify\rename-verifydb.out 2>&1
cd /d c:\project2\agent\verify
call node swap-llm.mjs fake >> rename-seed.out 2>&1
call node clear-rate.mjs 1 >> rename-seed.out 2>&1
call node ui-test.mjs > rename-ui-test.out 2>&1
call node clear-rate.mjs 1 >> rename-seed.out 2>&1
call node workbench-ui-test.mjs > rename-wb.out 2>&1
set LLAMA_HOST=172.29.48.1
call node swap-llm.mjs >> rename-seed.out 2>&1
echo STEP_DONE >> rename-seed.out
