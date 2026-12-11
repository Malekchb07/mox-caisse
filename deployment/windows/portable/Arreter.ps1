. (Join-Path $PSScriptRoot 'common.ps1')
Stop-Caisse
Write-Host 'Caisse POS est arrêtée.' -ForegroundColor Green
Start-Sleep -Seconds 2
