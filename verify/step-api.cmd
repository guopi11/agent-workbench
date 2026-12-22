@echo off
cd /d c:\project2\agent\verify
call node clear-rate.mjs 1 > c:\project2\agent\verify\api-regress.out 2>&1
cd /d c:\project2\agent\web
set BASE_URL=http://localhost:3101
call npx.cmd tsx scripts\lightedit-api-test.ts > c:\project2\agent\verify\le-api.out 2>&1
set SKIP_LLM=1
call npx.cmd tsx scripts\aivideo-api-test.ts > c:\project2\agent\verify\av-api.out 2>&1
echo STEP_DONE >> c:\project2\agent\verify\api-regress.out
