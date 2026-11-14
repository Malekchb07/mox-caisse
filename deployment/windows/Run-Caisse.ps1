param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('backend', 'web')]
  [string]$Service
)

$ErrorActionPreference = 'Stop'
$installRoot = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$logRoot = Join-Path $env:ProgramData 'CaissePOS/logs'
$logPath = Join-Path $logRoot "$Service.log"

New-Item -ItemType Directory -Force -Path $logRoot | Out-Null
if ((Test-Path $logPath) -and (Get-Item $logPath).Length -gt 5MB) {
  Move-Item -Force $logPath "$logPath.old"
}
Set-Location $installRoot

if ($Service -eq 'backend') {
  & npm.cmd --workspace apps/backend run start:prod *>> $logPath
} else {
  & npm.cmd --workspace apps/web run preview -- --host 0.0.0.0 --port 4173 *>> $logPath
}

exit $LASTEXITCODE
