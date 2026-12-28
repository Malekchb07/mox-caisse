# Remet la caisse dans l'état d'une sauvegarde. La base actuelle n'est jamais effacée :
# elle est sauvegardée dans un fichier, puis gardée sous un autre nom.
param([string]$Fichier, [switch]$Quiet, [switch]$NoBrowser)
. (Join-Path $PSScriptRoot 'common.ps1')

$folder = Join-Path $Root 'data\sauvegardes'
function Invoke-Pg([string]$Program, [string[]]$Arguments, [string]$Failure) {
  $output = & (Join-Path $PgBin "$Program.exe") -h localhost -p $PgPort -U caisse @Arguments
  if ($LASTEXITCODE -ne 0) { throw $Failure }
  return $output
}
function Invoke-Sql([string]$Base, [string]$Sql, [string]$Failure) {
  # Windows PowerShell retire les guillemets d'un argument : ils sont protégés.
  return "$(Invoke-Pg 'psql' @('-q', '-v', 'ON_ERROR_STOP=1', '-d', $Base, '-tAc', $Sql.Replace('"', '\"')) $Failure)".Trim()
}

$stopped = $false
try {
  if (!$Fichier) {
    $files = @(Get-ChildItem $folder -Filter '*.dump' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 40)
    Write-Host 'Restaurer une sauvegarde' -ForegroundColor Green
    for ($i = 0; $i -lt $files.Count; $i++) {
      Write-Host ('{0,3}. {1:dd/MM/yyyy HH:mm}  {2}' -f ($i + 1), $files[$i].LastWriteTime, $files[$i].Name)
    }
    Write-Host "`nTapez un numéro, ou faites glisser ici un fichier de votre clé USB."
    $answer = (Read-Host 'Sauvegarde').Trim().Trim('"')
    $number = 0
    if ([int]::TryParse($answer, [ref]$number) -and $number -ge 1 -and $number -le $files.Count) {
      $Fichier = $files[$number - 1].FullName
    } else { $Fichier = $answer }
  }
  if (!$Fichier -or !(Test-Path -LiteralPath $Fichier -PathType Leaf)) { throw 'Sauvegarde introuvable. Rien n''a été modifié.' }
  $Fichier = (Resolve-Path -LiteralPath $Fichier).ProviderPath

  if (!$Quiet) {
    Write-Host "`nTout ce qui a été enregistré après cette sauvegarde disparaîtra de la caisse," -ForegroundColor Yellow
    Write-Host 'tickets et journal fiscal compris. La base actuelle sera gardée à part.' -ForegroundColor Yellow
    if ((Read-Host 'Tapez RESTAURER pour continuer') -cne 'RESTAURER') { throw 'Annulé. Rien n''a été modifié.' }
  }

  Start-Database
  $env:PGPASSWORD = Get-Content (Join-Path $Root 'data\config\db.secret') -Raw
  $stamp = Get-Date -Format 'yyyyMMddHHmmss'
  $new = "caisse_restauration_$stamp"
  $old = "caisse_avant_$stamp"

  Write-Step 'Lecture de la sauvegarde'
  Invoke-Pg 'createdb' @($new) 'Impossible de préparer la restauration.' | Out-Null
  try {
    & (Join-Path $PgBin 'pg_restore.exe') -h localhost -p $PgPort -U caisse --no-owner --exit-on-error -d $new $Fichier
    if ($LASTEXITCODE -ne 0) { throw 'La sauvegarde est illisible. Rien n''a été modifié.' }
    $companies = Invoke-Sql $new 'SELECT count(*) FROM "Company"' 'Ce fichier n''est pas une sauvegarde de Caisse POS. Rien n''a été modifié.'
    if ([int]$companies -lt 1) { throw 'Cette sauvegarde est vide. Rien n''a été modifié.' }
    Update-Tables $new

    Write-Step 'Arrêt de la caisse et mise de côté de la base actuelle'
    $stopped = $true
    Stop-Servers
    New-Item -ItemType Directory -Force -Path $folder | Out-Null
    $backup = Join-Path $folder "caisse-avant-restauration-$(Get-Date -Format 'yyyy-MM-dd-HHmmss').dump"
    Invoke-Pg 'pg_dump' @('-Fc', '-f', $backup, 'caisse') 'La base actuelle n''a pas pu être sauvegardée. Rien n''a été modifié.' | Out-Null
    & (Join-Path $PgBin 'pg_restore.exe') --list $backup | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'La sauvegarde de la base actuelle est illisible. Rien n''a été modifié.' }
  } catch {
    # Seule la copie de travail créée ci-dessus est retirée.
    $problem = $_
    try { Invoke-Sql 'postgres' "DROP DATABASE IF EXISTS $new" 'Copie de travail non retirée.' | Out-Null } catch { Write-Host $_ }
    throw $problem
  }

  Write-Step 'Remplacement de la base'
  # Les deux changements de nom réussissent ensemble ou pas du tout.
  $swap = "BEGIN; ALTER DATABASE caisse RENAME TO $old; ALTER DATABASE $new RENAME TO caisse; COMMIT;"
  Invoke-Sql 'postgres' $swap 'Le remplacement a échoué : la base actuelle reste en place.' | Out-Null
  Write-Host "`nRestauration terminée." -ForegroundColor Green
  Write-Host "Base précédente : fichier $backup"
  Write-Host "et base « $old », gardée sur ce PC."
} catch {
  Write-Host "`n$_" -ForegroundColor Red
  $failed = $true
} finally {
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}
if ($stopped) {
  try { Write-Step 'Démarrage de Caisse POS'; Start-Caisse -OpenBrowser:(!$NoBrowser) } catch { Write-Host $_ -ForegroundColor Red; $failed = $true }
}
if (!$Quiet) { Read-Host 'Appuyez sur Entrée pour fermer' }
if ($failed) { exit 1 }
