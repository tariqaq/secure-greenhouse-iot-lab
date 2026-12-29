$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$dataDir='C:\ProgramData\greenhouse-lab'
$pkiDir=Join-Path $dataDir 'pki'
New-Item -ItemType Directory -Path $pkiDir -Force | Out-Null
$identity=[Security.Principal.WindowsIdentity]::GetCurrent().Name
icacls $pkiDir /inheritance:r /grant:r ($identity+':(OI)(CI)F') 'SYSTEM:(OI)(CI)F' 'BUILTIN\Administrators:(OI)(CI)F' | Out-Null
if($LASTEXITCODE){throw 'Could not restrict broker key directory'}
foreach($name in @('ca.crt','broker.crt','broker.key','revoked.crl')){
    $source=Join-Path $root ('.local\pki\'+$name)
    if(!(Test-Path -LiteralPath $source)){throw ('Missing broker PKI file: '+$name)}
    Copy-Item -LiteralPath $source -Destination (Join-Path $pkiDir $name)
}
# Keep the files that are about to be replaced
$backup=Join-Path $dataDir ('backup\'+(Get-Date -Format 'yyyyMMdd-HHmmss'))
foreach($pair in @(@('deploy\broker\acl',(Join-Path $dataDir 'acl')),@('deploy\broker\secure.conf','C:\Program Files\mosquitto\mosquitto.conf'))){
    if((Test-Path -LiteralPath $pair[1]) -and (Get-FileHash -LiteralPath $pair[1]).Hash -ne (Get-FileHash -LiteralPath (Join-Path $root $pair[0])).Hash){
        New-Item -ItemType Directory -Path $backup -Force | Out-Null
        Copy-Item -LiteralPath $pair[1] -Destination $backup
    }
}
Copy-Item -LiteralPath (Join-Path $root 'deploy\broker\acl') -Destination (Join-Path $dataDir 'acl')
$serviceAccount=(Get-CimInstance Win32_Service -Filter "Name='mosquitto'").StartName
if($serviceAccount -notin @('LocalSystem','NT AUTHORITY\SYSTEM')){
    icacls $pkiDir /grant ($serviceAccount+':(OI)(CI)RX') | Out-Null
    if($LASTEXITCODE){throw 'Could not grant broker service key access'}
}
# A missing rule ends the script here, while the broker still runs
$rule=Get-NetFirewallRule -Name GreenhouseLab-MQTT-HostOnly
Stop-Service mosquitto
Copy-Item -LiteralPath (Join-Path $root 'deploy\broker\secure.conf') -Destination 'C:\Program Files\mosquitto\mosquitto.conf'
$rule | Get-NetFirewallPortFilter | Set-NetFirewallPortFilter -LocalPort 8883 | Out-Null
Start-Service mosquitto
# Mosquitto creates its log so that only SYSTEM can read it. The log shipper and the panel need it too.
$log=Join-Path $dataDir 'mosquitto.log'
for($i=0;$i -lt 10 -and !(Test-Path -LiteralPath $log);$i++){Start-Sleep 1}
icacls $log /grant ($identity+':R') | Out-Null
if($LASTEXITCODE){throw 'Could not grant read access to mosquitto.log'}
Get-Service mosquitto | Select-Object Name,Status
Write-Output 'Secure broker configured; run live MQTT verification before claiming success.'
