param(
  [string]$PrimaryUser = 'Administrator',
  [string]$SecondaryUser = 'phollo2',
  [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'

# Ensure elevated Administrator privileges
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Error 'Please run this script in an Administrator PowerShell window.'
  exit 1
}

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$Task1Name = 'Phollo-Session1-Stack'
$Task2Name = 'Phollo-Session2-Worker'

if ($Uninstall) {
  foreach ($name in @($Task1Name, $Task2Name)) {
    if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) {
      Unregister-ScheduledTask -TaskName $name -Confirm:$false
      Write-Host "[Phollo] Removed scheduled task: $name"
    }
  }
  exit 0
}

$RunSession1Script = Join-Path $RepoRoot 'fleet\run-autostart-session1.ps1'
$RunSession2Script = Join-Path $RepoRoot 'fleet\start-session-worker.ps1'

if (-not (Test-Path $RunSession1Script)) {
  Write-Error "Missing $RunSession1Script"
  exit 1
}

$TaskSettings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -RestartCount 3 `
  -RestartInterval (New-TimeSpan -Minutes 1) `
  -MultipleInstances IgnoreNew

# 1. Primary Session 1 Task (Administrator -> :8009, :8010, :8011 + fleet room bootstrap)
$Action1 = New-ScheduledTaskAction `
  -Execute 'powershell.exe' `
  -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Minimized -File `"$RunSession1Script`"" `
  -WorkingDirectory $RepoRoot
$Trigger1 = New-ScheduledTaskTrigger -AtLogOn -User $PrimaryUser
$Principal1 = New-ScheduledTaskPrincipal -UserId $PrimaryUser -LogonType Interactive -RunLevel Highest

Register-ScheduledTask `
  -TaskName $Task1Name `
  -Action $Action1 `
  -Trigger $Trigger1 `
  -Principal $Principal1 `
  -Settings $TaskSettings `
  -Description 'Automatically starts Phollo worker (:8009), Signal Server (:8010), and Fleet Orchestrator (:8011) at logon.' `
  -Force | Out-Null

Write-Host "[Phollo] Installed Task Scheduler auto-start: $Task1Name (User: $PrimaryUser)"

# 2. Secondary Session 2 Task (phollo2 -> :8012 peer worker) if that user exists
$hasSecondary = Get-LocalUser -Name $SecondaryUser -ErrorAction SilentlyContinue
if ($hasSecondary -and (Test-Path $RunSession2Script)) {
  $Action2 = New-ScheduledTaskAction `
    -Execute 'powershell.exe' `
    -Argument "-NoProfile -ExecutionPolicy Bypass -NoExit -WindowStyle Minimized -File `"$RunSession2Script`" -Port 8012 -SessionName session-2 -MaxRooms 14" `
    -WorkingDirectory $RepoRoot
  $Trigger2 = New-ScheduledTaskTrigger -AtLogOn -User $SecondaryUser
  $Principal2 = New-ScheduledTaskPrincipal -UserId $SecondaryUser -LogonType Interactive -RunLevel Highest

  Register-ScheduledTask `
    -TaskName $Task2Name `
    -Action $Action2 `
    -Trigger $Trigger2 `
    -Principal $Principal2 `
    -Settings $TaskSettings `
    -Description 'Automatically starts Phollo Session 2 MT5 peer worker (:8012) at logon.' `
    -Force | Out-Null

  Write-Host "[Phollo] Installed Task Scheduler auto-start: $Task2Name (User: $SecondaryUser)"
} else {
  Write-Host "[Phollo] Local user '$SecondaryUser' not found; skipped Session 2 task."
}

# 3. Verify Cloudflare Tunnel service is set to Automatic startup
$cfSvc = Get-Service -Name 'cloudflared' -ErrorAction SilentlyContinue
if ($cfSvc) {
  Set-Service -Name 'cloudflared' -StartupType Automatic -ErrorAction SilentlyContinue
  Write-Host "[Phollo] Verified cloudflared Windows service is set to Automatic startup (Status: $($cfSvc.Status))."
}

Write-Host ''
Write-Host '[Phollo] Done! Tip: To make Windows auto-log into Administrator after an unattended VPS reboot, install Microsoft Sysinternals Autologon (https://learn.microsoft.com/sysinternals/downloads/autologon).'
