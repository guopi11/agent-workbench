@echo off
rem 把已有数据库里的账号 / 昵称 / 优化师缩写 / 分组名改成新名字（和 seed-data.ts 一致）。
rem 中文用 PostgreSQL 的 U&'\XXXX' 转义，避免批处理代码页问题：
rem   张之江 = 5F20 4E4B 6C5F；福州春风组 = 798F 5DDE 6625 98CE 7EC4；福州九组 = 798F 5DDE 4E5D 7EC4
set OUT=c:\project2\agent\verify\rename-db.out
echo start > %OUT%
for %%D in (agent_s1 agent) do (
  echo == %%D >> %OUT%
  call C:\wsl\bin\docker.cmd exec agent-postgres-1 psql -U agent -d %%D -c "UPDATE \"User\" SET username='zzj', nickname=U&'\5F20\4E4B\6C5F', \"optimizerCode\"='zzj' WHERE username='yzf'; UPDATE \"OptimizerGroup\" SET name=U&'\798F\5DDE\6625\98CE\7EC4' WHERE name=U&'\798F\5DDE\4E5D\7EC4';" >> %OUT% 2>&1
  call C:\wsl\bin\docker.cmd exec agent-postgres-1 psql -U agent -d %%D -c "SELECT u.id, u.username, u.nickname, u.\"optimizerCode\", g.name AS grp FROM \"User\" u LEFT JOIN \"OptimizerGroup\" g ON g.id=u.\"groupId\" ORDER BY u.id;" >> %OUT% 2>&1
)
echo DONE >> %OUT%
