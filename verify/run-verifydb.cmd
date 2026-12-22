@echo off
set OUT=c:\project2\agent\verify\verifydb-scratch.out
call C:\wsl\bin\docker.cmd exec agent-postgres-1 psql -U agent -d postgres -c "DROP DATABASE IF EXISTS agent_vdb" > %OUT% 2>&1
call C:\wsl\bin\docker.cmd exec agent-postgres-1 psql -U agent -d postgres -c "CREATE DATABASE agent_vdb" >> %OUT% 2>&1
cd /d c:\project2\agent\verify
call node run-verifydb.mjs >> %OUT% 2>&1
echo VERIFYDB_EXIT=%errorlevel% >> %OUT%
call C:\wsl\bin\docker.cmd exec agent-postgres-1 psql -U agent -d postgres -c "DROP DATABASE IF EXISTS agent_vdb" >> %OUT% 2>&1
echo STEP_DONE >> %OUT%
