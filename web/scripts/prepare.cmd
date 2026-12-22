@echo off
rem Generate Prisma client, initial SQL and Nuxt types. Uses npmmirror when the official Prisma CDN is unreachable.
set PRISMA_ENGINES_MIRROR=https://registry.npmmirror.com/-/binary/prisma
cd /d %~dp0..
call npx prisma generate > scripts\prepare.log 2>&1
if errorlevel 1 (echo PRISMA_FAILED>> scripts\prepare.log & exit /b 1)
call npx prisma migrate diff --from-empty --to-schema prisma\schema.prisma --script > scripts\init.sql 2>> scripts\prepare.log
if errorlevel 1 (echo DIFF_FAILED>> scripts\prepare.log & exit /b 1)
call npx nuxt prepare >> scripts\prepare.log 2>&1
if errorlevel 1 (echo NUXT_FAILED>> scripts\prepare.log & exit /b 1)
echo ALL_DONE>> scripts\prepare.log
