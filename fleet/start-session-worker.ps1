param(
  [int]$Port = 8012,
  [string]$SessionName = 'session-2',
  [int]$MaxRooms = 14
)

$ErrorActionPreference = 'Stop'
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$EnvLocalPath = Join-Path $RepoRoot '.env.local'

if (-not (Test-Path $EnvLocalPath)) {
  Write-Error "Missing .env.local at $EnvLocalPath. Run this inside the same Phollo repo directory."
  exit 1
}

# Read required keys from .env.local in memory without echoing any secrets
$EnvVars = @{}
Get-Content $EnvLocalPath | ForEach-Object {
  $line = $_.Trim()
  if ($line -and -not $line.StartsWith('#') -and $line.Contains('=')) {
    $idx = $line.IndexOf('=')
    $k = $line.Substring(0, $idx).Trim()
    $v = $line.Substring($idx + 1).Trim().Trim('"').Trim("'")
    $EnvVars[$k] = $v
  }
}

$FleetKey = $EnvVars['FLEET_API_KEY']
$WorkerKey = $EnvVars['WORKER_API_KEY']
$EffectiveKey = if ($FleetKey) { $FleetKey } elseif ($WorkerKey) { $WorkerKey } else { '' }
$AllowDemo = if ($EnvVars['ALLOW_DEMO_MT5']) { $EnvVars['ALLOW_DEMO_MT5'] } else { 'true' }

if (-not $EffectiveKey) {
  Write-Error "FLEET_API_KEY or WORKER_API_KEY must be set in .env.local."
  exit 1
}

$SafeSession = ($SessionName -replace '[^a-zA-Z0-9_-]', '').ToLower()
if (-not $SafeSession) { $SafeSession = 'session-2' }

$RoomsDir = Join-Path $RepoRoot "fleet\.local-rooms-$SafeSession"
$OrchDir = Join-Path $RepoRoot 'fleet\orchestrator'

$env:FLEET_API_KEY = $EffectiveKey
if ($WorkerKey) { $env:WORKER_API_KEY = $WorkerKey }
$env:SIGNAL_SERVER_URL = 'http://127.0.0.1:8010'
$env:ALLOW_DEMO_MT5 = $AllowDemo
$env:FLEET_DRIVER = 'windows-local'
$env:HOST = '127.0.0.1'
$env:PORT = [string]$Port
$env:FLEET_NODE_ID = "windows-$SafeSession"
$env:WINDOWS_MAX_ROOMS = [string]$MaxRooms
$env:WINDOWS_ROOMS_DIR = $RoomsDir
# Peer worker does not forward further (avoids forwarding loops)
$env:FLEET_PEER_URLS = ''

Write-Host "[Phollo] Starting peer MT5 session worker ($($env:FLEET_NODE_ID)) on http://127.0.0.1:$Port (maxRooms=$MaxRooms, roomsDir=$RoomsDir)..."
Set-Location $OrchDir
node src/server.js
