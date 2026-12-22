@echo off
rem Phase 1: nuxt typecheck + nuxt build, exit codes recorded in verify\check.log
cd /d C:\project2\agent\web
call npx.cmd nuxt typecheck > C:\project2\agent\verify\typecheck.log 2>&1
echo TYPECHECK_EXIT %errorlevel% > C:\project2\agent\verify\check.log
call npx.cmd nuxt build > C:\project2\agent\verify\build.log 2>&1
echo BUILD_EXIT %errorlevel% >> C:\project2\agent\verify\check.log
echo DONE >> C:\project2\agent\verify\check.log
