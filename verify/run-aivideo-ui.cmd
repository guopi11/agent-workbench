@echo off
cd /d c:\project2\agent
node verify\clear-rate.mjs 1
set BASE_URL=http://localhost:3101
set SKIP_LLM=1
node verify\aivideo-ui-test.mjs > verify\aivideo-ui-run-final.out 2>&1
