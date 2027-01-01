param(
  [switch]$CloseInternalPorts,
  [switch]$LockRdpToTailscale,
  [string]$AllowedRdpIp = ''
)

$ErrorActionPreference = 'Stop'

# Ensure elevated Administrator privileges
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Error 'Please run this script in an Administrator PowerShell window.'
  exit 1
}

if (-not $CloseInternalPorts -and -not $LockRdpToTailscale -and -not $AllowedRdpIp) {
  Write-Host 'Usage:'
  Write-Host '  .\fleet\lockdown-vps-firewall.ps1 -CloseInternalPorts'
  Write-Host '  .\fleet\lockdown-vps-firewall.ps1 -CloseInternalPorts -LockRdpToTailscale'
  Write-Host '  .\fleet\lockdown-vps-firewall.ps1 -CloseInternalPorts -AllowedRdpIp "1.2.3.4"'
  exit 0
}

if ($CloseInternalPorts) {
  # Safety check: verify cloudflared service is running before blocking public 8009-8012
  $cfSvc = Get-Service -Name 'cloudflared' -ErrorAction SilentlyContinue
  if (-not $cfSvc -or $cfSvc.Status -ne 'Running') {
    Write-Error 'Safety abort: cloudflared service is NOT running. Start Cloudflare Tunnel first so Vercel does not lose connection.'
    exit 1
  }

  Write-Host '[Phollo Firewall] Disabling public inbound Allow rules for ports 8009, 8010, 8011, 8012...'
  Get-NetFirewallPortFilter |
    Where-Object { $_.LocalPort -in @('8009', '8010', '8011', '8012') } |
    Get-NetFirewallRule |
    Where-Object { $_.Direction -eq 'Inbound' -and $_.Action -eq 'Allow' } |
    Disable-NetFirewallRule

  $blockName = 'Phollo Block Public Internal Ports (8009-8012)'
  if (Get-NetFirewallRule -DisplayName $blockName -ErrorAction SilentlyContinue) {
    Remove-NetFirewallRule -DisplayName $blockName
  }
  New-NetFirewallRule `
    -DisplayName $blockName `
    -Direction Inbound `
    -Protocol TCP `
    -LocalPort 8009,8010,8011,8012 `
    -Action Block | Out-Null

  Write-Host '[Phollo Firewall] Blocked public access to ports 8009-8012 (Cloudflare Tunnel localhost access stays working).'
}

if ($LockRdpToTailscale) {
  # Safety check: verify a Tailscale 100.x.x.x IP exists on this VPS before locking RDP
  $tsIp = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object { $_.IPAddress -like '100.*' } |
    Select-Object -First 1 -ExpandProperty IPAddress

  if (-not $tsIp) {
    Write-Error 'Safety abort: No Tailscale 100.x.x.x IP detected on this VPS. Install & test Tailscale RDP first so you do not lock yourself out.'
    exit 1
  }

  $allowName = 'Phollo Allow RDP over Tailscale Only'
  if (Get-NetFirewallRule -DisplayName $allowName -ErrorAction SilentlyContinue) {
    Remove-NetFirewallRule -DisplayName $allowName
  }
  New-NetFirewallRule `
    -DisplayName $allowName `
    -Direction Inbound `
    -Protocol TCP `
    -LocalPort 3389 `
    -RemoteAddress '100.64.0.0/10' `
    -Action Allow | Out-Null

  Get-NetFirewallPortFilter |
    Where-Object { $_.LocalPort -eq '3389' } |
    Get-NetFirewallRule |
    Where-Object { $_.Direction -eq 'Inbound' -and $_.Action -eq 'Allow' -and $_.DisplayName -ne $allowName } |
    Disable-NetFirewallRule

  Write-Host "[Phollo Firewall] RDP (3389) is now restricted to Tailscale only (this VPS Tailscale IP: $tsIp)."
}

if ($AllowedRdpIp) {
  $cleanIp = $AllowedRdpIp.Trim()
  if ($cleanIp -notmatch '^\d{1,3}(\.\d{1,3}){3}(\/\d{1,2})?$') {
    Write-Error "Invalid IPv4 address or CIDR: $cleanIp"
    exit 1
  }

  $allowName = 'Phollo Allow RDP from Admin IP Only'
  if (Get-NetFirewallRule -DisplayName $allowName -ErrorAction SilentlyContinue) {
    Remove-NetFirewallRule -DisplayName $allowName
  }
  New-NetFirewallRule `
    -DisplayName $allowName `
    -Direction Inbound `
    -Protocol TCP `
    -LocalPort 3389 `
    -RemoteAddress $cleanIp `
    -Action Allow | Out-Null

  Get-NetFirewallPortFilter |
    Where-Object { $_.LocalPort -eq '3389' } |
    Get-NetFirewallRule |
    Where-Object { $_.Direction -eq 'Inbound' -and $_.Action -eq 'Allow' -and $_.DisplayName -ne $allowName } |
    Disable-NetFirewallRule

  Write-Host "[Phollo Firewall] RDP (3389) is now restricted strictly to $cleanIp."
}
