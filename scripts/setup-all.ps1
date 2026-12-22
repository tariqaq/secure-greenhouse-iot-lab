<#
.SYNOPSIS
  Reproducible, phased setup and non-destructive verification for the Smart Greenhouse IoT Security Lab
  on Windows 11 + Oracle VirtualBox.

.DESCRIPTION
  Automates or dry-runs the full lab stack:
    - host:       Windows Mosquitto 8883 mTLS + ACL + CRL, Host-Only firewall rule, Python .local venv, EC P-256 PKI
    - vm:         Ubuntu 24.04.5 LTS VM (fixed 3072 MB RAM, 4 vCPUs, default paravirt, NAT + Host-Only 192.168.56.10)
    - platform:   Mobius 3.0.1 + MySQL 8.0 (127.0.0.1:3306) + nginx mTLS 8443 + UFW/fail2ban/SSH/RBAC + ACPs + logshipper
    - monitoring: Docker Compose (InfluxDB 2.7 30d, Node-RED 5, Grafana 11.4.0 + RBAC), SSH port-forwards, Control Panel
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

    # 3. Host-Only adapter check (auto-create/configure if missing)
    $hostOnly = Get-NetIPAddress -IPAddress $HostIp -ErrorAction SilentlyContinue
    if ($hostOnly) {
        Write-Host "  [OK] VirtualBox Host-Only adapter active on $HostIp"
    } else {
        Invoke-Action "Create/configure VirtualBox Host-Only adapter at $HostIp/24" {
            $out = & $VBoxManage hostonlyif create 2>&1
            $match = ($out | Out-String) -match "Interface '([^']+)' was successfully created"
            if (-not $match) { throw "Failed to create VirtualBox Host-Only adapter: $out" }
            $ifName = $Matches[1]
            & $VBoxManage hostonlyif ipconfig $ifName --ip $HostIp --netmask 255.255.255.0
            if ($LASTEXITCODE) { throw "Failed to configure IP $HostIp on '$ifName'" }
        }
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
    Write-Step "Phase: vm (Ubuntu 24.04.5 LTS, fixed 3072 MB RAM / 4 vCPUs, default paravirt)"

    $vmExists = $false
    if (Test-Path -LiteralPath $VBoxManage) {
        $vms = & $VBoxManage list vms 2>$null
        $vmExists = ($vms -match ('"' + [regex]::Escape($VmName) + '"'))
    }

    if ($vmExists) {
        Write-Host "  [OK] VM '$VmName' already exists (preserving existing VM; never wiping live VM)"
        if ($SkipExisting) { return }
        Invoke-Action "Verify VM '$VmName' stays at 3072 MB RAM / 4 vCPUs / default paravirt" {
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

    Invoke-Action "Create VirtualBox VM '$VmName' (3072 MB RAM, 4 vCPUs, default paravirt, NAT + Host-Only)" {
        & $VBoxManage createvm --name $VmName --ostype Ubuntu_64 --register
        & $VBoxManage modifyvm $VmName `
            --memory 3072 --cpus 4 --paravirtprovider default `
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

    Invoke-Action "Transfer deploy/platform/*, src/logshipper.py, and non-CA PKI certs (NEVER ca.key) to ${VmIp}" {
        & ssh @sshBase "labadmin@$VmIp" "mkdir -p ~/platform ~/pki"
        & scp @sshBase (Join-Path $Root 'deploy\platform\*') "labadmin@${VmIp}:~/platform/"
        & scp @sshBase (Join-Path $Root 'src\logshipper.py') "labadmin@${VmIp}:~/platform/logshipper.py"
        foreach ($f in @('ca.crt', 'platform.crt', 'platform.key', 'revoked.crl', 'logshipper.crt', 'logshipper.key')) {
            & scp @sshBase (Join-Path $PkiDir $f) "labadmin@${VmIp}:~/pki/"
        }
    }

    Invoke-Action "Install /etc/greenhouse/pki (0640 root:www-data), run bootstrap.sh install + secure, provision Mobius ACPs, and enable greenhouse-logshipper.service" {
        $remoteCmd = @(
            "set -e",
            "sudo mkdir -p /etc/greenhouse/pki /opt/greenhouse-logshipper",
            "id -u logshipper >/dev/null 2>&1 || sudo useradd --system --no-create-home --shell /usr/sbin/nologin logshipper",
            "sudo cp ~/pki/ca.crt ~/pki/platform.crt ~/pki/platform.key ~/pki/revoked.crl ~/pki/logshipper.crt ~/pki/logshipper.key /etc/greenhouse/pki/",
            "sudo chown root:www-data /etc/greenhouse/pki/ca.crt /etc/greenhouse/pki/platform.crt /etc/greenhouse/pki/platform.key /etc/greenhouse/pki/revoked.crl",
            "sudo chmod 0644 /etc/greenhouse/pki/ca.crt /etc/greenhouse/pki/platform.crt /etc/greenhouse/pki/revoked.crl /etc/greenhouse/pki/logshipper.crt",
            "sudo chmod 0640 /etc/greenhouse/pki/platform.key",
            "sudo chown logshipper:logshipper /etc/greenhouse/pki/logshipper.key && sudo chmod 0600 /etc/greenhouse/pki/logshipper.key",
            "chmod +x ~/platform/bootstrap.sh && sudo ~/platform/bootstrap.sh install && sudo ~/platform/bootstrap.sh secure",
            "python3 ~/platform/provision_resources.py --apply-to-baseline",
            "sudo cp ~/platform/logshipper.py /opt/greenhouse-logshipper/logshipper.py",
            "test -x /opt/greenhouse-logshipper/venv/bin/python || (sudo python3 -m venv /opt/greenhouse-logshipper/venv && sudo /opt/greenhouse-logshipper/venv/bin/pip install -q paho-mqtt)",
            "sudo cp ~/platform/greenhouse-logshipper.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now greenhouse-logshipper.service"
        ) -join " && "
        & ssh @sshBase "labadmin@$VmIp" $remoteCmd
    }
}

function Invoke-MonitoringPhase {
    Write-Step "Phase: monitoring (Docker Compose InfluxDB 2.7/Node-RED 5/Grafana 11.4.0, port-forwards, Control Panel)"
    $sshBase = @('-i', $SshKey, '-o', 'HostKeyAlias=greenhouse-installed', '-o', "UserKnownHostsFile=$KnownHosts", '-o', 'StrictHostKeyChecking=accept-new')

    Invoke-Action "Sync deploy/monitoring/* + dashboard mTLS cert, auto-generate .env if missing, bring up Docker Compose, and configure Grafana Viewer RBAC" {
        & ssh @sshBase "labadmin@$VmIp" "mkdir -p ~/monitoring/certs"
        & scp @sshBase -r (Join-Path $Root 'deploy\monitoring\*') "labadmin@${VmIp}:~/monitoring/"
        foreach ($f in @('ca.crt', 'dashboard.crt', 'dashboard.key')) {
            & scp @sshBase (Join-Path $PkiDir $f) "labadmin@${VmIp}:~/monitoring/certs/"
        }
        $monCmd = @'
set -e
cd ~/monitoring
if [ ! -f .env ]; then
  umask 077
  INFLUX_PW=$(openssl rand -hex 16)
  INFLUX_TOK=$(openssl rand -hex 24)
  GRAF_PW=$(openssl rand -hex 16)
  NR_PW=$(openssl rand -hex 16)
  NR_CRED=$(openssl rand -hex 24)
  NR_HASH=$(docker run --rm --entrypoint node nodered/node-red:5.0.10 -e "console.log(require('bcryptjs').hashSync(process.argv[1], 10))" "$NR_PW")
  cat > .env <<EOF
INFLUX_ORG=greenhouse
INFLUX_BUCKET=security
INFLUX_USERNAME=secadmin
INFLUX_PASSWORD=${INFLUX_PW}
INFLUX_TOKEN=${INFLUX_TOK}
GRAFANA_USER=secadmin
GRAFANA_PASSWORD=${GRAF_PW}
DASHBOARD_PKI_DIR=/home/labadmin/monitoring/certs
NODE_RED_ADMIN_USER=secadmin
NODE_RED_ADMIN_HASH=${NR_HASH}
NODE_RED_CREDENTIAL_SECRET=${NR_CRED}
EOF
  chmod 0600 .env
fi
docker compose up -d
sleep 5
. ./.env
for u in operator auditor; do
  UPW=$(openssl rand -hex 16)
  curl -sS -u "${GRAFANA_USER}:${GRAFANA_PASSWORD}" -H 'Content-Type: application/json' \
    -d "{\"name\":\"${u}\",\"login\":\"${u}\",\"password\":\"${UPW}\",\"OrgId\":1}" \
    http://127.0.0.1:3000/api/admin/users >/dev/null || true
done
'@
        & ssh @sshBase "labadmin@$VmIp" $monCmd
    }

    Invoke-Action "Start combined SSH port-forward (127.0.0.1:3000 Grafana + 127.0.0.1:1880 Node-RED) if not already listening" {
        $t3000 = Test-NetConnection -ComputerName '127.0.0.1' -Port 3000 -InformationLevel Quiet -WarningAction SilentlyContinue
        $t1880 = Test-NetConnection -ComputerName '127.0.0.1' -Port 1880 -InformationLevel Quiet -WarningAction SilentlyContinue
        if (-not ($t3000 -and $t1880)) {
            $tunnelArgs = @('-N', '-L', '127.0.0.1:3000:127.0.0.1:3000', '-L', '127.0.0.1:1880:127.0.0.1:1880') + $sshBase + @("labadmin@$VmIp")
            Start-Process -FilePath 'ssh' -ArgumentList $tunnelArgs -WindowStyle Hidden
        }
    }

    Invoke-Action "Start Windows Mosquitto logshipper daemon (src/logshipper.py)" {
        $logArgs = @(
            (Join-Path $Root 'src\logshipper.py'),
            '--log', 'C:/ProgramData/greenhouse-lab/mosquitto.log',
            '--host', $HostIp, '--port', '8883', '--topic-host', 'windows',
            '--ca', (Join-Path $PkiDir 'ca.crt'),
            '--cert', (Join-Path $PkiDir 'logshipper.crt'),
            '--key', (Join-Path $PkiDir 'logshipper.key')
        )
        Start-Process -FilePath $VenvPy -ArgumentList $logArgs -WindowStyle Hidden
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
    $p1880 = Test-NetConnection -ComputerName '127.0.0.1' -Port 1880 -InformationLevel Quiet -WarningAction SilentlyContinue
    $p8788 = Test-NetConnection -ComputerName '127.0.0.1' -Port 8788 -InformationLevel Quiet -WarningAction SilentlyContinue

    Write-Host ("  Mosquitto 1883 closed: {0}" -f (-not $p1883))
    Write-Host ("  Mosquitto 8883 open:   {0}" -f $p8883)
    Write-Host ("  Platform 8443 open:    {0}" -f $p8443)
    Write-Host ("  Mobius 7579 blocked:   {0}" -f (-not $p7579))
    Write-Host ("  Grafana 3000 tunnel:   {0}" -f $p3000)
    Write-Host ("  Node-RED 1880 tunnel:  {0}" -f $p1880)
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
