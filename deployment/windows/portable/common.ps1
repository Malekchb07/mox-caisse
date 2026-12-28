# Chemins et fonctions partagés par l'installateur et le lanceur Caisse POS.
$ErrorActionPreference = 'Stop'
$script:Root = $PSScriptRoot
$script:Node = Join-Path $Root 'runtime\node.exe'
$script:PgBin = Join-Path $Root 'pgsql\bin'
$script:PgData = Join-Path $Root 'data\postgres'
$script:Logs = Join-Path $Root 'data\logs'
$script:Backend = Join-Path $Root 'app\backend'
$script:PgPort = 55432
$script:ApiPort = 3000
$script:WebPort = 4173

function Write-Step([string]$Message) { Write-Host "`n==> $Message" -ForegroundColor Cyan }

function Test-Port([int]$Port) {
  $client = New-Object Net.Sockets.TcpClient
  try { $client.Connect('127.0.0.1', $Port); return $true } catch { return $false } finally { $client.Dispose() }
}

function Wait-Port([int]$Port, [int]$Seconds) {
  for ($i = 0; $i -lt $Seconds; $i++) { if (Test-Port $Port) { return $true }; Start-Sleep -Seconds 1 }
  return $false
}

function Invoke-Detached([string]$FilePath, [string[]]$Arguments) {
  $info = New-Object Diagnostics.ProcessStartInfo
  $info.FileName = $FilePath
  $info.Arguments = $Arguments -join ' '
  $info.UseShellExecute = $true
  $info.WindowStyle = 'Hidden'
  $process = [Diagnostics.Process]::Start($info)
  $process.WaitForExit()
  return $process.ExitCode
}

function Start-Database {
  if (Test-Port $PgPort) { return }
  New-Item -ItemType Directory -Force -Path $Logs | Out-Null
  # pg_ctl laisse PostgreSQL en arrière-plan : lancé sans hériter des flux de
  # cette fenêtre, sinon PowerShell attendrait la fin de PostgreSQL.
  $exit = Invoke-Detached (Join-Path $PgBin 'pg_ctl.exe') @('start', '-D', "`"$PgData`"", '-l', "`"$(Join-Path $Logs 'postgres.log')`"", '-w', '-t', '60')
  if ($exit -ne 0 -or !(Wait-Port $PgPort 30)) { throw "La base locale n'a pas démarré. Voir $Logs\postgres.log" }
}

function Stop-Database {
  if (Test-Port $PgPort) { [void](Invoke-Detached (Join-Path $PgBin 'pg_ctl.exe') @('stop', '-D', "`"$PgData`"", '-m', 'fast', '-w')) }
}

function Start-Hidden([string]$Name, [string[]]$Arguments, [string]$WorkingDirectory) {
  New-Item -ItemType Directory -Force -Path $Logs | Out-Null
  $log = Join-Path $Logs "$Name.log"
  if ((Test-Path $log) -and (Get-Item $log).Length -gt 5MB) { Move-Item -Force $log "$log.old" }
  # Lancé par cmd.exe via le shell Windows : le serveur ne garde aucun lien
  # avec cette fenêtre (sinon elle resterait bloquée tant qu'il tourne).
  $info = New-Object Diagnostics.ProcessStartInfo
  $info.FileName = Join-Path $env:SystemRoot 'System32\cmd.exe'
  $info.Arguments = "/d /c `"`"$Node`" $($Arguments -join ' ') >> `"$log`" 2>&1`""
  $info.WorkingDirectory = $WorkingDirectory
  $info.UseShellExecute = $true
  $info.WindowStyle = 'Hidden'
  [void][Diagnostics.Process]::Start($info)
}

# Met les tables à jour, sans jamais effacer de données et sans Internet.
function Update-Tables([string]$Database = 'caisse', [switch]$NewDatabase) {
  $previous = $env:DATABASE_URL
  $url = (Get-Content (Join-Path $Backend '.env') -Encoding UTF8 | Where-Object { $_ -match '^DATABASE_URL=' }) -replace '^DATABASE_URL="?([^"]*)"?$', '$1'
  $env:DATABASE_URL = $url -replace '/caisse\?', "/$($Database)?"
  # Moteurs fournis : Prisma ne cherche rien sur Internet.
  $engines = Join-Path $Backend 'node_modules\@prisma\engines'
  $env:PRISMA_QUERY_ENGINE_LIBRARY = Join-Path $engines 'query_engine-windows.dll.node'
  $env:PRISMA_SCHEMA_ENGINE_BINARY = Join-Path $engines 'schema-engine-windows.exe'
  $env:CHECKPOINT_DISABLE = '1'
  $prisma = 'node_modules\prisma\build\index.js'
  Push-Location $Backend
  try {
    if (!$NewDatabase) {
      # Base antérieure aux caisses multiples (sans effet sinon).
      & $Node $prisma db execute --file prisma/sql/001_multi_caisse.sql --schema prisma/schema.prisma | Out-Null
    }
    & $Node $prisma db push --skip-generate --schema prisma/schema.prisma | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'La mise en place des tables a échoué.' }
  } finally {
    Pop-Location
    if ($previous) { $env:DATABASE_URL = $previous } else { Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue }
  }
}

function Start-Caisse([switch]$OpenBrowser) {
  Start-Database
  # Sauvegarde quotidienne par le serveur, et passerelle SMS du réseau du magasin permise.
  $env:BACKUP_DIR = Join-Path $Root 'data\sauvegardes'
  $env:PG_BIN_DIR = $PgBin
  $env:ALLOW_LOCAL_SERVICES = '1'
  if (!(Test-Port $ApiPort)) {
    Start-Hidden 'backend' @('dist/apps/backend/src/main.js') $Backend
  }
  if (!(Test-Port $WebPort)) {
    Start-Hidden 'web' @("`"$(Join-Path $Root 'serve-web.js')`"", "`"$(Join-Path $Root 'app\web')`"", "$WebPort") $Root
  }
  if (!(Wait-Port $ApiPort 90)) { throw "Le serveur de caisse n'a pas démarré. Voir $Logs\backend.log" }
  if (!(Wait-Port $WebPort 30)) { throw "Le back-office n'a pas démarré. Voir $Logs\web.log" }
  if ($OpenBrowser) { Start-Process "http://localhost:$WebPort" }
}

function Stop-Servers {
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
    Where-Object { $_.ExecutablePath -eq $Node } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

function Stop-Caisse {
  Stop-Servers
  Stop-Database
}
