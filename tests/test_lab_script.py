"""Tests for launcher/greenhouse.ps1. Nothing here touches the running lab."""
import hashlib
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import time
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "launcher" / "greenhouse.ps1"
SID = "S-1-5-21-1111111111-2222222222-3333333333-1001"
ACE = f"(A;;CCLCSWRPWPLORC;;;{SID})"
DACL = ("D:(A;;CCLCSWRPWPDTLOCRRC;;;SY)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)"
        "(A;;CCLCSWLOCRRC;;;IU)(A;;CCLCSWLOCRRC;;;SU)")
SACL = "S:(AU;FA;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;WD)"


def powershell(*args, env=None):
    result = subprocess.run(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", *args],
                            capture_output=True, encoding="utf-8", errors="replace", timeout=300,
                            env={**os.environ, **(env or {})})
    return result.returncode, result.stdout + result.stderr


def functions(code):
    """Runs code after defining the script's functions, without running any action."""
    load = ("$ErrorActionPreference='Stop';$t=$null;$e=$null;"
            f"$ast=[Management.Automation.Language.Parser]::ParseFile('{SCRIPT}',[ref]$t,[ref]$e);"
            "if($e){throw $e[0]};"
            "foreach($f in $ast.FindAll({$args[0] -is [Management.Automation.Language.FunctionDefinitionAst]},$false))"
            "{Invoke-Expression $f.Extent.Text};")
    return powershell("-Command", load + code)


def remove(folder):
    def writable(function, path, _):
        os.chmod(path, stat.S_IWRITE)
        function(path)
    shutil.rmtree(folder, onerror=writable)


class Base(unittest.TestCase):
    def setUp(self):
        # A space in the name, because members keep the project in such folders
        self.tmp = Path(tempfile.mkdtemp(prefix="green house "))
        self.addCleanup(remove, self.tmp)

    def copy_script(self, repo):
        (repo / "launcher").mkdir(parents=True, exist_ok=True)
        shutil.copy(SCRIPT, repo / "launcher" / SCRIPT.name)

    def run_action(self, repo, action, *args, env=None):
        # A missing VirtualBox folder keeps every action away from the real VM
        return powershell("-File", str(repo / "launcher" / SCRIPT.name), "-Action", action, *args,
                          env={"VBOX_MSI_INSTALL_PATH": str(self.tmp / "no-virtualbox"), **(env or {})})


class ScriptTests(unittest.TestCase):
    def test_parses_in_windows_powershell(self):
        code, out = functions("'ok'")
        self.assertEqual((code, out.strip()), (0, "ok"))

    def test_broker_ports_are_never_connected_to(self):
        text = SCRIPT.read_text(encoding="utf-8")
        self.assertNotRegex(text, r"PortOpen \S+ (8883|1883)")
        self.assertNotRegex(text, r"modifyvm[^\n]*--(memory|cpus|paravirt)")

    def add(self, sddl, sid=SID):
        return functions(f"AddServiceAce '{sddl}' '{sid}'")

    def test_service_permission_adds_one_entry(self):
        code, out = self.add(DACL + SACL)
        self.assertEqual(code, 0, out)
        self.assertEqual(out.strip(), DACL + ACE + SACL)
        self.assertEqual(self.add(out.strip())[1].strip(), out.strip())

    def test_service_permission_without_sacl_and_with_more_rights(self):
        self.assertEqual(self.add(DACL)[1].strip(), DACL + ACE)
        wide = DACL + f"(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;{SID})" + SACL
        self.assertEqual(self.add(wide)[1].strip(), wide)
        narrow = DACL + f"(A;;CCLC;;;{SID})"
        self.assertEqual(self.add(narrow)[1].strip(), narrow + ACE)

    def test_service_permission_refuses_a_bad_sid(self):
        self.assertNotEqual(self.add(DACL, "WD")[0], 0)

    def apply(self, *changed):
        """Runs ApplyUpdate with everything outside it replaced, and returns what it did."""
        mocks = ("function Procs{};function Panel{@{CommandLine='server.py'}};function Shipper{1};function Tunnel{1};"
                 "function SensorsRunning{$true};function StopPanel{'stop panel'|Write-Host};"
                 "function EndProcesses{'end process'|Write-Host};function PanelControl($Do){\"sensors $Do\"|Write-Host};"
                 "function StartServices($Which){\"start $(($Which|Sort-Object) -join ',')\"|Write-Host;$Which -contains 'panel'};"
                 "function BrokerFilesCurrent{$true};function VmRunning{$false};function Info{};function Good{};"
                 "$Repo='no-repository';$Python='no-python';")
        items = ",".join(f"'{c}'" for c in changed)
        code, out = functions(f"{mocks}ApplyUpdate @({items})")
        self.assertEqual(code, 0, out)
        return out.split("\n")[:-1]

    def test_update_restarts_only_what_changed(self):
        self.assertEqual(self.apply("README.md", "src/updater.py"), [])
        self.assertEqual(self.apply("src/bridge.py"), ["stop panel", "start panel", "sensors start"])
        self.assertEqual(self.apply("src/logshipper.py"), ["end process", "start shipper"])
        self.assertEqual(self.apply("launcher/greenhouse.ps1"), ["end process", "start tunnel"])

    def test_ending_processes_accepts_an_empty_list(self):
        # Pattern that matches nothing, as when a program is already stopped
        code, out = functions("$Repo='Z:/none';EndProcesses (Feeders @());EndProcesses $null;"
                              "$p=Start-Process ping -ArgumentList '-n 60 127.0.0.1' -WindowStyle Hidden -PassThru;"
                              "EndProcesses @(@{ProcessId=$p.Id});$p.WaitForExit(5000)")
        self.assertEqual((code, out.strip()), (0, "True"), out)

    def test_stop_fails_when_a_program_survives(self):
        mocks = ("$LabPrograms='Control Panel','Log shipper';$VBoxManage='Z:/none';function Step{};function Good($T){$T|Write-Host};function Warn($T){$T|Write-Host};"
                 "function StopPanel{};function EndProcesses{};function Shipper{};function Tunnel{};function Start-Sleep{};function Get-Service{};"
                 "function IsAdmin{$true};function StillRunning{%s};try{StopLab}catch{'STOP '+$_.Exception.Message}")
        out = functions(mocks % "'Log shipper'")[1]
        self.assertIn("Control Panel stopped", out)
        self.assertIn("STOP Still running: Log shipper.", out)
        self.assertNotIn("STOP", functions(mocks % "")[1])

    def test_program_with_a_hidden_command_line_is_found_by_its_port(self):
        code, out = functions("function Get-NetTCPConnection{@{OwningProcess=7}};"
                              "(HiddenOwner @(@{ProcessId=7;CommandLine=$null},@{ProcessId=8;CommandLine=$null}) 8788).ProcessId;"
                              "@(HiddenOwner @(@{ProcessId=7;CommandLine='node app'}) 3000).Count")
        self.assertEqual(out.split(), ["7", "0"], out)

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

    def test_start_moves_programs_open_to_the_network_to_this_computer(self):
        out = self.services("3000,8788")
        self.assertEqual(out[:2], ["end tunnel", "stop panel"])
        self.assertIn("-L 127.0.0.1:3000:127.0.0.1:3000 -L 127.0.0.1:1880:127.0.0.1:1880", out[2])
        self.assertEqual(out[3:], ["start python src/control_panel/server.py"])
        self.assertEqual(self.services(""), [])
        self.assertEqual(self.services("3000,8788", "'shipper'"), [])

    def test_start_replaces_programs_with_administrator_rights(self):
        out = self.services("", "'tunnel','shipper','panel'", "'tunnel','shipper','panel'")
        self.assertEqual(out[:3], ["end tunnel", "end shipper", "stop panel"])
        self.assertEqual(len([line for line in out if line.startswith("start ")]), 2, out)

    def test_arguments_are_quoted_for_windows(self):
        out = functions("'plain','C:\\a b\\x.py','say \"hi\"','end \\ ' | ForEach-Object { QuoteArgument $_ }")[1]
        self.assertEqual(out.split("\n")[:-1], ["plain", '"C:\\a b\\x.py"', '"say \\"hi\\""', '"end \\ "'])

    def test_programs_start_without_administrator_rights(self):
        """Starts one short own process through Launch and reads its token."""
        with tempfile.TemporaryDirectory(prefix="green house ") as folder:
            code, out = functions(
                f"$Repo='{folder}';$p=Launch 'ping' @('-n','30','127.0.0.1');"
                "try{UserType;\"$(IsAdmin) $([Greenhouse.User]::Elevated($PID)) $([Greenhouse.User]::Elevated($p.Id))\"}"
                "finally{Stop-Process -Id $p.Id -Force}")
            self.assertEqual(code, 0, out)
            admin, mine, started = out.split()
            self.assertEqual((mine, started), (admin, "False"), out)
            if admin == "True":
                # The error text of a program that stops right away still arrives
                code, out = functions(f"$Repo='{folder}';StartHidden 'ping' @('-n','1','no-such-host.invalid')")
                self.assertNotEqual(code, 0, out)
                self.assertIn("stopped right after starting", out)

    def test_backup_timer_is_installed_and_checked(self):
        files = "@(@{Local='deploy/monitoring/greenhouse-backup.timer';Remote='/etc/systemd/system/greenhouse-backup.timer';Text='a'})"
        out = functions(f"(VmApplyScript {files} 's') -join [char]10")[1]
        self.assertIn("systemctl daemon-reload", out)
        self.assertIn("systemctl enable --now greenhouse-backup.timer", out)
        self.assertIn("FAIL the backup timer was not enabled", out)

    def test_check_fails_a_port_open_to_the_network(self):
        mocks = ("$HostIp='h';$VmIp='v';$Python='p';function Step{};function Good($T){$T|Write-Host};function Warn($T){$T|Write-Host};"
                 "function AdapterName{};function VmRegistered{$false};function AdminNeeds{};function PortOpen{$true};"
                 "function Listening{$true};function PythonWorks{$true};function InVm{'inactive'};"
                 "function KeysEncrypted{'1 not encrypted'};function BackupAge{'none'};function ArchiveState{'broken'};"
                 "function ListenAddresses($Port){if($Port -eq 1880){'127.0.0.1';'192.168.1.5'}else{'127.0.0.1'}};CheckLab")
        code, out = functions(mocks)
        self.assertEqual(code, 0, out)
        self.assertIn("Node-RED 1880: open to the network, expected open", out)
        self.assertIn("Grafana 3000: open\n", out)
        self.assertIn("Control Panel 8788: open\n", out)
        self.assertIn("VM backup timer: inactive, expected active", out)
        self.assertIn("Key files encrypted: 1 not encrypted, expected yes", out)
        self.assertIn("Newest backup copy: none, expected 2 days or less", out)
        self.assertIn("Log archive: broken, expected intact", out)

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
        self.assertTrue(self.stuck(1024))
        self.assertFalse(self.stuck(1024, waited=20))
        self.assertFalse(self.stuck(5_000_000))
        self.assertFalse(self.stuck(1024, read="103999999"))
        self.assertFalse(self.stuck(0, read="0"))
        self.assertFalse(self.stuck(1024, log="Console: Machine state changed to 'Restoring'"))

    def test_vm_script_is_valid_bash(self):
        files = "@(" + ",".join(
            f"@{{Local='{local}';Remote='{remote}';Text=\"a$([char]10)\";Hash='0'}}" for local, remote in (
                ("deploy/monitoring/compose.yaml", "/home/labadmin/monitoring/compose.yaml"),
                ("deploy/monitoring/flows.json", "/home/labadmin/monitoring/flows.json"),
                ("deploy/platform/nginx.conf", "/etc/nginx/conf.d/greenhouse.conf"),
                ("deploy/platform/grub-greenhouse.cfg", "/etc/default/grub.d/99-greenhouse.cfg"),
                ("deploy/platform/greenhouse-logshipper.service", "/etc/systemd/system/greenhouse-logshipper.service"),
            )) + ")"
        code, out = functions(f"(VmApplyScript {files} 'stamp') -join [char]10")
        self.assertEqual(code, 0, out)
        for part in ("nginx -t", "update-grub", "docker compose restart nodered", "systemctl daemon-reload",
                     "/var/backups/greenhouse-sync/etc_nginx_conf.d_greenhouse.conf.bak-stamp"):
            self.assertIn(part, out)
        self.assertNotIn("restart grafana", out)
        bash = Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Git" / "bin" / "bash.exe"
        if bash.exists():
            check = subprocess.run([str(bash), "-n"], input=out.replace("\r", "").encode(), capture_output=True)
            self.assertEqual(check.returncode, 0, check.stderr)


class UpdateTests(Base):
    def git(self, folder, *args):
        return subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid",
                               "-c", "core.autocrlf=false", *args], cwd=folder, check=True,
                              capture_output=True, text=True).stdout.strip()

    def setUp(self):
        super().setUp()
        self.remote, self.author, self.repo = (self.tmp / n for n in ("remote.git", "author", "my copy"))
        self.git(self.tmp, "init", "--quiet", "--bare", "-b", "main", str(self.remote))
        self.git(self.tmp, "clone", "--quiet", str(self.remote), str(self.author))
        self.copy_script(self.author)
        (self.author / ".gitignore").write_text("*.local\n")
        self.publish("README.md", "one", "Greenhouse.exe")
        self.git(self.tmp, "clone", "--quiet", "-c", "core.autocrlf=false", str(self.remote), str(self.repo))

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

    def test_up_to_date_even_with_local_changes(self):
        (self.repo / "README.md").write_text("mine")
        self.assertEqual(self.check(), ["[BEHIND] 0"])

    def test_update_pulls_and_leaves_untracked_files(self):
        old = self.git(self.repo, "rev-parse", "--short", "HEAD")
        self.publish("new.txt", "two")
        (self.repo / "notes.txt").write_text("mine")
        self.assertEqual(self.check(), ["[BEHIND] 1"])
        code, out = self.run_action(self.repo, "update")
        self.assertEqual(code, 0, out)
        self.assertIn(f"[UPDATED] {old} {self.git(self.repo, 'rev-parse', '--short', 'HEAD')}", out)
        self.assertEqual((self.repo / "new.txt").read_text(), "two")
        self.assertEqual((self.repo / "notes.txt").read_text(), "mine")

    def test_renamed_exe_does_not_block(self):
        self.publish("new.txt", "two")
        (self.repo / "Greenhouse.exe").rename(self.repo / "Greenhouse.old.exe")
        code, out = self.run_action(self.repo, "update")
        self.assertEqual(code, 0, out)
        self.assertTrue((self.repo / "Greenhouse.exe").exists())

    def test_local_changes(self):
        self.publish("new.txt", "two")
        (self.repo / "README.md").write_text("mine")
        self.update_is_refused("Local changes: README.md")

    def test_wrong_branch(self):
        self.publish("new.txt", "two")
        self.git(self.repo, "checkout", "--quiet", "-b", "side")
        self.update_is_refused("not main")

    def test_diverged(self):
        self.publish("new.txt", "two")
        (self.repo / "mine.txt").write_text("mine")
        self.git(self.repo, "add", "mine.txt")
        self.git(self.repo, "commit", "--quiet", "-m", "mine")
        self.update_is_refused("not on GitHub")

    def test_untracked_and_ignored_files_in_the_way(self):
        self.publish("settings.local", "theirs")
        (self.repo / "settings.local").write_text("mine")
        self.update_is_refused("Files in the way: settings.local")
        self.assertEqual((self.repo / "settings.local").read_text(), "mine")

    def test_offline(self):
        self.git(self.repo, "remote", "set-url", "origin", str(self.tmp / "gone.git"))
        lines = self.check()
        self.assertEqual(lines[0], "[BEHIND] 0")
        self.assertIn("Could not reach GitHub", lines[1])

    def test_git_missing(self):
        system = os.environ["SystemRoot"]
        lines = self.check(PATH=f"{system}\\System32;{system}\\System32\\WindowsPowerShell\\v1.0")
        self.assertIn("Git is not installed", lines[1])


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

    def test_a_failing_key_script_stops_with_its_text(self):
        self.script("keystore.py", "raise SystemExit('cannot protect the keys')\n")
        code, out = self.run_in("try{SecureKeys}catch{'STOP '+$_.Exception.Message}")
        self.assertIn("STOP cannot protect the keys", out)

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

    def test_the_newest_copy_is_never_deleted(self):
        folder = self.tmp / ".local" / "backup" / "copies"
        folder.mkdir(parents=True)
        (folder / "only.tar.cms").write_text("data")
        os.utime(folder / "only.tar.cms", (time.time() - 40 * 86400,) * 2)
        self.assertEqual(self.copy([])[1], ["only.tar.cms"])
        self.assertEqual(self.run_in("BackupAge")[1].strip(), "40 days old")

    def test_a_failed_list_is_only_a_warning(self):
        code, out = self.run_in("function InVm{throw 'no ssh'};CopyBackups;'after'")
        self.assertEqual(code, 0, out)
        self.assertIn("WARN Backups were not copied: no ssh", out)
        self.assertIn("after", out)

    def test_unencrypted_keys_are_counted(self):
        pki = self.tmp / ".local" / "pki"
        pki.mkdir(parents=True)
        (pki / "broker.key").write_text("-----BEGIN PRIVATE KEY-----")
        (pki / "a.key").write_text("-----BEGIN ENCRYPTED PRIVATE KEY-----")
        self.assertEqual(self.run_in("KeysEncrypted")[1].strip(), "yes")
        (pki / "b.key").write_text("-----BEGIN PRIVATE KEY-----")
        self.assertEqual(self.run_in("KeysEncrypted")[1].strip(), "1 not encrypted")

    def test_vm_gets_the_backup_certificate_and_restore_test(self):
        for name in (".local/backup/backup.crt", "deploy/monitoring/restore-test.sh"):
            (self.tmp / name).parent.mkdir(parents=True, exist_ok=True)
            (self.tmp / name).write_text("x")
        out = self.run_in("VmFiles | ForEach-Object { $_.Remote }")[1].split()
        self.assertEqual(out, ["/home/labadmin/monitoring/restore-test.sh", "/etc/greenhouse/backup.crt"])


class LogFileTests(Base):
    def test_failures_are_written_for_the_launcher(self):
        repo = self.tmp / "my copy"
        self.copy_script(repo)
        log = repo / ".local" / "launcher.log"
        self.run_action(repo, "import-vm", "-File", str(self.tmp / "missing.zip"))
        self.assertFalse(log.parent.exists())
        log.parent.mkdir()
        log.write_bytes(b"x" * 300_000)
        code, out = self.run_action(repo, "import-vm", "-File", str(self.tmp / "missing.zip"))
        self.assertEqual(code, 1, out)
        self.assertRegex(log.read_text(), r"(?m)^\d\d:\d\d:\d\d\t\d+\t\[STOP\] \S")
        self.assertEqual((repo / ".local" / "launcher.log.1").stat().st_size, 300_000)


class ImportTests(Base):
    def setUp(self):
        super().setUp()
        self.repo = self.tmp / "renamed copy"
        self.copy_script(self.repo)
        (self.repo / "requirements.txt").write_text("")
        # Stand-ins for the two key scripts, so import-keys never touches a real one
        (self.repo / "src").mkdir()
        for name in ("keystore.py", "vm_backup.py"):
            (self.repo / "src" / name).write_text("")

    def zip(self, name, entries):
        path = self.tmp / name
        with zipfile.ZipFile(path, "w") as archive:
            for entry, text in entries.items():
                archive.writestr(entry, text)
        return path

    KEYS = {f"iotproject/.local/{n}": "from zip" for n in ("lab-admin", "known_hosts", "pki/ca.crt", "pki/bridge.key")}

    def test_keys_only_and_nothing_overwritten(self):
        (self.repo / ".local").mkdir()
        (self.repo / ".local" / "known_hosts").write_text("mine")
        package = self.zip("iot project.zip", {
            **self.KEYS, "iotproject/README.md": "no", "iotproject/.local/Lib/x.py": "no",
            "iotproject/.local/Scripts/python.exe": "no", "iotproject/.local/Include/x.h": "no",
            "iotproject/.local/pyvenv.cfg": "no"})
        # Python is found but gets an empty requirements file, so nothing is downloaded
        code, out = self.run_action(self.repo, "import-keys", "-File", str(package))
        local = self.repo / ".local"
        self.assertIn("3 key files added, 1 kept", out)
        self.assertEqual((local / "known_hosts").read_text(), "mine")
        self.assertEqual((local / "pki" / "ca.crt").read_text(), "from zip")
        self.assertFalse((self.repo / "README.md").exists())
        self.assertFalse((local / "Lib" / "x.py").exists())
        self.assertFalse((local / "Include" / "x.h").exists())
        self.assertFalse((local / "Scripts" / "python.exe").read_bytes() == b"no")

    def test_choosing_the_vm_file_finds_the_keys_next_to_it(self):
        drive = self.tmp / "from drive"
        (drive / "iot_ubuntu_server").mkdir(parents=True)
        shutil.move(self.zip("iotproject.zip", self.KEYS), drive)
        vm_zip = shutil.move(self.zip("iot_ubuntu_server.zip", {"iot_ubuntu_server/iot_ubuntu_server.vbox": "vm"}), drive)
        vbox = drive / "iot_ubuntu_server" / "iot_ubuntu_server.vbox"
        vbox.write_text("vm")
        for chosen in (vm_zip, vbox, drive):
            code, out = self.run_action(self.repo, "import-keys", "-File", str(chosen))
            self.assertIn("4 key files added", out)
            shutil.rmtree(self.repo / ".local")
        code, out = self.run_action(self.repo, "import-vm", "-File", str(vbox))
        self.assertEqual(code, 0, out)
        self.assertIn(f"VM found: {vbox}", out)

    def test_keys_from_an_unpacked_package(self):
        old = self.tmp / "old" / "iotproject" / ".local"
        for name in ("lab-admin", "known_hosts", "pki/ca.crt", "pki/bridge.key", "pyvenv.cfg", "Lib/x.py"):
            (old / name).parent.mkdir(parents=True, exist_ok=True)
            (old / name).write_text("old package")
        code, out = self.run_action(self.repo, "import-keys", "-File", str(self.tmp / "old"))
        self.assertIn("4 key files copied", out)
        self.assertEqual((self.repo / ".local" / "pki" / "bridge.key").read_text(), "old package")
        self.assertFalse((self.repo / ".local" / "Lib" / "x.py").exists())

    def test_path_that_leaves_the_folder_is_refused(self):
        for entry in ("iotproject/.local/../../escape.txt", "iotproject/.local/pki/..\\..\\..\\escape.txt",
                      "iotproject/.local/C:/escape.txt"):
            package = self.zip("bad.zip", {**self.KEYS, entry: "no"})
            code, out = self.run_action(self.repo, "import-keys", "-File", str(package))
            self.assertEqual(code, 1, out)
            self.assertIn("leaves the folder", out)
            self.assertFalse((self.repo / ".local").exists())
            self.assertFalse((self.tmp / "escape.txt").exists())

    def test_vm_import_checks_the_hash(self):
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
        sums.write_text(hashlib.sha256(package.read_bytes()).hexdigest() + "  iot_ubuntu_server.zip\n")
        code, out = self.run_action(self.repo, "import-vm", "-Base", str(base), "-File", str(package))
        self.assertEqual(code, 0, out)
        self.assertEqual(marker.read_text(), "vm")


if __name__ == "__main__":
    unittest.main()
