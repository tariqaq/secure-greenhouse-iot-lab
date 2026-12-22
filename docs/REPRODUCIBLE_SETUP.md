# Reproducible Setup Guide (Windows 11 + VirtualBox)

This guide explains how to reproduce the **Smart Greenhouse Temperature & Humidity Monitoring System** security testbed from scratch on any fresh Windows 11 laptop with Oracle VirtualBox installed—either via direct PowerShell execution (`scripts/setup-all.ps1`) or via an AI agent using the VirtualBox MCP server.

---

## 1. Prerequisites

- **Host OS**: Windows 11 (64-bit), Administrator PowerShell session for host broker/firewall/hosts steps.
- **Host Hardware**: 16 GB RAM recommended (8 GB minimum); the Ubuntu Server VM is fixed at **3072 MB RAM and 4 vCPUs** (`paravirtprovider=hyperv`). The live VM has been set to `Default` paravirtualization since 23 Dec 2026; the setup script still creates new VMs with `hyperv`.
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
| `-SkipExisting` | Skip already-provisioned components (venv, Mosquitto 8883, existing VM). |

---

## 3. What Each Phase Provisions

1. **`host` (Windows 11 Gateway & Bridge Host)**:
   - Creates `.local/` Python virtual environment and installs `requirements.txt`.
   - Installs Eclipse Mosquitto (`C:\Program Files\mosquitto\`) if missing.
   - Creates scoped Windows Firewall rule `GreenhouseLab-MQTT-HostOnly` allowing TCP `8883` strictly from `192.168.56.0/24` to `192.168.56.1` (and auto-creates/configures the VirtualBox Host-Only adapter at `192.168.56.1/24` if missing).
   - Maps `192.168.56.1 gw.greenhouse.lab` in `C:\Windows\System32\drivers\etc\hosts` for DNS SAN verification.
   - Generates a fresh EC P-256 PKI (`scripts/generate_pki.py`, with `SubjectKeyIdentifier`, `AuthorityKeyIdentifier`, `KeyUsage`, and certificate inventory locations) and 90-day CRL (`scripts/manage_crl.py`) in `.local/pki/` (refuses to overwrite if `.local/pki/ca.crt` already exists).
   - Deploys `deploy/broker/secure.conf` (`tls_version tlsv1.2`, `per_listener_settings true`) and `deploy/broker/acl` via `scripts/configure-secure-broker.ps1` (mTLS `8883` only; port `1883` closed).
   - `src/bridge.py` (`Cbridge`) runs on the **Windows Host** (`192.168.56.1`) under `src/control_panel/server.py`, bridging local Mosquitto `:8883` to VM nginx `https://192.168.56.10:8443/Mobius` (an optional hardened Linux systemd template `deploy/platform/install-bridge.sh` is also provided for headless Linux deployments).

2. **`vm` (Ubuntu 24.04.5 LTS Server)**:
   - Downloads `ubuntu-24.04.5-live-server-amd64.iso` to `.local/downloads/` (with optional `-UbuntuIsoSha256` verification).
   - Creates `iot_ubuntu_server` with **3072 MB RAM**, **4 vCPUs**, `paravirtprovider=hyperv`, IOAPIC/x2APIC/HPET enabled, NIC1 NAT, NIC2 Host-Only (`192.168.56.10/24`), and VRDE bound to `127.0.0.1`.
   - Runs `scripts/install-ubuntu.ps1` to generate a fresh Ed25519 SSH key (`.local/lab-admin`), perform unattended cloud-init autoinstall, and record the verified host key under `greenhouse-installed` in `.local/known_hosts`.

3. **`platform` (oneM2M Platform & VM Hardening)**:
   - Transfers `deploy/platform/*`, `src/logshipper.py`, and **only** the required non-CA PKI files (`ca.crt`, `platform.crt`, `platform.key`, `revoked.crl`, `logshipper.crt`, `logshipper.key` — **never** `ca.key`) into `/etc/greenhouse/pki/` (`0640 root:www-data` for `platform.key`, `0600 logshipper:logshipper` for `logshipper.key`).
   - Runs `deploy/platform/bootstrap.sh install` (Mobius 3.0.1 `cd6aa2a` + MySQL 8.0 bound to `127.0.0.1:3306`) and `bootstrap.sh secure`:
     - nginx HTTPS mTLS `:8443` + CN-to-`X-M2M-Origin` regex binding + CRL + `/var/log/nginx/onem2m.json`, and removes unused `/etc/nginx/sites-enabled/default` (`*:80`).
     - SSH hardening drop-in (`/etc/ssh/sshd_config.d/99-greenhouse-hardening.conf`: `PermitRootLogin no`, `PasswordAuthentication no`, `MaxAuthTries 3`, `LoginGraceTime 30`, `X11Forwarding no`, `AllowGroups sudo`).
     - `fail2ban` sshd jail (`/etc/fail2ban/jail.d/sshd.local`, `bantime = 30m`).
     - UFW default-deny inbound with logging, allowing `22/tcp` & `8443/tcp` strictly from `192.168.56.1` (`7579/tcp` denied externally).
     - Named RBAC accounts (`secadmin`, `operator`, `auditor` with `systemd-journal` read access).
   - **Cold-boot Mobius / MySQL reliability (`warm-mysql-cache.conf`):** After a VM cold boot or laptop migration, MySQL 8's `caching_sha2_password` / socket readiness can race `mobius.service`. The systemd drop-in `/etc/systemd/system/mobius.service.d/warm-mysql-cache.conf` warms the MySQL auth cache / waits for local MySQL readiness before Mobius starts, ensuring clean `mobius` startup on every reboot.
   - Provisions per-device/app AEs, explicit ACPs (`/admin-acp`, `/telemetry-acp`), container labels (`lbl`), and `<group>` `grpLatest` (`deploy/platform/provision_resources.py --apply-to-baseline`), installs `/opt/greenhouse-logshipper/logshipper.py` + venv, and enables `greenhouse-logshipper.service`.

4. **`monitoring` (Security Monitoring & `netbug` Control Panel)**:
   - Auto-generates fresh `~/monitoring/.env` (`0600`) if missing, matching `deploy/monitoring/compose.yaml` and `settings.js` (`INFLUX_USERNAME`, `INFLUX_PASSWORD`, `INFLUX_ORG`, `INFLUX_BUCKET`, `INFLUX_TOKEN`, `GRAFANA_USER`, `GRAFANA_PASSWORD`, `NODE_RED_ADMIN_USER`, `NODE_RED_ADMIN_HASH`, `NODE_RED_CREDENTIAL_SECRET`, `DASHBOARD_PKI_DIR`).
   - Deploys `deploy/monitoring/compose.yaml` (`influxdb:2.7` with 30-day retention on internal `private` network, pinned Node-RED 5 with mTLS & `adminAuth`, `grafana/grafana:11.4.0` with `GF_SECURITY_ALLOW_EMBEDDING="true"`, `GF_SECURITY_COOKIE_SAMESITE="lax"`, `GF_SECURITY_COOKIE_SECURE="false"`, and `GF_DASHBOARDS_DEFAULT_HOME_DASHBOARD_PATH="/var/lib/grafana/dashboards/greenhouse.json"` so Grafana embeds cleanly and opens directly to the `Greenhouse security monitoring` dashboard while enforcing full native RBAC login), provisions Grafana Viewer RBAC (`operator`/`auditor`), and installs `deploy/monitoring/backup.sh` for InfluxDB + MySQL backups.
   - Starts the combined SSH port-forward (`127.0.0.1:3000` Grafana + `127.0.0.1:1880` Node-RED), starts Windows `src/logshipper.py`, and launches the **`netbug`-styled Control Panel + Three.js 3D Greenhouse Twin** at `http://127.0.0.1:8788` (which polls VM telemetry via verified `.local/known_hosts` SSH, embeds live Grafana & Node-RED tabs with native RBAC login, syncs Live/3D Twin visuals to exact sensor/bridge/platform health, auto-scrolls Logs, and exports customizable CSV/ZIP datasets and Light/Dark A4/Letter PDF/HTML executive reports using headless Chrome/Edge under git-ignored `.local/chrome-profile` & `.local/export-tmp`).

5. **`verify` (Non-Destructive Checks)**:
   - Confirms `1883` closed, `8883` open, `8443` open, `7579` blocked externally, Grafana tunnel `3000`, Node-RED tunnel `1880`, and Control Panel `8788` reachable, and runs the offline Python unit test suite (`tests/`).

---

## 4. New-Laptop Migration & VirtualBox MCP Agent Automation

When bringing up the testbed on a fresh Windows 11 host (or migrating an existing VM `.vdi`/OVA):

1. Clone the repository and inspect `AGENTS.md`, `STATE.md`, `RESUME.md`, and `scripts/setup-all.ps1`.
2. Verify VirtualBox Host-Only Ethernet Adapter is bound to `192.168.56.1/24` and VM `iot_ubuntu_server` is fixed at **3072 MB RAM, 4 vCPUs, `paravirtprovider=hyperv`, NAT + Host-Only `192.168.56.10`**.
3. Run `scripts/setup-all.ps1 -Phase all -DryRun` first to verify preflight checks.
4. Execute `-Phase host`, `-Phase vm`, `-Phase platform`, `-Phase monitoring`, and `-Phase verify` in order.
5. Verify CRL freshness (`openssl crl -in .local/pki/revoked.crl -noout -nextupdate`) and confirm `mobius.service` + `warm-mysql-cache.conf` survive a clean VM reboot.

---

## 5. Security & Publication Guardrails

- All generated secrets, keys, passwords, and `.env` files live exclusively under `.local/` (git-ignored) or on the VM with `0600`/`0640` permissions.
- `ca.key` is **never** copied to the Ubuntu VM or Docker containers.
- Never commit `.local/`, private keys, `.env*` (except `.env.example`), `*.p12`/`*.pfx`/`*.zip`, or raw packet captures.

<!-- live-checkpoint -->
Current checkpoint (2026-12-23 01:17 +08:00): Reproducible setup guide synced with Windows-host bridge, Control Panel v2 (embedded Grafana/Node-RED tabs, CSV/ZIP & PDF/HTML export modal, pipeline-accurate 3D Twin, auto-scrolling Logs, high-contrast polish), Grafana iframe embedding (`GF_SECURITY_ALLOW_EMBEDDING=true`, RBAC intact), bootstrap.sh secure hardening, Mobius warm-mysql-cache.conf cold-boot drop-in, and corrected monitoring .env variables. VM allocation remains fixed at 3072 MB RAM / 4 cores; SR-13 ESP32 deferred. Update (2026-12-23 02:08 +08:00): docs synced to the live system (Mosquitto 2.1.2, Node-RED 5.0.10 pinned on the VM, Mobius on `*:7579` behind UFW, Lynis 59 → 63, `verify-mqtt` 9/9, `verify-platform` 12/12).
<!-- /live-checkpoint -->
