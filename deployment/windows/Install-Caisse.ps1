#requires -RunAsAdministrator

$ErrorActionPreference = 'Stop'
$sourceRoot = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$installRoot = Join-Path $env:ProgramFiles 'CaissePOS'
$dataRoot = Join-Path $env:ProgramData 'CaissePOS'
$backendEnvPath = Join-Path $installRoot 'apps/backend/.env'
$currentUser = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$databaseUrl = ''

function Write-Step([string]$Message) {
  Write-Host "`n==> $Message" -ForegroundColor Cyan
}

function Invoke-Checked([string]$Executable, [string[]]$Arguments, [string]$WorkingDirectory) {
  Push-Location $WorkingDirectory
  try {
    & $Executable @Arguments
    if ($LASTEXITCODE -ne 0) {
      throw "La commande a échoué (code $LASTEXITCODE) : $Executable"
    }
  } finally {
    Pop-Location
  }
}

if (!(Test-Path (Join-Path $sourceRoot 'package-lock.json'))) {
  throw 'Copiez le dépôt Caisse complet sur la clé USB avant de lancer ce script.'
}

Write-Step 'Vérification de Node.js'
$nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
if (!$nodeCommand) {
  $winget = Get-Command winget.exe -ErrorAction SilentlyContinue
  if (!$winget) {
    throw 'Node.js 22 ou supérieur est requis. Installez Node.js LTS puis relancez ce script.'
  }
  Invoke-Checked $winget.Source @(
    'install', '--id', 'OpenJS.NodeJS.LTS', '--exact', '--silent',
    '--accept-package-agreements', '--accept-source-agreements'
  ) $env:TEMP
  $nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
}
if (!$nodeCommand) {
  $nodePath = Join-Path $env:ProgramFiles 'nodejs/node.exe'
  if (Test-Path $nodePath) {
    $nodeCommand = [pscustomobject]@{ Source = $nodePath }
  } else {
    throw 'Node.js est introuvable après son installation. Fermez puis rouvrez PowerShell et relancez le script.'
  }
}
$nodePath = $nodeCommand.Source
$nodeVersion = (& $nodePath --version).TrimStart('v')
if ([version]$nodeVersion -lt [version]'22.0') {
  throw "Node.js 22 ou supérieur est requis (version trouvée : $nodeVersion)."
}

Write-Step 'Configuration de PostgreSQL'
if (Test-Path $backendEnvPath) {
  $reuseConfig = Read-Host 'Une configuration existe déjà. La conserver ? (O/n)'
  if ($reuseConfig -notmatch '^(n|non)$') {
    $databaseUrl = $null
  }
}
if ($null -ne $databaseUrl) {
  $secureDatabaseUrl = Read-Host 'URL PostgreSQL complète (ex. postgresql://user:motdepasse@localhost:5432/caisse?schema=public)' -AsSecureString
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureDatabaseUrl)
  try {
    $databaseUrl = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
  } finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
  }
  if ([string]::IsNullOrWhiteSpace($databaseUrl)) {
    throw 'L’URL PostgreSQL est obligatoire.'
  }
}

Write-Step 'Copie des fichiers depuis le support'
New-Item -ItemType Directory -Force -Path $installRoot, $dataRoot, (Join-Path $dataRoot 'uploads/products'), (Join-Path $dataRoot 'logs') | Out-Null
$robocopy = Get-Command robocopy.exe -ErrorAction Stop
& $robocopy.Source $sourceRoot $installRoot /E /R:2 /W:2 /XD .git node_modules .expo .next dist build .cache /XF .env .env.* *.log
if ($LASTEXITCODE -ge 8) {
  throw "La copie des fichiers a échoué (code robocopy $LASTEXITCODE)."
}

if ($null -ne $databaseUrl) {
  Write-Step 'Création de la configuration locale'
  $randomBytes = New-Object byte[] 48
  $randomGenerator = [Security.Cryptography.RandomNumberGenerator]::Create()
  $randomGenerator.GetBytes($randomBytes)
  $jwtSecret = [Convert]::ToBase64String($randomBytes)
  $randomGenerator.Dispose()
  $databaseValue = $databaseUrl.Replace('"', '\"').Replace("`r", '').Replace("`n", '')
  $imageDirectory = (Join-Path $dataRoot 'uploads/products').Replace('\', '/')
  @(
    "DATABASE_URL=`"$databaseValue`""
    "JWT_SECRET=`"$jwtSecret`""
    'PORT=3000'
    "PRODUCT_IMAGES_DIR=`"$imageDirectory`""
    'NODE_ENV=production'
  ) | Set-Content -Path $backendEnvPath -Encoding ascii
  & icacls.exe $backendEnvPath /inheritance:r /grant:r "${currentUser}:(R)" '*S-1-5-18:(R)' '*S-1-5-32-544:(F)' | Out-Null
  if ($LASTEXITCODE -ne 0) {
    throw 'Impossible de protéger le fichier contenant les identifiants PostgreSQL.'
  }
}
foreach ($directory in @((Join-Path $dataRoot 'uploads'), (Join-Path $dataRoot 'logs'))) {
  & icacls.exe $directory /grant:r "${currentUser}:(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
  if ($LASTEXITCODE -ne 0) {
    throw "Impossible de protéger le dossier $directory."
  }
}

Write-Step 'Installation des dépendances et compilation'
$npmCommand = Get-Command npm.cmd -ErrorAction SilentlyContinue
if (!$npmCommand) {
  $npmPath = Join-Path (Split-Path $nodePath -Parent) 'npm.cmd'
  if (!(Test-Path $npmPath)) {
    throw 'npm est introuvable. Réinstallez Node.js LTS puis relancez ce script.'
  }
} else {
  $npmPath = $npmCommand.Source
}
Invoke-Checked $npmPath @('ci') $installRoot
Invoke-Checked $npmPath @('run', 'build') $installRoot
if ($null -ne $databaseUrl) {
  Invoke-Checked $npmPath @('--workspace', 'apps/backend', 'run', 'db:push') $installRoot
}

Write-Step 'Démarrage automatique du serveur et du back-office'
$runner = Join-Path $installRoot 'deployment/windows/Run-Caisse.ps1'
$powershellPath = Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $currentUser
$principal = New-ScheduledTaskPrincipal -UserId $currentUser -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)

foreach ($service in @('backend', 'web')) {
  $action = New-ScheduledTaskAction -Execute $powershellPath -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$runner`" -Service $service"
  Register-ScheduledTask -TaskName "CaissePOS-$service" -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
  Start-ScheduledTask -TaskName "CaissePOS-$service"
}

foreach ($rule in @(
  @{ Name = 'Caisse POS API (LAN)'; Port = 3000 },
  @{ Name = 'Caisse POS Back-office (LAN)'; Port = 4173 }
)) {
  if (!(Get-NetFirewallRule -DisplayName $rule.Name -ErrorAction SilentlyContinue)) {
    New-NetFirewallRule -DisplayName $rule.Name -Direction Inbound -Action Allow -Protocol TCP -LocalPort $rule.Port -Profile Private | Out-Null
  }
}

Write-Step 'Vérification du démarrage'
$apiReady = $false
for ($attempt = 0; $attempt -lt 30; $attempt++) {
  try {
    $health = Invoke-RestMethod -Uri 'http://localhost:3000/health' -TimeoutSec 2
    if ($health.status -eq 'ok') {
      $apiReady = $true
      break
    }
  } catch {
    Start-Sleep -Seconds 2
  }
}
if (!$apiReady) {
  throw "L’API n’a pas démarré. Consultez les journaux dans $dataRoot/logs."
}
$webReady = $false
for ($attempt = 0; $attempt -lt 30; $attempt++) {
  try {
    $null = Invoke-WebRequest -Uri 'http://localhost:4173' -TimeoutSec 2
    $webReady = $true
    break
  } catch {
    Start-Sleep -Seconds 2
  }
}
if (!$webReady) {
  throw "Le back-office web n’a pas démarré. Consultez les journaux dans $dataRoot/logs."
}

Write-Host "`nInstallation terminée." -ForegroundColor Green
Write-Host 'Back-office local : http://localhost:4173'
Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
  Where-Object { $_.IPAddress -ne '127.0.0.1' -and $_.IPAddress -notlike '169.254.*' } |
  ForEach-Object { Write-Host "Back-office sur le réseau : http://$($_.IPAddress):4173" }
Write-Host "Journaux : $dataRoot/logs"
Start-Process 'http://localhost:4173'
