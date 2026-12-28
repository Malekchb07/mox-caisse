. (Join-Path $PSScriptRoot 'common.ps1')
try {
  Write-Host 'Démarrage de MoxCaisse…' -ForegroundColor Cyan
  Start-Caisse -OpenBrowser
} catch {
  Write-Host $_ -ForegroundColor Red
  Read-Host 'Appuyez sur Entrée pour fermer'
}
