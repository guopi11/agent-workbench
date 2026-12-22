@echo off
cd /d c:\project2\agent\verify
call C:\wsl\bin\docker.cmd ps --format "{{.Names}} {{.Status}} {{.Image}}" > ds-ps.out 2>&1
call C:\wsl\bin\docker.cmd image inspect agent-web --format "image-created {{.Created}}" > ds-img.out 2>&1
call C:\wsl\bin\docker.cmd exec agent-web-1 grep -rl -e zzj /app/.output/public/_nuxt > ds-zzj.out 2>&1
call C:\wsl\bin\docker.cmd exec agent-web-1 grep -rl -e yzf /app/.output/public/_nuxt > ds-yzf.out 2>&1
call C:\wsl\bin\docker.cmd exec agent-web-1 grep -rl -e canvas-empty /app/.output/public/_nuxt > ds-empty.out 2>&1
call C:\wsl\bin\docker.cmd exec agent-web-1 grep -rl -e res-box /app/.output/public/_nuxt > ds-resbox.out 2>&1
echo STATE_DONE > ds-done.out
