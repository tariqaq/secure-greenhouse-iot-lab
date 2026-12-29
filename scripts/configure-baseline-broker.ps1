$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$programDir = 'C:\Program Files\mosquitto'
$dataDir = 'C:\ProgramData\greenhouse-lab'
New-Item -ItemType Directory -Path $dataDir -Force | Out-Null
$config = Join-Path $programDir 'mosquitto.conf'
$backup = Join-Path $dataDir 'mosquitto-original.conf'
if (!(Test-Path -LiteralPath $backup)) { Copy-Item -LiteralPath $config -Destination $backup }
Stop-Service mosquitto
Copy-Item -LiteralPath (Join-Path $root 'deploy\broker\baseline.conf') -Destination $config
$rule = Get-NetFirewallRule -Name 'GreenhouseLab-MQTT-HostOnly' -ErrorAction SilentlyContinue
if ($rule) {
    $rule | Get-NetFirewallPortFilter | Set-NetFirewallPortFilter -LocalPort 1883 | Out-Null
} else {
    New-NetFirewallRule -Name 'GreenhouseLab-MQTT-HostOnly' -DisplayName 'Greenhouse Lab MQTT host-only' -Direction Inbound -Action Allow -Protocol TCP -LocalAddress 192.168.56.1 -RemoteAddress 192.168.56.0/24 -LocalPort 1883 -Profile Any | Out-Null
}
Start-Service mosquitto
Get-Service mosquitto | Select-Object Name,Status
