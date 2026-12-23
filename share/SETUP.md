# Run the Smart Greenhouse on your laptop

This package gives you the same setup as the original laptop: the same VM, the same certificates and the same settings. The scripts check your laptop and change only what is different.

> **Keep these files private.** The two ZIP files contain private keys, an SSH key and passwords. Do not post them or share the link with anyone else.

## What you need

- Windows 11, 64-bit, with an administrator account
- [VirtualBox](https://www.virtualbox.org/) 7.2 or newer
- 8 GB RAM (16 GB is better) and a processor with 4 threads
- 30 GB free on an NTFS drive, and internet access for the first setup

Mosquitto and Python are installed for you.

## Set it up

1. Make a folder, for example `C:\Greenhouse`. Do not use OneDrive or a synced folder.
2. Download everything from the shared Drive folder into it. Do not unzip anything.

   ```
   C:\Greenhouse
     1_Setup.bat   2_Start.bat   3_Stop.bat   4_Check.bat
     greenhouse.ps1   SETUP.md   SHA256SUMS.txt
     iotproject.zip   iot_ubuntu_server.zip
   ```

3. Double-click **1_Setup.bat**. If Windows shows a blue SmartScreen window, choose *More info*, then *Run anyway*.
4. Accept the administrator prompts. There are one or two: one if VirtualBox needs a new network adapter, and one for Mosquitto, the firewall rule and the `hosts` file.
5. Wait. Unpacking and the first VM start take several minutes. The browser opens `http://127.0.0.1:8788` when readings arrive.

If it stops with a red `[STOP]` line, fix what it says and run **1_Setup.bat** again. It continues where it stopped.

## Every day

| Script | Does |
|---|---|
| **2_Start.bat** | Starts the VM, tunnel, log shipper, panel, sensors and bridge |
| **3_Stop.bat** | Stops everything and shuts the VM down cleanly. Use it before you turn off the laptop |
| **4_Check.bat** | Compares your settings with the original and lists what differs |

| Page | Address | Login |
|---|---|---|
| Control Panel | http://127.0.0.1:8788 | none |
| Grafana | http://127.0.0.1:3000 | `iotproject\.local\grafana-credentials.txt` |
| Node-RED | http://127.0.0.1:1880 | same file |

To let other devices on your network look at the pages, run `2_Start.bat -Lan` in a terminal after `3_Stop.bat`. The pages use plain HTTP, so do this only on a network you trust.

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
| Memory, processors | 3072 MB, 4 |
| Paravirtualization | Default |
| Firmware | EFI |
| Chipset options | I/O APIC, x2APIC, HPET and PAE on |
| Display | VMSVGA, 256 MB, 3D on |
| Network card 1 | NAT |
| Network card 2 | Host-Only, on the adapter with `192.168.56.1` |
| Remote display (VRDE) | Off. It was on for the original laptop and is not needed |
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
| 8788 | Laptop, `127.0.0.1` | Control Panel |
| 3000, 1880 | Laptop, `127.0.0.1` | SSH tunnel to Grafana and Node-RED |
| 22, 8443 | VM, only from `192.168.56.1` | SSH and nginx |

### Programs on the laptop

`2_Start.bat` starts these in the background from the `iotproject` folder:

- SSH tunnel for ports 3000 and 1880, with the key `.local\lab-admin`
- Log shipper `src\logshipper.py`, which sends Mosquitto security events
- Control Panel `src\control_panel\server.py`, which starts `sensor01`, `sensor02b` and the bridge

## If something goes wrong

Run **4_Check.bat** first.

| Problem | Fix |
|---|---|
| Virtualization is off | Turn on Intel VT-x or AMD-V (SVM) in the BIOS/UEFI |
| The VM does not start or is very slow | Another hypervisor may be active. Close Docker Desktop and WSL, then restart the laptop |
| `No SSH login` | Wait until the VM window shows `login:`, then run 2_Start.bat again |
| Kernel `soft lockup` messages in the VM window | Shut down, then `VBoxManage modifyvm iot_ubuntu_server --paravirtprovider hyperv` |
| Mosquitto is not listening after a restart | Run 2_Start.bat. The service can start before the adapter has its address |
| `logshipper stopped right after starting` | Use the newest `greenhouse.ps1` and run 1_Setup.bat again. By hand, in an administrator PowerShell: `icacls C:\ProgramData\greenhouse-lab\mosquitto.log /grant "${env:USERNAME}:R"` |
| Another network uses `192.168.56.x` | Disconnect it, often another VM tool or a VPN |
| `UNPROTECTED PRIVATE KEY FILE` | Use an NTFS drive and run 1_Setup.bat again |
| Port 8788, 3000 or 1880 is in use | Close the other program |
| Certificate errors | Check the Windows clock. Certificates end in June 2027 and the CRL on 22 March 2027 |

## Good to know

- Everyone who uses this package has the same keys. Run it only on your own laptop.
- The CA private key is not included, so you cannot issue or revoke certificates. Ask the owner.
- Your readings and changes stay on your laptop. Nothing syncs back.

## Remove it

1. Run **3_Stop.bat**.
2. In VirtualBox, remove `iot_ubuntu_server` and choose *Delete all files*.
3. In an administrator PowerShell: `Remove-NetFirewallRule -Name GreenhouseLab-MQTT-HostOnly`
4. Delete the `gw.greenhouse.lab` line from `hosts`, uninstall Mosquitto, and delete `C:\ProgramData\greenhouse-lab` and your folder.
