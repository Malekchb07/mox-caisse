. (Join-Path $PSScriptRoot 'common.ps1')
Write-Host 'Désinstallation de MoxCaisse' -ForegroundColor Yellow
Stop-Caisse
# « Caisse POS » : ancien nom.
foreach ($name in 'MoxCaisse', 'Caisse POS') {
  Remove-Item -Recurse -Force (Join-Path ([Environment]::GetFolderPath('Programs')) $name) -ErrorAction SilentlyContinue
  foreach ($place in 'Desktop', 'Startup') {
    Remove-Item -Force (Join-Path ([Environment]::GetFolderPath($place)) "$name.lnk") -ErrorAction SilentlyContinue
  }
}
foreach ($dir in 'app', 'runtime', 'pgsql') { Remove-Item -Recurse -Force (Join-Path $Root $dir) -ErrorAction SilentlyContinue }
Write-Host "Application retirée. Les données (journal fiscal, ventes) sont conservées dans :" -ForegroundColor Green
Write-Host "  $(Join-Path $Root 'data')"
Write-Host "Le journal fiscal doit être conservé (obligation légale) : ne supprimez ce dossier qu'après sauvegarde."
Read-Host 'Appuyez sur Entrée pour fermer'
