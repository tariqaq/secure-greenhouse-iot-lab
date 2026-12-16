# Reproducible Setup Guide (Windows 11 + VirtualBox)

This guide explains how to reproduce the **Smart Greenhouse Temperature & Humidity Monitoring System** security testbed from scratch on any fresh Windows 11 laptop with Oracle VirtualBox installed—either via direct PowerShell execution (`scripts/setup-all.ps1`) or via an AI agent using the VirtualBox MCP server.

---

## 1. Prerequisites

- **Host OS**: Windows 11 (64-bit), Administrator PowerShell session for host broker/firewall steps.
- **Host Hardware**: 16 GB RAM recommended (8 GB minimum); the Ubuntu Server VM is fixed at **3072 MB RAM and 4 vCPUs** (`paravirtprovider=hyperv`).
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

1. **`host` (Windows 11 Gateway)**:
   - Creates `.local/` Python virtual environment and installs `requirements.txt`.
   - Installs Eclipse Mosquitto (`C:\Program Files\mosquitto\`) if missing.
   - Creates scoped Windows Firewall rule `GreenhouseLab-MQTT-HostOnly` allowing TCP `8883` strictly from `192.168.56.0/24` to `192.168.56.1` (and auto-creates/configures the VirtualBox Host-Only adapter at `192.168.56.1/24` if missing).
   - Generates a fresh EC P-256 PKI (`scripts/generate_pki.py`, with `SubjectKeyIdentifier` + `AuthorityKeyIdentifier`) and empty CRL (`scripts/manage_crl.py`) in `.local/pki/` (refuses to overwrite if `.local/pki/ca.crt` already exists).
   - Deploys `deploy/broker/secure.conf` and `deploy/broker/acl` via `scripts/configure-secure-broker.ps1` (mTLS 8883 only; port 1883 closed).
2. **`vm` (Ubuntu 24.04.5 LTS Server)**:
   - Downloads `ubuntu-24.04.5-live-server-amd64.iso` to `.local/downloads/` (with optional `-UbuntuIsoSha256` verification).
   - Creates `iot_ubuntu_server` with **3072 MB RAM**, **4 vCPUs**, `paravirtprovider=hyperv`, IOAPIC/x2APIC/HPET enabled, NIC1 NAT, NIC2 Host-Only (`192.168.56.10/24`), and VRDE bound to `127.0.0.1`.
   - Runs `scripts/install-ubuntu.ps1` to generate a fresh Ed25519 SSH key (`.local/lab-admin`) and perform unattended cloud-init autoinstall.
3. **`platform` (oneM2M Platform & VM Hardening)**:
   - Transfers `deploy/platform/*`, `src/logshipper.py`, and **only** the required non-CA PKI files (`ca.crt`, `platform.crt`, `platform.key`, `revoked.crl`, `logshipper.crt`, `logshipper.key` — **never** `ca.key`) directly into `/etc/greenhouse/pki/` (`0640 root:www-data`).
   - Runs `bootstrap.sh install` (Mobius 3.0.1 `cd6aa2a` + MySQL 8.0 bound to `127.0.0.1:3306`) and `bootstrap.sh secure` (nginx mTLS `8443` + CRL + `/var/log/nginx/onem2m.json`, UFW `22`/`8443` only, `fail2ban` sshd jail, SSH hardening, named RBAC accounts `secadmin`/`operator`/`auditor`).
   - Provisions per-device/app AEs & ACPs (`deploy/platform/provision_resources.py --apply-to-baseline`), installs `/opt/greenhouse-logshipper/logshipper.py` + venv, and enables `greenhouse-logshipper.service`.
4. **`monitoring` (Security Monitoring & Control Panel)**:
   - Auto-generates fresh `~/monitoring/.env` (`0600`) if missing, deploys `deploy/monitoring/compose.yaml` (`influxdb:2.7` with 30-day retention, `nodered/node-red:latest` with mTLS & `adminAuth`, `grafana/grafana:11.4.0`), and provisions Grafana Viewer RBAC (`operator`/`auditor`).
   - Starts the combined SSH port-forward (`127.0.0.1:3000` Grafana + `127.0.0.1:1880` Node-RED), starts Windows `src/logshipper.py`, and launches the local Material Design 3 Control Panel at `http://127.0.0.1:8788`.
5. **`verify` (Non-Destructive Checks)**:
   - Confirms `1883` closed, `8883` open, `8443` open, `7579` blocked externally, Grafana tunnel `3000`, Node-RED tunnel `1880`, and Control Panel `8788` reachable, and runs the offline Python unit test suite (`tests/`).

---

## 4. VirtualBox MCP Agent Automation

If you are running an AI coding agent with a VirtualBox MCP server on a fresh Windows 11 host:

1. Clone the repository and inspect `AGENTS.md`, `STATE.md`, and `scripts/setup-all.ps1`.
2. Run `scripts/setup-all.ps1 -Phase all -DryRun` first to verify preflight checks.
3. Execute `-Phase host`, then `-Phase vm` (or create `iot_ubuntu_server` via VirtualBox MCP with **3072 MB RAM, 4 vCPUs, `paravirtprovider=hyperv`, NAT + Host-Only `192.168.56.10`**).
4. Execute `-Phase platform`, `-Phase monitoring`, and `-Phase verify`.

---

## 5. Security & Publication Guardrails

- All generated secrets, keys, passwords, and `.env` files live exclusively under `.local/` (git-ignored) or on the VM with `0600`/`0640` permissions.
- `ca.key` is **never** copied to the Ubuntu VM.
- Never commit `.local/`, private keys, `.env`, or raw packet captures.
