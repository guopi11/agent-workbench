@echo off
cd /d c:\project2\agent\verify
call node clear-rate.mjs 0 > c:\project2\agent\verify\docker-regress.out 2>&1
set BASE_URL=http://localhost:3000
set LOG_NAME=workbench-ui-test-docker.log
call node workbench-ui-test.mjs >> c:\project2\agent\verify\docker-regress.out 2>&1
call node clear-rate.mjs 0 >> c:\project2\agent\verify\docker-regress.out 2>&1
cd /d c:\project2\agent\web
set SKIP_LLM=1
call npx.cmd tsx scripts\smoke-test.ts > c:\project2\agent\verify\smoke-docker.out 2>&1
echo STEP_DONE >> c:\project2\agent\verify\docker-regress.out
