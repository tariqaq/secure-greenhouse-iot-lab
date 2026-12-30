"""Tests for launcher/greenhouse.ps1. Nothing here touches the running lab."""
import base64
import gzip
import hashlib
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "launcher" / "greenhouse.ps1"
SETUP_ALL = ROOT / "scripts" / "setup-all.ps1"
BASH = Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Git" / "bin" / "bash.exe"
SID = "S-1-5-21-1111111111-2222222222-3333333333-1001"
ACE = f"(A;;CCLCSWRPWPLORC;;;{SID})"
DACL = ("D:(A;;CCLCSWRPWPDTLOCRRC;;;SY)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)"
        "(A;;CCLCSWLOCRRC;;;IU)(A;;CCLCSWLOCRRC;;;SU)")
SACL = "S:(AU;FA;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;WD)"


# One PowerShell for the whole module. Each case gets a new runspace, so no mock or variable is left over.
SERVER = r'''
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$path = $env:PATH; $modules = $env:PSModulePath; $vbox = $env:VBOX_MSI_INSTALL_PATH
while ($line = [Console]::In.ReadLine()) {
    $env:PATH = $path; $env:PSModulePath = $modules; $env:VBOX_MSI_INSTALL_PATH = $vbox
    $ps = [powershell]::Create()
    $in = New-Object Management.Automation.PSDataCollection[psobject]; $in.Complete()
    $out = New-Object Management.Automation.PSDataCollection[psobject]
    $code = 0; $failed = $null
    try {
        $text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line))
        [void]$ps.AddScript(". {$([char]10)$text$([char]10)} *>&1 | Out-String -Stream -Width 10000")
        $ps.EndInvoke($ps.BeginInvoke($in, $out))
        $set = $ps.Runspace.SessionStateProxy.GetVariable('exitCode')
        if ($set) { $code = $set }
    } catch { $code = 1; $failed = $_.Exception.Message }
    $all = (@($out) + $failed | Where-Object { $_ -ne $null }) -join "`n"
    $ps.Dispose()
    [Console]::Out.WriteLine("@@$code " + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($all)))
}
'''
shell = None


def setUpModule():
    global shell
    folder = tempfile.mkdtemp(prefix="green house ")
    unittest.addModuleCleanup(remove, Path(folder))
    server = Path(folder) / "server.ps1"
    server.write_text(SERVER)
    # A missing VirtualBox folder keeps every case away from the real VM
    shell = subprocess.Popen(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(server)],
                             stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, cwd=folder,
                             env={**os.environ, "VBOX_MSI_INSTALL_PATH": str(Path(folder) / "no-virtualbox")})
    unittest.addModuleCleanup(shell.wait, 30)
    unittest.addModuleCleanup(shell.stdin.close)


def powershell(code):
    watchdog = threading.Timer(120, shell.kill)
    watchdog.start()
    try:
        shell.stdin.write(base64.b64encode(code.encode()) + b"\n")
        shell.stdin.flush()
        while not (line := shell.stdout.readline()).startswith(b"@@"):
            if not line:
                raise RuntimeError("PowerShell ended")
    finally:
        watchdog.cancel()
    status, _, text = line[2:].strip().partition(b" ")
    out = base64.b64decode(text).decode("utf-8", "replace").replace("\r\n", "\n")
    return int(status), out + "\n" if out else ""


def quoted(text):
    return "'" + str(text).replace("'", "''") + "'"


def functions(code, script=SCRIPT):
    """Runs code after defining the script's functions, without running any action."""
    load = ("$ErrorActionPreference='Stop';$t=$null;$e=$null;"
            f"$ast=[Management.Automation.Language.Parser]::ParseFile('{script}',[ref]$t,[ref]$e);"
            "if($e){throw $e[0]};"
            "foreach($f in $ast.FindAll({$args[0] -is [Management.Automation.Language.FunctionDefinitionAst]},$false))"
            "{Invoke-Expression $f.Extent.Text};")
    return powershell(load + code)


def crl(days_left, age=1):
    """A revocation list that was issued age days ago and ends in days_left days."""
    now = datetime.now(timezone.utc)
    builder = (x509.CertificateRevocationListBuilder()
               .issuer_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Test CA")]))
               .last_update(now - timedelta(days=age)).next_update(now + timedelta(days=days_left, hours=1)))
    signed = builder.sign(ec.generate_private_key(ec.SECP256R1()), hashes.SHA256())
    return signed.public_bytes(serialization.Encoding.PEM).decode()


def remove(folder):
    def writable(function, path, _):
        os.chmod(path, stat.S_IWRITE)
        function(path)
    shutil.rmtree(folder, onerror=writable)


class Base(unittest.TestCase):
    def setUp(self):
        self.fresh()

    def fresh(self):
        # A space in the name, because members keep the project in such folders
        self.tmp = Path(tempfile.mkdtemp(prefix="green house "))
        self.addCleanup(remove, self.tmp)

    def copy_script(self, repo):
        (repo / "launcher").mkdir(parents=True, exist_ok=True)
        shutil.copy(SCRIPT, repo / "launcher" / SCRIPT.name)

    def run_action(self, repo, action, *args, env=None):
        sets = "".join(f"$env:{name}={quoted(value)};" for name, value in (env or {}).items())
        words = " ".join(a if a.startswith("-") else quoted(a) for a in args)
        return powershell(f"{sets}& {quoted(repo / 'launcher' / SCRIPT.name)} -Action {action} {words};$exitCode=$LASTEXITCODE")


class ScriptTests(unittest.TestCase):
    def test_text_guards(self):
        text = SCRIPT.read_text(encoding="utf-8")
        # Broker ports are never connected to, and the VM settings are left alone
        self.assertNotRegex(text, r"PortOpen \S+ (8883|1883)")
        self.assertNotRegex(text, r"modifyvm[^\n]*--(memory|cpus|paravirt)")
        # SSH notices a dead connection
        options = next(line for line in text.splitlines() if line.startswith("$SshOptions"))
        self.assertIn("ServerAliveInterval=15", options)
        self.assertIn("ServerAliveCountMax=3", options)
        for line in SETUP_ALL.read_text(encoding="utf-8").splitlines():
            if "BatchMode=yes" in line:
                self.assertIn("ServerAliveInterval=", line)
                self.assertIn("ServerAliveCountMax=", line)
        # The operator uses the group that Ubuntu already has
        bootstrap = (ROOT / "deploy" / "platform" / "bootstrap.sh").read_text(encoding="utf-8")
        self.assertIn("useradd -m -s /bin/bash -g operator operator\n", bootstrap)

    def add(self, sddl, sid=SID):
        return functions(f"AddServiceAce '{sddl}' '{sid}'")

    def test_service_permission_adds_one_entry(self):
        wide = DACL + f"(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;{SID})" + SACL
        narrow = DACL + f"(A;;CCLC;;;{SID})"
        for before, after in ((DACL + SACL, DACL + ACE + SACL), (DACL + ACE + SACL, DACL + ACE + SACL),
                              (DACL, DACL + ACE), (wide, wide), (narrow, narrow + ACE)):
            code, out = self.add(before)
            self.assertEqual((code, out.strip()), (0, after), before)
        self.assertNotEqual(self.add(DACL, "WD")[0], 0, "a bad SID is refused")

    def apply(self, *changed):
        """Runs ApplyUpdate with everything outside it replaced, and returns what it did."""
        mocks = ("function Procs{};function Panel{@{CommandLine='server.py'}};function Shipper{1};function Tunnel{1};"
                 "function Relay{1};function SensorsRunning{$true};function StopPanel{'stop panel'|Write-Host};"
                 "function EndProcesses{'end process'|Write-Host};function PanelControl($Do){\"sensors $Do\"|Write-Host};"
                 "function StartServices($Which){\"start $(($Which|Sort-Object) -join ',')\"|Write-Host;$Which -contains 'panel'};"
                 "function BrokerFilesCurrent{$true};function VmRunning{$false};function Info{};function Good{};"
                 "$Repo='no-repository';$Python='no-python';")
        items = ",".join(f"'{c}'" for c in changed)
        code, out = functions(f"{mocks}ApplyUpdate @({items})")
        self.assertEqual(code, 0, out)
        return out.split("\n")[:-1]

    def test_update_restarts_only_what_changed(self):
        for changed, done in ((("README.md", "src/updater.py"), []),
                              (("src/bridge.py",), ["stop panel", "start panel", "sensors start"]),
                              (("src/logshipper.py",), ["end process", "start shipper"]),
                              (("src/relay.py",), ["end process", "start relay"]),
                              (("launcher/greenhouse.ps1",), ["end process", "start tunnel"])):
            self.assertEqual(self.apply(*changed), done, changed)

    def test_finding_and_ending_processes(self):
        # Pattern that matches nothing, as when a program is already stopped
        code, out = functions("$Repo='Z:/none';EndProcesses (Feeders @());EndProcesses $null;"
                              "$p=Start-Process ping -ArgumentList '-n 60 127.0.0.1' -WindowStyle Hidden -PassThru;"
                              "EndProcesses @(@{ProcessId=$p.Id});$p.WaitForExit(5000)")
        self.assertEqual((code, out.strip()), (0, "True"), out)
        # A program with a hidden command line is found by its port
        out = functions("function Get-NetTCPConnection{@{OwningProcess=7}};"
                        "(HiddenOwner @(@{ProcessId=7;CommandLine=$null},@{ProcessId=8;CommandLine=$null}) 8788).ProcessId;"
                        "@(HiddenOwner @(@{ProcessId=7;CommandLine='node app'}) 3000).Count")[1]
        self.assertEqual(out.split(), ["7", "0"], out)

    def test_stop_fails_when_a_program_survives(self):
        mocks = ("$LabPrograms='Control Panel','Log shipper','ESP32 relay';$VBoxManage='Z:/none';function Step{};"
                 "function Good($T){$T|Write-Host};function Warn($T){$T|Write-Host};function StopPanel{};"
                 "function EndProcesses($P){if($P){\"end $P\"|Write-Host}};function Procs{1};function Feeders{};function Panel{};"
                 "function Shipper{};function Tunnel{};function HiddenOwner{};function Relay{'relay'};function Start-Sleep{};"
                 "function Get-Service{};function IsAdmin{$true};function StillRunning{%s};try{StopLab}catch{'STOP '+$_.Exception.Message}")
        for name in ("Log shipper", "ESP32 relay"):
            out = functions(mocks % f"'{name}'")[1].split("\n")[:-1]
            self.assertEqual(out[0], "end relay", out)
            self.assertIn("Control Panel stopped", out)
            self.assertIn(f"{name} still running", out)
            self.assertEqual(out[-1], f"STOP Still running: {name}.")
        self.assertNotIn("STOP", functions(mocks % "")[1])

    def services(self, exposed, which="'tunnel','panel'", elevated=""):
        """Runs StartServices with a tunnel and panel already running, and returns what it did."""
        mocks = ("$panel=$true;$tunnel=$true;function Procs{1};function Good{};"
                 f"function ListenAddresses($Port){{if(@({exposed}) -contains $Port){{'0.0.0.0'}}else{{'127.0.0.1'}}}};"
                 "function Panel{if($script:panel){'panel'}};function Tunnel{if($script:tunnel){'tunnel'}};function Shipper{'shipper'};"
                 "function StopPanel{'stop panel'|Write-Host;$script:panel=$false};"
                 "function EndProcesses($P){if($P){\"end $P\"|Write-Host;if($P -eq 'tunnel'){$script:tunnel=$false}}};"
                 f"function Elevated($P){{@({elevated}) -contains \"$P\"}};"
                 "function Feeders{};function Listening{$script:panel};"
                 "function StartHidden($Exe,$A){\"start $Exe $($A -join ' ')\"|Write-Host;if($Exe -ne 'ssh'){$script:panel=$true}};"
                 "$Python='python';$VmIp='vm';$SshOptions=@();")
        code, out = functions(f"{mocks}StartServices @({which})|Out-Null")
        self.assertEqual(code, 0, out)
        return out.split("\n")[:-1]

    def test_start_replaces_exposed_and_elevated_programs(self):
        # Open to the network: moved to this computer
        out = self.services("3000,8788")
        self.assertEqual(out[:2], ["end tunnel", "stop panel"])
        self.assertIn("-L 127.0.0.1:3000:127.0.0.1:3000 -L 127.0.0.1:1880:127.0.0.1:1880", out[2])
        self.assertEqual(out[3:], ["start python src/control_panel/server.py"])
        self.assertEqual(self.services(""), [])
        self.assertEqual(self.services("3000,8788", "'shipper'"), [])
        # Running with administrator rights: replaced
        out = self.services("", "'tunnel','shipper','panel'", "'tunnel','shipper','panel'")
        self.assertEqual(out[:3], ["end tunnel", "end shipper", "stop panel"])
        self.assertEqual(len([line for line in out if line.startswith("start ")]), 2, out)

    def test_programs_start_without_administrator_rights(self):
        """Starts one short own process through Launch and reads its token."""
        out = functions("'plain','C:\\a b\\x.py','say \"hi\"','end \\ ' | ForEach-Object { QuoteArgument $_ }")[1]
        self.assertEqual(out.split("\n")[:-1], ["plain", '"C:\\a b\\x.py"', '"say \\"hi\\""', '"end \\ "'])
        with tempfile.TemporaryDirectory(prefix="green house ") as folder:
            code, out = functions(
                f"$Repo='{folder}';$p=Launch 'ping' @('-n','30','127.0.0.1');"
                "try{UserType;\"$(IsAdmin) $([Greenhouse.User]::Elevated($PID)) $([Greenhouse.User]::Elevated($p.Id))\"}"
                "finally{Stop-Process -Id $p.Id -Force;$p.WaitForExit()}")
            self.assertEqual(code, 0, out)
            admin, mine, started = out.split()
            self.assertEqual((mine, started), (admin, "False"), out)
            if admin == "True":
                # The error text of a program that stops right away still arrives
                code, out = functions(f"$Repo='{folder}';StartHidden 'ping' @('-n','1','no-such-host.invalid')")
                self.assertNotEqual(code, 0, out)
                self.assertIn("stopped right after starting", out)

    def test_vm_script_is_valid_bash(self):
        # The backup timer is installed and checked
        files = "@(@{Local='deploy/monitoring/greenhouse-backup.timer';Remote='/etc/systemd/system/greenhouse-backup.timer';Text='a'})"
        out = functions(f"(VmApplyScript {files} 's') -join [char]10")[1]
        self.assertIn("systemctl daemon-reload", out)
        self.assertIn("systemctl enable --now greenhouse-backup.timer", out)
        self.assertIn("FAIL the backup timer was not enabled", out)

    def test_start_applies_broker_files_left_by_a_declined_prompt(self):
        mocks = ("function Get-Service{@{Status='Running'}};function Listening{$true};function LogReadable{$true};function Good{};"
                 "function RunAdmin{'admin'|Write-Host};function BrokerFilesCurrent{$%s};StartBroker")
        self.assertEqual(functions(mocks % "false")[1].strip(), "admin")
        self.assertEqual(functions(mocks % "true")[1].strip(), "")

    def stuck(self, written, read="103140352", log="fresh start", waited=90):
        with tempfile.TemporaryDirectory() as folder:
            (Path(folder) / "VBox.log").write_text(log)
            stats = (f'<Counter c="{read}" unit="bytes" vis="used" name="/Public/Storage/AHCI0/Port0/BytesRead"/>'
                     f'<Counter c="{written}" unit="bytes" vis="used" name="/Public/Storage/AHCI0/Port0/BytesWritten"/>'
                     '<Counter c="9" unit="count" name="/Public/Storage/AHCI0/Port0/ReqsRead"/>')
            code, out = functions(f"function VmInfo{{'{folder}'}};function VBox{{'{stats}'}};$Vm='x';"
                                  f"BootStuck @{{Read=[long]103140352;Since=(Get-Date).AddSeconds(-{waited})}}")
        self.assertEqual(code, 0, out)
        return out.strip() == "True"

    def test_only_an_untouched_vm_counts_as_stuck(self):
        for stuck, case in ((True, dict(written=1024)), (False, dict(written=1024, waited=20)),
                            (False, dict(written=5_000_000)), (False, dict(written=1024, read="103999999")),
                            (False, dict(written=0, read="0")),
                            (False, dict(written=1024, log="Console: Machine state changed to 'Restoring'"))):
            self.assertEqual(self.stuck(**case), stuck, case)

        files = "@(" + ",".join(
            f"@{{Local='{local}';Remote='{remote}';Text=\"a$([char]10)\";Hash='0'}}" for local, remote in (
                ("deploy/monitoring/compose.yaml", "/home/labadmin/monitoring/compose.yaml"),
                ("deploy/monitoring/flows.json", "/home/labadmin/monitoring/flows.json"),
                (".local/pki/revoked.crl", "/etc/greenhouse/pki/revoked.crl"),
                ("deploy/platform/nginx.conf", "/etc/nginx/conf.d/greenhouse.conf"),
                ("deploy/platform/grub-greenhouse.cfg", "/etc/default/grub.d/99-greenhouse.cfg"),
                ("deploy/platform/journald-greenhouse.conf", "/etc/systemd/journald.conf.d/99-greenhouse.conf"),
                ("deploy/platform/greenhouse-logshipper.service", "/etc/systemd/system/greenhouse-logshipper.service"),
            )) + ")"
        code, out = functions(f"(VmApplyScript {files} 'stamp') -join [char]10")
        self.assertEqual(code, 0, out)
        for part in ("nginx -t", "update-grub", "docker compose restart nodered", "systemctl daemon-reload", "systemctl restart systemd-journald",
                     "/var/backups/greenhouse-sync/etc_nginx_conf.d_greenhouse.conf.bak-stamp"):
            self.assertIn(part, out)
        self.assertNotIn("restart grafana", out)
        if BASH.exists():
            check = subprocess.run([str(BASH), "-n"], input=out.replace("\r", "").encode(), capture_output=True)
            self.assertEqual(check.returncode, 0, check.stderr)


    STOP = ("$VBoxManage=$PSHOME;$Vm='vm';$LabPrograms=@();function Step{};function Good($T){$T|Write-Host};function Info($T){$T|Write-Host};"
            "function Warn($T){\"warn $T\"|Write-Host};function StopPanel{};function EndProcesses{};function Shipper{};function Tunnel{};"
            "function StillRunning{};function Start-Sleep{};function CopyBackups{'copy'|Write-Host};function VmRegistered{$true};"
            "$script:clock=[DateTime]'2026-01-01';function Get-Date{$script:clock=$script:clock.AddSeconds(20);$script:clock};"
            "function Get-Service{@{Status='Running'}};function Stop-Service{'broker stopped'|Write-Host};"
            "function VmInfo{$script:state};function VBox{\"vbox $args\"|Write-Host;if($args[2] -eq 'acpipowerbutton'){%s}};"
            "function InVm($C){%s};$script:state='%s';try{StopLab}catch{'STOP '+$_.Exception.Message}")

    def stop(self, state, on_button="", in_vm=""):
        code, out = functions(self.STOP % (on_button, in_vm, state))
        self.assertEqual(code, 0, out)
        return out.split("\n")[:-1]

    def test_stop_shuts_the_vm_down_and_then_the_broker(self):
        # SSH answers
        out = self.stop("running", in_vm="if($C -eq 'echo ready'){'ready'}else{$script:state='poweroff'}")
        self.assertEqual(out, ["copy", "VM is off", "broker stopped", "Mosquitto stopped"])
        # SSH is dead: the power button
        out = self.stop("running", "$script:state='poweroff'")
        self.assertIn("vbox controlvm vm acpipowerbutton", out)
        self.assertEqual(out[-3:], ["VM is off", "broker stopped", "Mosquitto stopped"])
        # The VM stays on: Mosquitto is stopped anyway
        for state in ("running", "starting"):
            out = self.stop(state)
            self.assertNotIn("VM is off", out)
            self.assertIn("Mosquitto stopped", out)
            self.assertIn(f"STOP The VM is not off, its state is '{state}'", out[-1])
            self.assertEqual({line for line in out if line.startswith("vbox")},
                             {"vbox controlvm vm acpipowerbutton"} if state == "running" else set())
        for state in ("saved", "aborted", "aborted-saved"):
            self.assertEqual(self.stop(state)[0], "VM is off", state)

    def readings(self, *totals):
        mocks = (f"$script:t=[Collections.Queue]@({','.join(map(str, totals))});function Start-Sleep{{}};function Good($T){{$T|Write-Host}};"
                 "function Delivered{if($t.Count -gt 1){$t.Dequeue()}else{$t.Peek()}};"
                 "try{WaitReadings 500}catch{'STOP '+$_.Exception.Message}")
        return functions(mocks)[1].strip()

    def test_start_waits_for_services_and_new_readings(self):
        mocks = ("$Services='nginx','mobius';$Containers='influxdb','nodered','grafana';function Good($T){$T|Write-Host};"
                 "function Info($T){$T|Write-Host};function Start-Sleep{$script:n++};$script:n=0;"
                 "function InVm($C){if($C -like 'systemctl*'){%s}else{'monitoring-influxdb-1','monitoring-nodered-1';if($n){'monitoring-grafana-1'}}};"
                 "try{WaitVm (Get-Date).AddSeconds(%d)}catch{'STOP '+$_.Exception.Message}")
        out = functions(mocks % ("'active';if($n){'active'}else{'failed'}", 60))[1]
        self.assertEqual(out.split("\n")[:-1], ["Waiting for mobius, grafana", "2 VM services and 3 containers"])
        self.assertEqual(functions(mocks % ("'active','inactive'", -1))[1].strip(), "STOP Not running on the VM: mobius, grafana")
        self.assertEqual(functions(mocks % ("", -1))[1].strip(), "STOP Not running on the VM: SSH")
        # Only new readings count
        self.assertEqual(self.readings(500, 501, 502), "Readings reach Mobius (2 new)")
        self.assertEqual(self.readings(500, 501), "STOP The panel runs, but 1 new readings reached Mobius. Run Check.")
        # One slow answer of the panel does not stop the start
        code = ("$script:n=0;function Start-Sleep{};function Good($T){$T|Write-Host};"
                "function Delivered{$script:n++;if($n -eq 1){throw 'timeout'};502};WaitReadings 500")
        self.assertEqual(functions(code)[1].strip(), "Readings reach Mobius (2 new)")


class RelayTests(Base):
    """The ESP32 relay belongs to the lab only on a laptop where a board was set up."""

    def setUp(self):
        super().setUp()
        (self.tmp / "src").mkdir()
        (self.tmp / "src" / "relay.py").write_text("")

    def board(self):
        (self.tmp / ".local" / "pki").mkdir(parents=True)
        (self.tmp / ".local" / "pki" / "sensor01-esp32.crt").write_text("x")

    def run_code(self, code):
        code, out = functions(f"$Repo='{self.tmp}';" + code)
        self.assertEqual(code, 0, out)
        return out.split("\n")[:-1]

    def start(self, panel=True, running=False, fails=False):
        mocks = (f"$script:panel=${str(panel).lower()};$Python='python';$VmIp='vm';$SshOptions=@();"
                 "function Good{};function Warn($T){\"warn $T\"|Write-Host};function Procs{1};function Exposed{$false};"
                 "function Elevated{$false};function Tunnel{1};function Shipper{1};function Feeders{};function EndProcesses{};"
                 f"function Relay{{if(${str(running).lower()}){{1}}}};function Panel{{if($script:panel){{1}}}};"
                 "function Listening{$script:panel};function StartHidden($Exe,$A){\"start $A\"|Write-Host;"
                 f"if($A[0] -eq 'src/relay.py'){{if(${str(fails).lower()}){{throw 'no python'}}}}else{{$script:panel=$true}}}};")
        return self.run_code(mocks + "$r=@(StartServices);\"returned $($r -join ',')\"")

    def test_the_relay_starts_only_with_a_board(self):
        self.assertEqual(self.start(), ["returned False"], "no board")
        self.board()
        # Also when the panel already runs
        self.assertEqual(self.start(), ["start src/relay.py", "returned False"])
        self.assertEqual(self.start(panel=False), ["start src/relay.py", "start src/control_panel/server.py", "returned True"])
        self.assertEqual(self.start(running=True), ["returned False"])
        # A relay that does not start is only a warning
        self.assertEqual(self.start(panel=False, fails=True),
                         ["start src/relay.py", "warn ESP32 relay not started: no python",
                          "start src/control_panel/server.py", "returned True"])
        (self.tmp / "src" / "relay.py").unlink()
        self.assertEqual(self.start(), ["returned False"], "no relay.py")

    def needs(self, address):
        """Runs AdminNeeds with everything right except the hotspot rule, which has this local address or is missing."""
        mocks = ("$RuleName='host';$RelayRuleName='GreenhouseLab-ESP32-Hotspot';$HostIp='192.168.56.1';$HotspotIp='192.168.137.1';"
                 "$HostsName='gw.greenhouse.lab';function Get-Command{1};function Get-Content{'192.168.56.1 gw.greenhouse.lab'};"
                 "function Get-Service{1};function BrokerFilesCurrent{$true};function SameFile{$true};function Listening{$true};"
                 "function LogReadable{$true};function HasGrant{$true};"
                 f"$script:hot='{address}';function Get-NetFirewallRule($Name){{if($Name -eq 'host' -or $script:hot){{"
                 "@{Name=$Name;Enabled='True';Direction='Inbound';Action='Allow'}}};"
                 "filter Get-NetFirewallPortFilter{@{Protocol='TCP';LocalPort=$(if($_.Name -eq 'host'){8883}else{18883})}};"
                 "filter Get-NetFirewallAddressFilter{if($_.Name -eq 'host'){@{LocalAddress=$HostIp;RemoteAddress='192.168.56.0/255.255.255.0'}}"
                 "else{@{LocalAddress=$script:hot;RemoteAddress='192.168.137.0/255.255.255.0'}}};")
        return self.run_code(mocks + "AdminNeeds")

    def test_the_hotspot_rule_is_needed_only_with_a_board(self):
        self.assertEqual(self.needs(""), [])
        self.assertEqual(self.needs("Any"), [])
        self.board()
        self.assertEqual(self.needs("192.168.137.1"), [])
        for address in ("", "Any"):
            self.assertEqual(self.needs(address), ["Firewall rule GreenhouseLab-ESP32-Hotspot"])

    def check(self, extra=""):
        mocks = ("$HostIp='h';$VmIp='v';$Python='p';$RuleName='host';$RelayRuleName='hotspot';function Step{};"
                 "function Good($T){$T|Write-Host};function Warn($T){$T|Write-Host};function AdapterName{};"
                 "function VmRegistered{$false};function AdminNeeds{};function PortOpen{$true};function Listening{$true};"
                 "function PythonWorks{$true};function InVm{'active'};function KeysEncrypted{'yes'};function BackupAge{'none'};"
                 "function ArchiveState{'intact'};function ListenAddresses{'127.0.0.1'};function Relay{};"
                 "$HotspotIp='s';function BlockRule($Name,$Address){\"$Name $Address\" -eq 'GreenhouseLab-Block-Hotspot s'};")
        return self.run_code(mocks + extra + "CheckLab")

    def test_check_reports_what_differs_and_relay_rows_only_with_a_board(self):
        # Each later definition replaces the one above: a port open to the network and broken state
        out = "\n".join(self.check("function InVm{'inactive'};function KeysEncrypted{'1 not encrypted'};function ArchiveState{'broken'};"
                                   "function ListenAddresses($Port){if($Port -eq 1880){'127.0.0.1';'192.168.1.5'}else{'127.0.0.1'}};"))
        for line in ("Node-RED 1880: open to the network, expected open", "Grafana 3000: open\n", "Control Panel 8788: open\n",
                     "VM backup timer: inactive, expected active", "Key files encrypted: 1 not encrypted, expected yes",
                     "Newest backup copy: none, expected 2 days or less", "Log archive: broken, expected intact",
                     "Revocation list on Mosquitto: unknown, expected 14 days or more",
                     "Revocation list on nginx: unknown, expected 14 days or more"):
            self.assertIn(line, out)
        without = self.check()
        self.assertNotRegex("\n".join(without), "(?m)hotspot|ESP32|^: ")
        self.board()
        rows = self.check()
        self.assertIn("Firewall rule hotspot: right", rows)
        self.assertIn("ESP32 relay: stopped, expected running", rows)
        self.assertIn("Other services blocked, HostOnly: no, expected yes", rows)
        self.assertIn("Other services blocked, Hotspot: yes", rows)
        self.assertEqual(len(rows), len(without) + 4)


class RevocationListTests(Base):
    def setUp(self):
        super().setUp()
        self.repo, self.data = self.tmp / "repo", self.tmp / "data"
        self.mine, self.deployed = self.repo / ".local" / "pki" / "revoked.crl", self.data / "pki" / "revoked.crl"
        for path in (self.mine, self.deployed):
            path.parent.mkdir(parents=True)
        self.vars = f"$Repo='{self.repo}';$BrokerData='{self.data}';$BrokerDir='Z:/none';$LabUser=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value;"

    def run_code(self, code):
        code, out = functions(self.vars + code)
        self.assertEqual(code, 0, out)
        return out.strip()

    def test_times_and_days_left_are_those_of_the_list(self):
        self.mine.write_text(crl(40))
        parsed = x509.load_pem_x509_crl(self.mine.read_bytes())
        out = self.run_code("$t=CrlTimes (LfText \"$Repo\\.local\\pki\\revoked.crl\");$t.From.ToString('s');$t.Until.ToString('s')")
        self.assertEqual(out.split(), [t.strftime("%Y-%m-%dT%H:%M:%S") for t in (parsed.last_update_utc, parsed.next_update_utc)])
        for days, wanted in ((20, "20 days left|20 days left"), (14, "14 days left|14 days left"),
                             (13, "14 days or more|13 days left"), (-2, "14 days or more|expired")):
            self.mine.write_text(crl(days, age=30))
            self.assertEqual(self.run_code("(CrlRow 'nginx' (LfText \"$Repo\\.local\\pki\\revoked.crl\"))[1,2] -join '|'"), wanted)
        self.assertEqual(self.run_code("(CrlRow 'nginx' '') -join '|'"), "Revocation list on nginx|14 days or more|unknown")

    def test_only_a_newer_list_is_deployed_to_the_broker(self):
        old, new = crl(50, age=40), crl(89)
        for mine, deployed, current in ((new, old, "False"), (old, new, "True"), (new, new.replace("\n", "\r\n"), "True"),
                                        (new, None, "False"), ("damaged", old, "True"), (None, old, "True")):
            for path, text in ((self.mine, mine), (self.deployed, deployed)):
                path.unlink(missing_ok=True)
                if text:
                    path.write_bytes(text.encode())
            self.assertEqual(self.run_code("BrokerFilesCurrent"), current)

        # No access to the deployed list is no reason for a prompt
        self.mine.write_text(crl(89))
        self.deployed.write_text(crl(50, age=40))
        subprocess.run(["icacls", str(self.deployed), "/deny", "*S-1-1-0:(RD)"], check=True, capture_output=True)
        try:
            self.assertEqual(self.run_code("CrlText \"$BrokerData\\pki\\revoked.crl\";BrokerFilesCurrent").split("\n"), ["no access", "True"])
        finally:
            subprocess.run(["icacls", str(self.deployed), "/remove:d", "*S-1-1-0"], check=True, capture_output=True)

    def test_deploying_the_broker_keeps_a_newer_list(self):
        (self.repo / "scripts").mkdir()
        (self.repo / "scripts" / "configure-secure-broker.ps1").write_text(
            "Copy-Item \"$Repo\\.local\\pki\\*\" \"$BrokerData\\pki\" -Force;'configured'|Write-Host")
        old, new = crl(50, age=40), crl(89)
        # Started from PowerShell 7, Get-FileHash would not load
        deploy = "$env:PSModulePath=[Environment]::GetEnvironmentVariable('PSModulePath','Machine');function Restart-Service{'restart'|Write-Host};DeployBroker"
        for ca, mine, deployed, after, out in (("same", old, new, new, "configured\nrestart"), ("same", new, old, new, "configured"),
                                               ("other", old, new, old, "configured")):
            (self.mine.parent / "ca.crt").write_text("same")
            (self.deployed.parent / "ca.crt").write_text(ca)
            self.mine.write_text(mine)
            self.deployed.write_text(deployed)
            self.assertEqual(self.run_code(deploy), out)
            self.assertEqual(self.deployed.read_text(), after)

        # A failed deployment keeps it too
        (self.repo / "scripts" / "configure-secure-broker.ps1").write_text(
            "Copy-Item \"$Repo\\.local\\pki\\*\" \"$BrokerData\\pki\" -Force;throw 'interrupted'")
        for folder in (self.mine.parent, self.deployed.parent):
            (folder / "ca.crt").write_text("same")
        self.mine.write_text(crl(50, age=40))
        self.deployed.write_text(new := crl(89))
        out = self.run_code("$env:PSModulePath=[Environment]::GetEnvironmentVariable('PSModulePath','Machine');"
                            "try{DeployBroker}catch{'STOP '+$_.Exception.Message}")
        self.assertEqual(out, "STOP interrupted")
        self.assertEqual(self.deployed.read_text(), new)

    @unittest.skipUnless(BASH.exists(), "needs Git Bash")
    def test_only_a_newer_list_is_sent_to_the_vm(self):
        remote = self.deployed.as_posix()
        code = (f"$VmIp='v';function VmFiles{{@{{Remote='{remote}';Local='list';Text=(LfText '{self.mine}');Hash='0'}}}};"
                f"function VmScript($L){{[IO.File]::WriteAllText('{self.tmp / 'run.sh'}',($L -join [char]10));"
                f"@{{Code=0;Out=@(& '{BASH}' '{(self.tmp / 'run.sh').as_posix()}');Err=''}}}};@(VmDiff).Count")
        old, new = crl(50, age=40), crl(89)
        for mine, deployed, count in ((new, old, "1"), (old, new, "0"), (new, new, "0"), (new, None, "1")):
            self.mine.write_text(mine)
            self.deployed.unlink(missing_ok=True)
            if deployed:
                self.deployed.write_text(deployed)
            self.assertEqual(self.run_code(code), count)

    @unittest.skipUnless(BASH.exists(), "needs Git Bash")
    def test_nginx_keeps_the_old_list_when_it_rejects_the_new_one(self):
        self.mine.write_text(crl(89))
        old = crl(50, age=40)
        script = self.run_code("$f=@{Local='.local/pki/revoked.crl';Remote='/etc/greenhouse/pki/revoked.crl';Text=(LfText \"$Repo\\.local\\pki\\revoked.crl\")};"
                               "(VmApplyScript @($f) 's') -join [char]10")
        self.assertIn("-o root -g www-data -m 644", script)
        script = script.replace("/etc/greenhouse/pki/revoked.crl", self.deployed.as_posix()).replace("/var/backups/greenhouse-sync", "backup")
        for setup, code, after, line in (("nginx(){ return 1; }", 1, old, "FAIL nginx rejected"),
                                         ("nginx(){ return 1; }; cp(){ return 1; }", 1, old, "was not written"),
                                         ("nginx(){ return 0; }", 0, self.mine.read_text(), "reload nginx")):
            self.deployed.write_text(old, newline="\n")
            result = subprocess.run([str(BASH)], cwd=self.tmp, input=f"{setup}; systemctl(){{ echo \"$@\"; }}\n{script}\n".encode(), capture_output=True)
            self.assertEqual(result.returncode, code, result.stderr)
            self.assertEqual(self.deployed.read_text(), after)
            self.assertIn(line, result.stdout.decode())

    def test_manage_crl_accepts_every_device_but_not_the_servers(self):
        shutil.rmtree(self.repo / ".local")
        run = lambda script, *args: subprocess.run([sys.executable, str(ROOT / "scripts" / script), *args], cwd=self.repo, capture_output=True, text=True)
        self.assertEqual(run("generate_pki.py").returncode, 0)
        pki = self.mine.parent
        shutil.copy(pki / "sensor01-sim.crt", pki / "sensor03.crt")
        # One missing certificate from the same CA: nothing else changes, and it is not overwritten
        (pki / "sensor01-sim.crt").unlink(); (pki / "sensor01-sim.key").unlink()
        before = {path.name: path.read_bytes() for path in pki.iterdir() if path.name != "inventory.json"}
        self.assertEqual(run("generate_pki.py", "--issue", "sensor01-sim").returncode, 0)
        self.assertNotEqual(run("generate_pki.py", "--issue", "sensor01-sim").returncode, 0)
        self.assertEqual({name: (pki / name).read_bytes() for name in before}, before)
        cert = x509.load_pem_x509_certificate((pki / "sensor01-sim.crt").read_bytes())
        cert.verify_directly_issued_by(x509.load_pem_x509_certificate((pki / "ca.crt").read_bytes()))
        self.assertEqual(cert.subject.rfc4514_string(), "CN=sensor01-sim")
        self.assertIn(str(cert.serial_number), (pki / "inventory.json").read_text())
        for name in ("ca", "broker", "platform", "nobody", "../pki/sensor01"):
            self.assertNotEqual(run("manage_crl.py", "--revoke", name).returncode, 0, name)
        self.assertFalse(self.mine.exists())
        for args in (("--revoke", "sensor03"), ()):
            result = run("manage_crl.py", *args)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(len(x509.load_pem_x509_crl(self.mine.read_bytes())), 1)


class SetupAllTests(Base):
    def verify(self, port_1883, dry="$false"):
        mocks = (f"$DryRun={dry};$HostIp='h';$VmIp='v';$VenvPy='Z:/none';function Test-Broker{{$true}};"
                 f"function Test-NetConnection($ComputerName,$Port){{if($Port -eq 1883){{{port_1883}}}else{{$Port -ne 7579}}}};"
                 "try{Invoke-VerifyPhase;'passed'}catch{'STOP '+$_.Exception.Message}")
        return functions(mocks, SETUP_ALL)[1].split("\n")[-2]

    def test_setup_all_stops_on_a_failed_check_or_download(self):
        self.assertEqual(self.verify("$false"), "passed")
        self.assertEqual(self.verify("$true"), "STOP Failed checks: Mosquitto 1883 closed")
        self.assertEqual(self.verify("$true", "$true"), "passed")

        # An interrupted download is not used
        iso = self.tmp / "downloads" / "ubuntu-24.04.5-live-server-amd64.iso"
        mocks = (f"$DryRun=$false;$LocalDir='{self.tmp}';$VBoxManage='Z:/none';$UbuntuIsoUrl='u';function Get-HostOnlyName{{'a'}};function Invoke-VBox{{}};$Root='{self.tmp}';$VmName='test-vm';"
                 "function Invoke-WebRequest($Uri,$OutFile,[switch]$UseBasicParsing){Set-Content -LiteralPath $OutFile 'part';%s};"
                 "try{Invoke-VmPhase}catch{'STOP '+$_.Exception.Message}")
        self.assertIn("STOP connection lost", functions(mocks % "throw 'connection lost'", SETUP_ALL)[1])
        self.assertFalse(iso.exists())
        # The autoinstall gets the VM that was asked for, not the one of the lab
        (self.tmp / "scripts").mkdir(exist_ok=True)
        (self.tmp / "scripts" / "install-ubuntu.ps1").write_text("param($IsoPath, $VmName) Write-Host \"INSTALL $VmName\"")
        self.assertIn("INSTALL test-vm", functions(mocks % "", SETUP_ALL)[1])
        self.assertTrue(iso.exists())


class UpdateTests(Base):
    def git(self, folder, *args):
        return subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid",
                               "-c", "core.autocrlf=false", *args], cwd=folder, check=True,
                              capture_output=True, text=True).stdout.strip()

    def folders(self):
        self.remote, self.author, self.repo = (self.tmp / n for n in ("remote.git", "author", "my copy"))

    @classmethod
    def setUpClass(cls):
        maker = cls()
        maker.fresh()
        cls.template = maker.tmp
        cls.addClassCleanup(maker.doCleanups)
        maker.folders()
        maker.git(maker.tmp, "init", "--quiet", "--bare", "-b", "main", str(maker.remote))
        maker.git(maker.tmp, "clone", "--quiet", str(maker.remote), str(maker.author))
        maker.copy_script(maker.author)
        (maker.author / ".gitignore").write_text("*.local\n")
        maker.publish("README.md", "one", "Greenhouse.exe")
        maker.git(maker.tmp, "clone", "--quiet", "-c", "core.autocrlf=false", str(maker.remote), str(maker.repo))

    def fresh_clone(self):
        self.fresh()
        shutil.copytree(self.template, self.tmp, dirs_exist_ok=True)
        self.folders()
        for clone in (self.author, self.repo):
            self.git(clone, "remote", "set-url", "origin", str(self.remote))

    def publish(self, name, text, *more):
        for item in (name, *more):
            (self.author / item).write_text(text)
        self.git(self.author, "add", "-f", name, *more, ".gitignore", "launcher")
        self.git(self.author, "commit", "--quiet", "-m", name)
        self.git(self.author, "push", "--quiet", "origin", "HEAD:main")

    def check(self, **env):
        code, out = self.run_action(self.repo, "update-check", env=env)
        self.assertEqual(code, 0, out)
        return [line for line in out.splitlines() if line.startswith("[")]

    def update_is_refused(self, reason):
        head = self.git(self.repo, "rev-parse", "HEAD")
        lines = self.check()
        self.assertEqual(len(lines), 2, lines)
        self.assertIn(reason, lines[1])
        code, out = self.run_action(self.repo, "update")
        self.assertEqual(code, 1, out)
        self.assertIn("[STOP]", out)
        self.assertNotIn("[UPDATED]", out)
        self.assertEqual(self.git(self.repo, "rev-parse", "HEAD"), head)

    def test_update_pulls_and_leaves_own_files(self):
        self.fresh_clone()
        # Up to date, even with local changes
        (self.repo / "README.md").write_text("mine")
        self.assertEqual(self.check(), ["[BEHIND] 0"])
        (self.repo / "README.md").write_text("one")
        old = self.git(self.repo, "rev-parse", "--short", "HEAD")
        self.publish("new.txt", "two")
        (self.repo / "notes.txt").write_text("mine")
        # A renamed exe does not block
        (self.repo / "Greenhouse.exe").rename(self.repo / "Greenhouse.old.exe")
        self.assertEqual(self.check(), ["[BEHIND] 1"])
        code, out = self.run_action(self.repo, "update")
        self.assertEqual(code, 0, out)
        self.assertIn(f"[UPDATED] {old} {self.git(self.repo, 'rev-parse', '--short', 'HEAD')}", out)
        self.assertEqual((self.repo / "new.txt").read_text(), "two")
        self.assertEqual((self.repo / "notes.txt").read_text(), "mine")
        self.assertTrue((self.repo / "Greenhouse.exe").exists())

    def test_update_is_refused_when_it_could_lose_something(self):
        self.fresh_clone()
        self.publish("settings.local", "theirs")
        # Each change is checked before the one above it, so they can be added one after the other
        (self.repo / "settings.local").write_text("mine")
        self.update_is_refused("Files in the way: settings.local")
        (self.repo / "mine.txt").write_text("mine")
        self.git(self.repo, "add", "mine.txt")
        self.git(self.repo, "commit", "--quiet", "-m", "mine")
        self.update_is_refused("not on GitHub")
        (self.repo / "README.md").write_text("mine")
        self.update_is_refused("Local changes: README.md")
        self.git(self.repo, "checkout", "--quiet", "-b", "side")
        self.update_is_refused("not main")
        self.assertEqual((self.repo / "settings.local").read_text(), "mine")

    def test_offline_or_without_git(self):
        self.fresh_clone()
        system = os.environ["SystemRoot"]
        lines = self.check(PATH=f"{system}\\System32;{system}\\System32\\WindowsPowerShell\\v1.0")
        self.assertIn("Git is not installed", lines[1])
        self.git(self.repo, "remote", "set-url", "origin", str(self.tmp / "gone.git"))
        lines = self.check()
        self.assertEqual(lines[0], "[BEHIND] 0")
        self.assertIn("Could not reach GitHub", lines[1])


class LogRotationTests(Base):
    def rotate(self, extra="", times=1):
        mocks = (f"$BrokerData='{self.tmp}';$BrokerLog='{self.tmp}\\mosquitto.log';$LabUser='{SID}';"
                 "function icacls{$global:LASTEXITCODE=0;\"ACL $args\"|Out-File '{self.tmp}\\acl.txt' -Append};".replace("{self.tmp}", str(self.tmp)) +
                 "function IsAdmin{$true};function Good($T){\"OK $T\"|Write-Host};"
                 "function Warn($T){\"WARN $T\"|Write-Host};function Info($T){\"INFO $T\"|Write-Host};")
        code, out = functions(mocks + extra + "RotateBrokerLog;" * times)
        self.assertEqual(code, 0, out)
        return out

    def archives(self):
        return sorted((self.tmp / "log-archive").glob("*.log.gz"))

    def test_an_old_or_large_log_is_archived_once_and_emptied(self):
        log = self.tmp / "mosquitto.log"
        for data in (b"1000000000: old line\n", f"{int(time.time())}: x\n".encode() * 500000):
            shutil.rmtree(self.tmp / "log-archive", ignore_errors=True)
            log.write_bytes(data)
            out = self.rotate(times=2)
            self.assertEqual(out.count("OK Mosquitto log rotated"), 1, out)
            self.assertEqual(log.read_bytes(), b"")
            [archive] = self.archives()
            self.assertEqual(gzip.decompress(archive.read_bytes()), data)
        # Mosquitto creates the log without rights for Administrators
        self.assertIn(f"ACL {log} /grant *S-1-5-32-544:F", (self.tmp / "acl.txt").read_text("utf-16"))

    def test_a_small_new_log_stays_and_only_old_archives_are_deleted(self):
        log = self.tmp / "mosquitto.log"
        data = f"{int(time.time())}: new line\n".encode()
        log.write_bytes(data)
        (self.tmp / "log-archive").mkdir()
        names = [f"mosquitto-{datetime.now() - timedelta(days=age):%Y%m%d-%H%M%S}.log.gz" for age in (31, 29)]
        for name in names:
            (self.tmp / "log-archive" / name).write_bytes(b"x")
        self.assertEqual(self.rotate(), "")
        self.assertEqual(log.read_bytes(), data)
        self.assertEqual([p.name for p in self.archives()], names[1:])

    def test_a_failure_leaves_the_log_untouched(self):
        log = self.tmp / "mosquitto.log"
        data = b"1000000000: old line\n"
        log.write_bytes(data)
        # The copy does not verify, then the folder cannot be restricted
        for extra in ("function GzipLength{0};", "function icacls{$global:LASTEXITCODE=5};"):
            out = self.rotate(extra)
            self.assertIn("WARN Mosquitto log not rotated", out)
            self.assertEqual(log.read_bytes(), data)
            self.assertEqual(self.archives(), [])
        # Read access only, as without administrator rights
        log.chmod(stat.S_IREAD)
        self.assertIn("INFO The Mosquitto log is rotated only with administrator rights", self.rotate())
        self.assertEqual(log.read_bytes(), data)


class KeyAndBackupTests(Base):
    def run_in(self, code):
        mocks = (f"$Repo='{self.tmp}';$Python='{sys.executable}';$LabUser=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value;"
                 "function Good($T){\"OK $T\"|Write-Host};function Warn($T){\"WARN $T\"|Write-Host};")
        return functions(mocks + code)

    def script(self, name, text):
        (self.tmp / "src").mkdir(exist_ok=True)
        (self.tmp / "src" / name).write_text(text)

    def test_key_scripts_run_and_their_files_stay_readable(self):
        # As Python 3.13 creates temporary folders: no access is inherited
        self.script("keystore.py", "import os\nos.makedirs('.local', exist_ok=True)\nos.mkdir('.local/pki', 0o700)\n"
                                   "open('.local/pki/new.key','w').write('ENCRYPTED')\n")
        self.script("vm_backup.py", "open('.local/pki/second','w').write('x')\n")
        code, out = self.run_in(f"SecureKeys;icacls '{self.tmp}\\.local\\pki\\new.key';[Security.Principal.WindowsIdentity]::GetCurrent().Name")
        self.assertEqual(code, 0, out)
        *listing, account = out.strip().splitlines()
        self.assertIn(f"{account}:(M)".lower(), "\n".join(listing).lower(), out)

        # A failing script stops with its text
        self.script("keystore.py", "raise SystemExit('cannot protect the keys')\n")
        code, out = self.run_in("try{SecureKeys}catch{'STOP '+$_.Exception.Message}")
        self.assertIn("STOP cannot protect the keys", out)

    def test_local_folder_is_closed_to_other_accounts(self):
        local = self.tmp / ".local"
        local.mkdir()
        subprocess.run(["icacls", str(local), "/grant", "*S-1-1-0:(OI)(CI)R"], check=True, capture_output=True)
        listing = (f"ProtectLocal;ProtectLocal;[IO.Directory]::GetAccessControl('{local}').GetAccessRules($true,$true,"
                   "[Security.Principal.SecurityIdentifier])|ForEach-Object{$_.IdentityReference.Value};\"ME $LabUser\"")
        code, out = self.run_in(listing)
        self.assertEqual(code, 0, out)
        self.assertEqual(out.count("OK .local is readable only"), 1, out)
        *sids, me = out.strip().splitlines()[1:]
        self.assertEqual(set(sids), {me[3:], "S-1-5-18", "S-1-5-32-544"}, out)

    def copy(self, listed, fetch="'data'"):
        lines = ",".join(f"\"{line}\"" for line in listed)
        code, out = self.run_in(f"function InVm{{{lines}}};function FetchBackup($N){{"
                                f"[IO.File]::WriteAllText(\"$Repo\\.local\\backup\\copies\\$N.part\",{fetch});$true}};CopyBackups")
        self.assertEqual(code, 0, out)
        return out, sorted(p.name for p in (self.tmp / ".local" / "backup" / "copies").iterdir())

    def test_backups_are_copied_checked_and_pruned(self):
        now = time.time()
        folder = self.tmp / ".local" / "backup" / "copies"
        folder.mkdir(parents=True)
        (folder / "old.tar.cms").write_text("data")
        os.utime(folder / "old.tar.cms", (now - 40 * 86400,) * 2)
        out, names = self.copy([f"{now} 4 new.tar.cms", f"{now - 90 * 86400} 4 ancient.tar.cms", f"{now} 4 ../x.tar.cms"])
        self.assertEqual(names, ["new.tar.cms"], out)
        out, names = self.copy([f"{now} 9 short.tar.cms"])
        self.assertIn("WARN Backup short.tar.cms was not copied", out)
        self.assertEqual(names, ["new.tar.cms"], out)

        # The newest copy is never deleted, and a failed list is only a warning
        shutil.rmtree(folder)
        folder.mkdir()
        (folder / "only.tar.cms").write_text("data")
        os.utime(folder / "only.tar.cms", (time.time() - 40 * 86400,) * 2)
        self.assertEqual(self.copy([])[1], ["only.tar.cms"])
        self.assertEqual(self.run_in("BackupAge")[1].strip(), "40 days old")

        code, out = self.run_in("function InVm{throw 'no ssh'};CopyBackups;'after'")
        self.assertEqual(code, 0, out)
        self.assertIn("WARN Backups were not copied: no ssh", out)
        self.assertIn("after", out)

    def test_unencrypted_keys_are_counted_and_the_vm_gets_the_restore_test(self):
        pki = self.tmp / ".local" / "pki"
        pki.mkdir(parents=True)
        (pki / "broker.key").write_text("-----BEGIN PRIVATE KEY-----")
        (pki / "a.key").write_text("-----BEGIN ENCRYPTED PRIVATE KEY-----")
        self.assertEqual(self.run_in("KeysEncrypted")[1].strip(), "yes")
        (pki / "b.key").write_text("-----BEGIN PRIVATE KEY-----")
        self.assertEqual(self.run_in("KeysEncrypted")[1].strip(), "1 not encrypted")

        for name in (".local/backup/backup.crt", "deploy/monitoring/restore-test.sh"):
            (self.tmp / name).parent.mkdir(parents=True, exist_ok=True)
            (self.tmp / name).write_text("x")
        out = self.run_in("VmFiles | ForEach-Object { $_.Remote }")[1].split()
        self.assertEqual(out, ["/home/labadmin/monitoring/restore-test.sh", "/etc/greenhouse/backup.crt"])


class ImportTests(Base):
    @classmethod
    def setUpClass(cls):
        # A stand-in for Python that accepts everything, because a real environment takes seconds to create
        folder = Path(tempfile.mkdtemp(prefix="green house "))
        cls.addClassCleanup(remove, folder)
        cls.python = folder / "python.exe"
        code, out = powershell("Add-Type -TypeDefinition 'class P{static void Main(){}}' -OutputType ConsoleApplication "
                               f"-OutputAssembly {quoted(cls.python)}")
        assert cls.python.exists(), out

    def setUp(self):
        super().setUp()
        self.repo = self.tmp / "renamed copy"
        self.copy_script(self.repo)
        (self.repo / "requirements.txt").write_text("")
        # Stand-ins for the two key scripts, so import-keys never touches a real one
        (self.repo / "src").mkdir()
        for name in ("keystore.py", "vm_backup.py"):
            (self.repo / "src" / name).write_text("")

    def stand_in(self):
        (self.repo / ".local" / "Scripts").mkdir(parents=True, exist_ok=True)
        shutil.copy(self.python, self.repo / ".local" / "Scripts" / "python.exe")

    def zip(self, name, entries):
        path = self.tmp / name
        with zipfile.ZipFile(path, "w") as archive:
            for entry, text in entries.items():
                archive.writestr(entry, text)
        return path

    KEYS = {f"iotproject/.local/{n}": "from zip" for n in ("lab-admin", "known_hosts", "pki/ca.crt", "pki/bridge.key")}

    def test_import_takes_only_keys_and_overwrites_nothing(self):
        self.stand_in()
        (self.repo / ".local" / "known_hosts").write_text("mine")
        package = self.zip("iot project.zip", {
            **self.KEYS, "iotproject/README.md": "no", "iotproject/.local/Lib/x.py": "no",
            "iotproject/.local/Scripts/python.exe": "no", "iotproject/.local/Include/x.h": "no",
            "iotproject/.local/pyvenv.cfg": "no"})
        code, out = self.run_action(self.repo, "import-keys", "-File", str(package))
        local = self.repo / ".local"
        self.assertEqual(code, 0, out)
        self.assertIn("3 key files added, 1 kept", out)
        self.assertEqual((local / "known_hosts").read_text(), "mine")
        self.assertEqual((local / "pki" / "ca.crt").read_text(), "from zip")
        for unwanted in (self.repo / "README.md", local / "Lib", local / "Include", local / "pyvenv.cfg"):
            self.assertFalse(unwanted.exists(), unwanted)
        self.assertEqual((local / "Scripts" / "python.exe").read_bytes(), self.python.read_bytes())
        # An older package that is already unpacked
        shutil.rmtree(local)
        self.stand_in()
        old = self.tmp / "old" / "iotproject" / ".local"
        for name in ("lab-admin", "known_hosts", "pki/ca.crt", "pki/bridge.key", "pyvenv.cfg", "Lib/x.py"):
            (old / name).parent.mkdir(parents=True, exist_ok=True)
            (old / name).write_text("old package")
        code, out = self.run_action(self.repo, "import-keys", "-File", str(self.tmp / "old"))
        self.assertIn("4 key files copied", out)
        self.assertEqual((local / "pki" / "bridge.key").read_text(), "old package")
        self.assertFalse((local / "Lib").exists())

    def test_choosing_the_vm_file_finds_the_keys_next_to_it(self):
        drive = self.tmp / "from drive"
        (drive / "iot_ubuntu_server").mkdir(parents=True)
        shutil.move(self.zip("iotproject.zip", self.KEYS), drive)
        vm_zip = shutil.move(self.zip("iot_ubuntu_server.zip", {"iot_ubuntu_server/iot_ubuntu_server.vbox": "vm"}), drive)
        vbox = drive / "iot_ubuntu_server" / "iot_ubuntu_server.vbox"
        vbox.write_text("vm")
        for chosen in (vm_zip, vbox, drive):
            self.stand_in()
            code, out = self.run_action(self.repo, "import-keys", "-File", str(chosen))
            self.assertIn("4 key files added", out, chosen)
            shutil.rmtree(self.repo / ".local")
        code, out = self.run_action(self.repo, "import-vm", "-File", str(vbox))
        self.assertEqual(code, 0, out)
        self.assertIn(f"VM found: {vbox}", out)

    def test_path_that_leaves_the_folder_is_refused(self):
        for entry in ("iotproject/.local/../../escape.txt", "iotproject/.local/pki/..\\..\\..\\escape.txt",
                      "iotproject/.local/C:/escape.txt"):
            package = self.zip("bad.zip", {**self.KEYS, entry: "no"})
            code, out = self.run_action(self.repo, "import-keys", "-File", str(package))
            self.assertEqual(code, 1, out)
            self.assertIn("leaves the folder", out)
            self.assertFalse((self.repo / ".local").exists())
            self.assertFalse((self.tmp / "escape.txt").exists())

    def test_vm_import_checks_the_hash_and_logs_failures(self):
        package = self.zip("iot_ubuntu_server.zip", {"iot_ubuntu_server/iot_ubuntu_server.vbox": "vm"})
        sums = self.tmp / "SHA256SUMS.txt"
        base = self.tmp / "base folder"
        base.mkdir()
        marker = base / "iot_ubuntu_server" / "iot_ubuntu_server.vbox"
        sums.write_text("0" * 64 + "  iot_ubuntu_server.zip\n")
        code, out = self.run_action(self.repo, "import-vm", "-Base", str(base), "-File", str(package))
        self.assertEqual(code, 1, out)
        self.assertIn("damaged", out)
        self.assertFalse(marker.exists())
        # Failures are written for the launcher, and a long log is moved away
        log = self.repo / ".local" / "launcher.log"
        self.assertFalse(log.parent.exists())
        log.parent.mkdir()
        log.write_bytes(b"x" * 300_000)
        code, out = self.run_action(self.repo, "import-vm", "-Base", str(base), "-File", str(package))
        self.assertEqual(code, 1, out)
        self.assertRegex(log.read_text(), r"(?m)^\d\d:\d\d:\d\d\t\d+\t\[STOP\] \S")
        self.assertEqual((self.repo / ".local" / "launcher.log.1").stat().st_size, 300_000)
        sums.write_text(hashlib.sha256(package.read_bytes()).hexdigest() + "  iot_ubuntu_server.zip\n")
        code, out = self.run_action(self.repo, "import-vm", "-Base", str(base), "-File", str(package))
        self.assertEqual(code, 0, out)
        self.assertEqual(marker.read_text(), "vm")


if __name__ == "__main__":
    unittest.main()
