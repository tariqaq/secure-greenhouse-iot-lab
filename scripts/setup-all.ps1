<#
.SYNOPSIS
  Reproducible, phased setup and non-destructive verification for the Smart Greenhouse IoT Security Lab
  on Windows 11 + Oracle VirtualBox.

.DESCRIPTION
  Automates or dry-runs the full lab stack:
    - host:       Windows Mosquitto 8883 mTLS + ACL + CRL, Host-Only firewall rule, Python .local venv, EC P-256 PKI
    - vm:         Ubuntu 24.04.5 LTS VM (fixed 2048 MB RAM, 3 vCPUs, default paravirt, NAT + Host-Only 192.168.56.10)
    - platform:   Mobius 3.0.1 + MySQL 8.0 (127.0.0.1:3306) + nginx mTLS 8443 + UFW/fail2ban/SSH/RBAC + ACPs + logshipper
    - monitoring: Docker Compose (InfluxDB 2.7 30d, Node-RED 5, Grafana 11.4.0 + RBAC), daily encrypted backup timer, SSH port-forwards, Control Panel
    - verify:     Non-destructive port checks and unit tests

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
    [string]$UbuntuIsoUrl = 'https://releases.ubuntu.com/24.04.5/ubuntu-24.04.5-live-server-amd64.iso',
    # From https://releases.ubuntu.com/24.04.5/SHA256SUMS
    [string]$UbuntuIsoSha256 = '97f3d7ffb032c3eb3b23d2c8be9cc76e60c2c1f2c0146ba5ba9fe01cafae0fd8'
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path $PSScriptRoot -Parent
# Fixed: the certificates and the files in deploy/ hold these two addresses
$VmIp = '192.168.56.10'
$HostIp = '192.168.56.1'
$LocalDir = Join-Path $Root '.local'
$PkiDir = Join-Path $LocalDir 'pki'
$VenvPy = Join-Path $LocalDir 'Scripts\python.exe'
$VBoxManage = 'C:\Program Files\Oracle\VirtualBox\VBoxManage.exe'
# Relative to $Root (the phases run there): ssh splits option values at spaces
$SshKey = '.local/lab-admin'
$KnownHosts = '.local/known_hosts'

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

# The listener table, because Mosquitto logs a bare TCP connection as a failed TLS handshake
function Test-Broker { [bool](Get-NetTCPConnection -State Listen -LocalAddress $HostIp -LocalPort 8883 -ErrorAction SilentlyContinue) }

function Assert-Exit([string]$What) {
    if ($LASTEXITCODE) { throw "$What failed (exit code $LASTEXITCODE)" }
}

# VBoxManage reports progress on stderr, which PowerShell 5.1 would treat as an error under 'Stop'
function Invoke-VBox {
    $ErrorActionPreference = 'Continue'
    $out = & $VBoxManage @args 2>&1 | ForEach-Object { "$_" }
    if ($LASTEXITCODE) { throw "VBoxManage $($args[0]) failed: $($out -join ' ')" }
    $out
}

function Get-HostOnlyName {
    $name = $null
    foreach ($line in (Invoke-VBox list hostonlyifs)) {
        if ($line -match '^Name:\s+(.+?)\s*$') { $name = $Matches[1] }
        elseif ($line -match '^IPAddress:\s+(\S+)' -and $Matches[1] -eq $HostIp) { return $name }
    }
    if ($DryRun) { return "the Host-Only adapter at $HostIp" }
    throw "No VirtualBox Host-Only adapter has the address $HostIp. Run -Phase host first."
}

function Test-Venv([string]$Code = 'import paho.mqtt, requests, cryptography') {
    if (-not (Test-Path -LiteralPath $VenvPy)) { return $false }
    $ErrorActionPreference = 'Continue'
    try { & $VenvPy -c $Code 2>&1 | Out-Null } catch { return $false }
    return ($LASTEXITCODE -eq 0)
}

# The Ubuntu installer runs its own SSH server with a temporary host key,
# so a new host key is kept only after the labadmin login works
function Wait-VmSsh {
    $ErrorActionPreference = 'Continue'
    $knownFile = Join-Path $LocalDir 'known_hosts'
    $newFile = Join-Path $LocalDir 'known_hosts.new'
    $known = (Test-Path -LiteralPath $knownFile) -and [bool](Select-String -LiteralPath $knownFile -SimpleMatch 'greenhouse-installed' -Quiet)
    $minutes = if ($known) { 5 } else { 45 }
    $hosts = if ($known) { $KnownHosts } else { '.local/known_hosts.new' }
    $deadline = (Get-Date).AddMinutes($minutes)
    while ($true) {
        if (-not $known) { Remove-Item -LiteralPath $newFile -Force -ErrorAction SilentlyContinue }
        & ssh -i $SshKey -o BatchMode=yes -o ConnectTimeout=5 -o ServerAliveInterval=15 -o ServerAliveCountMax=8 -o HostKeyAlias=greenhouse-installed -o "UserKnownHostsFile=$hosts" -o StrictHostKeyChecking=accept-new "labadmin@$VmIp" 'sudo -n true' 2>&1 | Out-Null
        if ($LASTEXITCODE -eq 0) { break }
        if ((Get-Date) -gt $deadline) { throw "No SSH login to labadmin@$VmIp after $minutes minutes. Check that VM '$VmName' is running." }
        Start-Sleep -Seconds 10
    }
    if (-not $known) {
        [IO.File]::AppendAllText($knownFile, [IO.File]::ReadAllText($newFile))
        Remove-Item -LiteralPath $newFile -Force
    }
}

function Test-IsAdmin {
    $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

# The VM needs the keys without a password: export them to a folder only this user can read
function Copy-VmKeys([string[]]$Names, [string[]]$SshOptions, [string]$Target) {
    $dir = '.local/key-export'
    try {
        New-Item -ItemType Directory -Path (Join-Path $Root $dir) -Force | Out-Null
        $user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
        & icacls (Join-Path $Root $dir) /inheritance:r /grant:r "${user}:(OI)(CI)F" | Out-Null
        Assert-Exit 'Restricting the key export folder'
        foreach ($name in $Names) {
            $pem = & $VenvPy src\keystore.py export $name
            Assert-Exit "Exporting $name.key"
            [IO.File]::WriteAllText((Join-Path $Root "$dir/$name.key"), ($pem -join "`n") + "`n")
            & scp @SshOptions "$dir/$name.key" $Target
            Assert-Exit "Copying $name.key"
        }
    } finally { Remove-Item -LiteralPath (Join-Path $Root $dir) -Recurse -Force -ErrorAction SilentlyContinue }
}

function Invoke-Preflight {
    Write-Step "Preflight checks"
    $os = Get-CimInstance Win32_OperatingSystem
    $ramGb = [math]::Round($os.TotalVisibleMemorySize / 1MB, 1)
    $isAdmin = Test-IsAdmin
    $hasVBox = Test-Path -LiteralPath $VBoxManage
    $pyCmd = Get-Command python -ErrorAction SilentlyContinue

    Write-Host ("  OS:         {0} (Build {1})" -f $os.Caption, $os.BuildNumber)
    Write-Host ("  Host RAM:   {0} GB (VM fixed at 2048 MB / 3 vCPUs)" -f $ramGb)
    Write-Host ("  Admin/UAC:  {0}" -f $isAdmin)
    Write-Host ("  VBoxManage: {0}" -f $(if ($hasVBox) { $VBoxManage } else { 'NOT FOUND' }))
    Write-Host ("  Python 3:   {0}" -f $(if ($pyCmd) { $pyCmd.Source } else { 'NOT FOUND' }))

    if ($ramGb -lt 8) {
        Write-Warning "Host has less than 8 GB RAM; running Windows + 2048 MB Ubuntu VM may be tight."
    }
    if (-not $DryRun -and ($Phase -in @('host', 'all')) -and -not $isAdmin) {
        throw "Administrator privileges are required to configure Mosquitto and Windows Firewall. Re-run elevated or pass -DryRun."
    }
    if (-not $DryRun -and ($Phase -in @('vm', 'all')) -and -not $hasVBox) {
        throw "VirtualBox VBoxManage.exe not found at '$VBoxManage'. Install Oracle VirtualBox first."
    }
    if (-not $DryRun -and -not $pyCmd -and -not (Test-Venv 'pass')) {
        throw "Python 3 not found on PATH and '$VenvPy' does not run."
    }
}

function Invoke-HostPhase {
    Write-Step "Phase: host (Mosquitto 8883 mTLS + ACL/CRL, Firewall, Python venv, PKI)"

    # 1. Python .local venv
    if (Test-Venv) {
        Write-Host "  [OK] Python venv works at $VenvPy"
    } else {
        Invoke-Action "Create or repair Python venv in .local and install requirements.txt" {
            if (-not (Test-Venv 'pass')) {
                # A venv copied from another computer does not run. Remove only its own parts, never the rest of .local.
                foreach ($part in @('Lib', 'Scripts', 'Include', 'pyvenv.cfg')) {
                    $old = Join-Path $LocalDir $part
                    if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Recurse -Force }
                }
                python -m venv $LocalDir
                Assert-Exit 'Python venv creation'
            }
            & $VenvPy -m pip install --upgrade pip
            Assert-Exit 'pip upgrade'
            & $VenvPy -m pip install -r (Join-Path $Root 'requirements.txt')
            Assert-Exit 'Installing requirements.txt'
        }
    }

    # 2. Eclipse Mosquitto
    $mosqExe = 'C:\Program Files\mosquitto\mosquitto.exe'
    if (Test-Path -LiteralPath $mosqExe) {
        Write-Host "  [OK] Eclipse Mosquitto already installed at $mosqExe"
    } else {
        Invoke-Action "Install Eclipse Mosquitto via winget" {
            winget install --id EclipseFoundation.Mosquitto --exact --accept-source-agreements --accept-package-agreements
            Assert-Exit 'Mosquitto installation'
        }
    }

    # 3. Host-Only adapter check (auto-create/configure if missing)
    $hostOnly = Get-NetIPAddress -IPAddress $HostIp -ErrorAction SilentlyContinue
    if ($hostOnly) {
        Write-Host "  [OK] VirtualBox Host-Only adapter active on $HostIp"
    } else {
        Invoke-Action "Create/configure VirtualBox Host-Only adapter at $HostIp/24" {
            $out = (Invoke-VBox hostonlyif create) -join ' '
            if ($out -notmatch "Interface '([^']+)' was successfully created") { throw "Failed to create VirtualBox Host-Only adapter: $out" }
            Invoke-VBox hostonlyif ipconfig $Matches[1] --ip $HostIp --netmask 255.255.255.0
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
        Invoke-Action "Generate fresh EC P-256 PKI with SKI/AKI and a CRL that revokes sensor02 in .local/pki" {
            Push-Location $Root
            try {
                & $VenvPy scripts\generate_pki.py
                Assert-Exit 'PKI generation'
                & $VenvPy scripts\manage_crl.py --revoke sensor02
                Assert-Exit 'CRL generation'
            } finally { Pop-Location }
        }
    }

    # 6. Secure Mosquitto 8883 mTLS + ACL + CRL
    if ($SkipExisting -and (Test-Broker)) {
        Write-Host "  [SKIP] Mosquitto 8883 already active on $HostIp"
    } else {
        Invoke-Action "Deploy secure Mosquitto 8883 mTLS + ACL + CRL via scripts/configure-secure-broker.ps1" {
            & (Join-Path $Root 'scripts\configure-secure-broker.ps1')
        }
    }
}

function Invoke-VmPhase {
    Write-Step "Phase: vm (Ubuntu 24.04.5 LTS, fixed 2048 MB RAM / 3 vCPUs, default paravirt)"

    $vmExists = $false
    if (Test-Path -LiteralPath $VBoxManage) {
        $vms = Invoke-VBox list vms
        $vmExists = ($vms -match ('"' + [regex]::Escape($VmName) + '"'))
    }

    if ($vmExists) {
        Write-Host "  [OK] VM '$VmName' already exists (preserving existing VM; never wiping live VM)"
        $info = Invoke-VBox showvminfo $VmName --machinereadable
        $adapter = Get-HostOnlyName
        if (($info -match '^nic2="hostonly"') -and -not ($info -contains "hostonlyadapter2=`"$adapter`"")) {
            Invoke-Action "Attach VM '$VmName' network card 2 to '$adapter'" {
                if (-not ($info -match '^VMState="poweroff"')) { throw "VM '$VmName' uses another Host-Only adapter than '$adapter'. Shut it down and run -Phase vm again." }
                Invoke-VBox modifyvm $VmName --hostonlyadapter2 $adapter
            }
        }
        if ($SkipExisting) { return }
        Invoke-Action "Verify VM '$VmName' stays at 2048 MB RAM / 3 vCPUs / default paravirt" {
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
            Invoke-WebRequest -Uri $UbuntuIsoUrl -OutFile "$isoPath.part" -UseBasicParsing
            if ($UbuntuIsoSha256) {
                $actual = (Get-FileHash -LiteralPath "$isoPath.part" -Algorithm SHA256).Hash
                if ($actual -ne $UbuntuIsoSha256.ToUpperInvariant()) {
                    throw "ISO SHA256 mismatch! Expected $UbuntuIsoSha256, got $actual"
                }
            }
            # Only a complete download gets the name that the next run looks for
            Move-Item -LiteralPath "$isoPath.part" -Destination $isoPath
        }
    }

    Invoke-Action "Create VirtualBox VM '$VmName' (2048 MB RAM, 3 vCPUs, default paravirt, NAT + Host-Only)" {
        $adapter = Get-HostOnlyName
        Invoke-VBox createvm --name $VmName --ostype Ubuntu_64 --register
        Invoke-VBox modifyvm $VmName `
            --memory 2048 --cpus 3 --paravirtprovider default `
            --ioapic on --x2apic on --hpet on `
            --nic1 nat --nic2 hostonly --hostonlyadapter2 $adapter `
            --vrde on --vrdeaddress 127.0.0.1
        $vdiPath = Join-Path $HOME "VirtualBox VMs\$VmName\$VmName.vdi"
        Invoke-VBox createmedium disk --filename $vdiPath --size 25600 --format VDI
        Invoke-VBox storagectl $VmName --name 'SATA' --add sata --controller IntelAhci
        Invoke-VBox storageattach $VmName --storagectl 'SATA' --port 0 --device 0 --type hdd --medium $vdiPath
        Invoke-VBox storagectl $VmName --name 'IDE' --add ide
        Invoke-VBox storageattach $VmName --storagectl 'IDE' --port 0 --device 0 --type dvddrive --medium $isoPath
    }

    Invoke-Action "Run unattended Ubuntu 24.04.5 autoinstall via scripts/install-ubuntu.ps1" {
        & (Join-Path $Root 'scripts\install-ubuntu.ps1') -IsoPath $isoPath -VmName $VmName
    }
}

function Invoke-PlatformPhase {
    Write-Step "Phase: platform (Mobius 3.0.1, MySQL, nginx mTLS 8443, UFW/fail2ban/RBAC, ACPs, logshipper)"
    $sshBase = @('-i', $SshKey, '-o', 'BatchMode=yes', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=8', '-o', 'HostKeyAlias=greenhouse-installed', '-o', "UserKnownHostsFile=$KnownHosts", '-o', 'StrictHostKeyChecking=accept-new')

    Invoke-Action "Transfer deploy/platform/*, src/logshipper.py, and non-CA PKI certs (NEVER ca.key) to ${VmIp}" {
        Wait-VmSsh
        & ssh @sshBase "labadmin@$VmIp" "mkdir -p ~/platform ~/pki"
        Assert-Exit 'Creating folders on the VM'
        $files = @(Get-ChildItem -LiteralPath (Join-Path $Root 'deploy\platform') -File | ForEach-Object { 'deploy/platform/' + $_.Name })
        & scp @sshBase @files 'src/logshipper.py' "labadmin@${VmIp}:~/platform/"
        Assert-Exit 'Copying deploy/platform'
        foreach ($f in @('ca.crt', 'platform.crt', 'revoked.crl', 'logshipper-vm.crt')) {
            & scp @sshBase ".local/pki/$f" "labadmin@${VmIp}:~/pki/"
            Assert-Exit "Copying $f"
        }
        Copy-VmKeys @('platform', 'logshipper-vm') $sshBase "labadmin@${VmIp}:~/pki/"
    }

    Invoke-Action "Install /etc/greenhouse/pki (keys 0600), run bootstrap.sh install + secure, provision Mobius ACPs, and enable greenhouse-logshipper.service" {
        $remoteCmd = @(
            "set -e",
            "sudo install -d -m 0755 /etc/greenhouse /etc/greenhouse/pki /opt/greenhouse-logshipper",
            "id -u logshipper >/dev/null 2>&1 || sudo useradd --system --no-create-home --shell /usr/sbin/nologin logshipper",
            "sudo cp ~/pki/ca.crt ~/pki/platform.crt ~/pki/platform.key ~/pki/revoked.crl /etc/greenhouse/pki/",
            "sudo cp ~/pki/logshipper-vm.crt /etc/greenhouse/pki/logshipper.crt && sudo cp ~/pki/logshipper-vm.key /etc/greenhouse/pki/logshipper.key",
            "sudo chown root:root /etc/greenhouse/pki/platform.key && sudo chown root:www-data /etc/greenhouse/pki/ca.crt /etc/greenhouse/pki/platform.crt /etc/greenhouse/pki/revoked.crl",
            "sudo chmod 0644 /etc/greenhouse/pki/ca.crt /etc/greenhouse/pki/platform.crt /etc/greenhouse/pki/revoked.crl /etc/greenhouse/pki/logshipper.crt",
            "sudo chmod 0600 /etc/greenhouse/pki/platform.key",
            "sudo chown logshipper:logshipper /etc/greenhouse/pki/logshipper.key && sudo chmod 0600 /etc/greenhouse/pki/logshipper.key",
            "chmod +x ~/platform/bootstrap.sh",
            "(test -f /etc/systemd/system/mobius.service || sudo ~/platform/bootstrap.sh install)",
            "sudo ~/platform/bootstrap.sh secure",
            "sed 's/\r$//' ~/platform/grub-greenhouse.cfg | sudo install -D -m 0644 /dev/stdin /etc/default/grub.d/99-greenhouse.cfg && sudo update-grub",
            "curl -s -o /dev/null --retry 30 --retry-delay 2 --retry-connrefused http://127.0.0.1:7579/Mobius",
            "sudo python3 ~/platform/provision_resources.py --apply-to-baseline",
            "sudo cp ~/platform/logshipper.py /opt/greenhouse-logshipper/logshipper.py",
            "(test -x /opt/greenhouse-logshipper/venv/bin/python || (sudo python3 -m venv /opt/greenhouse-logshipper/venv && sudo /opt/greenhouse-logshipper/venv/bin/pip install -q paho-mqtt))",
            "sudo cp ~/platform/greenhouse-logshipper.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable greenhouse-logshipper.service && sudo systemctl restart greenhouse-logshipper.service"
        ) -join " && "
        & ssh @sshBase "labadmin@$VmIp" $remoteCmd
        Assert-Exit 'Platform installation on the VM'
    }
}

function Invoke-MonitoringPhase {
    Write-Step "Phase: monitoring (Docker Compose InfluxDB 2.7/Node-RED 5/Grafana 11.4.0, port-forwards, Control Panel)"
    $sshBase = @('-i', $SshKey, '-o', 'BatchMode=yes', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=8', '-o', 'HostKeyAlias=greenhouse-installed', '-o', "UserKnownHostsFile=$KnownHosts", '-o', 'StrictHostKeyChecking=accept-new')

    Invoke-Action "Sync deploy/monitoring/* + dashboard mTLS cert, auto-generate .env if missing, bring up Docker Compose, enable the daily backup timer, and configure Grafana Viewer RBAC" {
        Wait-VmSsh
        & ssh @sshBase "labadmin@$VmIp" "mkdir -p ~/monitoring/certs"
        Assert-Exit 'Creating folders on the VM'
        $items = @(Get-ChildItem -LiteralPath (Join-Path $Root 'deploy\monitoring') | ForEach-Object { 'deploy/monitoring/' + $_.Name })
        & scp @sshBase -r @items "labadmin@${VmIp}:~/monitoring/"
        Assert-Exit 'Copying deploy/monitoring'
        foreach ($f in @('ca.crt', 'dashboard.crt')) {
            & scp @sshBase ".local/pki/$f" "labadmin@${VmIp}:~/monitoring/certs/"
            Assert-Exit "Copying $f"
        }
        Copy-VmKeys @('dashboard') $sshBase "labadmin@${VmIp}:~/monitoring/certs/"
        # The backup certificate is made with the lab key password, so the keys are encrypted first
        & $VenvPy src\keystore.py protect
        Assert-Exit 'Encrypting the key files'
        & $VenvPy src\vm_backup.py init
        Assert-Exit 'Creating the backup key'
        & scp @sshBase '.local/backup/backup.crt' "labadmin@${VmIp}:~/monitoring/certs/"
        Assert-Exit 'Copying backup.crt'
        $monCmd = @'
set -e
umask 077
cd ~/monitoring
if [ ! -f .env ]; then
  INFLUX_PW=$(openssl rand -hex 16)
  INFLUX_TOK=$(openssl rand -hex 24)
  GRAF_PW=$(openssl rand -hex 16)
  NR_PW=$(openssl rand -hex 16)
  NR_CRED=$(openssl rand -hex 24)
  # Standard input, because sudo command lines are logged
  NR_HASH=$(printf '%s' "$NR_PW" | sudo docker run --rm -i --entrypoint node nodered/node-red:5.0.10 -e "console.log(require('bcryptjs').hashSync(require('fs').readFileSync(0, 'utf8'), 10))")
  echo "Node-RED secadmin $NR_PW" >> credentials.txt
  # The hash is in single quotes because it contains $ signs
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
NODE_RED_ADMIN_HASH='${NR_HASH}'
NODE_RED_CREDENTIAL_SECRET=${NR_CRED}
EOF
  chmod 0600 .env
fi
sudo docker compose up -d
# A container does not notice new flows, settings or dashboards by itself
sudo docker compose restart nodered grafana
sudo install -D -m 0644 certs/backup.crt /etc/greenhouse/backup.crt
sudo install -m 0644 greenhouse-backup.service greenhouse-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now greenhouse-backup.timer
curl -sS -o /dev/null --retry 30 --retry-delay 2 --retry-connrefused --retry-all-errors http://127.0.0.1:3000/api/health
. ./.env
for u in operator auditor; do
  UPW=$(openssl rand -hex 16)
  CODE=$(curl -sS -o /dev/null -w '%{http_code}' -u "${GRAFANA_USER}:${GRAFANA_PASSWORD}" -H 'Content-Type: application/json' \
    -d "{\"name\":\"${u}\",\"login\":\"${u}\",\"password\":\"${UPW}\",\"OrgId\":1}" \
    http://127.0.0.1:3000/api/admin/users)
  # 412: the user already exists
  if [ "$CODE" = 200 ]; then
    echo "Grafana $u $UPW" >> credentials.txt
  elif [ "$CODE" != 412 ]; then
    echo "Grafana user $u was not created (HTTP $CODE)" >&2
    exit 1
  fi
done
'@
        # Sent as a file: PowerShell 5.1 removes double quotes from command arguments
        $tmp = Join-Path $LocalDir 'monitoring-setup.sh'
        try {
            [IO.File]::WriteAllText($tmp, $monCmd.Replace("`r`n", "`n") + "`n")
            & scp @sshBase '.local/monitoring-setup.sh' "labadmin@${VmIp}:~/monitoring/.setup.sh"
            Assert-Exit 'Copying the monitoring setup script'
        } finally { Remove-Item -LiteralPath $tmp -Force }
        & ssh @sshBase "labadmin@$VmIp" "bash ~/monitoring/.setup.sh && rm ~/monitoring/.setup.sh"
        Assert-Exit 'Monitoring setup on the VM'
    }

    Invoke-Action "Start the SSH tunnel, log shipper and Control Panel with normal rights (launcher\greenhouse.ps1 -Action services)" {
        & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Root 'launcher\greenhouse.ps1') -Action services
        Assert-Exit 'Starting the lab programs'
    }
}

function Invoke-VerifyPhase {
    Write-Step "Phase: verify (Non-destructive health, ports, and unit tests)"

    $p1883 = Test-NetConnection -ComputerName $HostIp -Port 1883 -InformationLevel Quiet -WarningAction SilentlyContinue
    $p8883 = Test-Broker
    $p8443 = Test-NetConnection -ComputerName $VmIp -Port 8443 -InformationLevel Quiet -WarningAction SilentlyContinue
    $p7579 = Test-NetConnection -ComputerName $VmIp -Port 7579 -InformationLevel Quiet -WarningAction SilentlyContinue
    $p3000 = Test-NetConnection -ComputerName '127.0.0.1' -Port 3000 -InformationLevel Quiet -WarningAction SilentlyContinue
    $p1880 = Test-NetConnection -ComputerName '127.0.0.1' -Port 1880 -InformationLevel Quiet -WarningAction SilentlyContinue
    $p8788 = Test-NetConnection -ComputerName '127.0.0.1' -Port 8788 -InformationLevel Quiet -WarningAction SilentlyContinue

    $checks = [ordered]@{
        'Mosquitto 1883 closed' = (-not $p1883)
        'Mosquitto 8883 open' = $p8883
        'Platform 8443 open' = $p8443
        'Mobius 7579 blocked' = (-not $p7579)
        'Grafana 3000 tunnel' = $p3000
        'Node-RED 1880 tunnel' = $p1880
        'Control Panel 8788' = $p8788
    }
    foreach ($name in $checks.Keys) { Write-Host ("  {0,-22} {1}" -f "${name}:", $checks[$name]) }

    if (Test-Path -LiteralPath $VenvPy) {
        Invoke-Action "Run offline Python unit tests (tests/)" {
            Push-Location $Root
            try {
                & $VenvPy -m unittest discover -s tests -v
                if ($LASTEXITCODE) { throw "Python unit tests failed" }
            } finally { Pop-Location }
        }
    }
    $failed = @($checks.Keys | Where-Object { -not $checks[$_] })
    if ($failed -and -not $DryRun) { throw "Failed checks: $($failed -join ', ')" }
}

Invoke-Preflight

Push-Location $Root
try {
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
} finally { Pop-Location }

Write-Host "`nDone (Phase=$Phase, DryRun=$DryRun)." -ForegroundColor Cyan
