# Where is LLAMA_OLLAMA_READY / llama-ollama used? Result: grep-ready.log (ASCII only)
$o = Select-String -Path 'C:\project2\agent\verify\*.mjs', 'C:\project2\agent\README.md' -Pattern 'LLAMA_OLLAMA_READY|llama-ollama|LOCAL_LLAMA' -Encoding UTF8 |
  ForEach-Object { "$($_.Filename):$($_.LineNumber): $($_.Line.Trim())" }
$o | Set-Content (Join-Path $PSScriptRoot 'grep-ready.log') -Encoding UTF8
