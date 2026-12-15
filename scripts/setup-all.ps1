<#
.SYNOPSIS
  Reproducible, phased setup and non-destructive verification for the Smart Greenhouse IoT Security Lab
  on Windows 11 + Oracle VirtualBox.

.DESCRIPTION
  Automates or dry-runs the full lab stack:
    - host:       Windows Mosquitto 8883 mTLS + ACL + CRL, Host-Only firewall rule, Python .local venv, EC P-256 PKI
    - vm:         Ubuntu 24.04.5 LTS VM (fixed 3072 MB RAM, 4 vCPUs, Hyper-V paravirt, NAT + Host-Only 192.168.56.10)
    - platform:   Mobius 3.0.1 + MySQL 8.0 (127.0.0.1:3306) + nginx mTLS 8443 + UFW/fail2ban/SSH/RBAC + ACPs + logshipper
    - monitoring: Docker Compose (InfluxDB 2.7 30d, Node-RED 4, Grafana 11.4.0 + RBAC), SSH port-forwards, Control Panel
    - verify:     Non-destructive health, unit tests, and idempotency checks against host & VM

.EXAMPLE
  .\scripts\setup-all.ps1 -Phase all -DryRun
  .\scripts\setup-all.ps1 -Phase host -SkipExisting
  .\scripts\setup-all.ps1 -Phase verify
#>
[CmdletBinding()]
param(
    [ValidateSet('host', 'vm', 'platform', 'monitoring', 'verify', 'all')]
    [string]$Phase = 'all',
    [switch]$DryRun,
    [switch]$SkipExisting,
    [string]$VmName = 'iot_ubuntu_server',
    [string]$VmIp = '192.168.56.10',
    [string]$HostIp = '192.168.56.1',
    [string]$UbuntuIsoUrl = 'https://releases.ubuntu.com/24.04.5/ubuntu-24.04.5-live-server-amd64.iso',
    [string]$UbuntuIsoSha256 = ''
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path $PSScriptRoot -Parent
$LocalDir = Join-Path $Root '.local'
$PkiDir = Join-Path $LocalDir 'pki'
$VenvPy = Join-Path $LocalDir 'Scripts\python.exe'
$VBoxManage = 'C:\Program Files\Oracle\VirtualBox\VBoxManage.exe'
$SshKey = Join-Path $LocalDir 'lab-admin'
$KnownHosts = Join-Path $LocalDir 'known_hosts'

function Write-Step([string]$Message) {
    Write-Host "`n==> $Message" -ForegroundColor Cyan
}

function Invoke-Action([string]$Description, [scriptblock]$Action) {
    if ($DryRun) {
        Write-Host "  [DRY-RUN] $Description" -ForegroundColor Yellow
        return
    }
    Write-Host "  [RUN] $Description" -ForegroundColor Green
    & $Action
}

function Test-IsAdmin {
    $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Invoke-Preflight {
    Write-Step "Preflight checks"
    $os = Get-CimInstance Win32_OperatingSystem
    $ramGb = [math]::Round($os.TotalVisibleMemorySize / 1MB, 1)
    $isAdmin = Test-IsAdmin
    $hasVBox = Test-Path -LiteralPath $VBoxManage
    $pyCmd = Get-Command python -ErrorAction SilentlyContinue

    Write-Host ("  OS:         {0} (Build {1})" -f $os.Caption, $os.BuildNumber)
    Write-Host ("  Host RAM:   {0} GB (VM fixed at 3072 MB / 4 vCPUs)" -f $ramGb)
    Write-Host ("  Admin/UAC:  {0}" -f $isAdmin)
    Write-Host ("  VBoxManage: {0}" -f $(if ($hasVBox) { $VBoxManage } else { 'NOT FOUND' }))
    Write-Host ("  Python 3:   {0}" -f $(if ($pyCmd) { $pyCmd.Source } else { 'NOT FOUND' }))

    if ($ramGb -lt 8) {
        Write-Warning "Host has less than 8 GB RAM; running Windows + 3072 MB Ubuntu VM may be tight."
    }
    if (-not $DryRun -and ($Phase -in @('host', 'all')) -and -not $isAdmin) {
        throw "Administrator privileges are required to configure Mosquitto and Windows Firewall. Re-run elevated or pass -DryRun."
    }
    if (-not $DryRun -and ($Phase -in @('vm', 'all')) -and -not $hasVBox) {
        throw "VirtualBox VBoxManage.exe not found at '$VBoxManage'. Install Oracle VirtualBox first."
    }
    if (-not $DryRun -and -not $pyCmd -and -not (Test-Path -LiteralPath $VenvPy)) {
        throw "Python 3 not found on PATH and '$VenvPy' does not exist."
    }
}

function Invoke-HostPhase {
    Write-Step "Phase: host (Mosquitto 8883 mTLS + ACL/CRL, Firewall, Python venv, PKI)"

    # 1. Python .local venv
    if ((Test-Path -LiteralPath $VenvPy) -and $SkipExisting) {
        Write-Host "  [SKIP] Python venv already exists at $VenvPy"
    } elseif (-not (Test-Path -LiteralPath $VenvPy)) {
        Invoke-Action "Create Python venv in .local and install requirements.txt" {
            python -m venv $LocalDir
            & $VenvPy -m pip install --upgrade pip
            & $VenvPy -m pip install -r (Join-Path $Root 'requirements.txt')
        }
    } else {
        Write-Host "  [OK] Python venv present at $VenvPy"
    }

    # 2. Eclipse Mosquitto
    $mosqExe = 'C:\Program Files\mosquitto\mosquitto.exe'
    if (Test-Path -LiteralPath $mosqExe) {
        Write-Host "  [OK] Eclipse Mosquitto already installed at $mosqExe"
    } else {
        Invoke-Action "Install Eclipse Mosquitto via winget" {
            winget install --id EclipseFoundation.Mosquitto --exact --accept-source-agreements --accept-package-agreements
        }
    }

    # 3. Host-Only adapter check
    $hostOnly = Get-NetIPAddress -IPAddress $HostIp -ErrorAction SilentlyContinue
    if ($hostOnly) {
        Write-Host "  [OK] VirtualBox Host-Only adapter active on $HostIp"
    } else {
        Write-Warning "Host-Only IP $HostIp not found. Create/configure VirtualBox Host-Only Network (192.168.56.1/24) before starting VM."
    }

    # 4. Scoped Windows Firewall rule
    $fwRule = Get-NetFirewallRule -Name 'GreenhouseLab-MQTT-HostOnly' -ErrorAction SilentlyContinue
    if ($fwRule) {
        Write-Host "  [OK] Firewall rule GreenhouseLab-MQTT-HostOnly exists"
    } else {
        Invoke-Action "Create scoped Host-Only firewall rule GreenhouseLab-MQTT-HostOnly (TCP 8883)" {
            New-NetFirewallRule -Name 'GreenhouseLab-MQTT-HostOnly' `
                -DisplayName 'Greenhouse Lab MQTT host-only' `
                -Direction Inbound -Action Allow -Protocol TCP `
                -LocalAddress $HostIp -RemoteAddress '192.168.56.0/24' `
                -LocalPort 8883 -Profile Any | Out-Null
        }
    }

    # 5. Fresh EC P-256 PKI + CRL (NEVER overwrite existing .local/pki)
    if (Test-Path -LiteralPath (Join-Path $PkiDir 'ca.crt')) {
        Write-Host "  [OK] Existing PKI detected in .local/pki (preserving existing CA/keys)"
    } else {
        Invoke-Action "Generate fresh EC P-256 PKI with SKI/AKI and empty CRL in .local/pki" {
            Push-Location $Root
            try {
                & $VenvPy scripts\generate_pki.py
                & $VenvPy scripts\manage_crl.py
            } finally { Pop-Location }
        }
    }

    # 6. Secure Mosquitto 8883 mTLS + ACL + CRL
    if ($SkipExisting -and (Test-NetConnection -ComputerName $HostIp -Port 8883 -InformationLevel Quiet -WarningAction SilentlyContinue)) {
        Write-Host "  [SKIP] Mosquitto 8883 already active on $HostIp"
    } else {
        Invoke-Action "Deploy secure Mosquitto 8883 mTLS + ACL + CRL via scripts/configure-secure-broker.ps1" {
            & (Join-Path $Root 'scripts\configure-secure-broker.ps1')
        }
    }
}

function Invoke-VmPhase {
    Write-Step "Phase: vm (Ubuntu 24.04.5 LTS, fixed 3072 MB RAM / 4 vCPUs, Hyper-V paravirt)"

    $vmExists = $false
    if (Test-Path -LiteralPath $VBoxManage) {
        $vms = & $VBoxManage list vms 2>$null
        $vmExists = ($vms -match ('"' + [regex]::Escape($VmName) + '"'))
    }

    if ($vmExists) {
        Write-Host "  [OK] VM '$VmName' already exists (preserving existing VM; never wiping live VM)"
        if ($SkipExisting) { return }
        Invoke-Action "Verify VM '$VmName' stays at 3072 MB RAM / 4 vCPUs / Hyper-V paravirt" {
            $info = & $VBoxManage showvminfo $VmName --machinereadable
            $mem = ($info | Where-Object { $_ -match '^memory=' }) -replace '^memory=', ''
            $cpus = ($info | Where-Object { $_ -match '^cpus=' }) -replace '^cpus=', ''
            Write-Host "    Observed allocation: ${mem} MB RAM, ${cpus} vCPUs"
        }
        return
    }

    $dlDir = Join-Path $LocalDir 'downloads'
    $isoPath = Join-Path $dlDir 'ubuntu-24.04.5-live-server-amd64.iso'
    if (-not (Test-Path -LiteralPath $isoPath)) {
        Invoke-Action "Download Ubuntu 24.04.5 LTS Server ISO to $isoPath" {
            New-Item -ItemType Directory -Path $dlDir -Force | Out-Null
            Invoke-WebRequest -Uri $UbuntuIsoUrl -OutFile $isoPath -UseBasicParsing
            if ($UbuntuIsoSha256) {
                $actual = (Get-FileHash -Path $isoPath -Algorithm SHA256).Hash
                if ($actual -ne $UbuntuIsoSha256.ToUpperInvariant()) {
                    throw "ISO SHA256 mismatch! Expected $UbuntuIsoSha256, got $actual"
                }
            }
        }
    }

    Invoke-Action "Create VirtualBox VM '$VmName' (3072 MB RAM, 4 vCPUs, Hyper-V paravirt, NAT + Host-Only)" {
        & $VBoxManage createvm --name $VmName --ostype Ubuntu_64 --register
        & $VBoxManage modifyvm $VmName `
            --memory 3072 --cpus 4 --paravirtprovider hyperv `
            --ioapic on --x2apic on --hpet on `
            --nic1 nat --nic2 hostonly --hostonlyadapter2 'VirtualBox Host-Only Ethernet Adapter' `
            --vrde on --vrdeaddress 127.0.0.1
        $vdiPath = Join-Path $HOME "VirtualBox VMs\$VmName\$VmName.vdi"
        & $VBoxManage createmedium disk --filename $vdiPath --size 25600 --format VDI
        & $VBoxManage storagectl $VmName --name 'SATA' --add sata --controller IntelAhci
        & $VBoxManage storageattach $VmName --storagectl 'SATA' --port 0 --device 0 --type hdd --medium $vdiPath
        & $VBoxManage storagectl $VmName --name 'IDE' --add ide
        & $VBoxManage storageattach $VmName --storagectl 'IDE' --port 0 --device 0 --type dvddrive --medium $isoPath
    }

    Invoke-Action "Run unattended Ubuntu 24.04.5 autoinstall via scripts/install-ubuntu.ps1" {
        & (Join-Path $Root 'scripts\install-ubuntu.ps1') -IsoPath $isoPath
    }
}

function Invoke-PlatformPhase {
    Write-Step "Phase: platform (Mobius 3.0.1, MySQL, nginx mTLS 8443, UFW/fail2ban/RBAC, ACPs, logshipper)"
    $sshBase = @('-i', $SshKey, '-o', 'HostKeyAlias=greenhouse-installed', '-o', "UserKnownHostsFile=$KnownHosts", '-o', 'StrictHostKeyChecking=accept-new')

    Invoke-Action "Transfer deploy/platform/* and non-CA PKI certs (NEVER ca.key) to ${VmIp}" {
        & ssh @sshBase "labadmin@$VmIp" "mkdir -p ~/platform ~/pki"
        & scp @sshBase (Join-Path $Root 'deploy\platform\*') "labadmin@${VmIp}:~/platform/"
        foreach ($f in @('ca.crt', 'platform.crt', 'platform.key', 'revoked.crl', 'logshipper.crt', 'logshipper.key')) {
            & scp @sshBase (Join-Path $PkiDir $f) "labadmin@${VmIp}:~/pki/"
        }
    }

    Invoke-Action "Run bootstrap.sh install + secure, provision_resources.py, and enable greenhouse-logshipper.service on ${VmIp}" {
        & ssh @sshBase "labadmin@$VmIp" "chmod +x ~/platform/bootstrap.sh && sudo ~/platform/bootstrap.sh install && sudo ~/platform/bootstrap.sh secure"
        & ssh @sshBase "labadmin@$VmIp" "sudo cp ~/platform/greenhouse-logshipper.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now greenhouse-logshipper.service"
    }
}

function Invoke-MonitoringPhase {
    Write-Step "Phase: monitoring (Docker Compose InfluxDB 2.7/Node-RED 4/Grafana 11.4.0, port-forwards, Control Panel)"
    $sshBase = @('-i', $SshKey, '-o', 'HostKeyAlias=greenhouse-installed', '-o', "UserKnownHostsFile=$KnownHosts", '-o', 'StrictHostKeyChecking=accept-new')

    Invoke-Action "Sync deploy/monitoring/* and dashboard mTLS cert to ${VmIp}:~/monitoring/ and bring up Docker Compose" {
        & ssh @sshBase "labadmin@$VmIp" "mkdir -p ~/monitoring/certs"
        & scp @sshBase -r (Join-Path $Root 'deploy\monitoring\*') "labadmin@${VmIp}:~/monitoring/"
        foreach ($f in @('ca.crt', 'dashboard.crt', 'dashboard.key')) {
            & scp @sshBase (Join-Path $PkiDir $f) "labadmin@${VmIp}:~/monitoring/certs/"
        }
        & ssh @sshBase "labadmin@$VmIp" "cd ~/monitoring && docker compose up -d"
    }

    Invoke-Action "Launch Control Panel on http://127.0.0.1:8788 if not already listening" {
        if (-not (Test-NetConnection -ComputerName '127.0.0.1' -Port 8788 -InformationLevel Quiet -WarningAction SilentlyContinue)) {
            Start-Process -FilePath $VenvPy -ArgumentList (Join-Path $Root 'src\control_panel\server.py') -WindowStyle Hidden
        }
    }
}

function Invoke-VerifyPhase {
    Write-Step "Phase: verify (Non-destructive health, ports, and unit tests)"

    $p1883 = Test-NetConnection -ComputerName $HostIp -Port 1883 -InformationLevel Quiet -WarningAction SilentlyContinue
    $p8883 = Test-NetConnection -ComputerName $HostIp -Port 8883 -InformationLevel Quiet -WarningAction SilentlyContinue
    $p8443 = Test-NetConnection -ComputerName $VmIp -Port 8443 -InformationLevel Quiet -WarningAction SilentlyContinue
    $p7579 = Test-NetConnection -ComputerName $VmIp -Port 7579 -InformationLevel Quiet -WarningAction SilentlyContinue
    $p3000 = Test-NetConnection -ComputerName '127.0.0.1' -Port 3000 -InformationLevel Quiet -WarningAction SilentlyContinue
    $p8788 = Test-NetConnection -ComputerName '127.0.0.1' -Port 8788 -InformationLevel Quiet -WarningAction SilentlyContinue

    Write-Host ("  Mosquitto 1883 closed: {0}" -f (-not $p1883))
    Write-Host ("  Mosquitto 8883 open:   {0}" -f $p8883)
    Write-Host ("  Platform 8443 open:    {0}" -f $p8443)
    Write-Host ("  Mobius 7579 blocked:   {0}" -f (-not $p7579))
    Write-Host ("  Grafana 3000 tunnel:   {0}" -f $p3000)
    Write-Host ("  Control Panel 8788:    {0}" -f $p8788)

    if (Test-Path -LiteralPath $VenvPy) {
        Invoke-Action "Run offline Python unit tests (tests/)" {
            Push-Location $Root
            try {
                & $VenvPy -m unittest discover -s tests -v
                if ($LASTEXITCODE) { throw "Python unit tests failed" }
            } finally { Pop-Location }
        }
    }
}

Invoke-Preflight

switch ($Phase) {
    'host'       { Invoke-HostPhase }
    'vm'         { Invoke-VmPhase }
    'platform'   { Invoke-PlatformPhase }
    'monitoring' { Invoke-MonitoringPhase }
    'verify'     { Invoke-VerifyPhase }
    'all' {
        Invoke-HostPhase
        Invoke-VmPhase
        Invoke-PlatformPhase
        Invoke-MonitoringPhase
        Invoke-VerifyPhase
    }
}

Write-Host "`nDone (Phase=$Phase, DryRun=$DryRun)." -ForegroundColor Cyan
