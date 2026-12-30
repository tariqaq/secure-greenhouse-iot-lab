# Smart Greenhouse: setup, start, stop, check and update. Greenhouse.exe runs this and reads its output.
param(
    [ValidateSet('setup', 'start', 'stop', 'check', 'admin', 'grant', 'import-keys', 'import-vm', 'update-check', 'update', 'services')][string]$Action = 'setup',
    [string]$Base,
    [switch]$NoBrowser,
    [string]$File,
    [string]$LabUser = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
)
$ErrorActionPreference = 'Stop'
# Started from PowerShell 7, Windows PowerShell inherits a module path it cannot use
if ($PSVersionTable.PSEdition -eq 'Desktop') { $env:PSModulePath = [Environment]::GetEnvironmentVariable('PSModulePath', 'Machine') }
try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false } catch { }

# Every setting that has to match the original laptop
$HostIp = '192.168.56.1'
$VmIp = '192.168.56.10'
$Vm = 'iot_ubuntu_server'
$RuleName = 'GreenhouseLab-MQTT-HostOnly'
$RelayRuleName = 'GreenhouseLab-ESP32-Hotspot'
$HotspotIp = '192.168.137.1'
$HostsName = 'gw.greenhouse.lab'
$MosquittoVersion = '2.1.2'
$Services = @('nginx', 'mobius', 'mysql', 'fail2ban', 'ufw', 'docker', 'greenhouse-logshipper')
$Containers = @('influxdb', 'nodered', 'grafana')
$PanelUrl = 'http://127.0.0.1:8788'

$Repo = Split-Path $PSScriptRoot -Parent
if (-not $Base) { $Base = Split-Path $Repo -Parent }
$VmDir = Join-Path $Base 'iot_ubuntu_server'
$VmFile = $null
$Python = Join-Path $Repo '.local\Scripts\python.exe'
$BrokerData = 'C:\ProgramData\greenhouse-lab'
$BrokerLog = "$BrokerData\mosquitto.log"
$BrokerDir = 'C:\Program Files\mosquitto'
$VBoxDir = if ($env:VBOX_MSI_INSTALL_PATH) { $env:VBOX_MSI_INSTALL_PATH } else { 'C:\Program Files\Oracle\VirtualBox\' }
$VBoxManage = Join-Path $VBoxDir 'VBoxManage.exe'
# Relative to $Repo, because ssh splits option values at spaces
$SshOptions = @('-i', '.local/lab-admin', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3', '-o', 'HostKeyAlias=greenhouse-installed', '-o', 'UserKnownHostsFile=.local/known_hosts', '-o', 'StrictHostKeyChecking=yes')

# The launcher follows this file, so it also shows what is run outside its window
function Record([string]$Text) {
    if (-not $LogFile) { return }
    # A line that cannot be written must never stop the lab
    $line = "$([DateTime]::Now.ToString('HH:mm:ss'))`t$PID`t$Text`r`n"
    # Another writer can hold the file for a moment
    for ($i = 0; $i -lt 10; $i++) {
        try { [IO.File]::AppendAllText($LogFile, $line); return } catch { Start-Sleep -Milliseconds 20 }
    }
}
# Exists while an action runs. The launcher then shows it and restarts nothing.
function ActionLock([string]$Name) { New-Object Threading.Mutex($false, "Local\GreenhouseLab.$Name.$($Repo.ToLowerInvariant().Replace('\', '/'))") }

function Step([string]$Text) { Write-Host ''; Write-Host "== $Text" -ForegroundColor Cyan; Record "== $Text" }
function Good([string]$Text) { Write-Host "  [OK]    $Text" -ForegroundColor Green; Record "[OK] $Text" }
function Info([string]$Text) { Write-Host "  [..]    $Text"; Record "[..] $Text" }
function Warn([string]$Text) { Write-Host "  [WARN]  $Text" -ForegroundColor Yellow; Record "[WARN] $Text" }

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

# Only for ports on the VM. Mosquitto logs a TLS error for a bare connection, so local ports use Listening.
function PortOpen([string]$Address, [int]$Port) {
    $client = New-Object Net.Sockets.TcpClient
    try { $client.ConnectAsync($Address, $Port).Wait(1000) -and $client.Connected } catch { $false } finally { $client.Close() }
}

function Listening([string]$Address, [int]$Port) {
    foreach ($end in [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()) {
        if ($end.Port -eq $Port -and @($Address, '0.0.0.0') -contains "$($end.Address)") { return $true }
    }
    $false
}

# The Control Panel, Grafana and Node-RED are for this computer only
function ListenAddresses([int]$Port) {
    @([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() | Where-Object { $_.Port -eq $Port } | ForEach-Object { "$($_.Address)" })
}
function Exposed([int[]]$Ports) { [bool]($Ports | ForEach-Object { ListenAddresses $_ } | Where-Object { $_ -ne '127.0.0.1' }) }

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

function Procs { @(Get-CimInstance Win32_Process -Filter "Name LIKE 'python%' OR Name LIKE 'ssh%'") }

# Python processes must come from this repository, so another copy of the project is left alone
function RepoPython($All, [string]$Script) {
    $mine = [regex]::Escape("$Repo\")
    # A relative start leaves no folder in the command line, but the environment's python.exe path still has it
    @($All | Where-Object { $_.Name -like 'python*' -and "$($_.CommandLine)".Replace('/', '\') -match $Script -and "$($_.ExecutablePath) $($_.CommandLine)".Replace('/', '\') -match $mine })
}
function Shipper($All = (Procs)) { RepoPython $All 'src\\logshipper\.py' }
function Panel($All = (Procs)) { RepoPython $All 'src\\control_panel\\server\.py' }
function Feeders($All = (Procs)) { RepoPython $All 'src\\(simulator|bridge)\.py' }
function Relay($All = (Procs)) { RepoPython $All 'src\\relay\.py' }
# Only a laptop where an ESP32 board was set up runs the relay and needs its firewall rule
function HasBoard { Test-Path -LiteralPath "$Repo\.local\pki\sensor01-esp32.crt" }
function Tunnel($All = (Procs)) { @($All | Where-Object { $_.Name -like 'ssh*' -and $_.CommandLine -match '1880:127\.0\.0\.1:1880' -and $_.CommandLine -match 'greenhouse-installed' }) }
# The panel's own SSH session to the VM
function Monitors($All = (Procs)) { @($All | Where-Object { $_.Name -like 'ssh*' -and "$($_.CommandLine)".Replace('/', '\').Contains("$Repo\.local\lab-admin") }) }

# An empty result arrives as $null, and @($null) still has one element
function EndProcesses($Processes) { foreach ($proc in @($Processes | Where-Object { $_ })) { Stop-Process -Id $proc.ProcessId -Force -ErrorAction SilentlyContinue } }

function PanelControl([string]$Do) {
    Invoke-RestMethod -Method Post -Uri "$PanelUrl/api/control" -ContentType 'application/json' -Body "{""target"":""all"",""action"":""$Do""}" -TimeoutSec 20 | Out-Null
}

function SensorsRunning {
    try { [bool]((Invoke-RestMethod "$PanelUrl/api/state" -TimeoutSec 10).processes.PSObject.Properties | Where-Object { $_.Value.running }) } catch { $false }
}

function StopPanel {
    $all = Procs
    if (Panel $all) { try { PanelControl 'stop' } catch { } }
    $all = Procs
    EndProcesses (Feeders $all)
    EndProcesses (Panel $all)
    EndProcesses (Monitors $all)
}

# Starts a program with the normal rights of the signed-in user, taken from the desktop shell
function UserType {
    if ('Greenhouse.User' -as [type]) { return }
    Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

namespace Greenhouse
{
    public static class User
    {
        [StructLayout(LayoutKind.Sequential)]
        struct StartupInfo
        {
            public int Size;
            public IntPtr Reserved, Desktop, Title;
            public int X, Y, Width, Height, Columns, Rows, Fill, Flags;
            public short Show, ReservedSize;
            public IntPtr ReservedData, Input, Output, Error;
        }
        [StructLayout(LayoutKind.Sequential)]
        struct ProcessInformation { public IntPtr Process, Thread; public int ProcessId, ThreadId; }

        [DllImport("user32.dll")] static extern IntPtr GetShellWindow();
        [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int id);
        [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(int access, bool inherit, int id);
        [DllImport("kernel32.dll")] static extern uint ResumeThread(IntPtr thread);
        [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
        [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr process, int access, out IntPtr token);
        [DllImport("advapi32.dll", SetLastError = true)] static extern bool GetTokenInformation(IntPtr token, int kind, out int value, int size, out int needed);
        [DllImport("advapi32.dll", SetLastError = true)] static extern bool DuplicateTokenEx(IntPtr token, int access, IntPtr attributes, int level, int type, out IntPtr copy);
        [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        static extern bool CreateProcessWithTokenW(IntPtr token, int logon, string application, StringBuilder command, int flags,
            IntPtr environment, string folder, ref StartupInfo startup, out ProcessInformation started);

        static IntPtr Token(int id, int access)
        {
            IntPtr process = OpenProcess(0x1000, false, id), token;
            if (process == IntPtr.Zero) throw new Win32Exception();
            try
            {
                if (!OpenProcessToken(process, access, out token)) throw new Win32Exception();
                return token;
            }
            finally { CloseHandle(process); }
        }

        public static bool Elevated(int id)
        {
            IntPtr token;
            try { token = Token(id, 0x8); }
            catch (Win32Exception) { return false; } // it has ended
            try
            {
                int elevated, needed;
                if (!GetTokenInformation(token, 20, out elevated, 4, out needed)) throw new Win32Exception();
                return elevated != 0;
            }
            finally { CloseHandle(token); }
        }

        public static Process Start(string command, string folder)
        {
            int shell;
            GetWindowThreadProcessId(GetShellWindow(), out shell);
            if (shell == 0) throw new InvalidOperationException("No desktop shell is running");
            if (Elevated(shell)) throw new InvalidOperationException("The desktop has administrator rights. Turn on User Account Control.");
            IntPtr token = Token(shell, 0x2), copy;
            try
            {
                if (!DuplicateTokenEx(token, 0x18B, IntPtr.Zero, 2, 1, out copy)) throw new Win32Exception();
            }
            finally { CloseHandle(token); }
            try
            {
                var startup = new StartupInfo { Flags = 1 }; // use Show, which is 0: hidden
                startup.Size = Marshal.SizeOf(startup);
                ProcessInformation started;
                // Suspended until .NET holds a handle, so that an early exit can still be seen
                if (!CreateProcessWithTokenW(copy, 0, null, new StringBuilder(command), 0x4, IntPtr.Zero, folder, ref startup, out started))
                    throw new Win32Exception();
                Process process = Process.GetProcessById(started.ProcessId);
                IntPtr held = process.Handle;
                ResumeThread(started.Thread);
                CloseHandle(started.Thread);
                CloseHandle(started.Process);
                return process;
            }
            finally { CloseHandle(copy); }
        }
    }
}
'@
}

function Elevated($Processes) {
    if (-not (IsAdmin)) { return $false }
    UserType
    [bool](@($Processes | Where-Object { $_ }) | Where-Object { [Greenhouse.User]::Elevated($_.ProcessId) })
}

# Quoting as CommandLineToArgvW reads it
function QuoteArgument([string]$Text) {
    if ($Text -and $Text -notmatch '[\s"]') { return $Text }
    '"' + (($Text -replace '(\\*)"', '$1$1\"') -replace '(\\+)$', '$1$1') + '"'
}

# Lab programs never get administrator rights. $Errors collects what the program prints.
function Launch([string]$Exe, [string[]]$Arguments, [string]$Errors) {
    if (-not (IsAdmin)) {
        $redirect = @{}
        if ($Errors) { $redirect = @{ RedirectStandardError = $Errors; RedirectStandardOutput = "$Errors.out" } }
        return Start-Process -FilePath $Exe -ArgumentList $Arguments -WorkingDirectory $Repo -WindowStyle Hidden -PassThru @redirect
    }
    $path = @(Get-Command $Exe -CommandType Application)[0].Source
    $line = (@($path) + $Arguments | ForEach-Object { QuoteArgument $_ }) -join ' '
    # Only cmd can redirect for a program that is started with another token
    if ($Errors) { $line = """$env:ComSpec"" /d /s /c ""$line 2>""$Errors"" >""$Errors.out""""" }
    try { UserType; [Greenhouse.User]::Start($line, $Repo) }
    catch { throw "Could not start $Exe without administrator rights: $($_.Exception.GetBaseException().Message)" }
}

# Arguments must not contain spaces: Start-Process does not quote them
function StartHidden([string]$Exe, [string[]]$Arguments) {
    $proc = Launch $Exe $Arguments
    if (-not $proc.WaitForExit(4000)) { return }
    # Run it once more only to read the error. A normal start keeps its own hidden window.
    $name = if ($Arguments[0] -like '*.py') { [IO.Path]::GetFileNameWithoutExtension($Arguments[0]) } else { 'SSH tunnel' }
    $errors = Join-Path $env:TEMP 'greenhouse-error.log'
    $proc = Launch $Exe $Arguments $errors
    # The whole tree, because the program can be a child of cmd
    if (-not $proc.WaitForExit(8000)) { & taskkill.exe /T /F /PID $proc.Id | Out-Null }
    $reason = Get-Content -LiteralPath $errors -ErrorAction SilentlyContinue | Where-Object { $_.Trim() } | Select-Object -Last 1
    throw "$name stopped right after starting. $reason Details: $errors"
}

# Mosquitto creates its log so that only SYSTEM can read it. The log shipper and the panel need it too.
function LogReadable {
    try { [IO.File]::Open($BrokerLog, 'Open', 'Read', 'ReadWrite, Delete').Close(); $true } catch { $false }
}

# The first line starts with a unix timestamp
function LogDue {
    if ((Get-Item -LiteralPath $BrokerLog).Length -gt 5MB) { return $true }
    $reader = New-Object IO.StreamReader([IO.File]::Open($BrokerLog, 'Open', 'Read', 'ReadWrite, Delete'))
    try { $first = $reader.ReadLine() } finally { $reader.Dispose() }
    [bool]($first -match '^(\d{9,11}):' -and [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() - [long]$Matches[1] -gt 86400)
}

function GzipLength([string]$Path) {
    $stream = New-Object IO.Compression.GZipStream([IO.File]::OpenRead($Path), [IO.Compression.CompressionMode]::Decompress)
    try {
        $buffer = New-Object byte[] 1MB
        $total = [long]0
        while ($read = $stream.Read($buffer, 0, $buffer.Length)) { $total += $read }
        $total
    } finally { $stream.Dispose() }
}

# Mosquitto on Windows cannot reopen its log, so call this only while the service is stopped. The content goes into an
# archive and the same file is emptied, so its access list stays. Needs administrator rights and never stops the lab.
function RotateBrokerLog {
    try {
        $archive = "$BrokerData\log-archive"
        $limit = (Get-Date).AddDays(-30).ToString('yyyyMMdd-HHmmss')
        Get-ChildItem -LiteralPath $archive -Filter 'mosquitto-*.log.gz' -ErrorAction SilentlyContinue |
            Where-Object { $_.Name -match '^mosquitto-(\d{8}-\d{6})\.log\.gz$' -and [string]::CompareOrdinal($Matches[1], $limit) -lt 0 } |
            Remove-Item -ErrorAction SilentlyContinue
        if (-not (Test-Path -LiteralPath $BrokerLog) -or -not (LogDue)) { return }
        # Mosquitto creates its log for SYSTEM only: Administrators may change that, but cannot write to it yet
        if (IsAdmin) { & icacls $BrokerLog /grant '*S-1-5-32-544:F' /Q | Out-Null }
        # Others may only read while it is open here, so no line is lost between the copy and the emptying
        try { $log = [IO.File]::Open($BrokerLog, 'Open', 'ReadWrite', 'Read') }
        catch [UnauthorizedAccessException] { Info 'The Mosquitto log is rotated only with administrator rights'; return }
        try {
            if (-not (Test-Path -LiteralPath $archive)) { New-Item -ItemType Directory -Path $archive | Out-Null }
            & icacls $archive /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' "*${LabUser}:(OI)(CI)RX" /Q | Out-Null
            if ($LASTEXITCODE) { throw "Could not restrict $archive" }
            $target = "$archive\mosquitto-$(Get-Date -Format 'yyyyMMdd-HHmmss').log.gz"
            $file = [IO.File]::Open($target, 'CreateNew', 'Write')
            try {
                try {
                    Add-Type -AssemblyName System.IO.Compression
                    $gzip = New-Object IO.Compression.GZipStream($file, [IO.Compression.CompressionMode]::Compress)
                    try { $log.CopyTo($gzip) } finally { $gzip.Dispose() }
                } finally { $file.Dispose() }
                if ((GzipLength $target) -ne $log.Length) { throw 'The compressed copy is not complete' }
            } catch { Remove-Item -LiteralPath $target -ErrorAction SilentlyContinue; throw }
            $log.SetLength(0)
        } finally { $log.Dispose() }
        Good "Mosquitto log rotated to $target"
    } catch { Warn "Mosquitto log not rotated: $($_.Exception.Message)" }
}

# Starts only what is missing, and restarts what is open to the network or has administrator rights. Returns $true when the panel was started.
function StartServices([string[]]$Which = @('tunnel', 'shipper', 'relay', 'panel')) {
    if ($Which -contains 'tunnel' -and ((Exposed 3000, 1880) -or (Elevated (Tunnel)))) { EndProcesses (Tunnel) }
    if ($Which -contains 'shipper' -and (Elevated (Shipper))) { EndProcesses (Shipper) }
    if ($Which -contains 'relay' -and (Elevated (Relay))) { EndProcesses (Relay) }
    if ($Which -contains 'panel' -and (Panel) -and ((Exposed 8788) -or (Elevated (Panel)))) { StopPanel }
    $all = Procs
    if ($Which -contains 'tunnel' -and -not (Tunnel $all)) {
        StartHidden 'ssh' (@('-N', '-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=30', '-L', '127.0.0.1:3000:127.0.0.1:3000', '-L', '127.0.0.1:1880:127.0.0.1:1880') + $SshOptions + "labadmin@$VmIp")
        Good 'SSH tunnel started'
    }
    if ($Which -contains 'shipper' -and -not (Shipper $all)) {
        StartHidden $Python @('src/logshipper.py', '--log', 'C:/ProgramData/greenhouse-lab/mosquitto.log', '--host', $HostIp, '--port', '8883', '--topic-host', 'windows', '--ca', '.local/pki/ca.crt', '--cert', '.local/pki/logshipper.crt', '--key', '.local/pki/logshipper.key')
        Good 'Log shipper started'
    }
    if ($Which -contains 'relay' -and (HasBoard) -and (Test-Path -LiteralPath "$Repo\src\relay.py") -and -not (Relay $all)) {
        # Only the ESP32 mode needs it, so the lab starts without it
        try { StartHidden $Python @('src/relay.py'); Good 'ESP32 relay started' } catch { Warn "ESP32 relay not started: $($_.Exception.Message)" }
    }
    if ($Which -notcontains 'panel' -or (Panel $all)) { return $false }
    if (Listening '127.0.0.1' 8788) { throw 'Port 8788 is used by another program' }
    EndProcesses (Feeders $all)
    StartHidden $Python @('src/control_panel/server.py')
    for ($i = 0; $i -lt 20 -and -not (Listening '127.0.0.1' 8788); $i++) { Start-Sleep 1 }
    if (-not (Listening '127.0.0.1' 8788)) { throw 'The Control Panel does not listen on 8788' }
    Good 'Control Panel started'
    $true
}

function LfText([string]$Path) { [Text.Encoding]::GetEncoding(28591).GetString([IO.File]::ReadAllBytes($Path)).Replace("$([char]13)", '') }

function SameFile([string]$A, [string]$B) {
    try { (Get-FileHash -LiteralPath $A).Hash -eq (Get-FileHash -LiteralPath $B).Hash } catch { $false }
}

# Issue and end time of a revocation list in PEM. Windows PowerShell has no class for it, but in the data
# these two times follow each other directly.
function CrlTimes([string]$Pem) {
    if ($Pem -notmatch '(?s)-----BEGIN X509 CRL-----(.+?)-----END') { return }
    try { $der = [Text.Encoding]::GetEncoding(28591).GetString([Convert]::FromBase64String($Matches[1])) } catch { return }
    # UTCTime has a year of two digits, GeneralizedTime one of four
    $time = '(?:\x17\x0D(\d{12})|\x18\x0F20(\d{12}))Z'
    if ($der -notmatch "$time$time") { return }
    $utc = [Globalization.DateTimeStyles]'AssumeUniversal, AdjustToUniversal'
    $from, $until = @("20$($Matches[1])$($Matches[2])", "20$($Matches[3])$($Matches[4])") | ForEach-Object { [DateTime]::ParseExact($_, 'yyyyMMddHHmmss', [Globalization.CultureInfo]::InvariantCulture, $utc) }
    @{ From = $from; Until = $until }
}
# A list that cannot be read is never newer, and always older than one that can
function CrlNewer([string]$Pem, [string]$Than) {
    $mine = CrlTimes $Pem
    $other = CrlTimes $Than
    [bool]($mine -and (-not $other -or $mine.From -gt $other.From))
}
# Both folders with a list are protected
function CrlText([string]$Path) { try { LfText $Path } catch [UnauthorizedAccessException] { 'no access' } catch { '' } }

# True when the broker configuration and ACL in the repository are the deployed ones, and the revocation list is
# not older. Line endings do not count.
function BrokerFilesCurrent {
    $crl = CrlText "$BrokerData\pki\revoked.crl"
    # Without access nothing is known, and that is no reason for an administrator prompt
    if ($crl -ne 'no access' -and (CrlNewer (CrlText "$Repo\.local\pki\revoked.crl") $crl)) { return $false }
    foreach ($pair in @(@("$Repo\deploy\broker\secure.conf", "$BrokerDir\mosquitto.conf"), @("$Repo\deploy\broker\acl", "$BrokerData\acl"))) {
        if (-not (Test-Path -LiteralPath $pair[0])) { continue }
        try { if ((LfText $pair[0]) -cne (LfText $pair[1])) { return $false } } catch { return $false }
    }
    $true
}

# Adds one entry that lets $Sid query, start and stop a service. Returns $Sddl unchanged when it already may.
function AddServiceAce([string]$Sddl, [string]$Sid) {
    if ($Sid -notmatch '^S-1-[\d-]+$') { throw "Not a user SID: $Sid" }
    # query config 0x1, query status 0x4, enumerate 0x8, start 0x10, stop 0x20, interrogate 0x80, read control 0x20000
    $need = 0x200BD
    foreach ($ace in (New-Object Security.AccessControl.RawSecurityDescriptor $Sddl).DiscretionaryAcl) {
        if ($ace.AceType -eq 'AccessAllowed' -and $ace.SecurityIdentifier.Value -eq $Sid -and ($ace.AccessMask -band $need) -eq $need) { return $Sddl }
    }
    if ($Sddl -cnotmatch '^(.*?D:[A-Z_]*(?:\([^()]*\))*)(.*)$') { throw "Unexpected service security descriptor: $Sddl" }
    "$($Matches[1])(A;;CCLCSWRPWPLORC;;;$Sid)$($Matches[2])"
}

function ServiceSddl {
    $line = & sc.exe sdshow mosquitto | Where-Object { $_ -match '^[OGDS]:' } | Select-Object -First 1
    if (-not $line) { throw 'Could not read the security descriptor of the mosquitto service' }
    "$line".Trim()
}

function HasGrant {
    if (-not (Get-Service mosquitto -ErrorAction SilentlyContinue)) { return $false }
    $now = ServiceSddl
    (AddServiceAce $now $LabUser) -ceq $now
}

function IsAdmin { (New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) }

function DoGrant {
    $now = ServiceSddl
    $new = AddServiceAce $now $LabUser
    if ($new -ceq $now) { Good 'Your account can already start and stop Mosquitto'; return }
    & sc.exe sdset mosquitto $new | Out-Null
    if ($LASTEXITCODE) { throw "Could not set the mosquitto service permission (sc.exe error $LASTEXITCODE)" }
    Good 'Your account can start and stop Mosquitto'
}

# Runs one step of this script with administrator rights. The SID goes along: the admin account can differ.
function Elevate([string]$What) {
    # A trailing backslash would escape the closing quote
    $folder = if ($Base.EndsWith('\')) { "$Base." } else { $Base }
    $arguments = "-NoProfile -ExecutionPolicy Bypass -File ""$PSCommandPath"" -Action $What -LabUser $LabUser -Base ""$folder"""
    try { $proc = Start-Process powershell -Verb RunAs -WindowStyle Hidden -PassThru -Wait -ArgumentList $arguments } catch { throw "The administrator prompt was not accepted: $($_.Exception.Message)" }
    if ($proc.ExitCode) { throw "The administrator step failed. Details: $(Join-Path $Base 'admin.log')" }
}

function Grant {
    if (-not (Get-Service mosquitto -ErrorAction SilentlyContinue)) { throw 'Mosquitto is not installed. Run Setup.' }
    if (HasGrant) { Good 'Your account can already start and stop Mosquitto'; return }
    if (IsAdmin) { DoGrant; return }
    Info 'Administrator rights are needed once for the Mosquitto service permission'
    Elevate 'grant'
    if (-not (HasGrant)) { throw "The Mosquitto service permission is still missing. Details: $(Join-Path $Base 'admin.log')" }
    Good 'Your account can start and stop Mosquitto'
}

function RuleRight([string]$Name, [int]$Port, [string]$Address, [string]$Remote) {
    $rule = Get-NetFirewallRule -Name $Name -ErrorAction SilentlyContinue
    if (-not $rule) { return $false }
    $local = $rule | Get-NetFirewallPortFilter
    $addresses = $rule | Get-NetFirewallAddressFilter
    "$($rule.Enabled) $($rule.Direction) $($rule.Action) $($local.Protocol) $($local.LocalPort) $($addresses.LocalAddress)" -eq "True Inbound Allow TCP $Port $Address" -and "$($addresses.RemoteAddress)" -like "$Remote/*"
}

function BlockRule([string]$Name, [string]$Address) {
    $rule = Get-NetFirewallRule -Name $Name -ErrorAction SilentlyContinue
    [bool]$rule -and "$($rule.Enabled) $($rule.Direction) $($rule.Action) $(($rule | Get-NetFirewallAddressFilter).LocalAddress)" -eq "True Inbound Block $Address"
}

# Everything that needs administrator rights. An empty list means nothing to change.
function AdminNeeds {
    $needs = @()
    if (-not (Get-Command ssh -ErrorAction SilentlyContinue)) { $needs += 'Windows OpenSSH client' }
    if (-not (RuleRight $RuleName 8883 $HostIp '192.168.56.0')) { $needs += "Firewall rule $RuleName" }
    if ((HasBoard) -and -not (RuleRight $RelayRuleName 18883 $HotspotIp '192.168.137.0')) { $needs += "Firewall rule $RelayRuleName" }
    $hosts = Get-Content "$env:SystemRoot\System32\drivers\etc\hosts" -ErrorAction SilentlyContinue
    if (-not ($hosts -match ('^\s*' + [regex]::Escape($HostIp) + '\s+(\S+\s+)*' + [regex]::Escape($HostsName) + '(\s|$)'))) { $needs += "hosts entry $HostsName" }
    if (-not (Get-Service mosquitto -ErrorAction SilentlyContinue)) { $needs += 'Mosquitto' }
    $same = BrokerFilesCurrent
    foreach ($file in @('ca.crt', 'broker.crt', 'broker.key')) { $same = $same -and (SameFile "$Repo\.local\pki\$file" "$BrokerData\pki\$file") }
    if (-not $same) { $needs += 'Mosquitto configuration' }
    if (-not (Listening $HostIp 8883)) { $needs += 'Mosquitto listening on 8883' }
    if (-not (LogReadable)) { $needs += 'Mosquitto log access' }
    if (-not (HasGrant)) { $needs += 'Mosquitto service permission' }
    $needs
}

function RunAdmin {
    $needs = @(AdminNeeds)
    if (-not $needs) { Good 'Mosquitto, firewall rule and hosts entry already match'; return }
    Info "Administrator rights are needed for: $($needs -join ', ')"
    Elevate 'admin'
    $left = @(AdminNeeds)
    if ($left) { throw "Still not right after the administrator step: $($left -join ', '). Details: $(Join-Path $Base 'admin.log')" }
    Good 'Mosquitto, firewall rule and hosts entry set'
}

# Copies the broker files and restarts Mosquitto
function DeployBroker {
    $crl = "$BrokerData\pki\revoked.crl"
    # The script below copies the list of the repository, also when a newer one of the same CA is deployed
    $newer = $null
    if ((SameFile "$Repo\.local\pki\ca.crt" "$BrokerData\pki\ca.crt") -and (CrlNewer (CrlText $crl) (CrlText "$Repo\.local\pki\revoked.crl"))) { $newer = LfText $crl }
    try { & (Join-Path $Repo 'scripts\configure-secure-broker.ps1') }
    finally { if ($newer) { [IO.File]::WriteAllText($crl, $newer) } }
    if ($newer) { Restart-Service mosquitto }
    # Start and Check compare this list without administrator rights
    & icacls $crl /grant "*${LabUser}:R" | Out-Null
    if ($LASTEXITCODE) { throw "Could not give your account read access to $crl" }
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
    if (HasBoard) {
        Get-NetFirewallRule -Name $RelayRuleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
        New-NetFirewallRule -Name $RelayRuleName -DisplayName 'Greenhouse Lab ESP32 relay (hotspot only)' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 18883 -LocalAddress $HotspotIp -RemoteAddress '192.168.137.0/24' -Profile Any | Out-Null
        Good "TCP 18883 on $HotspotIp, only from 192.168.137.0/24"
    }

    Step 'hosts entry'
    $hostsFile = "$env:SystemRoot\System32\drivers\etc\hosts"
    $lines = @(Get-Content $hostsFile)
    if ($lines -match ('^\s*[^#\s]+\s+(\S+\s+)*' + [regex]::Escape($HostsName) + '(\s|$)') -notmatch [regex]::Escape($HostIp)) { throw "$HostsName already points to another address in $hostsFile" }
    if (-not ($lines -match ('^\s*' + [regex]::Escape($HostIp) + '\s.*' + [regex]::Escape($HostsName)))) { Add-Content -Path $hostsFile -Value "`r`n$HostIp $HostsName" -Encoding ASCII }
    Good "$HostIp $HostsName"

    Step 'Mosquitto'
    $service = Get-Service mosquitto -ErrorAction SilentlyContinue
    if ($service -and $service.Status -eq 'Stopped') { RotateBrokerLog }
    if (-not (Get-Service mosquitto -ErrorAction SilentlyContinue)) {
        if (-not (Test-Path "$BrokerDir\mosquitto.exe")) {
            $install = @('install', '--id', 'EclipseFoundation.Mosquitto', '--exact', '--silent', '--accept-source-agreements', '--accept-package-agreements')
            & winget @install --version $MosquittoVersion
            if ($LASTEXITCODE) { Warn "Version $MosquittoVersion is not available, installing the newest one"; & winget @install }
            if (-not (Test-Path "$BrokerDir\mosquitto.exe")) { throw 'Mosquitto was not installed. Install it from https://mosquitto.org/download/ and run Setup again.' }
        }
        if (-not (Get-Service mosquitto -ErrorAction SilentlyContinue)) { & "$BrokerDir\mosquitto.exe" install }
    }
    $conf = "$BrokerDir\mosquitto.conf"
    if ((Test-Path $conf) -and -not (Test-Path "$conf.before-greenhouse")) { Copy-Item $conf "$conf.before-greenhouse" }
    Set-Service mosquitto -StartupType Automatic
    # At boot the service can start before the Host-Only adapter has its address: let Windows try again
    & sc.exe failure mosquitto reset= 86400 actions= restart/10000/restart/10000/restart/30000 | Out-Null
    & sc.exe failureflag mosquitto 1 | Out-Null
    DeployBroker
    for ($i = 0; $i -lt 10 -and -not (Listening $HostIp 8883); $i++) { Start-Sleep 1 }
    if (-not (Listening $HostIp 8883)) { throw "Mosquitto runs but does not listen on ${HostIp}:8883. See $BrokerLog" }
    & icacls $BrokerLog /grant "*${LabUser}:R" | Out-Null
    if ($LASTEXITCODE) { throw "Could not give your account read access to $BrokerLog" }
    Good "Mosquitto listens on ${HostIp}:8883 with mutual TLS"
    DoGrant
}

function CheckLaptop {
    Step '1. This laptop'
    if ([Environment]::OSVersion.Version.Build -lt 22000) { Warn 'Made for Windows 11. Windows 10 is not tested.' }
    if (-not (Test-Path -LiteralPath $VBoxManage)) { throw 'VirtualBox is not installed. Get version 7.2 or newer from https://www.virtualbox.org/ and run Setup again.' }
    $version = [version](((VBox --version) -join '') -replace '[^\d.].*$', '')
    if ($version -lt [version]'7.2') { throw "VirtualBox $version is too old for this VM. Install 7.2 or newer." }
    Good "VirtualBox $version (original laptop: 7.2.22)"
    $system = Get-CimInstance Win32_ComputerSystem
    $ram = [math]::Round($system.TotalPhysicalMemory / 1GB)
    if ($ram -lt 8) { Warn "$ram GB RAM. The VM alone takes 2 GB, so close other programs." } else { Good "$ram GB RAM" }
    if ($system.NumberOfLogicalProcessors -lt 3) { throw 'The VM needs 3 processor threads.' }
    $cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
    if (-not $system.HypervisorPresent -and -not $cpu.VirtualizationFirmwareEnabled) { throw 'Virtualization (Intel VT-x or AMD-V) is off. Turn it on in the BIOS/UEFI settings.' }
    if ($system.HypervisorPresent) { Info 'Hyper-V is active on this laptop. The VM works, but can run slower.' }
    $clash = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -like '192.168.56.*' -and (Get-NetAdapter -InterfaceIndex $_.InterfaceIndex -ErrorAction SilentlyContinue).InterfaceDescription -notlike 'VirtualBox*' })
    if ($clash) { throw "Another network already uses 192.168.56.x: $($clash[0].InterfaceAlias). Disconnect it first." }
}

function KeysPresent {
    foreach ($name in @('lab-admin', 'known_hosts', 'pki\ca.crt', 'pki\bridge.key')) { if (-not (Test-Path -LiteralPath (Join-Path $Repo ".local\$name"))) { return $false } }
    $true
}

# Where the files from Drive can be: next to the chosen file, one folder up (inside an unpacked VM), or next to the project
function DriveFolders {
    if ($File) {
        if (-not (Test-Path -LiteralPath $File)) { throw "$File does not exist" }
        $folder = if (Test-Path -LiteralPath $File -PathType Container) { (Get-Item -LiteralPath $File).FullName } else { Split-Path (Get-Item -LiteralPath $File).FullName -Parent }
        $folder
        $parent = Split-Path $folder -Parent
        if ($parent -and (Test-Path -LiteralPath (Join-Path $folder "$Vm.vbox"))) { $parent }
    }
    $Base
}
function FindZip([string]$Name) {
    $leaf = if ($File -and (Test-Path -LiteralPath $File -PathType Leaf)) { Split-Path $File -Leaf }
    # The keys may be in a ZIP file with another name, but never in the one of the VM
    if ($leaf -like "$Name*.zip" -or ($leaf -like '*.zip' -and $Name -ne $Vm -and $leaf -notlike "$Vm*")) { return Get-Item -LiteralPath $File }
    foreach ($folder in DriveFolders) {
        $zip = Get-ChildItem -LiteralPath $folder -Filter "$Name*.zip" -File | Sort-Object LastWriteTime -Descending | Select-Object -First 1
        if ($zip) { return $zip }
    }
    throw "$Name.zip is missing. Put it in the same folder as the VM file."
}
function FindVm {
    foreach ($folder in DriveFolders) {
        foreach ($path in @("$folder\$Vm.vbox", "$folder\$Vm\$Vm.vbox")) { if (Test-Path -LiteralPath $path) { return $path } }
    }
}
# An older package that is already unpacked has the keys in a folder instead of a ZIP file
function CopyKeys {
    foreach ($folder in DriveFolders) {
        $from = Join-Path $folder 'iotproject\.local'
        if (-not (Test-Path -LiteralPath (Join-Path $from 'lab-admin')) -or $from -eq (Join-Path $Repo '.local')) { continue }
        $new = 0
        foreach ($item in @(Get-ChildItem -LiteralPath $from -File) + @(Get-ChildItem -LiteralPath (Join-Path $from 'pki') -File)) {
            $target = Join-Path (Join-Path $Repo '.local') $item.FullName.Substring($from.Length + 1)
            if ($item.Name -eq 'pyvenv.cfg' -or $item.Name -eq 'requirements.installed' -or (Test-Path -LiteralPath $target)) { continue }
            [IO.Directory]::CreateDirectory((Split-Path $target -Parent)) | Out-Null
            Copy-Item -LiteralPath $item.FullName -Destination $target
            $new++
        }
        if (KeysPresent) { Good "$new key files copied from $from"; return $true }
    }
    $false
}

# Takes only the .local files of the Drive package. Nothing that exists is replaced.
function ImportKeys {
    if (CopyKeys) { return }
    $zip = FindZip 'iotproject'
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $local = [IO.Path]::GetFullPath((Join-Path $Repo '.local'))
    $archive = [IO.Compression.ZipFile]::OpenRead($zip.FullName)
    try {
        $wanted = @()
        foreach ($entry in $archive.Entries) {
            $name = $entry.FullName.Replace('\', '/')
            if ($name -notmatch '^(?:[^/]+/)?\.local/(.*[^/])$') { continue }
            $part = $Matches[1]
            if ($part -match '^(Lib|Scripts|Include)/|^pyvenv\.cfg$') { continue }
            # Checked as text first: GetFullPath rejects some names with an unclear error
            if ($part -match '(^|/)\.\.(/|$)|:|^/') { throw "$($zip.Name) has a file path that leaves the folder: $name" }
            $target = [IO.Path]::GetFullPath((Join-Path $local $part))
            if (-not $target.StartsWith("$local\", [StringComparison]::OrdinalIgnoreCase)) { throw "$($zip.Name) has a file path that leaves the folder: $name" }
            $wanted += , @($entry, $target)
        }
        if (-not $wanted) { throw "$($zip.Name) has no .local files" }
        $new = 0
        foreach ($item in $wanted) {
            if (Test-Path -LiteralPath $item[1]) { continue }
            [IO.Directory]::CreateDirectory((Split-Path $item[1] -Parent)) | Out-Null
            [IO.Compression.ZipFileExtensions]::ExtractToFile($item[0], $item[1], $false)
            $new++
        }
    } finally { $archive.Dispose() }
    if (-not (KeysPresent)) { throw "$($zip.Name) did not contain all the keys" }
    Good "$new key files added, $($wanted.Count - $new) kept"
}

function UnpackVm {
    $script:VmFile = FindVm
    if ($VmFile) { Good "VM found: $VmFile"; return }
    $marker = Join-Path $VmDir "$Vm.vbox"
    $zip = FindZip $Vm
    $free = (Get-Item -LiteralPath $Base).PSDrive.Free / 1GB
    if ($free -lt 14) { throw "Not enough space: 14 GB needed, $([math]::Round($free)) GB free" }
    $sums = Join-Path $zip.DirectoryName 'SHA256SUMS.txt'
    if (Test-Path -LiteralPath $sums) {
        Info "Checking $($zip.Name)"
        $line = Select-String -LiteralPath $sums -Pattern "^(\w{64})\s+$Vm\.zip" | Select-Object -First 1
        if (-not $line) { throw "SHA256SUMS.txt has no entry for $Vm.zip" }
        if ((Get-FileHash -LiteralPath $zip.FullName).Hash -ne $line.Matches[0].Groups[1].Value) { throw "$($zip.Name) is damaged or incomplete. Download it again." }
    }
    Info "Unpacking $($zip.Name)"
    & "$env:SystemRoot\System32\tar.exe" -xf $zip.FullName -C $Base
    if ($LASTEXITCODE -or -not (Test-Path -LiteralPath $marker)) { throw "Unpacking $($zip.Name) failed" }
    $script:VmFile = $marker
    Good "$Vm unpacked"
}

# Remembers which requirements.txt is installed, so that Start repeats an installation that failed
function PackagesCurrent {
    try { (LfText (Join-Path $Repo 'requirements.txt')) -ceq (LfText (Join-Path $Repo '.local\requirements.installed')) } catch { $false }
}
function InstallPackages {
    Info 'Installing Python packages'
    & $Python -m pip install --quiet --disable-pip-version-check -r (Join-Path $Repo 'requirements.txt') | Out-Null
    if ($LASTEXITCODE) { throw 'Could not install the Python packages. Check the internet connection.' }
    Copy-Item -LiteralPath (Join-Path $Repo 'requirements.txt') -Destination (Join-Path $Repo '.local\requirements.installed') -Force
    Good 'Python packages installed'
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
        if (-not $system) { throw 'Python was not installed. Install Python 3.13 from https://www.python.org/ and run Setup again.' }
    }
    & $system -m venv (Join-Path $Repo '.local')
    if ($LASTEXITCODE) { throw 'Could not create the Python environment' }
    InstallPackages
    Good 'Python environment created'
}

function ProtectKey {
    # OpenSSH refuses a private key that other accounts can read
    & icacls (Join-Path $Repo '.local\lab-admin') /inheritance:r /grant:r "$([Security.Principal.WindowsIdentity]::GetCurrent().Name):F" | Out-Null
    if ($LASTEXITCODE) { throw 'Could not protect the SSH key. Use a folder on an NTFS drive, such as C:.' }
}

# .local holds passwords and logs: only the lab user, SYSTEM and Administrators get in. pki and lab-admin keep their own rules.
function ProtectLocal {
    $local = Join-Path $Repo '.local'
    if (-not (Test-Path -LiteralPath $local)) { return }
    try {
        $allowed = @($LabUser, 'S-1-5-18', 'S-1-5-32-544')
        $rules = [IO.Directory]::GetAccessControl($local).GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])
        $others = @($rules | Where-Object { "$($_.AccessControlType)" -eq 'Allow' } | ForEach-Object { $_.IdentityReference.Value } | Where-Object { $allowed -notcontains $_ } | Select-Object -Unique)
        if (-not $others) { return }
        & icacls $local /inheritance:r /grant:r "*${LabUser}:(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' /Q | Out-Null
        if ($LASTEXITCODE) { throw "icacls error $LASTEXITCODE" }
        # Entries that were set on the folder itself stay after /inheritance:r
        & icacls $local /remove:g @($others | ForEach-Object { "*$_" }) /Q | Out-Null
        if ($LASTEXITCODE) { throw "icacls error $LASTEXITCODE" }
        Good '.local is readable only by your account, SYSTEM and Administrators'
    } catch { Warn "Could not restrict access to .local: $($_.Exception.Message)" }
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
    if (-not (Get-NetIPAddress -IPAddress $HostIp -ErrorAction SilentlyContinue)) { throw "Windows did not give the adapter the address $HostIp. Restart the laptop and run Setup again." }
    Good "'$(AdapterName)' has $HostIp/24"
}

function SetupVm {
    Step '5. Virtual machine'
    if (-not (VmRegistered)) { VBox registervm $VmFile | Out-Null; Good 'VM added to VirtualBox' }
    $adapter = AdapterName
    if ((VmInfo 'nic2') -ne 'hostonly' -or (VmInfo 'hostonlyadapter2') -ne $adapter) {
        if ((VmInfo 'VMState') -ne 'poweroff') { throw 'The VM is on another Host-Only adapter. Shut it down and run Setup again.' }
        VBox modifyvm $Vm --nic2 hostonly --hostonlyadapter2 $adapter --vrde off | Out-Null
    }
    Good "VM network card 2 is on '$adapter'"
    Good "$(VmInfo 'memory') MB RAM, $(VmInfo 'cpus') processors, paravirtualization $(VmInfo 'paravirtprovider')"
}

# Encrypts the key files and creates the backup key. Runs before the lab programs, which read both.
function SecureKeys {
    $ErrorActionPreference = 'Continue'
    Push-Location $Repo
    try {
        foreach ($call in @(@('src/keystore.py', 'protect'), @('src/vm_backup.py', 'init'))) {
            $out = & $Python @call 2>&1 | ForEach-Object { "$_" }
            if ($LASTEXITCODE) { throw (@($out | Where-Object { $_.Trim() }) -join ' ') }
        }
    } finally { Pop-Location }
    # The lab programs run without administrator rights and must read what this script wrote
    foreach ($folder in @('.local\pki', '.local\backup')) {
        $path = Join-Path $Repo $folder
        if (-not (Test-Path -LiteralPath $path)) { continue }
        & icacls $path /grant "*${LabUser}:(OI)(CI)M" /Q | Out-Null
        if (-not $LASTEXITCODE) { & icacls "$path\*" /grant "*${LabUser}:M" /T /Q | Out-Null }
        if ($LASTEXITCODE) { throw "Could not give your account access to $folder" }
    }
    ProtectLocal
    Good 'Key files are encrypted, backup key is present'
}

function FetchBackup([string]$Name) {
    $ErrorActionPreference = 'Continue'
    Push-Location $Repo
    try {
        & scp -p @SshOptions "labadmin@${VmIp}:/home/labadmin/backups/$Name" ".local/backup/copies/$Name.part" 2>$null | Out-Null
        $LASTEXITCODE -eq 0
    } finally { Pop-Location }
}

# Copies new VM backups to this laptop and keeps 30 days. A failure is a warning, never a stop.
function CopyBackups {
    try {
        $listed = @(InVm "find /home/labadmin/backups -maxdepth 1 -type f -name '*.tar.cms' -printf '%T@ %s %f\n' 2>/dev/null; true")
        if ($LASTEXITCODE) { throw 'The VM did not list its backups' }
        $folder = Join-Path $Repo '.local\backup\copies'
        [IO.Directory]::CreateDirectory($folder) | Out-Null
        $remote = @($listed | ForEach-Object { if ($_ -match '^([\d.]+) (\d+) ([\w-]+\.tar\.cms)$') { @{ Time = [double]$Matches[1]; Size = [long]$Matches[2]; Name = $Matches[3] } } } | Sort-Object { $_.Time } -Descending)
        $oldest = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() - 30 * 86400
        foreach ($item in $remote) {
            $target = Join-Path $folder $item.Name
            # The newest one is wanted at any age
            if ((Test-Path -LiteralPath $target) -or ($item.Time -lt $oldest -and $item.Name -ne $remote[0].Name)) { continue }
            $part = "$target.part"
            if ((FetchBackup $item.Name) -and (Get-Item -LiteralPath $part).Length -eq $item.Size) {
                Move-Item -LiteralPath $part -Destination $target
                Good "Backup $($item.Name) copied"
            } else {
                Remove-Item -LiteralPath $part -ErrorAction SilentlyContinue
                Warn "Backup $($item.Name) was not copied"
            }
        }
        Get-ChildItem -LiteralPath $folder -Filter '*.tar.cms' | Sort-Object LastWriteTime -Descending | Select-Object -Skip 1 |
            Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-30) } | Remove-Item
    } catch { Warn "Backups were not copied: $($_.Exception.Message)" }
}

function KeysEncrypted {
    $keys = @(Get-ChildItem "$Repo\.local\pki\*.key", "$Repo\.local\backup\backup.key" -ErrorAction SilentlyContinue | Where-Object { $_.Name -ne 'broker.key' })
    if (-not $keys) { return 'no keys' }
    $plain = @($keys | Where-Object { -not (Select-String -LiteralPath $_.FullName -Pattern 'ENCRYPTED' -Quiet) })
    if ($plain) { "$($plain.Count) not encrypted" } else { 'yes' }
}

function BackupAge {
    $newest = Get-ChildItem "$Repo\.local\backup\copies" -Filter '*.tar.cms' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $newest) { return 'none' }
    $days = ((Get-Date) - $newest.LastWriteTime).TotalDays
    if ($days -le 2) { '2 days or less' } else { "$([math]::Floor($days)) days old" }
}

function ArchiveState {
    $ErrorActionPreference = 'Continue'
    try {
        & $Python "$Repo\src\control_panel\archive.py" verify 2>&1 | Out-Null
        if ($LASTEXITCODE) { 'broken' } else { 'intact' }
    } catch { 'not checked' }
}

function VmRunning { (Test-Path -LiteralPath $VBoxManage) -and (VmRegistered) -and (VmInfo 'VMState') -eq 'running' }

# Sends the script on standard input, so the file contents arrive byte for byte
function VmScript([string[]]$Lines) {
    $info = New-Object Diagnostics.ProcessStartInfo 'ssh', ((($SshOptions + "labadmin@$VmIp") -join ' ') + ' "sudo bash -s"')
    $info.WorkingDirectory = $Repo
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $proc = [Diagnostics.Process]::Start($info)
    $out = $proc.StandardOutput.ReadToEndAsync()
    $err = $proc.StandardError.ReadToEndAsync()
    # The empty first line absorbs a byte order mark that .NET may add
    $bytes = [Text.Encoding]::GetEncoding(28591).GetBytes("$([char]10)" + ($Lines -join "$([char]10)") + "$([char]10)")
    $proc.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length)
    $proc.StandardInput.Close()
    if (-not $proc.WaitForExit(600000)) { $proc.Kill(); throw 'The VM did not answer within 10 minutes' }
    @{ Code = $proc.ExitCode; Out = @($out.Result -split "$([char]10)" | Where-Object { $_ }); Err = $err.Result.Trim() }
}

# Repository files and where they live on the VM
function VmFiles {
    $mon = '/home/labadmin/monitoring'
    $map = @()
    foreach ($name in @('compose.yaml', 'flows.json', 'settings.js', 'backup.sh', 'restore-test.sh')) { $map += , @("deploy\monitoring\$name", "$mon/$name") }
    $grafana = Join-Path $Repo 'deploy\monitoring\grafana'
    if (Test-Path -LiteralPath $grafana) {
        foreach ($item in Get-ChildItem -LiteralPath $grafana -Recurse -File) {
            $part = $item.FullName.Substring((Get-Item -LiteralPath $grafana).FullName.Length + 1)
            $map += , @("deploy\monitoring\grafana\$part", "$mon/grafana/$($part.Replace('\', '/'))")
        }
    }
    $map += , @('.local\pki\revoked.crl', '/etc/greenhouse/pki/revoked.crl')
    $map += , @('deploy\platform\nginx.conf', '/etc/nginx/conf.d/greenhouse.conf')
    $map += , @('deploy\platform\grub-greenhouse.cfg', '/etc/default/grub.d/99-greenhouse.cfg')
    $map += , @('deploy\platform\logrotate-greenhouse', '/etc/logrotate.d/greenhouse')
    $map += , @('deploy\platform\journald-greenhouse.conf', '/etc/systemd/journald.conf.d/99-greenhouse.conf')
    foreach ($name in @('greenhouse-backup.service', 'greenhouse-backup.timer')) { $map += , @("deploy\monitoring\$name", "/etc/systemd/system/$name") }
    $map += , @('.local\backup\backup.crt', '/etc/greenhouse/backup.crt')
    $map += , @('src\logshipper.py', '/opt/greenhouse-logshipper/logshipper.py')
    $map += , @('deploy\platform\greenhouse-logshipper.service', '/etc/systemd/system/greenhouse-logshipper.service')
    foreach ($pair in $map) {
        $path = Join-Path $Repo $pair[0]
        if (-not (Test-Path -LiteralPath $path)) { continue }
        if ($pair[1] -match "['\r\n]") { throw "Unusable file name: $($pair[1])" }
        $text = LfText $path
        $sha = [Security.Cryptography.SHA256]::Create()
        $hash = -join ($sha.ComputeHash([Text.Encoding]::GetEncoding(28591).GetBytes($text)) | ForEach-Object { $_.ToString('x2') })
        @{ Local = $pair[0].Replace('\', '/'); Remote = $pair[1]; Text = $text; Hash = $hash }
    }
}

function VmDiff {
    $files = @(VmFiles)
    if (-not $files) { return }
    $lines = foreach ($item in $files) {
        # The dates decide about a revocation list, so the VM sends all of it, in one line
        $read = if ($item.Remote.EndsWith('.crl')) { "echo ""crl `$(tr -d '\r\n' < '$($item.Remote)')""" } else { "tr -d '\r' < '$($item.Remote)' | sha256sum | cut -c1-64" }
        "if [ -f '$($item.Remote)' ]; then $read; else echo missing; fi"
    }
    $result = VmScript $lines
    if ($result.Code -or $result.Out.Count -ne $files.Count) { throw "Could not compare the files on the VM. $($result.Err)" }
    for ($i = 0; $i -lt $files.Count; $i++) {
        $changed = if ($files[$i].Remote.EndsWith('.crl')) { CrlNewer $files[$i].Text $result.Out[$i] } else { $result.Out[$i].Trim() -ne $files[$i].Hash }
        if ($changed) { $files[$i] }
    }
}

# Builds the script that replaces the differing files and restarts only what uses them
function VmApplyScript($Files, [string]$Stamp) {
    $backup = '/var/backups/greenhouse-sync'
    'fail=0'
    "mkdir -p $backup && chmod 700 $backup"
    foreach ($item in $Files) {
        $remote = $item.Remote
        $old = "$backup/$($remote.TrimStart('/').Replace('/', '_')).bak-$Stamp"
        $data = [Convert]::ToBase64String([Text.Encoding]::GetEncoding(28591).GetBytes($item.Text))
        $owner = if ($remote.StartsWith('/home/labadmin/')) { 'labadmin' } else { 'root' }
        $group = if ($remote.EndsWith('.crl')) { 'www-data' } else { $owner }
        $mode = if ($remote.EndsWith('.sh')) { '750' } else { '644' }
        # Writing into the existing file keeps owner, mode and the inode that a container has mounted
        'ok=1'
        "if [ -f '$remote' ]; then cp -p '$remote' '$old' || ok=0; else install -D -o $owner -g $group -m $mode /dev/null '$remote' || ok=0; fi"
        "if [ `$ok = 1 ] && base64 -d > '$remote' <<'GREENHOUSE'"
        $data
        'GREENHOUSE'
        "then echo 'WRITTEN $($item.Local)'; else echo 'FAIL $($item.Local) was not written'; fail=1; fi"
        if ($remote -in '/etc/nginx/conf.d/greenhouse.conf', '/etc/greenhouse/pki/revoked.crl') {
            # An unchanged file must not be removed when nginx had an error before
            "if [ `$ok = 0 ]; then :; elif nginx -t >/dev/null 2>&1; then systemctl reload nginx || { echo 'FAIL nginx did not reload'; fail=1; }"
            "else if [ -f '$old' ]; then cat '$old' > '$remote'; else rm -f '$remote'; fi; echo 'FAIL nginx rejected $($item.Local), the old one is kept'; fail=1; fi"
        }
        if ($remote.EndsWith('/compose.yaml')) {
            "if ! (cd /home/labadmin/monitoring && docker compose config -q) >/dev/null 2>&1; then [ -f '$old' ] && cat '$old' > '$remote'; echo 'FAIL compose.yaml is not valid, the old one is kept'; fail=1; fi"
        }
    }
    $names = @($Files | ForEach-Object { $_.Local })
    if ($names -match 'grub-greenhouse\.cfg$') { "update-grub >/dev/null 2>&1 || { echo 'FAIL update-grub failed'; fail=1; }" }
    if ($names -match 'journald-greenhouse\.conf$') { "systemctl restart systemd-journald || { echo 'FAIL the journal did not restart'; fail=1; }" }
    if ($names -match 'greenhouse-logshipper\.service$') { 'systemctl daemon-reload || fail=1' }
    if ($names -match 'greenhouse-backup\.(service|timer)$') {
        'systemctl daemon-reload || fail=1'
        "systemctl enable --now greenhouse-backup.timer >/dev/null 2>&1 || { echo 'FAIL the backup timer was not enabled'; fail=1; }"
    }
    if ($names -match 'logshipper') { "systemctl restart greenhouse-logshipper || { echo 'FAIL the log shipper did not restart'; fail=1; }" }
    if ($names -match 'compose\.yaml$') { "(cd /home/labadmin/monitoring && docker compose up -d) >/dev/null 2>&1 || { echo 'FAIL docker compose up failed'; fail=1; }" }
    $containers = @()
    if ($names -match 'monitoring/(flows\.json|settings\.js)$') { $containers += 'nodered' }
    if ($names -match 'monitoring/grafana/') { $containers += 'grafana' }
    if ($containers) { "(cd /home/labadmin/monitoring && docker compose restart $($containers -join ' ')) >/dev/null 2>&1 || { echo 'FAIL the containers did not restart'; fail=1; }" }
    'exit $fail'
}

function SyncVm {
    if (-not (Test-Path -LiteralPath (Join-Path $Repo '.local\lab-admin'))) { return }
    $files = @(VmDiff)
    if (-not $files) { Good 'VM files are current'; return }
    Info "Updating on the VM: $(($files | ForEach-Object { $_.Local }) -join ', ')"
    $result = VmScript (VmApplyScript $files (Get-Date -Format 'yyyyMMdd-HHmmss'))
    foreach ($line in $result.Out) { if ($line -like 'WRITTEN *') { Good $line.Substring(8) } elseif ($line -like 'FAIL *') { Warn $line.Substring(5) } }
    if ($result.Code) { throw "The VM update did not finish. $($result.Err)" }
    Good 'VM files updated'
}

function StartBroker {
    $service = Get-Service mosquitto -ErrorAction SilentlyContinue
    if ($service -and $service.Status -ne 'Running') {
        if ($service.Status -eq 'Stopped') { RotateBrokerLog }
        try { Start-Service mosquitto } catch {
            if (-not (HasGrant)) { Grant; try { Start-Service mosquitto } catch { } }
        }
        for ($i = 0; $i -lt 10 -and -not ((Listening $HostIp 8883) -and (LogReadable)); $i++) { Start-Sleep 1 }
    }
    # Outdated files stay behind when the administrator prompt of an update was declined
    if (-not (Listening $HostIp 8883) -or -not (LogReadable) -or -not (BrokerFilesCurrent)) { RunAdmin }
    Good "Mosquitto on ${HostIp}:8883"
}

# Services and containers of the VM that do not run
function VmMissing {
    $states = @(InVm "systemctl is-active $($Services -join ' ')")
    if ($states.Count -ne $Services.Count) { return 'SSH' }
    for ($i = 0; $i -lt $states.Count; $i++) { if ($states[$i] -ne 'active') { $Services[$i] } }
    $running = @(InVm "sudo docker ps --format '{{.Names}}'")
    foreach ($name in $Containers) { if (-not ($running -match $name)) { $name } }
}
function WaitVm([datetime]$Limit) {
    $shown = ''
    while ($missing = @(VmMissing) -join ', ') {
        if ((Get-Date) -gt $Limit) { throw "Not running on the VM: $missing" }
        if ($missing -ne $shown) { Info "Waiting for $missing"; $shown = $missing }
        Start-Sleep 5
    }
    Good "$($Services.Count) VM services and $($Containers.Count) containers"
}

# Bytes the VM has read from and written to its disk since it was switched on
function DiskTraffic([string]$Xml) {
    $sum = @{ Read = [long]0; Written = [long]0 }
    foreach ($match in [regex]::Matches($Xml, 'c="(\d+)"[^>]*/Port\d+/Bytes(Read|Written)"')) { $sum[$match.Groups[2].Value] += [long]$match.Groups[1].Value }
    $sum
}
# Sometimes the VM hangs early in boot, before Linux mounts its disk. Only GRUB has written then (1 KB), so
# switching the VM off cannot damage anything. A VM that wrote more, or came from a saved state, is left alone.
function BootStuck($Seen) {
    try {
        $log = Join-Path (VmInfo 'LogFldr') 'VBox.log'
        if (Select-String -LiteralPath $log -Pattern "'Restoring'|'LOADING'" -Quiet) { return $false }
        $now = DiskTraffic ((VBox debugvm $Vm statistics --pattern '/Public/Storage/*') -join ' ')
    } catch { return $false }
    if ($now.Read -eq 0 -or $now.Written -gt 64KB -or $now.Read -ne $Seen.Read) { $Seen.Read = $now.Read; $Seen.Since = Get-Date; return $false }
    ((Get-Date) - $Seen.Since).TotalSeconds -ge 60
}
function WaitSsh([bool]$Fresh = $true) {
    $limit = (Get-Date).AddMinutes(8)
    $seen = @{ Read = [long]-1; Since = Get-Date }
    $restarts = 0
    while ("$(InVm 'echo ready')" -ne 'ready') {
        if ((Get-Date) -gt $limit) { throw "No SSH login to $VmIp after 8 minutes. Look at the VM window." }
        if ($Fresh -and $restarts -lt 2 -and (BootStuck $seen)) {
            $restarts++
            Warn 'The VM is stuck in early boot, before it uses its disk. Restarting it.'
            VBox controlvm $Vm poweroff | Out-Null
            for ($i = 0; $i -lt 20 -and (VmInfo 'VMState') -ne 'poweroff'; $i++) { Start-Sleep 1 }
            Start-Sleep 2
            VBox startvm $Vm --type gui | Out-Null
            $limit = (Get-Date).AddMinutes(8)
            $seen = @{ Read = [long]-1; Since = Get-Date }
        }
        Start-Sleep 5
    }
}
function Delivered { [long](Invoke-RestMethod "$PanelUrl/api/state" -TimeoutSec 10).bridge.forwarded }
# The total of the panel also has the readings from before this start
function WaitReadings([long]$Before) {
    for ($i = 0; $i -lt 30; $i++) {
        $new = try { (Delivered) - $Before } catch { 0 } # one slow answer is no failed start
        if ($new -ge 2) { Good "Readings reach Mobius ($new new)"; return }
        Start-Sleep 1
    }
    throw "The panel runs, but $new new readings reached Mobius. Run Check."
}
function StartLab {
    Step 'Starting'
    if (-not (Get-NetIPAddress -IPAddress $HostIp -ErrorAction SilentlyContinue)) { throw "No network adapter has $HostIp. Run launcher\greenhouse.ps1 -Action setup as administrator." }
    if (-not (VmRegistered)) { throw "VirtualBox has no VM named $Vm. Run Setup." }
    if (-not (PackagesCurrent)) { try { InstallPackages } catch { Warn $_.Exception.Message } }
    SecureKeys
    StartBroker
    $state = VmInfo 'VMState'
    if ($state -eq 'paused') { VBox controlvm $Vm resume | Out-Null }
    elseif ($state -ne 'running') { Info 'Starting the VM. The first start takes a few minutes.'; VBox startvm $Vm --type gui | Out-Null }
    WaitSsh ($state -notin 'saved', 'paused')
    Good "SSH to labadmin@$VmIp"
    WaitVm ((Get-Date).AddMinutes(8))
    try { SyncVm; WaitVm ((Get-Date).AddMinutes(3)) } catch { Warn $_.Exception.Message }
    $drift = [math]::Abs([DateTimeOffset]::UtcNow.ToUnixTimeSeconds() - [long]"$(InVm 'date +%s')")
    if ($drift -gt 30) { Warn "The VM clock is $drift s away from Windows. Certificates and graphs can fail." }

    CopyBackups
    StartServices | Out-Null
    $before = Delivered
    PanelControl 'start'
    WaitReadings $before
    if (-not $NoBrowser) { Start-Process explorer.exe $PanelUrl } # opens the browser without administrator rights
    Good "Running at $PanelUrl"
}

function RunServices {
    Step 'Services'
    # Write-Host output is not captured, only the returned value
    if (StartServices) { PanelControl 'start'; Good 'Sensors and bridge started' }
    Good 'Tunnel, log shipper and Control Panel checked'
}

$LabPrograms = @('Sensors and bridge', 'Control Panel', 'Log shipper', 'SSH tunnel')
if (HasBoard) { $LabPrograms += 'ESP32 relay' }
# Windows hides the command line of a program that runs as administrator from one that does not.
# Such a program is still recognised by the lab port that it holds.
function HiddenOwner($All, [int[]]$Ports) {
    $owners = @(Get-NetTCPConnection -State Listen -LocalPort $Ports -ErrorAction SilentlyContinue | ForEach-Object { $_.OwningProcess })
    @($All | Where-Object { -not $_.CommandLine -and $owners -contains $_.ProcessId })
}
function StillRunning {
    $all = Procs
    if (Feeders $all) { 'Sensors and bridge' }
    if ((Panel $all) -or (HiddenOwner $all 8788)) { 'Control Panel' }
    if (Shipper $all) { 'Log shipper' }
    if (Relay $all) { 'ESP32 relay' }
    if ((Tunnel $all) -or (HiddenOwner $all 3000, 1880)) { 'SSH tunnel' }
}
# Never switches the power off, which can damage the databases
function StopVm {
    if ((VmInfo 'VMState') -eq 'paused') { VBox controlvm $Vm resume | Out-Null }
    $button = Get-Date
    if ((VmInfo 'VMState') -eq 'running' -and "$(InVm 'echo ready')" -eq 'ready') {
        CopyBackups
        InVm 'sudo systemctl poweroff' | Out-Null
        $button = (Get-Date).AddMinutes(1)
    }
    $limit = (Get-Date).AddMinutes(4)
    while (($state = VmInfo 'VMState') -notin 'poweroff', 'saved', 'aborted', 'aborted-saved') {
        if ((Get-Date) -gt $limit) { throw "The VM is not off, its state is '$state'. Watch its window." }
        if ($state -eq 'running' -and (Get-Date) -ge $button) {
            Info 'The VM does not shut down over SSH. Pressing its power button.'
            try { VBox controlvm $Vm acpipowerbutton | Out-Null } catch { Warn $_.Exception.Message }
            # Early in boot nothing listens to the button
            $button = (Get-Date).AddMinutes(1)
        }
        Start-Sleep 3
    }
    Good 'VM is off'
}
function StopLab {
    Step 'Stopping'
    StopPanel
    EndProcesses (Shipper)
    EndProcesses (Relay)
    EndProcesses (Tunnel)
    for ($i = 0; $i -lt 10 -and (StillRunning); $i++) { Start-Sleep 1 }
    $left = @(StillRunning)
    foreach ($name in $LabPrograms) { if ($left -contains $name) { Warn "$name still running" } else { Good "$name stopped" } }
    $failed = @()
    try { if ((Test-Path -LiteralPath $VBoxManage) -and (VmRegistered)) { StopVm } } catch { $failed += $_.Exception.Message; Warn $_.Exception.Message }
    $service = Get-Service mosquitto -ErrorAction SilentlyContinue
    if ($service -and $service.Status -ne 'Stopped') {
        try {
            try { Stop-Service mosquitto } catch {
                if (HasGrant) { throw }
                Grant
                Stop-Service mosquitto
            }
            Good 'Mosquitto stopped'
        } catch { $failed += "Mosquitto still runs: $($_.Exception.Message)"; Warn $failed[-1] }
    } else { Good 'Mosquitto stopped' }
    # Windows starts Mosquitto itself after a reboot, so the log is rotated here as well
    if ((Get-Service mosquitto -ErrorAction SilentlyContinue).Status -eq 'Stopped') { RotateBrokerLog }
    if ($left) { $failed += "Still running: $($left -join ', ').$(if (-not (IsAdmin)) { ' Started as administrator, so only an administrator can stop it. Use Greenhouse.exe.' })" }
    if ($failed) { throw $failed -join ' ' }
}

function CrlRow([string]$Place, [string]$Pem) {
    $times = CrlTimes $Pem
    $days = if ($times) { [math]::Floor(($times.Until - [DateTime]::UtcNow).TotalDays) }
    $shown = if ($null -eq $days) { 'unknown' } elseif ($days -lt 0) { 'expired' } else { "$days days left" }
    @("Revocation list on $Place", $(if ($days -ge 14) { $shown } else { '14 days or more' }), $shown)
}
function CheckLab {
    Step 'Settings that must match'
    $rows = @(
        @('Host-Only adapter', "$HostIp", "$(if (AdapterName) { $HostIp } else { 'missing' })"),
        @('VM registered', 'yes', "$(if (VmRegistered) { 'yes' } else { 'no' })"))
    if (VmRegistered) {
        $size = "$(VmInfo 'memory'), $(VmInfo 'cpus')"
        # A VM imported before 24 December 2026 still has 3072 MB and 4 processors. That copy is right too.
        $wanted = if ($size -eq '3072, 4') { $size } else { '2048, 3' }
        $rows += , @('VM memory, processors', $wanted, $size)
        $rows += , @('VM card 1', 'nat', "$(VmInfo 'nic1')")
        $rows += , @('VM card 2', "hostonly on $(AdapterName)", "$(VmInfo 'nic2') on $(VmInfo 'hostonlyadapter2')")
        $rows += , @('VM state', 'running', "$(VmInfo 'VMState')")
    }
    $needs = @(AdminNeeds)
    $items = @("Firewall rule $RuleName", "hosts entry $HostsName", 'Mosquitto', 'Mosquitto configuration', 'Mosquitto listening on 8883', 'Mosquitto log access', 'Mosquitto service permission')
    if (HasBoard) { $items += "Firewall rule $RelayRuleName" }
    foreach ($item in $items) {
        $rows += , @($item, 'right', "$(if ($needs -contains $item) { 'wrong' } else { 'right' })")
    }
    if (HasBoard) {
        # Set by hand on the laptop with the board; Start does not create them
        foreach ($side in @(@('HostOnly', $HostIp), @('Hotspot', $HotspotIp))) { $rows += , @("Other services blocked, $($side[0])", 'yes', "$(if (BlockRule "GreenhouseLab-Block-$($side[0])" $side[1]) { 'yes' } else { 'no' })") }
    }
    if (HasBoard) { $rows += , @('ESP32 relay', 'running', "$(if (Relay) { 'running' } else { 'stopped' })") }
    $rows += , @('Plain MQTT 1883', 'closed', "$(if (Listening $HostIp 1883) { 'open' } else { 'closed' })")
    $rows += , @('VM SSH 22', 'open', "$(if (PortOpen $VmIp 22) { 'open' } else { 'closed' })")
    $rows += , @('VM nginx 8443', 'open', "$(if (PortOpen $VmIp 8443) { 'open' } else { 'closed' })")
    $timer = "$(InVm 'systemctl is-active greenhouse-backup.timer')"
    $rows += , @('VM backup timer', 'active', $(if ($timer) { $timer } else { 'unknown' }))
    foreach ($item in @(@('Grafana 3000', 3000), @('Node-RED 1880', 1880), @('Control Panel 8788', 8788))) { $rows += , @($item[0], 'open', "$(if (Exposed $item[1]) { 'open to the network' } elseif (Listening '127.0.0.1' $item[1]) { 'open' } else { 'closed' })") }
    $rows += , @(CrlRow 'Mosquitto' (CrlText "$BrokerData\pki\revoked.crl"))
    $rows += , @(CrlRow 'nginx' ((InVm 'sudo cat /etc/greenhouse/pki/revoked.crl') -join ''))
    $rows += , @('Key files encrypted', 'yes', "$(KeysEncrypted)")
    $rows += , @('Newest backup copy', '2 days or less', "$(BackupAge)")
    $rows += , @('Log archive', 'intact', "$(ArchiveState)")
    $rows += , @('Python environment', 'works', "$(if (PythonWorks $Python 'import paho.mqtt, requests, cryptography') { 'works' } else { 'broken' })")
    $bad = 0
    foreach ($row in $rows) {
        if ($row[1] -eq $row[2]) { Good "$($row[0]): $($row[2])" } else { $bad++; Warn "$($row[0]): $($row[2]), expected $($row[1])" }
    }
    if ($bad) { Warn "$bad setting(s) differ" } else { Good 'Everything matches' }
}

# Git with a time limit and without any password prompt
function RunGit([string]$Arguments, [int]$Seconds = 30) {
    $info = New-Object Diagnostics.ProcessStartInfo 'git', "-c core.quotepath=off $Arguments"
    $info.WorkingDirectory = $Repo
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $info.StandardOutputEncoding = [Text.Encoding]::UTF8
    $info.EnvironmentVariables['GIT_TERMINAL_PROMPT'] = '0'
    $info.EnvironmentVariables['GCM_INTERACTIVE'] = 'never'
    $proc = [Diagnostics.Process]::Start($info)
    $out = $proc.StandardOutput.ReadToEndAsync()
    $err = $proc.StandardError.ReadToEndAsync()
    if (-not $proc.WaitForExit($Seconds * 1000)) {
        try { & taskkill.exe /T /F /PID $proc.Id | Out-Null } catch { }
        return @{ Code = -1; Out = ''; Err = "no answer within $Seconds seconds" }
    }
    @{ Code = $proc.ExitCode; Out = $out.Result.TrimEnd(); Err = $err.Result.Trim() }
}

function GitLines([string]$Arguments) {
    $result = RunGit $Arguments
    if ($result.Code) { throw "git $Arguments failed: $($result.Err)" }
    @($result.Out -split "\r?\n" | Where-Object { $_ })
}

function UpdateState {
    $state = @{ Behind = 0; Blocked = $null }
    if (-not (Get-Command git.exe -ErrorAction SilentlyContinue)) { $state.Blocked = 'Git is not installed'; return $state }
    if (-not (Test-Path -LiteralPath (Join-Path $Repo '.git'))) { $state.Blocked = 'This folder is not a Git clone'; return $state }
    $fetch = RunGit 'fetch --quiet origin main'
    $count = RunGit 'rev-list --count HEAD..refs/remotes/origin/main'
    if (-not $count.Code) { $state.Behind = [int]$count.Out }
    if ($fetch.Code) { $state.Blocked = "Could not reach GitHub: $(($fetch.Err -split "\r?\n")[-1])"; return $state }
    if (-not $state.Behind) { return $state }
    $branch = (RunGit 'symbolic-ref --quiet --short HEAD').Out
    if ($branch -ne 'main') { $state.Blocked = "The branch is '$branch', not main"; return $state }
    # Greenhouse.exe renames itself before an update, so its absence is not a local change
    $changed = @(GitLines 'status --porcelain --untracked-files=no' | Where-Object { $_ -ne ' D Greenhouse.exe' })
    if ($changed) { $state.Blocked = "Local changes: $(($changed | ForEach-Object { $_.Substring(3) }) -join ', ')"; return $state }
    if ((RunGit 'merge-base --is-ancestor HEAD refs/remotes/origin/main').Code) { $state.Blocked = 'This copy has commits that are not on GitHub'; return $state }
    # Also covers ignored files, which git would replace without asking
    $inTheWay = @(GitLines 'diff --name-only --no-renames --diff-filter=A HEAD refs/remotes/origin/main' | Where-Object { Test-Path -LiteralPath (Join-Path $Repo $_) })
    if ($inTheWay) { $state.Blocked = "Files in the way: $($inTheWay -join ', ')" }
    $state
}

function CheckUpdate {
    $state = UpdateState
    Write-Host "[BEHIND] $($state.Behind)"
    if ($state.Blocked) { Write-Host "[BLOCKED] $($state.Blocked -replace '\s+', ' ')" }
}

function Update {
    Step 'Update'
    $state = UpdateState
    if ($state.Blocked) { throw $state.Blocked }
    $old = @(GitLines 'rev-parse --short HEAD')[0]
    if ($state.Behind) {
        $pull = RunGit 'pull --ff-only --quiet origin main' 120
        if ($pull.Code) { throw "git pull failed: $($pull.Err)" }
        if (-not (Test-Path -LiteralPath (Join-Path $Repo 'Greenhouse.exe')) -and (GitLines 'ls-files Greenhouse.exe')) { GitLines 'checkout --quiet HEAD -- Greenhouse.exe' | Out-Null }
    }
    $new = @(GitLines 'rev-parse --short HEAD')[0]
    Write-Host "[UPDATED] $old $new"
    if ($old -ne $new) { ApplyUpdate @(GitLines "diff --name-only --no-renames $old $new") } else { ApplyUpdate @() }
}

function ApplyUpdate([string[]]$Changed) {
    $all = Procs
    $packages = $Changed -contains 'requirements.txt'
    $panel = (Panel $all) -and ($packages -or ($Changed -match '^src/(?!logshipper\.py$|updater\.py$|relay\.py$)'))
    $shipper = (Shipper $all) -and ($packages -or $Changed -contains 'src/logshipper.py')
    $relay = (Relay $all) -and ($packages -or $Changed -contains 'src/relay.py')
    $tunnel = (Tunnel $all) -and $Changed -contains 'launcher/greenhouse.ps1'
    $sensors = $panel -and (SensorsRunning)
    # Stopped before pip, which cannot replace a module that is loaded
    if ($panel) { StopPanel }
    if ($shipper) { EndProcesses (Shipper) }
    if ($relay) { EndProcesses (Relay) }
    if ($tunnel) { EndProcesses (Tunnel) }
    try {
        if ($packages -and (Test-Path -LiteralPath $Python)) { InstallPackages }
    } finally {
        if ((Test-Path -LiteralPath $Python) -and (KeysPresent)) { SecureKeys }
        $stopped = @(@{ tunnel = $tunnel; shipper = $shipper; relay = $relay; panel = $panel }.GetEnumerator() | Where-Object { $_.Value } | ForEach-Object { $_.Key })
        if ($stopped) {
            if ((StartServices $stopped) -and $sensors) { PanelControl 'start' }
            Good 'Changed programs restarted'
        }
    }
    if ((Get-Service mosquitto -ErrorAction SilentlyContinue) -and -not (BrokerFilesCurrent)) { RunAdmin }
    if (VmRunning) { SyncVm; WaitVm ((Get-Date).AddMinutes(3)) } else { Info 'The VM is off. It is updated at the next start.' }
}

$lock = $null
try {
    $Base = [IO.Path]::GetFullPath($Base)
    if (Test-Path -LiteralPath (Join-Path $Repo '.local')) {
        $LogFile = Join-Path $Repo '.local\launcher.log'
        if ((Test-Path -LiteralPath $LogFile) -and (Get-Item -LiteralPath $LogFile).Length -gt 256KB) { Move-Item -LiteralPath $LogFile -Destination "$LogFile.1" -Force -ErrorAction SilentlyContinue }
    }
    if ($Action -notin 'check', 'update-check', 'admin', 'grant') { $lock = ActionLock $Action }
    switch ($Action) {
        'setup' {
            CheckLaptop
            Step '2. Files'
            if (KeysPresent) { Good 'Keys are present' } else { ImportKeys }
            if (VmRegistered) { Good 'VM is in VirtualBox' } else { UnpackVm }
            ProtectKey
            SetupPython
            SetupNetwork
            SetupVm
            Step '6. Mosquitto, firewall and hosts'
            # Only stopped: that needs no administrator
            if ((HasGrant) -and -not (Listening $HostIp 8883)) {
                try { Start-Service mosquitto } catch { }
                for ($i = 0; $i -lt 10 -and -not (Listening $HostIp 8883); $i++) { Start-Sleep 1 }
            }
            RunAdmin
            StartLab
        }
        'start' { StartLab }
        'stop' { StopLab }
        'check' { CheckLab }
        'services' { RunServices }
        'grant' {
            if (IsAdmin) { Start-Transcript -Path (Join-Path $Base 'admin.log') -Force | Out-Null; try { DoGrant } finally { Stop-Transcript | Out-Null } }
            else { Grant }
        }
        'import-keys' { Step 'Keys'; ImportKeys; ProtectKey; SetupPython; SecureKeys }
        'import-vm' { Step 'Virtual machine'; UnpackVm }
        'update-check' { CheckUpdate }
        'update' { Update }
        'admin' { Start-Transcript -Path (Join-Path $Base 'admin.log') -Force | Out-Null; try { DoAdmin } finally { Stop-Transcript | Out-Null } }
    }
} catch {
    $reason = $_.Exception.Message -replace '\s*[\r\n]+\s*', ' '
    Write-Host ''; Write-Host "  [STOP]  $reason" -ForegroundColor Red
    Record "[STOP] $reason"
    exit 1
} finally {
    if ($lock) { $lock.Dispose() }
}
