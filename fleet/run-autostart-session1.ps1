$ErrorActionPreference = 'Continue'
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$LogPath = Join-Path $RepoRoot 'fleet\autostart-session1.log'

function Write-BootLog {
  param([string]$Msg)
  $line = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $Msg"
  Add-Content -Path $LogPath -Value $line -ErrorAction SilentlyContinue
  Write-Host $line
}

Write-BootLog '[Phollo AutoStart] Session 1 logon trigger fired.'

# Brief delay for networking and Cloudflare Tunnel service to come online after reboot
Start-Sleep -Seconds 8

# Idempotency guard: if ports 8010 & 8011 are already listening (e.g., RDP reconnect), do nothing
$listening = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
  Where-Object { $_.LocalPort -in @(8009, 8010, 8011) } |
  Select-Object -ExpandProperty LocalPort -Unique

if (($listening -contains 8010) -and ($listening -contains 8011)) {
  Write-BootLog "[Phollo AutoStart] Services already listening on ports: $($listening -join ', '). Skipping duplicate launch."
  exit 0
}

Write-BootLog '[Phollo AutoStart] Starting worker (:8009), signal-server (:8010), and orchestrator (:8011)...'
& (Join-Path $RepoRoot 'fleet\start-local-windows.ps1')

# Wait for Signal Server + Fleet Orchestrator to finish booting
Start-Sleep -Seconds 12

# Optionally trigger /api/cron/maintenance to auto-reopen all active Leader & Copier MT5 rooms
$EnvLocalPath = Join-Path $RepoRoot '.env.local'
if (Test-Path $EnvLocalPath) {
  $EnvVars = @{}
  Get-Content $EnvLocalPath | ForEach-Object {
    $t = $_.Trim()
    if ($t -and -not $t.StartsWith('#') -and $t.Contains('=')) {
      $i = $t.IndexOf('=')
      $k = $t.Substring(0, $i).Trim()
      $v = $t.Substring($i + 1).Trim().Trim('"').Trim("'")
      $EnvVars[$k] = $v
    }
  }

  $AppUrl = if ($EnvVars['NEXT_PUBLIC_APP_URL']) { $EnvVars['NEXT_PUBLIC_APP_URL'] } elseif ($EnvVars['APP_URL']) { $EnvVars['APP_URL'] } else { '' }
  $CronSecret = $EnvVars['CRON_SECRET']

  if ($AppUrl -and $CronSecret) {
    $CleanUrl = $AppUrl.TrimEnd('/') + '/api/cron/maintenance'
    Write-BootLog "[Phollo AutoStart] Triggering fleet room bootstrap at $CleanUrl..."
    try {
      $headers = @{ Authorization = "Bearer $CronSecret" }
      $resp = Invoke-RestMethod -Uri $CleanUrl -Method Post -Headers $headers -TimeoutSec 45
      Write-BootLog "[Phollo AutoStart] Bootstrap completed: ok=$($resp.ok)"
    } catch {
      Write-BootLog "[Phollo AutoStart] Bootstrap request warning: $($_.Exception.Message)"
    }
  } else {
    Write-BootLog '[Phollo AutoStart] NEXT_PUBLIC_APP_URL or CRON_SECRET not set in .env.local; skipping remote room bootstrap.'
  }
}

Write-BootLog '[Phollo AutoStart] Session 1 startup complete.'
