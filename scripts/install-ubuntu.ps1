param([string]$IsoPath, [string]$VmName = 'iot_ubuntu_server')
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$privateDir = Join-Path $root '.local'
if (!$IsoPath) { $IsoPath = Join-Path $privateDir 'downloads\ubuntu-24.04.5-live-server-amd64.iso' }
New-Item -ItemType Directory -Path $privateDir -Force | Out-Null
$passwordFile = Join-Path $privateDir 'ubuntu-password.txt'
if (!(Test-Path -LiteralPath $passwordFile)) {
    $bytes = New-Object byte[] 36
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $password = [Convert]::ToBase64String($bytes)
    [IO.File]::WriteAllText($passwordFile, $password)
}
$key = Join-Path $privateDir 'lab-admin'
if (!(Test-Path -LiteralPath $key)) {
    # One argument string: PowerShell 5.1 drops an empty '' argument
    $keygen = Start-Process -FilePath 'ssh-keygen' -ArgumentList "-q -t ed25519 -N `"`" -C greenhouse-lab-admin -f `"$key`"" -NoNewWindow -Wait -PassThru
    if ($keygen.ExitCode) { throw 'SSH key generation failed' }
}
$pub = (Get-Content -LiteralPath ($key + '.pub') -Raw).Trim()
$template = @'
#cloud-config
autoinstall:
  version: 1
  apt:
    fallback: offline-install
  locale: en_US.UTF-8
  keyboard:
    layout: us
  shutdown: reboot
  storage:
    layout:
      name: direct
  identity:
    hostname: greenhouse
    username: labadmin
    realname: Greenhouse Lab Admin
    password: '@@VBOX_INSERT_USER_PASSWORD_SHACRYPT512@@'
  ssh:
    install-server: true
    allow-pw: false
    authorized-keys:
      - PUBLIC_KEY_PLACEHOLDER
  network:
    version: 2
    ethernets:
      enp0s3:
        dhcp4: true
      enp0s8:
        addresses: [192.168.56.10/24]
        dhcp4: false
  user-data:
    timezone: Asia/Kuala_Lumpur
    runcmd:
      - [sh, -c, 'echo labadmin ALL=\(ALL\) NOPASSWD:ALL > /etc/sudoers.d/90-labadmin; chmod 440 /etc/sudoers.d/90-labadmin']
'@
$templatePath = Join-Path $privateDir 'autoinstall-template.yaml'
[IO.File]::WriteAllText($templatePath, $template.Replace('PUBLIC_KEY_PLACEHOLDER', $pub))
$ErrorActionPreference = 'Continue'  # VBoxManage reports progress on stderr, which PowerShell 5.1 would treat as an error
& 'C:\Program Files\Oracle\VirtualBox\VBoxManage.exe' unattended install $VmName "--iso=$IsoPath" '--user=labadmin' "--user-password-file=$passwordFile" '--hostname=greenhouse.lab' '--locale=en_US' '--country=MY' '--time-zone=Asia/Kuala_Lumpur' '--no-install-additions' "--script-template=$templatePath" "--auxiliary-base-path=$privateDir\unattended24-" '--start-vm=gui' 2>&1 | ForEach-Object { if ($_ -match '(?i)password\s*=') { '[credential line redacted]' } else { $_ } }
if ($LASTEXITCODE) { throw 'VirtualBox unattended install failed' }
