@echo off
rem Phase 1: migrate + seed agent_s2, agent_s3 and main agent DB (sequential), log to verify\seed-*.log
cd /d C:\project2\agent\web
for %%N in (s2 s3 main) do (
  node scripts/dev-env.mjs %%N all > C:\project2\agent\verify\seed-%%N.log 2>&1
  echo FINISHED %%N >> C:\project2\agent\verify\seed-%%N.log
)
echo ALL_DONE > C:\project2\agent\verify\seed-all.done
