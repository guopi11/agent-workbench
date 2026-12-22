@echo off
cd /d c:\project2\agent\verify
call node clear-rate.mjs 1 > c:\project2\agent\verify\real-eval-rename.out 2>&1
cd /d c:\project2\agent\web
set BASE_URL=http://localhost:3101
call npx.cmd tsx scripts\real-eval.ts >> c:\project2\agent\verify\real-eval-rename.out 2>&1
echo EVAL_DONE >> c:\project2\agent\verify\real-eval-rename.out
