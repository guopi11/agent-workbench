$out = 'C:\project2\agent\verify\procs.txt'
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Select-Object ProcessId, ParentProcessId, CreationDate, CommandLine |
  Format-List | Out-String -Width 400 | Out-File -Encoding utf8 $out
