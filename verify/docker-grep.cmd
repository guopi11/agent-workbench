@echo off
call C:\wsl\bin\docker.cmd exec agent-web-1 grep -rl -e project-card /app/.output/public/_nuxt > c:\project2\agent\verify\docker-grep3.out 2>&1
echo --- >> c:\project2\agent\verify\docker-grep3.out
call C:\wsl\bin\docker.cmd exec agent-web-1 grep -rl -e canvas-empty /app/.output/public/_nuxt >> c:\project2\agent\verify\docker-grep3.out 2>&1
echo --- >> c:\project2\agent\verify\docker-grep3.out
call C:\wsl\bin\docker.cmd image inspect agent-web --format "{{.Created}}" >> c:\project2\agent\verify\docker-grep3.out 2>&1
echo STEP_DONE3 >> c:\project2\agent\verify\docker-grep3.out
