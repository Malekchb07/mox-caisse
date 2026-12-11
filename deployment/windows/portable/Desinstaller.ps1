. (Join-Path $PSScriptRoot 'common.ps1')
Write-Host 'Désinstallation de Caisse POS' -ForegroundColor Yellow
Stop-Caisse
$menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'Caisse POS'
Remove-Item -Recurse -Force $menu -ErrorAction SilentlyContinue
Remove-Item -Force (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Caisse POS.lnk') -ErrorAction SilentlyContinue
Remove-Item -Force (Join-Path ([Environment]::GetFolderPath('Startup')) 'Caisse POS.lnk') -ErrorAction SilentlyContinue
foreach ($dir in 'app', 'runtime', 'pgsql') { Remove-Item -Recurse -Force (Join-Path $Root $dir) -ErrorAction SilentlyContinue }
Write-Host "Application retirée. Les données (journal fiscal, ventes) sont conservées dans :" -ForegroundColor Green
Write-Host "  $(Join-Path $Root 'data')"
Write-Host "Le journal fiscal doit être conservé (obligation légale) : ne supprimez ce dossier qu'après sauvegarde."
Read-Host 'Appuyez sur Entrée pour fermer'
