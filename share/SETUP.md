# Run the Smart Greenhouse on your laptop

`Greenhouse.exe` in this repository sets up, starts, stops and updates everything. The VM and the keys come once from the shared Drive folder. Everything else comes from GitHub.

> **Keep the Drive files private.** The two ZIP files contain private keys, an SSH key and passwords. Do not post them or share the link with anyone else.

## What you need

- Windows 11, 64-bit, with an administrator account
- [VirtualBox](https://www.virtualbox.org/) 7.2 or newer
- [Git](https://git-scm.com/downloads/win), or run `winget install Git.Git`
- 8 GB RAM (16 GB is better) and a processor with at least 4 threads
- 30 GB free on an NTFS drive, and internet access for the first setup

Mosquitto and Python are installed for you.

## Set it up

1. Make a folder, for example `C:\Greenhouse`. Do not use OneDrive or a synced folder.
2. Open a terminal in it and clone the project. A ZIP download from GitHub cannot update itself.

   ```powershell
   git clone https://github.com/tariqaq/secure-greenhouse-iot-lab.git iotproject
   ```

3. Download `iot_ubuntu_server.zip` and `iotproject.zip` from the shared Drive folder. Keep both in one folder. Do not unzip them.
4. Open `iotproject\Greenhouse.exe` and accept the administrator prompt. It appears each time you open the launcher. The lab programs run with your normal rights.
5. Click **Choose file** and select `iot_ubuntu_server.zip`. The keys are taken from `iotproject.zip` next to it.
6. Wait. Unpacking and the first VM start take several minutes. The browser opens `http://127.0.0.1:8788` when readings arrive.

If setup stops, the window shows the reason. Fix it and click the button again. It continues where it stopped.

**You already have the VM from the earlier package:** clone the project, open `Greenhouse.exe`, click **Choose file** and select your `iot_ubuntu_server.vbox` or `iot_ubuntu_server.zip`. If the VM is already in VirtualBox, it is used as it is. The old `.bat` files are no longer needed.

## Every day

| Button | Does |
|---|---|
| **Start** | Encrypts the key files, starts Mosquitto, the VM, tunnel, log shipper, panel, sensors and bridge, and copies new VM backups to the laptop |
| **Stop** | Copies new VM backups, stops everything and shuts the VM down cleanly. Use it before you turn off the laptop |
| **Update** | Shows the number of new commits. A click gets them and restarts only what changed |
| **Check** | Compares your settings with the original and lists what differs |

- Closing the window keeps the launcher in the tray. The lab keeps running.
- The log at the bottom shows status changes, the steps of Start and Stop, denied packets and alerts.
- The launcher looks for updates when it opens and every 30 minutes. It installs nothing without a click.
- The Control Panel, Grafana and Node-RED are for this computer only.
- The VM backs up its databases daily at 02:30 VM time and encrypts each backup. The laptop copies are kept 30 days.
- **Check** also shows these rows:

| Check row | Expected |
|---|---|
| VM backup timer | `active` |
| Key files encrypted | `yes` |
| Newest backup copy | `2 days or less` |
| Log archive | `intact` |
| Revocation list on Mosquitto and nginx | `14 days or more` |
| Other services blocked, HostOnly and Hotspot (only with the board) | `yes`; these two firewall rules are set by hand |
| ESP32 relay (only with the board) | `running` |

| Page | Address | Login |
|---|---|---|
| Control Panel | http://127.0.0.1:8788 | none |
| Grafana | http://127.0.0.1:3000 | `iotproject\.local\grafana-credentials.txt` |
| Node-RED | http://127.0.0.1:1880 | same file |

### Recovery file

**Start** encrypts the private keys in `.local\pki`, except `broker.key`. The password is tied to your Windows account (DPAPI). If the Windows password is reset, the keys stay locked without a recovery file.

Make it once, after the first **Start**, on a USB stick. In the `iotproject` folder, with your stick's drive letter:

```powershell
.\.local\Scripts\python.exe src\keystore.py recovery E:\greenhouse-recovery.txt
```

The file holds the password as text. Keep the stick away from the laptop. To use it, run the same command with `recover` in place of `recovery`.

## ESP32 board (optional)

A real ESP32-S3 with a DHT22 (GPIO 4) and a DHT11 (GPIO 5) can replace the simulated `sensor01`. It is set up only on the original laptop: the certificate is signed with the CA key, which is not in the shared package, and the board firmware is not in this repository.

1. Turn on the Windows mobile hotspot, band 2.4 GHz. The board gets its time from the laptop, not from the internet.
2. Connect the board over USB. The USB tools need a Python with pyserial. Install it once in the `iotproject` folder with `.\.local\Scripts\python.exe -m pip install pyserial`.
3. Flash the firmware, or send a signed update with `scripts\update_esp32.py`. The firmware must be `greenhouse-5` or newer.
4. Provision the board: `.\.local\Scripts\python.exe scripts\provision_esp32.py setup`.
5. Once, set the PIN for the USB commands: `.\.local\Scripts\python.exe scripts\provision_esp32.py pin`.
6. Click **Start**, then turn on the `ESP32` switch in the Control Panel.

Other commands of `provision_esp32.py`: `status`, `wifi`, `cert`, `showpin`, `monitor`.

**PIN.** `pin` sets a random 8-digit PIN on the board and keeps it encrypted (Windows DPAPI) in `.local\pki\esp32_pin.enc`. The USB scripts unlock the board by themselves; `showpin` shows the PIN. By hand, send `unlock` and the PIN. The board locks again 10 minutes after the last command and after a restart. Only `status`, `stop` and `unlock` work without it. After 5 wrong PINs it waits 60 s. The web panel never asks for it. If the Windows account is lost, the PIN is lost too, and the board must be erased and set up again. `esptool` goes around the PIN.

The launcher runs the relay `src\relay.py` only on a laptop with `.local\pki\sensor01-esp32.crt`. The relay listens only while the `ESP32` switch is on and does not decrypt the MQTT traffic. It also gives the board the time, on the same port; this answer is not signed. It accepts only the MAC address in `.local\esp32_mac.txt`, which `provision_esp32.py` writes when it reads the board status. Without the file it accepts every address. If the board is lost, revoke it with `.\.local\Scripts\python.exe scripts\manage_crl.py --revoke sensor01-esp32` and click **Start**. Secure Boot and flash encryption are off, so a person with the board can read its key and the hotspot password.

## Every setting

Your laptop can have a different network adapter name, firewall or Mosquitto version. This is what has to be true, and how to set it by hand if a script cannot.

### Network

| Setting | Value |
|---|---|
| Windows laptop | `192.168.56.1`, mask `255.255.255.0` |
| Ubuntu VM | `192.168.56.10`, fixed inside the VM |
| Host-Only adapter name | Often `VirtualBox Host-Only Ethernet Adapter`. Yours can end in `#2` or `#3` |
| Host-Only DHCP | Not used. The VM has a fixed address |
| `C:\Windows\System32\drivers\etc\hosts` | `192.168.56.1 gw.greenhouse.lab` |

These addresses are written in the certificates and in the VM firewall. Do not change them. The script finds the adapter that has `192.168.56.1`, creates one if there is none, and connects the VM to it. Adapters with other addresses are left alone.

```powershell
cd "C:\Program Files\Oracle\VirtualBox"
.\VBoxManage list hostonlyifs
.\VBoxManage hostonlyif create
.\VBoxManage hostonlyif ipconfig "ADAPTER NAME" --ip 192.168.56.1 --netmask 255.255.255.0
.\VBoxManage modifyvm iot_ubuntu_server --nic2 hostonly --hostonlyadapter2 "ADAPTER NAME"
```

### Virtual machine

| Setting | Value |
|---|---|
| Name | `iot_ubuntu_server` (Ubuntu 24.04) |
| Memory, processors | 2048 MB, 3 (a copy imported before 24 December 2026 has 3072 MB, 4; that is also fine) |
| Paravirtualization | Default |
| Firmware | EFI |
| Chipset options | I/O APIC, x2APIC, HPET and PAE on |
| Display | VMSVGA, 256 MB, 3D on |
| Network card 1 | NAT |
| Network card 2 | Host-Only, on the adapter with `192.168.56.1` |
| Remote display (VRDE) | Off. The original laptop has it on for `127.0.0.1` only. It is not needed |
| Start | Normal window (`--type gui`). Headless was slow |

Add it by hand: `VBoxManage registervm "C:\Greenhouse\iot_ubuntu_server\iot_ubuntu_server.vbox"`

### Windows Firewall

| Setting | Value |
|---|---|
| Rule name | `GreenhouseLab-MQTT-HostOnly` |
| Direction, action | Inbound, allow |
| Protocol, port | TCP 8883 |
| Local address | `192.168.56.1` |
| Remote address | `192.168.56.0/24` |
| Profile | Any |

In an administrator PowerShell:

```powershell
New-NetFirewallRule -Name GreenhouseLab-MQTT-HostOnly -DisplayName "Greenhouse Lab MQTT host-only" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8883 -LocalAddress 192.168.56.1 -RemoteAddress 192.168.56.0/24 -Profile Any
```

If you use another firewall, such as one from an antivirus program, add the same rule there.

With an ESP32 board there is a second rule:

| Setting | Value |
|---|---|
| Rule name | `GreenhouseLab-ESP32-Hotspot` |
| Direction, action | Inbound, allow |
| Protocol, port | TCP 18883 |
| Local address | `192.168.137.1` |
| Remote address | `192.168.137.0/24` |
| Profile | Any |

```powershell
New-NetFirewallRule -Name GreenhouseLab-ESP32-Hotspot -DisplayName "Greenhouse Lab ESP32 relay (hotspot only)" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 18883 -LocalAddress 192.168.137.1 -RemoteAddress 192.168.137.0/24 -Profile Any
```

A Windows rule that blocks `python.exe` on public networks overrides this allow rule. On the original laptop that block rule now leaves out TCP port 18883.

### Mosquitto

| Setting | Value |
|---|---|
| Version | 2.1.2 on the original laptop. The script installs it, or the newest one if it is not available |
| Service | `mosquitto`, Automatic, restarts after a failure |
| Configuration | `C:\Program Files\mosquitto\mosquitto.conf`, from `deploy\broker\secure.conf` |
| Certificates | `C:\ProgramData\greenhouse-lab\pki`: `ca.crt`, `broker.crt`, `broker.key`, `revoked.crl` |
| ACL and log | `C:\ProgramData\greenhouse-lab\acl` and `mosquitto.log` |
| Log access | Your Windows account must be able to read `mosquitto.log`. Mosquitto creates it for SYSTEM only |
| Listener | `192.168.56.1:8883`, mutual TLS. Port 1883 stays closed |

Already have Mosquitto? Your configuration is saved first as `mosquitto.conf.before-greenhouse`. Copy it back to undo.

### Ports

| Port | Where | Service |
|---|---|---|
| 8883 | Laptop, `192.168.56.1` | Mosquitto |
| 18883 | Laptop, `192.168.137.1` | ESP32 relay, only in `ESP32` mode |
| 8788 | Laptop, `127.0.0.1` | Control Panel |
| 3000, 1880 | Laptop, `127.0.0.1` | SSH tunnel to Grafana and Node-RED |
| 22, 8443 | VM, only from `192.168.56.1` | SSH and nginx |

### Programs on the laptop

**Start** runs these in the background from the `iotproject` folder:

- SSH tunnel for ports 3000 and 1880, with the key `.local\lab-admin`
- Log shipper `src\logshipper.py`, which sends Mosquitto security events
- ESP32 relay `src\relay.py`, only on a laptop with the board certificate
- Control Panel `src\control_panel\server.py`, which starts `sensor01`, `sensor02b` and the bridge

### Without the window

```powershell
# In an administrator PowerShell, like the launcher
powershell -ExecutionPolicy Bypass -File launcher\greenhouse.ps1 -Action setup -File "C:\Downloads\iot_ubuntu_server.zip"
powershell -ExecutionPolicy Bypass -File launcher\greenhouse.ps1 -Action start
powershell -ExecutionPolicy Bypass -File launcher\greenhouse.ps1 -Action stop
```

Other actions: `check`, `update-check`, `update`.

## If something goes wrong

Click **Check** first.

| Problem | Fix |
|---|---|
| Virtualization is off | Turn on Intel VT-x or AMD-V (SVM) in the BIOS/UEFI |
| The VM does not start or is very slow | Another hypervisor may be active. Close Docker Desktop and WSL, then restart the laptop |
| The VM hangs at `Loading essential drivers` | Start restarts it by itself, at most twice. After one good start the fix is installed in the VM |
| Stop says that the VM is not off | Look at the VM window. Shut Ubuntu down there, then click Stop again |
| `No SSH login` | Wait until the VM window shows `login:`, then click Start again |
| Kernel `soft lockup` messages in the VM window | Click **Stop**, then **Start**. Keep the VM window open or behind other windows. If it comes back: [VM_RECOVERY.md](../docs/VM_RECOVERY.md) |
| Mosquitto is not listening after a restart | Click Start. The service can start before the adapter has its address |
| Update says that files were changed | Run `git status` in `iotproject` and undo or commit your changes |
| Another network uses `192.168.56.x` | Disconnect it, often another VM tool or a VPN |
| `UNPROTECTED PRIVATE KEY FILE` | Use an NTFS drive and run the setup again |
| Stop says that a program is still running | Close the program that the message names, then click Stop again |
| Port 8788, 3000 or 1880 is in use | Close the other program |
| `Old reading` in the Control Panel | The bridge refuses a reading older than 60 s, more than 10 s in the future, or not newer than the last accepted one of that sensor. Check the Windows clock |
| Certificate errors | Check the Windows clock. The certificates in the shared package end in June 2027, its CRL in March 2027. For a newer CRL, put the new `revoked.crl` in `iotproject\.local\pki` and click Start |

## Good to know

- The keys in the Drive ZIP files are not encrypted. **Start** encrypts your copy.
- The zone A simulator uses the certificate `sensor01-sim`. An `iotproject.zip` from before 30 December 2026 does not have it; the simulator then uses the older `sensor01` certificate, which still works with the revocation list of that package. That package also has no `panel` and `logshipper-vm` certificates: the Control Panel then uses `dashboard`, and the security events of the VM do not arrive after an update. Ask the owner for a new package.
- Everyone who uses the Drive files has the same keys. Run the lab only on your own laptop.
- The CA private key is not included, so you cannot issue or revoke certificates. Ask the owner.
- Your readings and changes stay on your laptop. Nothing syncs back.

## Remove it

1. Click **Stop**, then exit the launcher from the tray.
2. In VirtualBox, remove `iot_ubuntu_server` and choose *Delete all files*.
3. In an administrator PowerShell: `Remove-NetFirewallRule -Name GreenhouseLab-MQTT-HostOnly` (with a board also `Remove-NetFirewallRule -Name GreenhouseLab-ESP32-Hotspot`)
4. Delete the `gw.greenhouse.lab` line from `hosts`, uninstall Mosquitto, and delete `C:\ProgramData\greenhouse-lab` and your folder.
