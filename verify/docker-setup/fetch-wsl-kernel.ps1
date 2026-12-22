# Download the WSL2 kernel update package (Microsoft Azure storage, ~17MB) and verify the Microsoft signature.
# Result: fetch-wsl-kernel.log. (ASCII only: Windows PowerShell 5.1 reads BOM-less files as ANSI.)
$ErrorActionPreference = 'Stop'
$msi = Join-Path $PSScriptRoot 'wsl_update_x64.msi'
$log = Join-Path $PSScriptRoot 'fetch-wsl-kernel.log'
try {
  Invoke-WebRequest -UseBasicParsing -Uri 'https://wslstorestorage.blob.core.windows.net/wslblob/wsl_update_x64.msi' -OutFile $msi
  $sig = Get-AuthenticodeSignature $msi
  $hash = (Get-FileHash $msi -Algorithm SHA256).Hash
  "size=$((Get-Item $msi).Length) sha256=$hash signature=$($sig.Status) signer=$($sig.SignerCertificate.Subject)" | Set-Content $log
  if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'Microsoft') {
    Remove-Item $msi
    Add-Content $log 'SIGNATURE_BAD deleted'
    exit 1
  }
  Add-Content $log 'OK'
} catch {
  "ERROR $($_.Exception.Message)" | Set-Content $log
  exit 1
}
