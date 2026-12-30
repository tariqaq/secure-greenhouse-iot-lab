# Lab 4, Lab 5, and Lab 5A — Hardening, oneM2M Security & Application Architecture Evidence

**Project:** Smart Greenhouse Temperature & Humidity Monitoring System  
**Testbed:** Windows 11 Host Gateway (`192.168.56.1`) + VirtualBox Ubuntu 24.04.5 LTS Platform VM (`192.168.56.10`, **3072 MB RAM / 4 vCPUs** when tested (2048 MB / 3 vCPU since 24 December 2026), Hyper-V paravirtualization when tested; `Default` since 23 December 2026)  
**Verified Date:** 22 December 2026  
**ESP32:** the tables below were measured with simulators. Checks of 30 December 2026 are in Part 4.  

---

## Part 1 — Lab 4: Gateway Hardening and Platform Access Control

### 1.1 Before vs After Hardening Comparison Table (Part G)

Baseline finding **F5** (unhardened platform host, exposed services, default access posture) is **FIXED and verified**.

| Measure | Before Hardening (16 Dec 2026) | After Hardening (22 Dec 2026) | Explanation of the Change |
| --- | --- | --- | --- |
| **Open TCP ports (`nmap`)** | `22/tcp` (ssh), `80/tcp` (nginx default HTTP) in the saved top-1000 scan; `7579/tcp` was allowed by the baseline UFW rule but not scanned | **Only 2 open ports across all 65,535 TCP ports** (`nmap -sV -Pn -p-` from `192.168.56.1`): `22/tcp` (ssh) & `8443/tcp` (nginx mTLS); **65,533 ports filtered** (`80/tcp` removed, `7579/tcp` denied externally) | Removed unused `/etc/nginx/sites-enabled/default` (`*:80`), enforced UFW default-deny incoming (`22`/`8443` from `192.168.56.1` only, explicit `DENY` on `7579/tcp`), bound MySQL `3306`, Grafana `3000`, and Node-RED `1880` to `127.0.0.1` only. Evidence: `.local/evidence/lab4-pre-hardening/nmap-pre.txt` vs `.local/evidence/lab4-post-hardening/nmap-post.txt`, `ports_after.txt`. |
| **Lynis hardening index** | **59** (1 warning `PKGS-7392`, 50 suggestions) | **63** (+4 improvement; 51 suggestions; 82 OS packages upgraded; remaining 1 `PKGS-7392` warning from Ubuntu ESM/phased holds) | Applied SSH hardening (`MaxAuthTries 3`, `LoginGraceTime 30`, `X11Forwarding no`, `AllowGroups sudo`, `PermitRootLogin no`, `PasswordAuthentication no`), `fail2ban` `sshd` jail (`30m` ban), UFW default-deny + logging, `nginx` `:80` removal, named RBAC accounts, and `apt-get upgrade` (82 packages upgraded). Evidence: `.local/evidence/lab4-pre-hardening/lynis-pre.txt` vs `.local/evidence/lab4-post-hardening/lynis-post.txt`. |
| **Accounts with a login shell** | `root`, `labadmin` (admin only; no named operational/audit separation) | `root` (SSH login disabled), `labadmin` (`sudo`), `secadmin` (`sudo`), `operator` (scoped `systemctl` sudo only), `auditor` (`adm,systemd-journal`, sudo denied) | Eliminated shared/default accounts (`pi`/`ubuntu` absent). Named human roles separate administration (`secadmin`), operations (`operator`), and read-only log audit (`auditor`). SSH restricted via `AllowGroups sudo`; since 30 December 2026 also `operator` and `auditor`, each with its own key. Evidence: `.local/evidence/lab4-post-hardening/controls-post.txt`. |
| **Password SSH login possible?** | Key-based cloud-init (`PasswordAuthentication no`), but `MaxAuthTries 6`, `LoginGraceTime 120`, `X11Forwarding yes`, no `AllowGroups` | **No (refused)** — `ssh -o PubkeyAuthentication=no -o PreferredAuthentications=password labadmin@192.168.56.10` returns `Permission denied (publickey)` | Enforced `/etc/ssh/sshd_config.d/99-greenhouse-hardening.conf` (`PasswordAuthentication no`, `KbdInteractiveAuthentication no`, `PermitRootLogin no`, `MaxAuthTries 3`, `LoginGraceTime 30`, `X11Forwarding no`, `AllowGroups sudo`) plus `fail2ban` (`maxretry=5`, `findtime=10m`, `bantime=30m`). Evidence: `.local/evidence/lab4-post-hardening/ssh-password-refused.txt`. |
| **Services running** | `mysql`, `mobius` (`*:7579` exposed to host), `nginx` default `:80`, `ssh` | `mysql` (`127.0.0.1:3306`), `mobius` (behind nginx), `nginx` (`192.168.56.10:8443` mTLS only), `ssh`, `fail2ban`, `greenhouse-logshipper` (unprivileged `logshipper` user), `unattended-upgrades`, Docker monitoring (`127.0.0.1:1880`, `127.0.0.1:3000`); `avahi-daemon`/`bluetooth`/`cups`/nginx `:80` inactive/removed | Minimised exposed attack surface to strictly required authenticated services; automated security patching via `unattended-upgrades`; NTP synchronized (`Asia/Kuala_Lumpur`). Evidence: `.local/evidence/lab4-post-hardening/ports_after.txt`, `sbom_gateway.txt`, `sbom_python.txt`. |

### 1.2 Zone and Conduit Diagram (Part E)

```mermaid
flowchart LR
    subgraph Z1["Zone 1: Sensor / Device Zone (Host-Only 192.168.56.1)"]
        S1["sensor01: simulator (CN=sensor01-sim), or ESP32-S3 via hotspot and relay :18883 (CN=sensor01)"]
        S2["sensor02b (EC P-256 cert CN=sensor02b)"]
    end

    subgraph Z2["Zone 2: Gateway & Broker Zone (Windows 11 Host 192.168.56.1)"]
        MQ["Mosquitto 2.1.2\n192.168.56.1:8883 mTLS + ACL + CRL\n(1883 plaintext CLOSED)"]
        BR["src/bridge.py\n(CN=bridge / X-M2M-Origin: Cbridge)"]
        WL["Windows logshipper.py\n(CN=logshipper)"]
        CP["Control Panel\n127.0.0.1:8788"]
    end

    subgraph Z3["Zone 3: Platform Edge (Ubuntu VM 192.168.56.10 — UFW Default Deny)"]
        NG["Nginx 1.24.0 mTLS Proxy\n192.168.56.10:8443 TLS 1.2/1.3 + CRL\nCN-to-Origin Binding"]
        SSHD["OpenSSH 9.6p1\n:22 Key-Only + AllowGroups + fail2ban"]
        UL["greenhouse-logshipper.service\n(unprivileged user: logshipper)"]
    end

    subgraph Z4["Zone 4: Internal Platform & Data Zone (VM Loopback 127.0.0.1)"]
        MB["Mobius 3.0.1 IN-CSE\n*:7579 (UFW DENY externally)"]
        DB["MySQL 8.0\n127.0.0.1:3306"]
        NR["Node-RED 5 (adminAuth)\n127.0.0.1:1880"]
        IF["InfluxDB 2.7 (30d retention)\nDocker internal"]
        GF["Grafana 11.4.0 (RBAC)\n127.0.0.1:3000 (SSH tunnel)"]
    end

    S1 -- "MQTT mTLS :8883\n(write own topic)" --> MQ
    S2 -- "MQTT mTLS :8883\n(write own topic)" --> MQ
    MQ -- "MQTT mTLS :8883\n(read greenhouse/+/telemetry)" --> BR
    WL -- "MQTT mTLS :8883\n(write secmon/windows/events)" --> MQ
    UL -- "MQTT mTLS :8883\n(write secmon/greenhouse/events)" --> MQ
    BR -- "HTTPS mTLS :8443\nCN=bridge -> Cbridge" --> NG
    CP -- "HTTPS mTLS :8443\nCN=dashboard -> Cdashboard" --> NG
    NG -- "HTTP 127.0.0.1:7579" --> MB
    MB -- "TCP 127.0.0.1:3306" --> DB
    MB -- "HTTP 127.0.0.1:1880/onem2m/notify" --> NR
    MQ -- "MQTT mTLS :8883\n(CN=dashboard)" --> NR
    NR --> IF --> GF
    SSHD -. "SSH Tunnel :3000/:1880\n(Admin 192.168.56.1 only)" .-> GF
```

### 1.3 Role-Based Access Control (RBAC) Matrix (Part F)

| Role | Identity Type | Gateway / Platform Linux (VM `192.168.56.10`) | MQTT Broker (`deploy/broker/acl`) | Mobius oneM2M CSE (`provision_resources.py`) | Monitoring / Dashboard (`Lab 7`) |
| --- | --- | --- | --- | --- | --- |
| **Sensor Device** (`sensor01`, `sensor02b`) | Unique EC P-256 X.509 cert (`CN=sensor01`, `CN=sensor01-sim`, `CN=sensor02b`) | No OS account / no login | `topic write greenhouse/<device>/telemetry` only (`sensor01-sim`: that of `sensor01`) | No direct CSE access (blocked by nginx CN allow-list) | None |
| **Bridge Service** (`bridge`) | EC P-256 X.509 cert (`CN=bridge`) | Runs on Windows Host (`192.168.56.1`) under Control Panel, with the normal rights of the signed-in user (25 December 2026); optional hardened VM unit authored in `deploy/platform/install-bridge.sh` (`User=greenhouse-bridge`, `NoNewPrivileges=true`, `ProtectSystem=strict`, `ProtectHome=true`) | `topic read greenhouse/+/telemetry` | `Cbridge`: `acop=1` (CREATE only) on `/Mobius/sensor*/telemetry` via `/Mobius/telemetry-acp` | None |
| **Log Shipper** (`logshipper`) | EC P-256 X.509 cert (`CN=logshipper`) | Dedicated unprivileged Linux user `logshipper` (`/usr/sbin/nologin`) via `greenhouse-logshipper.service` | `topic write secmon/+/events` | No CSE access | Feeds Node-RED -> InfluxDB |
| **Dashboard Service** (`dashboard`) | EC P-256 X.509 cert (`CN=dashboard`) | No OS login | `topic read greenhouse/+/telemetry`, `topic read secmon/#` | `Cdashboard`: `acop=34` (RETRIEVE + DISCOVER) on telemetry containers & `/Mobius/grpLatest` | Reads telemetry & security streams |
| **Operator** (`operator`) | Named Linux & Grafana user (`operator`) | Scoped sudo only (`/usr/bin/systemctl status mobius, status nginx, restart mobius`); SSH login with its own key, tunnel to Grafana only | None | Indirect read-only via Dashboard | Grafana **Viewer** (`200` read, `403` edit) |
| **Platform / Security Admin** (`secadmin`, `labadmin`) | Named Linux users; each has its own SSH key; EC P-256 `CN=admin` cert | `sudo` group (allowed by `AllowGroups` in sshd); manages UFW, nginx, PKI/CRL, Mobius | Manages `secure.conf`, `acl`, CRL | `Cadmin` (+ sealed `superUser`): `acop=63` (all) in `pv` and `pvs` of `admin-acp` & `telemetry-acp` | Grafana **Admin**; Node-RED `adminAuth` editor |
| **Auditor** (`auditor`) | Named Linux & Grafana user (`auditor`) | Groups `adm,systemd-journal` (read logs only); `sudo -l` **explicitly refused**; SSH login with its own key, tunnel to Grafana only | None | Reviews ACPs via admin/audit exports | Grafana **Viewer** (security panels) |

### 1.4 Minimised / Disabled Services & SBOM (Part D)

| Service / Listener | State | Reason |
| --- | --- | --- |
| `avahi-daemon`, `bluetooth`, `cups` | Inactive / not installed | Unneeded discovery/peripheral daemons on a headless Ubuntu server VM; eliminating them prevents mDNS/printing/Bluetooth attack surface. |
| `nginx` default site (`/etc/nginx/sites-enabled/default`, `*:80`) | **Removed** | Plaintext HTTP listener is unused; removing it leaves `192.168.56.10:8443` (mTLS) as the sole nginx listener. |
| Mosquitto plaintext listener (`:1883`) & TLS-PSK (`:8884`) | **Closed** | Replaced by mTLS `:8883` (`deploy/broker/secure.conf`); verified refused in `.local/evidence/lab3-broker/verify-mqtt.json`. |
| Mobius direct HTTP (`7579/tcp`) | **Blocked externally (UFW DENY)** | Reached solely via local nginx mTLS proxy `127.0.0.1:7579`; external connection times out (`TimeoutError`). |
| MySQL (`3306`), Node-RED (`1880`), Grafana (`3000`) | **Loopback-only (`127.0.0.1`)** | Prevents direct network access from devices or LAN; Grafana/Node-RED accessed only over authenticated SSH port forwarding. |
| `unattended-upgrades` & `systemd-timesyncd` | **Enabled & active** | Ensures timely security patching and accurate UTC/+08 timestamps for X.509 certificate validity and cross-layer SIEM correlation. |

- **SBOM files captured:** `.local/evidence/lab4-post-hardening/sbom_gateway.txt` (`dpkg-query -W`) and `.local/evidence/lab4-post-hardening/sbom_python.txt` (`pip freeze` for both VM `/opt/greenhouse-logshipper/venv` and host `.local` gateway venv).

### 1.5 Lab 4 Reflection Questions (Section 10)

1. **Which single hardening step reduced the attack surface most? Use your measurements as evidence.**  
   Enforcing **default-deny UFW host-firewall segmentation combined with disabling unused plaintext listeners** reduced external attack surface the most: external full-port `nmap -sV -Pn -p-` dropped from exposed plaintext `80/tcp` (and `7579/tcp`, allowed by the baseline rule) (plus open baseline `1883/tcp` on the broker) down to **only 2 filtered-source TCP ports (`22/tcp` SSH and `8443/tcp` nginx mTLS, both restricted strictly to `192.168.56.1`) with 65,533 TCP ports filtered**, while `verify-platform.py` confirmed direct external access to Mobius `:7579` fails with `TimeoutError`.
2. **Why should the bridge not run as root, even though it only forwards data?**  
   Because `src/bridge.py` parses untrusted network input (JSON MQTT payloads) and holds client TLS credentials (`bridge.key`) for both Mosquitto and Mobius. If a vulnerability in Python, `paho-mqtt`, `requests`, or payload parsing leads to code execution, running as `root` would allow full host compromise (modifying firewall rules, SSH keys, Mobius `conf.json`, or `mobius-secret.json`). Running unprivileged (as `greenhouse-bridge` in `deploy/platform/install-bridge.sh` with `NoNewPrivileges=true`, `ProtectSystem=strict`, `ProtectHome=true`, or as a non-elevated host user) confines blast radius to the bridge's least-privilege identity. Partly met on the Windows host since 25 December 2026: the bridge runs with the normal rights of the signed-in user (`G11`), not as a dedicated service user.
3. **Host-firewall micro-segmentation versus VLANs: recommend one for a campus deployment of 300 sensors and justify it.**  
   Recommend **802.1Q VLANs (enforced on managed switches/APs with L3 firewall ACLs between VLANs) as the primary architecture, complemented by host firewalls on gateways/servers**. At 300 sensors across a campus, host firewalls alone cannot stop Layer-2 attacks (ARP spoofing, DHCP starvation, broadcast storms) within a flat subnet and do not protect constrained MCU nodes (ESP32) that lack stateful host firewalls. VLANs isolate sensor, gateway, platform, and management broadcast domains at the network edge while host firewalls provide defense-in-depth on Linux servers.
4. **Which items in your gateway SBOM would you monitor for CVEs, and how?**  
   Priority internet/network-facing and cryptographic packages from `sbom_gateway.txt` and `sbom_python.txt`: **`openssl` / `libssl3t64`**, **`openssh-server`**, **`nginx`**, **`nodejs`** (running Mobius 3.0.1), **`mysql-server`**, **`docker.io` / `containerd`**, **`linux-image-*`**, and Python **`cryptography`**, **`paho-mqtt`**, **`requests`**, **`urllib3`**. Monitor them via Ubuntu Security Notices (USN) / `unattended-upgrades`, automated SBOM vulnerability scanning (`trivy` / `grype` / `pip-audit` against NVD & OSV) in CI or weekly cron, and GitHub Dependabot alerts on `requirements.txt`.

---

## Part 2 — Lab 5: oneM2M Security on Mobius 3.0.1

### 2.1 Hardened Mobius Configuration (`conf.json`)

Configured via `deploy/platform/initialize-mobius.cjs` using Mobius 3.0.1's `ConfStore` API (secrets read from `0640 root:mobius` `/etc/greenhouse/mobius-secret.json`, never passed on CLI):
- `acpiAttachPolicy: "creator"` — prevents unauthorized originators from attaching rogue ACPs to unlinked resources.
- `defaultAccessPolicy: "disable"` — combined with explicit ACP attachment on **every** live AE, container, and group (unprotected orphan `/Mobius/greenhouse` deleted and verified `404/4004`).
- `acpObserveMode: "off"` — enforcing mode (not dry-run).
- `acpDiscoveryFilter: "on"` — hides resources from `?fu=1` discovery unless the originator holds `DISCOVER (32)`.
- `acpDenyLog: "all"` — logs every access denial for audit correlation.

### 2.2 ACP Design Matrix (`acop` Bit Calculations & RTM Traceability)

oneM2M `acop` bitmask: **CREATE = 1**, **RETRIEVE = 2**, **UPDATE = 4**, **DELETE = 8**, **NOTIFY = 16**, **DISCOVER = 32** (**All = 63**).

| Resource(s) | `Cbridge` | `Cdashboard` | `Csensor01` / `Csensor02` / `Csensor02b` | `Cadmin` (+ sealed `superUser`) | Attached ACP (`acpi`) | `pvs` (Self-Privileges) | Requirement / RTM ID |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `/Mobius/sensor01`, `/Mobius/sensor02`, `/Mobius/sensor02b`, `/Mobius/bridge`, `/Mobius/dashboard` (`<AE>`) | `0` (Deny) | `0` (Deny) | `0` (Deny) | `63` (`1+2+4+8+16+32`) | `/Mobius/admin-acp` | `Cadmin` + `superUser`: `63` | `SR-04`, `SR-05` (`M6`, `M7`) |
| `/Mobius/sensor01/telemetry`, `/Mobius/sensor02/telemetry`, `/Mobius/sensor02b/telemetry` (`<CNT>`, `lbl: ["telemetry","greenhouse"]`) | `1` (`C`) | `34` (`R 2 + Disc 32`) | `0` (Deny) | `63` (All) | `/Mobius/telemetry-acp` | `Cadmin` + `superUser`: `63` | `SR-03`, `SR-05` (`M3`, `M7`) |
| `/Mobius/grpLatest` (`<GRP>`, `mt: 0`, `mid: [sensor01/telemetry/la, sensor02b/telemetry/la]`) | `1` (`C`) | `34` (`R 2 + Disc 32`) | `0` (Deny) | `63` (All) | `/Mobius/telemetry-acp` | `Cadmin` + `superUser`: `63` | `SR-05` (`M7`), Lab 5A Part G |
| `/Mobius/sensor01/config` (`<CNT>`, one reading interval and unit) | `0` (Deny) | `0` (Deny) | `Csensor01`: `2` (`R`), other sensors: `0` | `63` (All) | `/Mobius/acp-sensor01` | `Cadmin` + `superUser`: `63` | `SR-05` (`M7`) |
| `/Mobius/sensor02b/config` (`<CNT>`) | `0` (Deny) | `0` (Deny) | `Csensor02b`: `2` (`R`), other sensors: `0` | `63` (All) | `/Mobius/acp-sensor02b` | `Cadmin` + `superUser`: `63` | `SR-05` (`M7`) |

*Scope note:* The `config` containers exist since 30 December 2026. The sensors do not fetch them in normal operation: they send over Mosquitto `:8883` only, and nginx `:8443` does not accept their certificates (`bridge`, `dashboard` and `admin` only). The revoked `sensor02` has no `config` container.

### 2.3 Least-Privilege & mTLS Verification Results (`P1–P3`, `N1–N2`, `N5`, `S1–S5`, `5A`)

Executed live via `scripts/verify-platform.py` against `https://192.168.56.10:8443/Mobius` (**14/14 PASS** on 30 December 2026, saved in `.local/evidence/lab5-config-2026-12-30/verify-platform.json`; the 12 tests of December 18 in `lab5-platform/`):

| Test ID | Client Cert CN | `X-M2M-Origin` | Operation & Target | Expected | Observed (`HTTP / X-M2M-RSC`) | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| **P1** | `bridge` | `Cbridge` | `POST` `<cin>` in `/sensor01/telemetry` | `2001` | `201 / 2001` | **PASS** |
| **P2 / S1** | `dashboard` | `Cdashboard` | `GET /sensor01/telemetry` (& `/la`) | `2000` | `200 / 2000` | **PASS** |
| **P3** | `dashboard` | `Cdashboard` | `GET /sensor01/telemetry?fu=1&ty=4&lim=5` | `2000` | `200 / 2000` | **PASS** |
| **5A-Disc** | `dashboard` | `Cdashboard` | `GET /Mobius?fu=1&ty=3&lbl=telemetry` | `2000` | `200 / 2000` (returns 3 telemetry CNTs) | **PASS** |
| **5A-FanOut** | `dashboard` | `Cdashboard` | `GET /Mobius/grpLatest/fopt` | `2000` | `200 / 2000` (`m2m:agr` with `sensor01` + `sensor02b`) | **PASS** |
| **N1 / S5** | `dashboard` | `Cdashboard` | `POST` `<cin>` in `/sensor01/telemetry` | `4103` | `403 / 4103` | **PASS** |
| **N2** | `bridge` | `Cbridge` | `DELETE /sensor01/telemetry` | `4103` | `403 / 4103` | **PASS** |
| **N5** | `dashboard` | `Cdashboard` | `PUT /telemetry-acp` (self-escalate `acop:63`) | `4103` | `403 / 4103` | **PASS** |
| **Config-Admin** | `admin` | `Cadmin` | `GET /sensor01/config/la` | `2000` | `200 / 2000` | **PASS** |
| **Config-Deny** | `dashboard` | `Cdashboard` | `GET /sensor01/config/la` | `4103` | `403 / 4103` | **PASS** |
| **Orphan** | `dashboard` | `Cdashboard` | `GET /greenhouse` (removed baseline AE) | `4004` | `404 / 4004` | **PASS** |
| **S2** | *(none)* | `Cdashboard` | `GET /sensor01/telemetry` without client cert | `400` / TLS fail | `400` (nginx) | **PASS** |
| **S3** | `dashboard` | `Cbridge` | Spoofed originator mismatch | `403` (nginx) | `403` (nginx, blocked pre-Mobius) | **PASS** |
| **S4** | *(none)* | — | Direct TCP connect `192.168.56.10:7579` | Refused / Timeout | `TimeoutError` (UFW `DENY`) | **PASS** |
| **CRL** | `sensor02` (revoked) | `Csensor02` | `GET /sensor01/telemetry` after CRL reload | `400` (revoked) | `400` (nginx `ssl_crl`, `nextUpdate=2027-03-22`) | **PASS** |

- **Security Subscriptions (Part F):** Live `<sub: acp-change-sub>` attached to both `/Mobius/telemetry-acp` and `/Mobius/admin-acp` (`enc.net: [1,2,3,4]`, `nu: ["http://127.0.0.1:1880/onem2m/notify"]`), captured in `.local/evidence/lab5-platform/acp-subscription.json` (with `superUser` redacted) and live-verified in Lab 7 Wave 3 A5 (`acp-changed` alert TTD **0.243 s**). The Welford rate alert (`A3`) uses the live MQTT stream (`58.001 s`, `n=11`). Since 30 December 2026, `provision_resources.py` also creates these subscriptions and a `net: [3]` subscription `telemetry-rate-sub` on the `sensor01` and `sensor02b` telemetry containers (Part F.4). `acp-sensor01` and `acp-sensor02b` have an `acp-change-sub` as well; an alert from these two was not triggered as a test.
- **Rate Limits (25 December 2026):** nginx allows 10 requests per second (burst 40) and 10 connections for each client certificate, then answers `429`.
- **Structured Audit Logging:** `/var/log/nginx/onem2m.json` records JSON lines (`ts`, `src`, `cn`, `origin`, `method`, `uri`, `status`, `rsc`, `ssl_client_verify`) for every request; sample captured in `.local/evidence/lab5-platform/onem2m-nginx.json`.

### 2.4 Lab 5 Reflection Questions (Section 11)

1. **Why were the ACPs alone (Part D) not enough to fix F4? Which oneM2M security function does Part E provide?**  
   ACPs enforce **Authorization** based purely on the plaintext HTTP `X-M2M-Origin` header; without TLS client authentication, any network caller could forge `X-M2M-Origin: Cbridge` or `Cadmin` and inherit that identity's ACP rights (and sniff traffic in cleartext). Part E adds **Security Association Establishment / Mutual Authentication & Transport Confidentiality (TLS 1.2/1.3 mTLS)** and **Identity Binding** (`$ssl_client_s_dn` CN strictly mapped to `X-M2M-Origin` in nginx), ensuring an originator cannot be spoofed.
2. **A new "maintenance" app must read all configurations but never telemetry. Write its ACP rules and `acop` values.**  
   Create a dedicated certificate (`CN=maintenance`) mapped to `maintenance|Cmaintenance` in nginx, and attach an ACP (e.g., `acp-config`) to every `/Mobius/<device>/config` container granting `Cmaintenance` **`acop = 34`** (`RETRIEVE 2 + DISCOVER 32`), while leaving `Cmaintenance` **absent (`acop = 0`)** from `/Mobius/telemetry-acp` and `/Mobius/admin-acp`:
   ```json
   {
     "m2m:acp": {
       "rn": "acp-config",
       "pv": {
         "acr": [
           { "acor": ["Cmaintenance"], "acop": 34 },
           { "acor": ["Cadmin"], "acop": 63 }
         ]
       },
       "pvs": {
         "acr": [
           { "acor": ["Cadmin"], "acop": 63 }
         ]
       }
     }
   }
   ```
3. **What are the trade-offs of terminating TLS at nginx rather than inside Mobius?**  
   **Advantages:** Mature OpenSSL TLS 1.2/1.3 cipher/CRL handling (`ssl_crl`), clean declarative CN-to-`X-M2M-Origin` binding before requests ever reach Node.js, version-independent protection across Mobius upgrades, and uniform structured JSON audit logging (`/var/log/nginx/onem2m.json`) even for rejected handshakes and spoofed headers.  
   **Trade-offs:** Plaintext HTTP traverses the loopback hop (`127.0.0.1:7579`), so host isolation (UFW `DENY 7579/tcp`, since Mobius listens on `*:7579`; trusted OS) is mandatory; nginx also introduces an extra process/config to patch and monitor, and Mobius itself sees `127.0.0.1` unless `X-Forwarded-For` is forwarded.
4. **Recommend how your platform should respond to 50 consecutive `4103` responses for one originator.**  
   Trigger a high-severity **Access-Control Abuse / Privilege-Probing alert** in Node-RED/Grafana (our existing `brute-force` rule fires at threshold `<60 s`, e.g., A4 at `2.035 s` + `cse_denied` `0.999 s`), automatically correlate the client certificate CN and source IP from `/var/log/nginx/onem2m.json`, temporarily **block** the offending CN at nginx (and revoke its certificate via `scripts/manage_crl.py` + `nginx -s reload` if compromise is confirmed; the rate limit for each certificate is always active), notify `secadmin` per `docs/INCIDENT_PLAYBOOK.md`, and preserve logs for `auditor` investigation without disrupting unaffected identities.

---

## Part 3 — Lab 5A: oneM2M Application Development Applied to the Smart Greenhouse (Part G)

### 3.1 Monitor-Only Scope & Implemented Lab 5A Capabilities

Per `docs/GREENHOUSE_DESIGN.md`, the Smart Greenhouse project is an **advisory temperature and humidity monitoring system** and intentionally **does not operate physical actuators** (irrigation valves, fans, heaters) to avoid safety hazards. Accordingly, the standalone classroom smart-bulb exercise (`bulb.py` and `IIB20804_Lab5A_oneM2M_DevGuide.postman_collection.json` in `mainfiles/vle_iot/Lab 5A files-20261215/`) was run on a separate throwaway VM on 30 December 2026 (section 3.1a) and never on the greenhouse CSE.

At the same time, the core **oneM2M Application Developer Guide (TR-0025 / Lab 5A)** resource-management patterns are **live-implemented and verified** on the hardened greenhouse Mobius 3.0.1 IN-CSE (`deploy/platform/provision_resources.py`, `tests/test_provisioning.py`, `scripts/verify-platform.py`):

1. **Label-Based Resource Discovery (`lbl` + `fu=1&ty=3&lbl=...`):**  
   Every sensor telemetry container carries `lbl: ["telemetry", "greenhouse"]`. `GET /Mobius?fu=1&ty=3&lbl=telemetry` returns three containers (`/Mobius/sensor01/telemetry`, `/Mobius/sensor02b/telemetry` and the retired `/Mobius/sensor02/telemetry`; `HTTP 200 / RSC 2000`). This is shown by script only: the web app reads MQTT.
2. **Group & Fan-Out Retrieval (`/Mobius/grpLatest/fopt`):**  
   Following Mobius 3.0.1's `mt: 0` pattern (Lab 5A Part D caution: Mobius 3.0.1 does not accept `/fopt/la`), `provision_resources.py` provisions `/Mobius/grpLatest` (`ty=9`, `mt: 0`, `mnm: 10`, `mid: ["Mobius/sensor01/telemetry/la", "Mobius/sensor02b/telemetry/la"]`) protected by `/Mobius/telemetry-acp`. A single `GET /Mobius/grpLatest/fopt` by `Cdashboard` returns an aggregated `m2m:agr` payload containing the latest readings of both active sensors (`HTTP 200 / RSC 2000`, `0.187 s`).
3. **ACP Protection on Groups and Containers:**  
   `/Mobius/grpLatest` and all telemetry containers enforce `/Mobius/telemetry-acp` (`Cdashboard` `acop=34`, `Cbridge` `acop=1`, `Cadmin` `acop=63`; unauthorized writes/deletes/ACP tampering return `403 / 4103`).

### 3.1a Bulb exercise (Parts A to F, 30 December 2026)

Run on a throwaway VM with an open Mobius 3.0.1 on MySQL. Difference from the sheet: both `bulb.py` programs ran on the VM, not on a laptop. Evidence: `.local/evidence/lab5a-2026-12-30/`.

| Checkpoint | Result | File |
| --- | --- | --- |
| B | Both bulbs registered, five `2001` each | `B_two_bulbs.png` |
| C | 2.1 returns both status containers, 2.2 both control containers, 3.1 `off` | `C_discovery.png` |
| D | One request returns both containers (5.1) and both latest states (5.2) | `D_fanout.png` |
| E | Single and group commands switch the bulbs, `2001` for each member | `E1_switch_commands.png`, `E2_bulbs_on_off.png` |
| Newman | 28 requests, 32 of 32 assertions, two complete runs | `Newman_result.png`, `newman1.json`, `newman2.json` |

**Part F, own results:**

| Request | Before the ACP | After the ACP |
| --- | --- | --- |
| 7.1 / 8.1 `Cintruder` creates a command in `bulb2/control` | `201 / 2001`, the light switched | `403 / 4103` |
| 7.2 / 8.2 `Cintruder` discovers containers | Both containers of both bulbs, and two sensor containers left from Lab 1 | `bulb2` hidden, the other four visible |
| 8.3 `CuserApp` group command | `2001` for each member | `2001` for each member |

### 3.1b Part F Questions

1. **Why must the bulb, not the user application, create and attach this ACP?** The containers belong to the bulb, and the originator in `pvs` controls the policy. If that were the user application, it could give itself more rights or lock the bulb out of its own containers. Tested: with `acpiAttachPolicy open`, the default of Mobius, `CuserApp` could create an ACP inside `bulb1` and attach one to `bulb1/status` (`2001`, `2004`). The project uses `creator`, so only the owner of a container can attach an ACP.
2. **Which `acop` lets a dashboard read the status but never send a command?** 2 (RETRIEVE), or 34 (RETRIEVE 2 + DISCOVER 32) when it also has to find the bulb. Without CREATE (1) it cannot write a command. Tested with 34: read `2000`, command `4103`.
3. **The request that protects bulb1**, both steps as `X-M2M-Origin: Cbulb1`:
   - `POST /Mobius/bulb1` with `Content-Type: application/json;ty=1` and `{"m2m:acp":{"rn":"acp-bulb1","pv":{"acr":[{"acor":["Cbulb1"],"acop":63},{"acor":["CuserApp"],"acop":35}]},"pvs":{"acr":[{"acor":["Cbulb1"],"acop":63}]}}}`
   - `PUT /Mobius/bulb1/control` and `PUT /Mobius/bulb1/status` with `{"m2m:cnt":{"acpi":["Mobius/bulb1/acp-bulb1"]}}`
   - Tested: `Cintruder` got `2001` before and `4103` after, `CuserApp` still `2001` (`F_question3_bulb1_acp.png`). The tested ACP also had a rule for the dashboard of question 2.
4. **What stops an attacker who sends `X-M2M-Origin: CuserApp`?** Mutual TLS: nginx binds the certificate name to the originator and refuses a mismatch with 403. On the open test server nothing stopped it: the same client got `4103` as `Cintruder` and `2001` as `CuserApp`.

### 3.2 Blueprint for Future Greenhouse Actuator Extension (Lab 5A Part G)

If a future phase adds greenhouse actuators (e.g., `fan01`, `mistValve01`), each actuator will follow the exact Lab 5A + Lab 5 security architecture:

```text
Mobius <CSEBase>
├── fan01 <AE> (originator Cfan01, acpi: [/Mobius/admin-acp])
│   ├── status  <CNT> lbl:["status","actuator","greenhouse"]  acpi:[/Mobius/actuator-status-acp]
│   └── control <CNT> lbl:["control","actuator","greenhouse"] acpi:[/Mobius/actuator-ctrl-acp]
│       └── sub-ctrl <SUB> nu:["http://127.0.0.1:<bridge-port>/notify"], enc:{net:[3]}, nct:1
└── grpActuatorControl <GRP> mt:3, mid:["Mobius/fan01/control", ...], acpi:[/Mobius/actuator-ctrl-acp]
```

- **Actuator ACP (`actuator-ctrl-acp`):** Grants `CoperatorApp` `acop = 35` (`CREATE 1 + RETRIEVE 2 + DISCOVER 32`), `Cfan01` `acop = 3` (`CREATE` for its own subscription, `RETRIEVE`), `Cadmin` `acop = 63` (and `pvs = 63`), and **`0` (4103 Access Denied)** to `Cbridge`, `Cdashboard`, sensors, and any unknown originator — bound to client certificates at nginx `:8443`.
- **Status ACP (`actuator-status-acp`):** `Cfan01` `acop = 3` (writes its status), `CoperatorApp` and `Cdashboard` `acop = 34`, `Cadmin` 63. nginx needs a certificate mapping for `operatorapp` and `fan01`.
- **RTM Requirement (Future Actuator Scope):** *"Only `CoperatorApp` (authenticated via mTLS client certificate `CN=operatorapp`) SHALL create command `<contentInstance>` resources in any greenhouse actuator `control` container or `grpActuatorControl/fopt`; any other originator SHALL receive `HTTP 403 / X-M2M-RSC 4103`."*

---

## Part 4 — Checks of 30 December 2026

Evidence: `.local/evidence/esp32-2026-12-30/` (`lab4-vm-state.txt` for the VM).

**Lab 4 (VM).** An all-port scan shows only 22 and 8443. UFW denies by default, `fail2ban` runs, password login is refused (`publickey`), `MaxAuthTries 3`, root login is off, `auditor` may not use sudo, time is synchronised and 5 package updates are waiting. Lynis was not run again.

**Lab 4 gaps.**
- `secadmin`, `operator` and `auditor` had no SSH key until 30 December 2026, 12:45. Each now logs in with its own Ed25519 key; password login stays off. Tariq set a sudo password for `secadmin` on the same day; a command with it was not tested. The lab programs use `labadmin`.
- `platform.key` was `640 root:www-data`; since 30 December 2026 it is `600 root:root`, as the sheet asks (`logshipper.key` is `600` as well).
- The bridge does not run as a dedicated service user. Exception accepted by Tariq on 30 December 2026: it runs on Windows with the normal rights of the signed-in user, not as administrator, and no extra Windows account is wanted. No Mobius identity exists for operator or auditor.
- The Windows laptop, which is the gateway, was measured from the VM on 30 December 2026. Before: 135, 445 and 8787 answered. After the block rules `GreenhouseLab-Block-HostOnly` and `GreenhouseLab-Block-Hotspot`: no answer on 135, 139, 445, 5040, 5357, 8787, 28252, 49664 and 49668. The rules cover only the two lab networks; the Private profile (home and campus network) stays off by decision of the owner. A scan from a second hotspot device is not done.

**Lab 4 roles (30 December 2026, 12:45).** Tested over SSH with the key of each account:

| Account | Allowed | Refused |
| --- | --- | --- |
| `secadmin` | Login | `sudo` without a password |
| `operator` | Login, `sudo systemctl status mobius` and `status nginx`, tunnel to Grafana `:3000` | `sudo cat /etc/shadow`, `sudo systemctl restart nginx`, tunnel to `:7579`, `:1880`, `:3306`, shell from the pager |
| `auditor` | Login, `/var/log/auth.log`, `journalctl -u ssh`, tunnel to Grafana `:3000` | `sudo -l`, `mobius-secret.json`, `platform.key`, tunnel to `:7579`, `:1880`, `:3306` |

The tunnel limit is a `Match Group operator,auditor` block with `PermitOpen` in the SSH drop-in (`deploy/platform/bootstrap.sh`). `sudo systemctl restart mobius` was not tested. Evidence: `.local/evidence/lab4-roles-2026-12-30/`.

**Lab 5.** `verify-platform.py` 14 of 14. N3: `Csensor02` reading `sensor01/config/la` gets `403 / 4103`, and so do `Csensor02b`, `Cdashboard`, `Cbridge` and `Chacker`; `Csensor01` gets `200 / 2000`. N4: `Chacker` reading `sensor01/telemetry/la` gets `403 / 4103`. nginx does not accept sensor certificates, so N3 and N4 were sent on the VM itself, to Mobius on `127.0.0.1:7579`. Evidence of N3: `.local/evidence/lab5-config-2026-12-30/`. The `telemetry-rate-sub` subscriptions deliver 12 to 13 notifications a minute for each sensor (`platform_rate`).

Mobius refuses a change of `telemetry-acp` by `Cadmin` (`4103`, on 18 and 30 December) although `pvs` names `Cadmin`. Only the sealed superuser can change it.

**Lab 5A.** Label discovery returns three telemetry containers (one is the old `sensor02`). Group read returns the board reading, 4 s old, and `sensor02b`. `grpLatest` does not check how old a reading is; compare `ts`.
