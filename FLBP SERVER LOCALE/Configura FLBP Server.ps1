$ErrorActionPreference = 'Stop'

$serverRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$envPath = Join-Path $serverRoot '.env'
$examplePath = Join-Path $serverRoot '.env.example'

function Set-FlbpRestrictedAcl([string]$TargetPath, [bool]$IsDirectory) {
    $identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
    $system = [System.Security.Principal.NTAccount]::new('NT AUTHORITY', 'SYSTEM')
    if ($IsDirectory) {
        $acl = [System.Security.AccessControl.DirectorySecurity]::new()
        $inheritance = [System.Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit'
        $propagation = [System.Security.AccessControl.PropagationFlags]::None
        $acl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($identity, 'FullControl', $inheritance, $propagation, 'Allow'))
        $acl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($system, 'FullControl', $inheritance, $propagation, 'Allow'))
    } else {
        $acl = [System.Security.AccessControl.FileSecurity]::new()
        $acl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($identity, 'FullControl', 'Allow'))
        $acl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($system, 'FullControl', 'Allow'))
    }
    $acl.SetAccessRuleProtection($true, $false)
    Set-Acl -LiteralPath $TargetPath -AclObject $acl
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw 'Node.js non trovato. Installare Node.js 24 o successivo.'
}

$nodeMajor = [int]((node --version).TrimStart('v').Split('.')[0])
if ($nodeMajor -lt 24) {
    throw "Node.js 24 o successivo richiesto. Versione trovata: $(node --version)"
}

if (Test-Path -LiteralPath $envPath) {
    $overwrite = Read-Host '.env esiste già. Ricrearlo? (scrivere SI per confermare)'
    if ($overwrite -ne 'SI') {
        Write-Host 'Configurazione invariata.'
        exit 0
    }
}

if (-not (Test-Path -LiteralPath $examplePath)) {
    throw '.env.example non trovato.'
}

$randomBytes = New-Object byte[] 48
# RandomNumberGenerator.Fill is missing in Windows PowerShell 5.1 (.NET Framework):
# GetBytes on an instance works in both 5.1 and PowerShell 7.
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
try {
    $rng.GetBytes($randomBytes)
} finally {
    $rng.Dispose()
}
$adminToken = [Convert]::ToBase64String($randomBytes).Replace('+', '-').Replace('/', '_').TrimEnd('=')

$supabaseUrl = (Read-Host 'SUPABASE_URL (es. https://xxxx.supabase.co)').Trim()
$secureServerKey = Read-Host 'SUPABASE_SECRET_KEY (Secret key sb_secret_...)' -AsSecureString
$serverKeyPtr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureServerKey)
try {
    $serverKey = ([Runtime.InteropServices.Marshal]::PtrToStringBSTR($serverKeyPtr)).Trim()
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($serverKeyPtr)
}
if ($serverKey -and -not $serverKey.StartsWith('sb_secret_')) {
    throw 'Usa la Secret key che inizia con sb_secret_ (Dashboard Supabase > Settings > API Keys): la vecchia chiave service_role non funziona.'
}
$publicUrl = ''
$cloudflareOrigin = (Read-Host 'Origine della web app pubblica (opzionale, es. https://app.pages.dev)').Trim().TrimEnd('/')
$systemDrive = [System.IO.Path]::GetPathRoot($env:SystemRoot).TrimEnd('\')
$candidateVolumes = @(Get-CimInstance Win32_LogicalDisk | Where-Object {
    $_.DeviceID -and $_.DeviceID.TrimEnd('\') -ne $systemDrive -and $_.DriveType -in @(2, 3)
})
# The external replica is an optional safety copy: without a disk the server
# works normally and the replica can be added later.
$secondaryBackupDir = ''
if ($candidateVolumes.Count -eq 1) {
    $secondaryBackupDir = Join-Path ($candidateVolumes[0].DeviceID + '\') 'FLBP Backup'
    Write-Host "Supporto esterno rilevato per la replica facoltativa: $secondaryBackupDir" -ForegroundColor Green
} elseif ($candidateVolumes.Count -eq 0) {
    Write-Host 'Nessun supporto USB/SSD collegato: replica secondaria non configurata (facoltativa). Puoi aggiungerla dopo con "Configura backup secondario.cmd".' -ForegroundColor Yellow
} else {
    $listed = ($candidateVolumes | ForEach-Object { $_.DeviceID }) -join ', '
    Write-Host "Rilevati piu volumi non di sistema ($listed): replica non configurata. Scegli il disco dopo con ""Configura backup secondario.cmd""." -ForegroundColor Yellow
}
$dataDir = Join-Path $serverRoot 'data'
New-Item -ItemType Directory -Path $dataDir -Force | Out-Null
if ($secondaryBackupDir) { New-Item -ItemType Directory -Path $secondaryBackupDir -Force | Out-Null }

$allowed = @('http://localhost:8787', 'http://127.0.0.1:8787')
if ($cloudflareOrigin) { $allowed += $cloudflareOrigin }

$lines = @(
    'FLBP_HOST=0.0.0.0',
    'FLBP_PORT=8787',
    'FLBP_WORKSPACE_ID=default',
    'FLBP_DATA_DIR=./data',
    'FLBP_WEB_DIST=../FLBP ONLINE/dist',
    "FLBP_SECONDARY_BACKUP_DIR=`"$secondaryBackupDir`"",
    'FLBP_REQUIRE_SECONDARY_BACKUP=0',
    'FLBP_SECONDARY_BACKUP_RETENTION=24',
    'FLBP_SECONDARY_BACKUP_INTERVAL_MS=300000',
    'FLBP_HISTORY_RETENTION_DAYS=90',
    'FLBP_HISTORY_MIN_VERSIONS=2000',
    "FLBP_LOCAL_ADMIN_TOKEN=$adminToken",
    "FLBP_ALLOWED_ORIGINS=$($allowed -join ',')",
    "FLBP_LOCAL_PUBLIC_URL=$publicUrl",
    "SUPABASE_URL=$supabaseUrl",
    "SUPABASE_SECRET_KEY=$serverKey",
    'FLBP_OUTBOX_FLUSH_INTERVAL_MS=120000',
    'FLBP_OUTBOX_BATCH_MAX_OPERATIONS=25',
    'FLBP_OUTBOX_BATCH_MAX_BYTES=524288',
    'FLBP_PUBLIC_LIVE_INTERVAL_MS=120000',
    'FLBP_FULL_BACKUP_INTERVAL_MS=1800000',
    'FLBP_HEARTBEAT_INTERVAL_MS=15000',
    'FLBP_LEASE_TTL_SECONDS=60',
    'FLBP_IDLE_BACKUP_MS=300000',
    'FLBP_AUTO_DEACTIVATE_IDLE_MS=21600000'
)

[System.IO.File]::WriteAllLines($envPath, $lines, [System.Text.UTF8Encoding]::new($false))
Set-FlbpRestrictedAcl -TargetPath $envPath -IsDirectory $false
Set-FlbpRestrictedAcl -TargetPath $dataDir -IsDirectory $true
if ($secondaryBackupDir) { Set-FlbpRestrictedAcl -TargetPath $secondaryBackupDir -IsDirectory $true }
Write-Host ''
Write-Host "Configurazione creata. Token, database e backup sono accessibili soltanto all'utente corrente e SYSTEM." -ForegroundColor Green
Write-Host 'Avvia ora "Avvia FLBP Server.cmd".'
