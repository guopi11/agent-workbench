@echo off
rem Phase 1 final: dev-env runner sanity, typecheck rerun, port 3101 released, db status
cd /d C:\project2\agent\web
node scripts/dev-env.mjs s2 migrate > C:\project2\agent\verify\final-devenv.log 2>&1
echo DEVENV_EXIT %errorlevel% > C:\project2\agent\verify\final.log
call npx.cmd nuxt typecheck > C:\project2\agent\verify\typecheck2.log 2>&1
echo TYPECHECK_EXIT %errorlevel% >> C:\project2\agent\verify\final.log
netstat -ano | findstr ":3101 " >> C:\project2\agent\verify\final.log
node scripts/dev-db-status.mjs >> C:\project2\agent\verify\final.log 2>&1
echo DONE >> C:\project2\agent\verify\final.log
