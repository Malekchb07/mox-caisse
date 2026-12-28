# Installe Caisse POS sur ce PC, sans Internet : serveur, back-office et base
# PostgreSQL locale (port 55432, accessible uniquement depuis ce PC).
# Relancer l'installateur met à jour l'application en gardant les données.
param([string]$Destination = (Join-Path $env:LOCALAPPDATA 'CaissePOS'), [switch]$Demo, [switch]$Quiet, [switch]$NoShortcuts)

$ErrorActionPreference = 'Stop'
$source = $PSScriptRoot

function Write-Step([string]$Message) { Write-Host "`n==> $Message" -ForegroundColor Cyan }
function Ask([string]$Question, [bool]$Default) {
  if ($Quiet) { return $Default }
  $hint = if ($Default) { '(O/n)' } else { '(o/N)' }
  $answer = Read-Host "$Question $hint"
  if ([string]::IsNullOrWhiteSpace($answer)) { return $Default }
  return $answer -match '^(o|oui|y|yes)$'
}
function New-Secret([int]$Bytes) {
  $buffer = New-Object byte[] $Bytes
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($buffer); $rng.Dispose()
  return ([Convert]::ToBase64String($buffer) -replace '[+/=]', 'x')
}

try {
  Write-Host 'Installation de Caisse POS (hors ligne)' -ForegroundColor Green
  Write-Host "Dossier d'installation : $Destination"

  # Installation terminée = marqueur écrit à la toute fin. Une installation
  # interrompue reprend là où elle s'est arrêtée.
  $marker = Join-Path $Destination 'data\config\installed'
  $firstInstall = !(Test-Path $marker)
  $hasDatabase = Test-Path (Join-Path $Destination 'data\postgres\PG_VERSION')
  if (Test-Path (Join-Path $Destination 'common.ps1')) {
    Write-Step 'Arrêt de la version installée'
    . (Join-Path $Destination 'common.ps1')
    Stop-Caisse
  }

  Write-Step 'Copie des fichiers'
  New-Item -ItemType Directory -Force -Path $Destination | Out-Null
  & robocopy.exe $source $Destination /E /NFL /NDL /NJH /NJS /NP /R:2 /W:1 /XD data /XF Installer.ps1 Installer.cmd | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "La copie a échoué (robocopy $LASTEXITCODE)." }
  Copy-Item (Join-Path $source 'Installer.ps1') $Destination -Force
  . (Join-Path $Destination 'common.ps1')
  New-Item -ItemType Directory -Force -Path $Logs, (Join-Path $Root 'data\uploads\products'), (Join-Path $Root 'data\config') | Out-Null

  $passwordFile = Join-Path $Root 'data\config\db.secret'
  if (!$hasDatabase) {
    Write-Step 'Création de la base de données locale'
    $dbPassword = New-Secret 24
    $pwFile = Join-Path $env:TEMP "caisse-pw-$([guid]::NewGuid()).txt"
    [IO.File]::WriteAllText($pwFile, $dbPassword)
    try {
      & (Join-Path $PgBin 'initdb.exe') -D $PgData -U caisse --pwfile=$pwFile -E UTF8 --no-locale --auth=scram-sha-256 | Out-Null
      if ($LASTEXITCODE -ne 0) { throw "initdb a échoué (code $LASTEXITCODE)." }
    } finally { Remove-Item $pwFile -Force -ErrorAction SilentlyContinue }
    Add-Content (Join-Path $PgData 'postgresql.conf') "`nport = $PgPort`nlisten_addresses = 'localhost'`n"
    [IO.File]::WriteAllText($passwordFile, $dbPassword)

    Write-Step 'Configuration du serveur'
    $jwt = New-Secret 48
    $images = (Join-Path $Root 'data\uploads\products').Replace('\', '/')
    @(
      "DATABASE_URL=`"postgresql://caisse:$dbPassword@localhost:$PgPort/caisse?schema=public`""
      "JWT_SECRET=`"$jwt`""
      "PORT=$ApiPort"
      "PRODUCT_IMAGES_DIR=`"$images`""
      'NODE_ENV=production'
    ) -join "`r`n" | ForEach-Object {
      # UTF-8 sans BOM : le chemin d'installation peut contenir des accents.
      [IO.File]::WriteAllText((Join-Path $Backend '.env'), $_ + "`r`n", (New-Object Text.UTF8Encoding $false))
    }
  } elseif (!(Test-Path (Join-Path $Backend '.env'))) {
    throw 'Configuration introuvable : réinstallez dans un dossier vide.'
  }
  # Le dossier de configuration et le mot de passe ne sont lisibles que par l'utilisateur.
  & icacls.exe (Join-Path $Root 'data\config') /inheritance:r /grant:r "$($env:USERNAME):(OI)(CI)F" | Out-Null
  & icacls.exe (Join-Path $Backend '.env') /inheritance:r /grant:r "$($env:USERNAME):F" | Out-Null

  Write-Step 'Démarrage de la base'
  Start-Database
  $backup = $null
  $env:PGPASSWORD = Get-Content $passwordFile -Raw
  try {
    $exists = & (Join-Path $PgBin 'psql.exe') -h localhost -p $PgPort -U caisse -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = 'caisse'"
    if ("$exists".Trim() -ne '1') {
      & (Join-Path $PgBin 'createdb.exe') -h localhost -p $PgPort -U caisse caisse
      if ($LASTEXITCODE -ne 0) { throw 'Création de la base « caisse » impossible.' }
    }
    if (!$firstInstall) {
      # Aucune modification de la base sans une sauvegarde relue avec succès.
      Write-Step 'Sauvegarde des données avant la mise à jour'
      $backups = Join-Path $Root 'data\sauvegardes'
      New-Item -ItemType Directory -Force -Path $backups | Out-Null
      $backup = Join-Path $backups "caisse-avant-mise-a-jour-$(Get-Date -Format 'yyyy-MM-dd-HHmmss').dump"
      & (Join-Path $PgBin 'pg_dump.exe') -h localhost -p $PgPort -U caisse -Fc -f $backup caisse
      if ($LASTEXITCODE -ne 0) { throw "La sauvegarde a échoué : la base n'a pas été modifiée." }
      & (Join-Path $PgBin 'pg_restore.exe') --list $backup | Out-Null
      if ($LASTEXITCODE -ne 0) { throw "La sauvegarde est illisible : la base n'a pas été modifiée." }
      Write-Host "Sauvegarde : $backup"
    }
  } finally { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue }

  Write-Step 'Mise en place des tables'
  Push-Location $Backend
  try {
    $prisma = 'node_modules\prisma\build\index.js'
    # Moteurs fournis : Prisma ne cherche rien sur Internet.
    $engines = Join-Path $Backend 'node_modules\@prisma\engines'
    $env:PRISMA_QUERY_ENGINE_LIBRARY = Join-Path $engines 'query_engine-windows.dll.node'
    $env:PRISMA_SCHEMA_ENGINE_BINARY = Join-Path $engines 'schema-engine-windows.exe'
    $env:CHECKPOINT_DISABLE = '1'
    if (!$firstInstall) {
      # Mise à jour d'une base antérieure aux caisses multiples (sans effet sinon).
      & $Node $prisma db execute --file prisma/sql/001_multi_caisse.sql --schema prisma/schema.prisma | Out-Null
    }
    & $Node $prisma db push --skip-generate --schema prisma/schema.prisma
    if ($LASTEXITCODE -ne 0) { throw 'La création des tables a échoué.' }
    if ($firstInstall -and ($Demo -or (Ask 'Charger les données de démonstration (commerces et comptes de test) ?' $true))) {
      Write-Step 'Données de démonstration'
      & $Node -r dotenv/config prisma/seed.js
      if ($LASTEXITCODE -ne 0) { throw 'Le chargement des données de démonstration a échoué.' }
    }
  } finally { Pop-Location }

  if (!$NoShortcuts) {
  Write-Step 'Raccourcis'
  $shell = New-Object -ComObject WScript.Shell
  $powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'Caisse POS'
  New-Item -ItemType Directory -Force -Path $menu | Out-Null
  $links = @(
    @{ Path = (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Caisse POS.lnk'); Script = 'Demarrer.ps1'; Style = 7 },
    @{ Path = (Join-Path $menu 'Caisse POS.lnk'); Script = 'Demarrer.ps1'; Style = 7 },
    @{ Path = (Join-Path $menu 'Arrêter Caisse POS.lnk'); Script = 'Arreter.ps1'; Style = 1 },
    @{ Path = (Join-Path $menu 'Désinstaller Caisse POS.lnk'); Script = 'Desinstaller.ps1'; Style = 1 }
  )
  foreach ($link in $links) {
    $shortcut = $shell.CreateShortcut($link.Path)
    $shortcut.TargetPath = $powershell
    $shortcut.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$(Join-Path $Root $link.Script)`""
    $shortcut.WorkingDirectory = $Root
    $shortcut.WindowStyle = $link.Style
    $shortcut.Save()
  }
  if (Ask "Démarrer Caisse POS automatiquement à l'ouverture de session ?" $true) {
    $startup = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Startup')) 'Caisse POS.lnk'))
    $startup.TargetPath = $powershell
    $startup.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command `". '$(Join-Path $Root 'common.ps1')'; Start-Caisse`""
    $startup.WindowStyle = 7
    $startup.Save()
  }
  }

  Set-Content -Path $marker -Value (Get-Date -Format o)

  Write-Step 'Démarrage de Caisse POS'
  Start-Caisse -OpenBrowser:(!$NoShortcuts)

  Write-Host "`nInstallation terminée." -ForegroundColor Green
  Write-Host "Back-office : http://localhost:$WebPort (raccourci « Caisse POS » sur le bureau)"
  Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object { $_.IPAddress -notmatch '^(127\.|169\.254\.)' } |
    ForEach-Object { Write-Host "Depuis une tablette du même Wi-Fi : http://$($_.IPAddress):$WebPort (après ouverture du pare-feu)" }
  Write-Host "Journaux : $Logs"
  if ($backup) { Write-Host "Sauvegarde d'avant la mise à jour : $backup" }
} catch {
  Write-Host "`nÉCHEC : $_" -ForegroundColor Red
  Write-Host "Rien n'est perdu : corrigez le problème puis relancez l'installateur."
  if (!$Quiet) { Read-Host 'Appuyez sur Entrée pour fermer' }
  exit 1
}
if (!$Quiet) { Read-Host 'Appuyez sur Entrée pour fermer' }
