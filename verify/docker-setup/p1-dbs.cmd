@echo off
rem Phase 1: list containers, create agent_s1 / agent_s2 / agent_s3 (skip if exists)
cd /d C:\project2\agent
set LOG=C:\project2\agent\verify\docker-setup\p1-dbs.log
echo ==== docker ps > %LOG%
call C:\wsl\bin\docker.cmd ps --format "{{.Names}} {{.Status}} {{.Ports}}" >> %LOG% 2>&1
for %%D in (agent_s1 agent_s2 agent_s3) do call :mkdb %%D
echo ==== databases >> %LOG%
call C:\wsl\bin\docker.cmd compose exec -T postgres psql -U agent -d agent -tAc "SELECT datname FROM pg_database ORDER BY 1" >> %LOG% 2>&1
echo ==== migrations agent >> %LOG%
call C:\wsl\bin\docker.cmd compose exec -T postgres psql -U agent -d agent -tAc "SELECT migration_name FROM _prisma_migrations ORDER BY 1" >> %LOG% 2>&1
call C:\wsl\bin\docker.cmd compose exec -T postgres psql -U agent -d agent -tAc "SHOW timezone" >> %LOG% 2>&1
echo DONE >> %LOG%
goto :eof

:mkdb
echo ==== create %1 >> %LOG%
call C:\wsl\bin\docker.cmd compose exec -T postgres psql -U agent -d agent -tAc "SELECT 1 FROM pg_database WHERE datname='%1'" > "%TEMP%\p1-exists.txt" 2>>%LOG%
findstr /c:"1" "%TEMP%\p1-exists.txt" > nul
if %errorlevel%==0 (
  echo %1 exists >> %LOG%
) else (
  call C:\wsl\bin\docker.cmd compose exec -T postgres psql -U agent -d agent -c "CREATE DATABASE %1" >> %LOG% 2>&1
)
goto :eof
