# Reproducible Setup Guide (Windows 11 + VirtualBox)

This guide explains how to reproduce the **Smart Greenhouse Temperature & Humidity Monitoring System** security testbed from scratch on any fresh Windows 11 laptop with Oracle VirtualBox installed—either via direct PowerShell execution (`scripts/setup-all.ps1`) or via an AI agent using the VirtualBox MCP server.

If you have the shared VM and its keys, use `Greenhouse.exe` instead: `share/SETUP.md`. This guide builds a new VM with new keys.

---

## 1. Prerequisites

- **Host OS**: Windows 11 (64-bit), Administrator PowerShell session for the host broker and firewall steps. Windows PowerShell 5.1 and PowerShell 7 both work.
- **Host Hardware**: 16 GB RAM recommended (8 GB minimum); the Ubuntu Server VM is fixed at **2048 MB RAM and 3 vCPUs** (`paravirtprovider=default`). If the VM hangs or shows soft lockups: [VM_RECOVERY.md](VM_RECOVERY.md).
- **Software**:
  - [Oracle VirtualBox](https://www.virtualbox.org/) (`VBoxManage.exe` at `C:\Program Files\Oracle\VirtualBox\VBoxManage.exe`) with a Host-Only Ethernet Adapter configured at `192.168.56.1/24`.
  - [Python 3.11+](https://www.python.org/) on `PATH`.
  - Git and OpenSSH client (`ssh`, `scp`, `ssh-keygen` — built into Windows 11).

---

## 2. Quick Start (Direct PowerShell)

```powershell
git clone https://github.com/tariqaq/secure-greenhouse-iot-lab.git
cd secure-greenhouse-iot-lab

# 1. Preview every phase without modifying the system
powershell -ExecutionPolicy Bypass -File scripts\setup-all.ps1 -Phase all -DryRun

# 2. Run phased setup (Administrator PowerShell for -Phase host)
powershell -ExecutionPolicy Bypass -File scripts\setup-all.ps1 -Phase host
powershell -ExecutionPolicy Bypass -File scripts\setup-all.ps1 -Phase vm
powershell -ExecutionPolicy Bypass -File scripts\setup-all.ps1 -Phase platform
powershell -ExecutionPolicy Bypass -File scripts\setup-all.ps1 -Phase monitoring

# 3. Run non-destructive verification
powershell -ExecutionPolicy Bypass -File scripts\setup-all.ps1 -Phase verify
```

### Flags

| Flag | Purpose |
|---|---|
| `-Phase host\|vm\|platform\|monitoring\|verify\|all` | Run a single phase or the full pipeline. |
| `-DryRun` | Print every planned action and run preflight checks without mutating host or VM. |
| `-SkipExisting` | Skip already-provisioned components (Mosquitto 8883, existing VM). A working venv is always kept. |

---

## 3. What Each Phase Provisions

1. **`host` (Windows 11 Gateway & Bridge Host)**:
   - Creates the Python virtual environment in `.local/` and installs `requirements.txt`. A venv copied from another laptop does not run, so the script rebuilds it and leaves the other files in `.local/` alone.
   - Installs Eclipse Mosquitto (`C:\Program Files\mosquitto\`) if missing.
   - Creates scoped Windows Firewall rule `GreenhouseLab-MQTT-HostOnly` allowing TCP `8883` strictly from `192.168.56.0/24` to `192.168.56.1` (and auto-creates/configures the VirtualBox Host-Only adapter at `192.168.56.1/24` if missing).
   - Does not edit the Windows `hosts` file: clients connect to `192.168.56.1`, which is in the broker certificate's SAN together with `gw.greenhouse.lab`.
   - Generates a fresh EC P-256 PKI (`scripts/generate_pki.py`, with `SubjectKeyIdentifier`, `AuthorityKeyIdentifier`, `KeyUsage`, and certificate inventory locations) and a 90-day CRL that revokes `sensor02` (`scripts/manage_crl.py --revoke sensor02`) in `.local/pki/` (refuses to overwrite if `.local/pki/ca.crt` already exists). The zone A simulator gets the certificate `sensor01-sim`; the name `sensor01` is for the ESP32 board (`scripts/provision_esp32.py`).
   - Deploys `deploy/broker/secure.conf` (`tls_version tlsv1.2`, `per_listener_settings true`) and `deploy/broker/acl` via `scripts/configure-secure-broker.ps1` (mTLS `8883` only; port `1883` closed).
   - `src/bridge.py` (`Cbridge`) runs on the **Windows Host** (`192.168.56.1`) under `src/control_panel/server.py`, bridging local Mosquitto `:8883` to VM nginx `https://192.168.56.10:8443/Mobius` (an optional hardened Linux systemd template `deploy/platform/install-bridge.sh` is also provided for headless Linux deployments).

2. **`vm` (Ubuntu 24.04.5 LTS Server)**:
   - Downloads `ubuntu-24.04.5-live-server-amd64.iso` to `.local/downloads/` and compares its SHA-256 with the published value (`-UbuntuIsoSha256` for another file).
   - Creates `iot_ubuntu_server` with **2048 MB RAM**, **3 vCPUs**, `paravirtprovider=default`, IOAPIC/x2APIC/HPET enabled, NIC1 NAT, NIC2 Host-Only (`192.168.56.10/24`, attached to the adapter that has `192.168.56.1`), and VRDE bound to `127.0.0.1`. An existing VM on another Host-Only adapter is moved to this one; it must be powered off.
   - Runs `scripts/install-ubuntu.ps1` to generate a fresh Ed25519 SSH key (`.local/lab-admin`), and start the unattended cloud-init autoinstall. The phase ends while Ubuntu is still installing.

3. **`platform` (oneM2M Platform & VM Hardening)**:
   - Waits for the `labadmin` SSH login (up to 45 minutes for a new VM, 5 minutes for a known one), then records the VM host key as `greenhouse-installed` in `.local/known_hosts`. The key is trusted on this first login.
   - Transfers `deploy/platform/*`, `src/logshipper.py`, and **only** the required non-CA PKI files (`ca.crt`, `platform.crt`, `platform.key`, `revoked.crl`, `logshipper-vm.crt`, `logshipper-vm.key`, stored there as `logshipper.crt` and `logshipper.key` — **never** `ca.key`) into `/etc/greenhouse/pki/` (`0600 root:root` for `platform.key`, `0600 logshipper:logshipper` for `logshipper.key`).
   - Runs `deploy/platform/bootstrap.sh install` (Mobius 3.0.1 `cd6aa2a` + MySQL 8.0 bound to `127.0.0.1:3306`; Mobius uses the MySQL account `mobius`, which can only change rows of `mobiusdb`; skipped when `mobius.service` exists) and `bootstrap.sh secure`:
     - nginx HTTPS mTLS `:8443` + CN-to-`X-M2M-Origin` regex binding + CRL + `/var/log/nginx/onem2m.json`, and removes unused `/etc/nginx/sites-enabled/default` (`*:80`).
     - GRUB settings from `deploy/platform/grub-greenhouse.cfg` in `/etc/default/grub.d/99-greenhouse.cfg`, then `update-grub`.
     - SSH hardening drop-in (`/etc/ssh/sshd_config.d/99-greenhouse-hardening.conf`: `PermitRootLogin no`, `PasswordAuthentication no`, `MaxAuthTries 3`, `LoginGraceTime 30`, `X11Forwarding no`, `AllowGroups sudo operator auditor`; the last two may only open a tunnel to Grafana).
     - `fail2ban` sshd jail (`/etc/fail2ban/jail.d/sshd.local`, `bantime = 30m`).
     - UFW default-deny inbound with logging, allowing `22/tcp` & `8443/tcp` strictly from `192.168.56.1` (`7579/tcp` denied externally).
     - Named RBAC accounts (`secadmin`, `operator`, `auditor` with `systemd-journal` read access). They cannot log in until you put a public key in `/home/NAME/.ssh/authorized_keys` (folder `700`, file `600`, owned by the account).
   - **Cold-boot Mobius / MySQL reliability (`warm-mysql-cache.conf`):** After a VM cold boot or laptop migration, MySQL 8's `caching_sha2_password` / socket readiness can race `mobius.service`. `bootstrap.sh install` adds the systemd drop-in `/etc/systemd/system/mobius.service.d/warm-mysql-cache.conf`, which runs `/usr/local/bin/warm-mysql-cache` before Mobius starts. It waits for MySQL and logs in once to warm the authentication cache.
   - Provisions per-device/app AEs, explicit ACPs (`/admin-acp`, `/telemetry-acp`), container labels (`lbl`), and `<group>` `grpLatest` (`deploy/platform/provision_resources.py --apply-to-baseline`), installs `/opt/greenhouse-logshipper/logshipper.py` + venv, and enables `greenhouse-logshipper.service`.

4. **`monitoring` (Security Monitoring & `netbug` Control Panel)**:
   - Auto-generates fresh `~/monitoring/.env` (`0600`) if missing, matching `deploy/monitoring/compose.yaml` and `settings.js` (`INFLUX_USERNAME`, `INFLUX_PASSWORD`, `INFLUX_ORG`, `INFLUX_BUCKET`, `INFLUX_TOKEN`, `GRAFANA_USER`, `GRAFANA_PASSWORD`, `NODE_RED_ADMIN_USER`, `NODE_RED_ADMIN_HASH`, `NODE_RED_CREDENTIAL_SECRET`, `DASHBOARD_PKI_DIR`). The new Node-RED, `operator` and `auditor` passwords are saved on the VM in `~/monitoring/credentials.txt` (`0600`).
   - The Grafana panel "Certificate expiry & PKI inventory" is fixed text with the dates of the original PKI. After generating a new PKI, update it from `.local/pki/inventory.json`.
   - Deploys `deploy/monitoring/compose.yaml` (`influxdb:2.7` with 30-day retention on internal `private` network, pinned Node-RED 5 with mTLS & `adminAuth`, `grafana/grafana:11.4.0` with `GF_SECURITY_ALLOW_EMBEDDING="true"`, `GF_SECURITY_COOKIE_SAMESITE="lax"`, `GF_SECURITY_COOKIE_SECURE="false"`, and `GF_DASHBOARDS_DEFAULT_HOME_DASHBOARD_PATH="/var/lib/grafana/dashboards/greenhouse.json"` so Grafana embeds cleanly and opens directly to the `Greenhouse security monitoring` dashboard while enforcing full native RBAC login), provisions Grafana Viewer RBAC (`operator`/`auditor`), and sets up the daily backup: it encrypts the key files (`src/keystore.py protect`), creates the backup key (`src/vm_backup.py init`), installs `backup.crt` in `/etc/greenhouse/` and enables `greenhouse-backup.timer`, which runs `deploy/monitoring/backup.sh` (InfluxDB + MySQL) at 02:30 VM time.
   - Runs `launcher\greenhouse.ps1 -Action services`, which starts the SSH port-forward (`127.0.0.1:3000` Grafana + `127.0.0.1:1880` Node-RED), Windows `src/logshipper.py`, the sensors and the bridge with normal user rights, and launches the **`netbug`-styled Control Panel + Three.js 3D Greenhouse Twin** at `http://127.0.0.1:8788` (which polls VM telemetry via verified `.local/known_hosts` SSH, embeds live Grafana & Node-RED tabs with native RBAC login, syncs Live/3D Twin visuals to exact sensor/bridge/platform health, auto-scrolls Logs, and exports customizable CSV/ZIP datasets and single-theme A4/Letter PDF/HTML reports using headless Chrome/Edge under git-ignored `.local/chrome-profile` & `.local/export-tmp`).

5. **`verify` (Non-Destructive Checks)**:
   - Confirms `1883` closed, `8883` open, `8443` open, `7579` blocked externally, Grafana tunnel `3000`, Node-RED tunnel `1880`, and Control Panel `8788` reachable, and runs the offline Python unit test suite (`tests/`). The phase ends with an error when a check or a test fails.

The script starts the panel and tunnel for this computer only.

The ESP32 board is optional and not part of these phases. Flash or update its firmware (not in this repository), provision it with `scripts\provision_esp32.py setup`, then run `scripts\provision_esp32.py pin` once. The USB tools need a Python with pyserial. Details: `share/SETUP.md`.

---

## 4. New-Laptop Migration & VirtualBox MCP Agent Automation

When bringing up the testbed on a fresh Windows 11 host (or migrating an existing VM `.vdi`/OVA):

1. Clone the repository and inspect `AGENTS.md`, `STATE.md`, `RESUME.md`, and `scripts/setup-all.ps1`.
2. Verify VirtualBox Host-Only Ethernet Adapter is bound to `192.168.56.1/24` and VM `iot_ubuntu_server` is fixed at **2048 MB RAM, 3 vCPUs, `paravirtprovider=default`, NAT + Host-Only `192.168.56.10`**.
3. For a copied VM, first put the matching `.local/pki/`, `.local/lab-admin` and `.local/known_hosts` in the repository folder. The VM trusts only that CA and SSH key; a newly generated PKI will not match it. Encrypted key files from another Windows account also need the recovery file: `.\.local\Scripts\python.exe src\keystore.py recover FILE`. If SSH reports an unprotected key file, run `icacls .local\lab-admin /inheritance:r /grant:r "${env:USERNAME}:F"`.
4. Run `scripts/setup-all.ps1 -Phase all -DryRun` to verify preflight checks.
5. Execute `-Phase host`, `-Phase vm`, `-Phase platform`, `-Phase monitoring`, and `-Phase verify` in order.
6. Verify CRL freshness (`openssl crl -in .local/pki/revoked.crl -noout -nextupdate`) and confirm `mobius.service` + `warm-mysql-cache.conf` survive a clean VM reboot.
7. Click **Start** in `Greenhouse.exe`. `-Phase monitoring` has already encrypted the private keys in `.local/pki/` except `broker.key` (PKCS#8, AES-256, password protected with DPAPI). **Start** encrypts any that are still plain.
8. Once, write the recovery file to a USB stick: `.\.local\Scripts\python.exe src\keystore.py recovery E:\greenhouse-recovery.txt`. Without it a reset Windows password locks all keys.
9. Click **Check**. Expect `Key files encrypted: yes`, `Newest backup copy: 2 days or less` and `Log archive: intact`. A new laptop has no backup copy until the VM has made a backup and **Start** or **Stop** has copied it.

---

## 5. Security & Publication Guardrails

- All generated secrets, keys, passwords, and `.env` files live exclusively under `.local/` (git-ignored) or on the VM with `0600`/`0640` permissions.
- `ca.key` is **never** copied to the Ubuntu VM or Docker containers.
- Never commit `.local/`, private keys, `.env*` (except `.env.example`), `*.p12`/`*.pfx`/`*.zip`, or raw packet captures.

<!-- live-checkpoint -->
Checked against the running system on 25 December 2026. Current state and start-up steps: `STATE.md` and `RESUME.md`.
<!-- /live-checkpoint -->
