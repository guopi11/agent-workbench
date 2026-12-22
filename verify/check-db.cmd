@echo off
call C:\wsl\bin\docker.cmd exec agent-postgres-1 psql -U agent -d agent_s1 -At -c "SELECT 's1', username, \"optimizerCode\", (SELECT name FROM \"OptimizerGroup\" g WHERE g.id=\"groupId\") FROM \"User\" WHERE id=2" > c:\project2\agent\verify\check-db-s1.out 2>&1
call C:\wsl\bin\docker.cmd exec agent-postgres-1 psql -U agent -d agent -At -c "SELECT 'main', username, \"optimizerCode\", (SELECT name FROM \"OptimizerGroup\" g WHERE g.id=\"groupId\") FROM \"User\" WHERE id=2" > c:\project2\agent\verify\check-db-main.out 2>&1
echo DONE > c:\project2\agent\verify\check-db.done
