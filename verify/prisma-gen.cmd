@echo off
cd /d c:\project2\agent\web
call npx.cmd prisma generate > c:\project2\agent\verify\prisma-gen.out 2>&1
echo exit=%errorlevel% >> c:\project2\agent\verify\prisma-gen.out
call node scripts\dev-env.mjs s1 migrate >> c:\project2\agent\verify\prisma-gen.out 2>&1
echo exit-migrate=%errorlevel% >> c:\project2\agent\verify\prisma-gen.out
