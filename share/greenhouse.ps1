# Smart Greenhouse: install, start, stop and check on another Windows 11 laptop.
# Run it through 1_Setup.bat, 2_Start.bat, 3_Stop.bat or 4_Check.bat. SETUP.md explains every step.
param(
    [ValidateSet('setup', 'start', 'stop', 'check', 'admin')][string]$Action = 'setup',
    [switch]$Lan,
    [string]$LabUser = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
)
$ErrorActionPreference = 'Stop'
# Started from PowerShell 7, Windows PowerShell inherits a module path it cannot use
if ($PSVersionTable.PSEdition -eq 'Desktop') { $env:PSModulePath = [Environment]::GetEnvironmentVariable('PSModulePath', 'Machine') }

# Every setting that has to match the original laptop
$HostIp = '192.168.56.1'
$VmIp = '192.168.56.10'
$Vm = 'iot_ubuntu_server'
$RuleName = 'GreenhouseLab-MQTT-HostOnly'
$HostsName = 'gw.greenhouse.lab'
$MosquittoVersion = '2.1.2'
$Services = @('nginx', 'mobius', 'mysql', 'fail2ban', 'ufw', 'docker', 'greenhouse-logshipper')

$Base = $PSScriptRoot
$Repo = Join-Path $Base 'iotproject'
$VmDir = Join-Path $Base 'iot_ubuntu_server'
$Python = Join-Path $Repo '.local\Scripts\python.exe'
$BrokerData = 'C:\ProgramData\greenhouse-lab'
$BrokerLog = "$BrokerData\mosquitto.log"
$BrokerDir = 'C:\Program Files\mosquitto'
$VBoxDir = if ($env:VBOX_MSI_INSTALL_PATH) { $env:VBOX_MSI_INSTALL_PATH } else { 'C:\Program Files\Oracle\VirtualBox\' }
$VBoxManage = Join-Path $VBoxDir 'VBoxManage.exe'
# Relative to $Repo, because ssh splits option values at spaces
$SshOptions = @('-i', '.local/lab-admin', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', '-o', 'HostKeyAlias=greenhouse-installed', '-o', 'UserKnownHostsFile=.local/known_hosts', '-o', 'StrictHostKeyChecking=yes')

function Step([string]$Text) { Write-Host ''; Write-Host "== $Text" -ForegroundColor Cyan }
function Good([string]$Text) { Write-Host "  [OK]    $Text" -ForegroundColor Green }
function Info([string]$Text) { Write-Host "  [..]    $Text" }
function Warn([string]$Text) { Write-Host "  [WARN]  $Text" -ForegroundColor Yellow }

# VBoxManage reports progress on stderr, which PowerShell 5.1 treats as an error under 'Stop'
function VBox {
    $ErrorActionPreference = 'Continue'
    $out = & $VBoxManage @args 2>&1 | ForEach-Object { "$_" }
    if ($LASTEXITCODE) { throw "VBoxManage $($args -join ' ') failed: $($out -join ' ')" }
    $out
}

function VmInfo([string]$Key) {
    $line = VBox showvminfo $Vm --machinereadable | Where-Object { $_ -like "$Key=*" } | Select-Object -First 1
    if ($line) { ($line -replace '^[^=]+=', '').Trim('"').Replace('\\', '\') }
}

function VmRegistered { [bool](VBox list vms | Where-Object { $_ -like """$Vm"" *" }) }

function InVm([string]$Command) {
    $ErrorActionPreference = 'Continue'
    Push-Location $Repo
    try { & ssh @SshOptions "labadmin@$VmIp" $Command 2>$null } finally { Pop-Location }
}

function PortOpen([string]$Address, [int]$Port) {
    $client = New-Object Net.Sockets.TcpClient
    try { $client.ConnectAsync($Address, $Port).Wait(1000) -and $client.Connected } catch { $false } finally { $client.Close() }
}

function AdapterName {
    $name = $null
    foreach ($line in (VBox list hostonlyifs)) {
        if ($line -match '^Name:\s+(.+?)\s*$') { $name = $Matches[1] }
        elseif ($line -match '^IPAddress:\s+(\S+)' -and $Matches[1] -eq $HostIp) { return $name }
    }
}

function PythonWorks([string]$Exe, [string]$Code) {
    $ErrorActionPreference = 'Continue'
    if (-not (Get-Command $Exe -ErrorAction SilentlyContinue)) { return $false }
    try { & $Exe -c $Code 2>&1 | Out-Null } catch { return $false }
    $LASTEXITCODE -eq 0
}

function LabProcess([string]$Name, [string]$Pattern) {
    @(Get-CimInstance Win32_Process -Filter "Name LIKE '$Name%'" | Where-Object { $_.CommandLine -match $Pattern })
}
function Shipper { LabProcess 'python' 'src/logshipper\.py' }
function Panel { LabProcess 'python' 'src/control_panel/server\.py' }
function Tunnel { LabProcess 'ssh' '1880:127\.0\.0\.1:1880' }

# Arguments must not contain spaces: Start-Process does not quote them
function StartHidden([string]$Exe, [string[]]$Arguments) {
    $proc = Start-Process -FilePath $Exe -ArgumentList $Arguments -WorkingDirectory $Repo -WindowStyle Hidden -PassThru
    if (-not $proc.WaitForExit(4000)) { return }
    # Run it once more only to read the error. A normal start keeps its own hidden window.
    $name = if ($Arguments[0] -like '*.py') { [IO.Path]::GetFileNameWithoutExtension($Arguments[0]) } else { 'SSH tunnel' }
    $errors = Join-Path $env:TEMP 'greenhouse-error.log'
    $proc = Start-Process -FilePath $Exe -ArgumentList $Arguments -WorkingDirectory $Repo -WindowStyle Hidden -PassThru -RedirectStandardError $errors -RedirectStandardOutput "$errors.out"
    if (-not $proc.WaitForExit(8000)) { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue }
    $reason = Get-Content -LiteralPath $errors -ErrorAction SilentlyContinue | Where-Object { $_.Trim() } | Select-Object -Last 1
    throw "$name stopped right after starting. $reason Details: $errors"
}

# Mosquitto creates its log so that only SYSTEM can read it. The log shipper and the panel need it too.
function LogReadable {
    try { [IO.File]::Open($BrokerLog, 'Open', 'Read', 'ReadWrite, Delete').Close(); $true } catch { $false }
}

function SameFile([string]$A, [string]$B) {
    try { (Get-FileHash -LiteralPath $A).Hash -eq (Get-FileHash -LiteralPath $B).Hash } catch { $false }
}

# Everything that needs administrator rights. An empty list means nothing to change.
function AdminNeeds {
    $needs = @()
    if (-not (Get-Command ssh -ErrorAction SilentlyContinue)) { $needs += 'Windows OpenSSH client' }
    $rule = Get-NetFirewallRule -Name $RuleName -ErrorAction SilentlyContinue
    $right = $false
    if ($rule) {
        $port = $rule | Get-NetFirewallPortFilter
        $address = $rule | Get-NetFirewallAddressFilter
        $right = "$($rule.Enabled) $($rule.Direction) $($rule.Action) $($port.Protocol) $($port.LocalPort) $($address.LocalAddress)" -eq "True Inbound Allow TCP 8883 $HostIp" -and "$($address.RemoteAddress)" -like '192.168.56.0/*'
    }
    if (-not $right) { $needs += "Firewall rule $RuleName" }
    $hosts = Get-Content "$env:SystemRoot\System32\drivers\etc\hosts" -ErrorAction SilentlyContinue
    if (-not ($hosts -match ('^\s*' + [regex]::Escape($HostIp) + '\s+(\S+\s+)*' + [regex]::Escape($HostsName) + '(\s|$)'))) { $needs += "hosts entry $HostsName" }
    if (-not (Get-Service mosquitto -ErrorAction SilentlyContinue)) { $needs += 'Mosquitto' }
    $same = (SameFile "$Repo\deploy\broker\secure.conf" "$BrokerDir\mosquitto.conf") -and (SameFile "$Repo\deploy\broker\acl" "$BrokerData\acl")
    foreach ($file in @('ca.crt', 'broker.crt', 'broker.key', 'revoked.crl')) { $same = $same -and (SameFile "$Repo\.local\pki\$file" "$BrokerData\pki\$file") }
    if (-not $same) { $needs += 'Mosquitto configuration' }
    if (-not (PortOpen $HostIp 8883)) { $needs += 'Mosquitto listening on 8883' }
    if (-not (LogReadable)) { $needs += 'Mosquitto log access' }
    $needs
}

function RunAdmin {
    $needs = @(AdminNeeds)
    if (-not $needs) { Good 'Mosquitto, firewall rule and hosts entry already match'; return }
    Info "Administrator rights are needed for: $($needs -join ', ')"
    $proc = Start-Process powershell -Verb RunAs -PassThru -Wait -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File ""$PSCommandPath"" -Action admin -LabUser $LabUser"
    if ($proc.ExitCode) { throw "The administrator step failed. Details: $Base\admin.log" }
    $left = @(AdminNeeds)
    if ($left) { throw "Still not right after the administrator step: $($left -join ', '). Details: $Base\admin.log" }
    Good 'Mosquitto, firewall rule and hosts entry set'
}

function DoAdmin {
    if (-not (Get-Command ssh -ErrorAction SilentlyContinue)) {
        Step 'Installing the Windows OpenSSH client'
        Add-WindowsCapability -Online -Name 'OpenSSH.Client~~~~0.0.1.0' | Out-Null
    }
    Step 'Firewall rule'
    Get-NetFirewallRule -Name $RuleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    New-NetFirewallRule -Name $RuleName -DisplayName 'Greenhouse Lab MQTT host-only' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8883 -LocalAddress $HostIp -RemoteAddress '192.168.56.0/24' -Profile Any | Out-Null
    Good "TCP 8883 on $HostIp, only from 192.168.56.0/24"

    Step 'hosts entry'
    $hostsFile = "$env:SystemRoot\System32\drivers\etc\hosts"
    $lines = @(Get-Content $hostsFile)
    if ($lines -match ('^\s*[^#\s]+\s+(\S+\s+)*' + [regex]::Escape($HostsName) + '(\s|$)') -notmatch [regex]::Escape($HostIp)) { throw "$HostsName already points to another address in $hostsFile" }
    if (-not ($lines -match ('^\s*' + [regex]::Escape($HostIp) + '\s.*' + [regex]::Escape($HostsName)))) { Add-Content -Path $hostsFile -Value "`r`n$HostIp $HostsName" -Encoding ASCII }
    Good "$HostIp $HostsName"

    Step 'Mosquitto'
    if (-not (Get-Service mosquitto -ErrorAction SilentlyContinue)) {
        if (-not (Test-Path "$BrokerDir\mosquitto.exe")) {
            $install = @('install', '--id', 'EclipseFoundation.Mosquitto', '--exact', '--silent', '--accept-source-agreements', '--accept-package-agreements')
            & winget @install --version $MosquittoVersion
            if ($LASTEXITCODE) { Warn "Version $MosquittoVersion is not available, installing the newest one"; & winget @install }
            if (-not (Test-Path "$BrokerDir\mosquitto.exe")) { throw 'Mosquitto was not installed. Install it from https://mosquitto.org/download/ and run 1_Setup.bat again.' }
        }
        if (-not (Get-Service mosquitto -ErrorAction SilentlyContinue)) { & "$BrokerDir\mosquitto.exe" install }
    }
    $conf = "$BrokerDir\mosquitto.conf"
    if ((Test-Path $conf) -and -not (Test-Path "$conf.before-greenhouse")) { Copy-Item $conf "$conf.before-greenhouse" }
    Set-Service mosquitto -StartupType Automatic
    # At boot the service can start before the Host-Only adapter has its address: let Windows try again
    & sc.exe failure mosquitto reset= 86400 actions= restart/10000/restart/10000/restart/30000 | Out-Null
    & sc.exe failureflag mosquitto 1 | Out-Null
    & (Join-Path $Repo 'scripts\configure-secure-broker.ps1')
    for ($i = 0; $i -lt 10 -and -not (PortOpen $HostIp 8883); $i++) { Start-Sleep 1 }
    if (-not (PortOpen $HostIp 8883)) { throw "Mosquitto runs but does not listen on ${HostIp}:8883. See $BrokerLog" }
    & icacls $BrokerLog /grant "*${LabUser}:R" | Out-Null
    if ($LASTEXITCODE) { throw "Could not give your account read access to $BrokerLog" }
    Good "Mosquitto listens on ${HostIp}:8883 with mutual TLS"
}

function CheckLaptop {
    Step '1. This laptop'
    if ([Environment]::OSVersion.Version.Build -lt 22000) { Warn 'Made for Windows 11. Windows 10 is not tested.' }
    if (-not (Test-Path -LiteralPath $VBoxManage)) { throw 'VirtualBox is not installed. Get version 7.2 or newer from https://www.virtualbox.org/ and run 1_Setup.bat again.' }
    $version = [version](((VBox --version) -join '') -replace '[^\d.].*$', '')
    if ($version -lt [version]'7.2') { throw "VirtualBox $version is too old for this VM. Install 7.2 or newer." }
    Good "VirtualBox $version (original laptop: 7.2.22)"
    $system = Get-CimInstance Win32_ComputerSystem
    $ram = [math]::Round($system.TotalPhysicalMemory / 1GB)
    if ($ram -lt 8) { Warn "$ram GB RAM. The VM alone takes 3 GB, so close other programs." } else { Good "$ram GB RAM" }
    if ($system.NumberOfLogicalProcessors -lt 4) { throw 'The VM needs 4 processor threads.' }
    $cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
    if (-not $system.HypervisorPresent -and -not $cpu.VirtualizationFirmwareEnabled) { throw 'Virtualization (Intel VT-x or AMD-V) is off. Turn it on in the BIOS/UEFI settings.' }
    if ($system.HypervisorPresent) { Info 'Hyper-V is active on this laptop. The VM works, but can run slower.' }
    $clash = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -like '192.168.56.*' -and (Get-NetAdapter -InterfaceIndex $_.InterfaceIndex -ErrorAction SilentlyContinue).InterfaceDescription -notlike 'VirtualBox*' })
    if ($clash) { throw "Another network already uses 192.168.56.x: $($clash[0].InterfaceAlias). Disconnect it first." }
}

function Unpack([string]$Name, [string]$Folder, [string]$Marker, [int]$NeedGB) {
    if (Test-Path -LiteralPath (Join-Path $Folder $Marker)) { Good "$Name is already unpacked"; return }
    $zip = Get-ChildItem -LiteralPath $Base -Filter "$Name*.zip" | Select-Object -First 1
    if (-not $zip) { throw "$Name.zip is missing. Put it in $Base" }
    $free = (Get-Item -LiteralPath $Base).PSDrive.Free / 1GB
    if ($free -lt $NeedGB) { throw "Not enough space: $NeedGB GB needed, $([math]::Round($free)) GB free" }
    $sums = Join-Path $Base 'SHA256SUMS.txt'
    if (Test-Path -LiteralPath $sums) {
        Info "Checking $($zip.Name)"
        $want = (Select-String -LiteralPath $sums -Pattern "^(\w{64})\s+$([regex]::Escape($Name))\.zip").Matches[0].Groups[1].Value
        if ((Get-FileHash -LiteralPath $zip.FullName).Hash -ne $want) { throw "$($zip.Name) is damaged or incomplete. Download it again." }
    }
    Info "Unpacking $($zip.Name)"
    & "$env:SystemRoot\System32\tar.exe" -xf $zip.FullName -C $Base
    if ($LASTEXITCODE -or -not (Test-Path -LiteralPath (Join-Path $Folder $Marker))) { throw "Unpacking $($zip.Name) failed" }
    Good "$Name unpacked"
}

function SetupPython {
    Step '3. Python'
    if (PythonWorks $Python 'import paho.mqtt, requests, cryptography') { Good 'Python environment works'; return }
    $candidates = @('py', 'python') + @(Get-ChildItem "$env:LOCALAPPDATA\Programs\Python\Python3*\python.exe", 'C:\Program Files\Python3*\python.exe' -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })
    $usable = 'import sys, venv; sys.exit(sys.version_info < (3, 11))'
    $system = $candidates | Where-Object { PythonWorks $_ $usable } | Select-Object -First 1
    if (-not $system) {
        Info 'Installing Python 3.13'
        & winget install --id Python.Python.3.13 --exact --scope user --silent --accept-source-agreements --accept-package-agreements
        $system = Get-ChildItem "$env:LOCALAPPDATA\Programs\Python\Python313*\python.exe" -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName
        if (-not $system) { throw 'Python was not installed. Install Python 3.13 from https://www.python.org/ and run 1_Setup.bat again.' }
    }
    & $system -m venv (Join-Path $Repo '.local')
    if ($LASTEXITCODE) { throw 'Could not create the Python environment' }
    & $Python -m pip install --quiet --disable-pip-version-check -r (Join-Path $Repo 'requirements.txt')
    if ($LASTEXITCODE) { throw 'Could not install the Python packages. Check the internet connection.' }
    Good 'Python environment created'
}

function ProtectKey {
    # OpenSSH refuses a private key that other accounts can read
    & icacls (Join-Path $Repo '.local\lab-admin') /inheritance:r /grant:r "$([Security.Principal.WindowsIdentity]::GetCurrent().Name):F" | Out-Null
    if ($LASTEXITCODE) { throw 'Could not protect the SSH key. Use a folder on an NTFS drive, such as C:.' }
}

function SetupNetwork {
    Step '4. Host-Only network'
    if (-not (AdapterName)) {
        Info "Creating a Host-Only adapter at $HostIp. Accept the Windows prompt."
        $out = (VBox hostonlyif create) -join ' '
        if ($out -notmatch "Interface '([^']+)' was successfully created") { throw "Unexpected answer from VirtualBox: $out" }
        VBox hostonlyif ipconfig $Matches[1] --ip $HostIp --netmask 255.255.255.0 | Out-Null
    }
    for ($i = 0; $i -lt 15 -and -not (Get-NetIPAddress -IPAddress $HostIp -ErrorAction SilentlyContinue); $i++) { Start-Sleep 1 }
    if (-not (Get-NetIPAddress -IPAddress $HostIp -ErrorAction SilentlyContinue)) { throw "Windows did not give the adapter the address $HostIp. Restart the laptop and run 1_Setup.bat again." }
    Good "'$(AdapterName)' has $HostIp/24"
}

function SetupVm {
    Step '5. Virtual machine'
    $file = Join-Path $VmDir "$Vm.vbox"
    if (-not (VmRegistered)) { VBox registervm $file | Out-Null; Good 'VM added to VirtualBox' }
    elseif ((VmInfo 'CfgFile') -ne $file) { throw "VirtualBox already has another VM named ${Vm}: $(VmInfo 'CfgFile')" }
    $adapter = AdapterName
    if ((VmInfo 'VMState') -eq 'poweroff') { VBox modifyvm $Vm --nic2 hostonly --hostonlyadapter2 $adapter --vrde off | Out-Null }
    elseif ((VmInfo 'hostonlyadapter2') -ne $adapter) { throw 'The VM is on another Host-Only adapter. Shut it down and run 1_Setup.bat again.' }
    Good "VM network card 2 is on '$adapter'"
    Good "$(VmInfo 'memory') MB RAM, $(VmInfo 'cpus') processors, paravirtualization $(VmInfo 'paravirtprovider')"
}

function StartLab {
    Step 'Starting'
    if (-not (Get-NetIPAddress -IPAddress $HostIp -ErrorAction SilentlyContinue)) { throw "No network adapter has $HostIp. Run 1_Setup.bat." }
    if (-not (PortOpen $HostIp 8883) -or -not (LogReadable)) { RunAdmin }
    Good "Mosquitto on ${HostIp}:8883"
    if ((VmInfo 'VMState') -ne 'running') { Info 'Starting the VM. The first start takes a few minutes.'; VBox startvm $Vm --type gui | Out-Null }
    $limit = (Get-Date).AddMinutes(8)
    while ("$(InVm 'echo ready')" -ne 'ready') {
        if ((Get-Date) -gt $limit) { throw "No SSH login to $VmIp after 8 minutes. Look at the VM window. SETUP.md has the fixes." }
        Start-Sleep 5
    }
    Good "SSH to labadmin@$VmIp"
    while ($true) {
        $active = @(InVm "systemctl is-active $($Services -join ' ')" | Where-Object { $_ -eq 'active' }).Count
        $containers = [int]"$(InVm 'sudo docker ps -q | wc -l')"
        if ($active -eq $Services.Count -and $containers -ge 3) { break }
        if ((Get-Date) -gt $limit) { throw "Only $active of $($Services.Count) VM services and $containers of 3 containers run. SETUP.md has the fixes." }
        Start-Sleep 5
    }
    Good "$active VM services and $containers containers"
    $drift = [math]::Abs([DateTimeOffset]::UtcNow.ToUnixTimeSeconds() - [long]"$(InVm 'date +%s')")
    if ($drift -gt 30) { Warn "The VM clock is $drift s away from Windows. Certificates and graphs can fail." }

    $bind = if ($Lan) { '0.0.0.0' } else { '127.0.0.1' }
    if (-not (Tunnel)) { StartHidden 'ssh' (@('-N', '-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=30', '-L', "${bind}:3000:127.0.0.1:3000", '-L', "${bind}:1880:127.0.0.1:1880") + $SshOptions + "labadmin@$VmIp") }
    Good 'SSH tunnel for Grafana and Node-RED'
    if (-not (Shipper)) { StartHidden $Python @('src/logshipper.py', '--log', 'C:/ProgramData/greenhouse-lab/mosquitto.log', '--host', $HostIp, '--port', '8883', '--topic-host', 'windows', '--ca', '.local/pki/ca.crt', '--cert', '.local/pki/logshipper.crt', '--key', '.local/pki/logshipper.key') }
    Good 'Log shipper'
    if (-not (Panel)) { StartHidden $Python (@('src/control_panel/server.py') + $(if ($Lan) { '--lan' })) }
    for ($i = 0; $i -lt 20 -and -not (PortOpen '127.0.0.1' 8788); $i++) { Start-Sleep 1 }
    Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:8788/api/control' -ContentType 'application/json' -Body '{"target":"all","action":"start"}' | Out-Null
    for ($i = 0; $i -lt 30; $i++) {
        $forwarded = (Invoke-RestMethod 'http://127.0.0.1:8788/api/state').bridge.forwarded
        if ($forwarded -ge 2) { break }
        Start-Sleep 1
    }
    if ($forwarded -lt 2) { throw 'The panel runs, but no reading reached Mobius. Run 4_Check.bat.' }
    Good "Readings reach Mobius ($forwarded so far)"
    Start-Process 'http://127.0.0.1:8788'
    Write-Host ''; Write-Host 'Running at http://127.0.0.1:8788' -ForegroundColor Green
}

function StopLab {
    Step 'Stopping'
    if (Panel) { try { Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:8788/api/control' -ContentType 'application/json' -Body '{"target":"all","action":"stop"}' | Out-Null } catch { } }
    foreach ($proc in @(Panel) + @(Shipper) + @(Tunnel)) { Stop-Process -Id $proc.ProcessId -Force -ErrorAction SilentlyContinue }
    Good 'Panel, sensors, bridge, log shipper and tunnel stopped'
    if ((VmInfo 'VMState') -eq 'running') {
        InVm 'sudo systemctl poweroff' | Out-Null
        $limit = (Get-Date).AddMinutes(4)
        while ((VmInfo 'VMState') -ne 'poweroff') {
            if ((Get-Date) -gt $limit) { throw 'The VM is still shutting down. Watch its window.' }
            Start-Sleep 3
        }
    }
    Good 'VM is off'
}

function CheckLab {
    Step 'Settings that must match'
    $rows = @(
        @('Host-Only adapter', "$HostIp", "$(if (AdapterName) { $HostIp } else { 'missing' })"),
        @('VM registered', 'yes', "$(if (VmRegistered) { 'yes' } else { 'no' })"))
    if (VmRegistered) {
        $rows += , @('VM memory, processors', '3072, 4', "$(VmInfo 'memory'), $(VmInfo 'cpus')")
        $rows += , @('VM card 1', 'nat', "$(VmInfo 'nic1')")
        $rows += , @('VM card 2', "hostonly on $(AdapterName)", "$(VmInfo 'nic2') on $(VmInfo 'hostonlyadapter2')")
        $rows += , @('VM state', 'running', "$(VmInfo 'VMState')")
    }
    $needs = @(AdminNeeds)
    foreach ($item in @("Firewall rule $RuleName", "hosts entry $HostsName", 'Mosquitto', 'Mosquitto configuration', 'Mosquitto listening on 8883', 'Mosquitto log access')) {
        $rows += , @($item, 'right', "$(if ($needs -contains $item) { 'wrong' } else { 'right' })")
    }
    $rows += , @('Plain MQTT 1883', 'closed', "$(if (PortOpen $HostIp 1883) { 'open' } else { 'closed' })")
    $rows += , @('VM SSH 22', 'open', "$(if (PortOpen $VmIp 22) { 'open' } else { 'closed' })")
    $rows += , @('VM nginx 8443', 'open', "$(if (PortOpen $VmIp 8443) { 'open' } else { 'closed' })")
    foreach ($item in @(@('Grafana 3000', 3000), @('Node-RED 1880', 1880), @('Control Panel 8788', 8788))) { $rows += , @($item[0], 'open', "$(if (PortOpen '127.0.0.1' $item[1]) { 'open' } else { 'closed' })") }
    $rows += , @('Python environment', 'works', "$(if (PythonWorks $Python 'import paho.mqtt, requests, cryptography') { 'works' } else { 'broken' })")
    $bad = 0
    foreach ($row in $rows) {
        if ($row[1] -eq $row[2]) { Good "$($row[0]): $($row[2])" } else { $bad++; Warn "$($row[0]): $($row[2]), expected $($row[1])" }
    }
    Write-Host ''
    if ($bad) { Write-Host "$bad setting(s) differ. 1_Setup.bat fixes settings, 2_Start.bat starts what is not running." -ForegroundColor Yellow } else { Write-Host 'Everything matches.' -ForegroundColor Green }
}

try {
    switch ($Action) {
        'setup' {
            CheckLaptop
            Step '2. Files'
            Unpack 'iotproject' $Repo 'README.md' 1
            Unpack 'iot_ubuntu_server' $VmDir "$Vm.vbox" 14
            ProtectKey
            SetupPython
            SetupNetwork
            SetupVm
            Step '6. Mosquitto, firewall and hosts'
            RunAdmin
            StartLab
        }
        'start' { StartLab }
        'stop' { StopLab }
        'check' { CheckLab }
        'admin' { Start-Transcript -Path (Join-Path $Base 'admin.log') -Force | Out-Null; try { DoAdmin } finally { Stop-Transcript | Out-Null } }
    }
} catch {
    Write-Host ''; Write-Host "  [STOP]  $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
