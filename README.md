# Secure Smart Greenhouse IoT Monitoring

End-to-end IoT security testbed for advisory greenhouse temperature and humidity monitoring (IIB20804, Labs 1–7 & Lab 5A). Built with Windows Mosquitto + Windows-host Python bridge/simulators, an Ubuntu 24.04.5 VirtualBox platform/monitoring VM (`3072 MB RAM / 4 vCPU`, Hyper-V paravirtualization), Mobius 3.0.1 oneM2M IN-CSE, and a Dockerized Node-RED + InfluxDB 2.7 + Grafana 11.4.0 security monitoring stack.

## Architecture

```mermaid
flowchart LR
  subgraph Sensors["Sensor Layer"]
    S1["sensor01 (Python simulator -> Planned ESP32 + Dual DHT22)"]
    S2["sensor02b (Python simulator; replaces revoked sensor02)"]
  end

  subgraph WinHost["Windows Host (192.168.56.1)"]
    MQ["Mosquitto Broker (mTLS :8883, ACL + 90d CRL)"]
    BR["src/bridge.py (Cbridge, managed by Control Panel)"]
    WLOG["Windows logshipper.py"]
    CP["netbug Control Panel + 3D Twin (:8788, Exports + Embedded UIs)"]
  end

  subgraph UbuntuVM["Ubuntu Server VM (192.168.56.10, UFW + fail2ban + RBAC)"]
    NGX["nginx Reverse Proxy (HTTPS mTLS :8443, CN-Origin + CRL)"]
    MOB["Mobius 3.0.1 IN-CSE (:7579 UFW-blocked, ACPs + grpLatest)"]
    DB[("MySQL 8 (:3306 local)")]
    ULOG["greenhouse-logshipper.service"]
    NR["Node-RED 5 (:1880 local, adminAuth)"]
    INF[("InfluxDB 2.7 (30d retention, private net)")]
    GF["Grafana 11.4.0 (:3000 local, RBAC + iframe embed)"]
  end

  S1 -->|"MQTT mTLS :8883"| MQ
  S2 -->|"MQTT mTLS :8883"| MQ
  WLOG -->|"secmon/windows/events (mTLS :8883)"| MQ
  ULOG -->|"secmon/greenhouse/events (mTLS :8883)"| MQ
  MQ -->|"greenhouse/+/telemetry (mTLS :8883)"| BR
  BR -->|"HTTPS mTLS :8443 (Cbridge)"| NGX
  NGX -->|"HTTP :7579"| MOB
  MOB --> DB
  MQ -->|"secmon/+/events & telemetry"| NR
  NGX -->|"onem2m.json"| NR
  MOB -->|"ACP notify :1880"| NR
  NR --> INF
  INF --> GF
  CP -.->|"Manages simulators/bridge & probes"| WinHost
```

> *Note:* `src/bridge.py` runs on the Windows Host (`192.168.56.1`) under `src/control_panel/server.py` (with an optional hardened Linux systemd template in `deploy/platform/install-bridge.sh` for headless deployments).

## Labs 1–7 Verification Summary

| Lab | Scope | Verified Result |
|---|---|---|
| **Lab 1** | Isolated baseline & attacks | End-to-end plaintext `1883` → `7579` telemetry + baseline attacks captured (wildcard sniff, anonymous injection `99.9 °C`, cross-topic/origin spoof); findings `F1`–`F7` & Q1–Q4 documented in [docs/LAB1_BASELINE.md](docs/LAB1_BASELINE.md). |
| **Lab 2** | Context, assets & RTM | Greenhouse context, harmonized assets `A1`–`A12`, MTSFB Table 14 controls `1–29`, and `SR-01`–`SR-12` traced to live evidence (`SR-13` deferred hardware) in [docs/LAB2_RTM.md](docs/LAB2_RTM.md). |
| **Lab 3** | PKI, mTLS, ACLs & signed updates | Port `1883` closed; `8883` mTLS (`tls_version tlsv1.2`) + per-device ACL + 90-day CRL (`verify-mqtt.py` T1–T7 incl. throwaway-CA & SAN mismatch); TLS-PSK `8884` valid+invalid compared & closed; `updater.py` **5/5 PASS** across restarts (verify-before-parse); Q1–Q4 & X.509/PSK table in [docs/LAB3_ANSWERS.md](docs/LAB3_ANSWERS.md). |
| **Lab 4** | Gateway hardening & RBAC | Named RBAC (`secadmin`, `operator`, `auditor` in `systemd-journal`), SSH key-only (`MaxAuthTries 3`, `LoginGraceTime 30`, `AllowGroups sudo`), `fail2ban` (`30m` ban), UFW `22`/`8443` host-only, unused nginx `:80` removed, packages upgraded, Lynis before/after & SBOM captured ([docs/LAB4_5_ANSWERS.md](docs/LAB4_5_ANSWERS.md)). |
| **Lab 5 & 5A** | Platform TLS, ACPs & Mobius 3.0.1 | nginx `8443` CN-to-`X-M2M-Origin` binding + CRL + `/var/log/nginx/onem2m.json`; explicit Mobius ACPs (`403/4103` default-deny), container `lbl`, `<group>` `grpLatest` fan-out (`/Mobius/grpLatest/fopt`), Part G monitor-only scope (`verify-platform.py` positive/negative PASS; [docs/LAB4_5_ANSWERS.md](docs/LAB4_5_ANSWERS.md)). |
| **Lab 6** | Threat model & validation | OWASP Threat Dragon v2 JSON/PNG DFD (`threatmodel/`), 14 STRIDE risks (`G01`–`G14`), `G01` Mermaid attack tree, 6 measured baseline-vs-current comparisons, and Secure-by-Default review ([docs/LAB6_THREAT_MODEL.md](docs/LAB6_THREAT_MODEL.md)). |
| **Lab 7** | Monitoring, A1–A7 & revocation | Multi-layer ingestion + Grafana RBAC + backup script (`deploy/monitoring/backup.sh`); **all 5 alert rules fired `<60 s`** in Wave 3: **A5 `acp-changed` 0.243 s**, **A2 `brute-force` 0.552 s**, **A6 `implausible-value` `<1 s`**, **A4 `brute-force` 2.035 s** (+ `cse_denied 4103` `0.999 s`), **A3 Welford `rate-anomaly` 58.001 s** (`n=11`), plus **A1 `tls_failure` 0.383 s** & **A7 `fail2ban_ban` 0.277 s**; 10 high-res screenshots captured; layered `sensor02` → `sensor02b` revocation/recovery verified across broker (**6.35 s**, `sensor01` uninterrupted) and platform (nginx CRL `400` + Mobius `201/2001`). |

> **Hardware note (`SR-13`):** Two Python random-data sensor simulators (`sensor01`, `sensor02b`) are used for the current verified rebuild; physical ESP32-2432S028R + dual-DHT22 integration remains deferred pending hardware availability.

## Documentation

| Document | Purpose |
|---|---|
| [docs/PROPOSAL_SMART_GREENHOUSE.md](docs/PROPOSAL_SMART_GREENHOUSE.md) | Submission-ready Smart Greenhouse project proposal (UniKL MIIT / IIB20804, MTSFB TC GXXX:2026) |
| [docs/GREENHOUSE_DESIGN.md](docs/GREENHOUSE_DESIGN.md) | System architecture, IoT Design Methodology Steps 1–10, trust boundaries, schema, and STRIDE overview |
| [docs/LAB1_BASELINE.md](docs/LAB1_BASELINE.md) | Lab 1 insecure baseline architecture, Findings `F1`–`F7`, credential assessment, and reflection Q1–Q4 |
| [docs/LAB2_RTM.md](docs/LAB2_RTM.md) | Context classification, harmonized assets `A1`–`A12`, Table 14 controls `1–29`, and `SR-01`–`SR-13` RTM |
| [docs/LAB3_ANSWERS.md](docs/LAB3_ANSWERS.md) | Lab 3 reflection Q1–Q4, X.509 vs TLS-PSK comparison, Secure Boot V2/Flash Encryption, and `F1`–`F6` update |
| [docs/LAB4_5_ANSWERS.md](docs/LAB4_5_ANSWERS.md) | Lab 4 hardening/RBAC/zones & Q1–Q4; Lab 5 ACP bit matrix & Q1–Q4; Lab 5A `grpLatest`/`lbl` & Part G monitor-only |
| [docs/LAB6_THREAT_MODEL.md](docs/LAB6_THREAT_MODEL.md) | Greenhouse DFD, 14 rated threats, `G01` attack tree, 6 measured comparisons, and Secure-by-Default review |
| [docs/LAB7_REQUIREMENTS.md](docs/LAB7_REQUIREMENTS.md) | Lab 7 submission requirements and completed acceptance checklist |
| [docs/LAB7_ANSWERS.md](docs/LAB7_ANSWERS.md) | Measured Wave 3 A1–A7 attack table (TTDs) and Lab 7 reflection answers |
| [docs/INCIDENT_PLAYBOOK.md](docs/INCIDENT_PLAYBOOK.md) | 6-phase NIST SP 800-61 / MTSFB Control 20 playbook & `sensor02` revocation timeline |
| [docs/MINI_PROJECT_REPORT_APPENDICES.md](docs/MINI_PROJECT_REPORT_APPENDICES.md) | Report §7 Residual Risk / SSP Compliance Summary / Roadmap & Appendix E Contribution + AI-Use Declaration |
| [docs/LAB_AUDIT_REPORT.md](docs/LAB_AUDIT_REPORT.md) | Full Labs 1–7, Lab 5A, `M1`–`M12`, `SR-01`–`SR-13` & Week 13 demo rubric audit |
| [docs/REPRODUCIBLE_SETUP.md](docs/REPRODUCIBLE_SETUP.md) | Fresh Windows 11 + VirtualBox reproducible setup guide (`scripts/setup-all.ps1`) |
| [STATE.md](STATE.md) / [RESUME.md](RESUME.md) / [docs/TASKS.md](docs/TASKS.md) | Operational checkpoint, runbook, and mission task tracker |

## Quick Start (Control Panel & Reproducible Setup)

- **Local Control Panel (`netbug` UI + 3D Greenhouse Twin):** `python src/control_panel/server.py` → open `http://127.0.0.1:8788`:
  - **LAN access:** add `--lan` to let other devices on the network open the panel at `http://<laptop-LAN-IP>:8788`. They can view and export, but only the host computer can start or stop sensors, change mode or clear logs. For Grafana and Node-RED, open the SSH tunnel with `-L 0.0.0.0:3000:127.0.0.1:3000 -L 0.0.0.0:1880:127.0.0.1:1880`; both keep their own logins. Traffic is plain HTTP, so sign in to them only from the host.
  - **Pipeline-Accurate Live Dashboard & 3D Digital Twin:** Twilight Three.js greenhouse (`InstancedMesh` GPU optimization, off-tab pause, 4 s idle slow-orbit) with an Ubuntu VM / Mobius CSE (`:8443`) relay mast, optical sensor & bridge→Mobius uplink conduits, overlap-solved high-contrast clamped callouts, and strict pipeline state synchronization (`Telemetry streaming.`, `Bridge paused.`, `Sensors offline.`, `Partial telemetry.`, `Platform degraded.`, `Broker offline.`) — halting/purging particles and dimming badges immediately when a sensor, bridge, broker, or VM service stops.
  - **Embedded Grafana & Node-RED Tabs:** Center pill nav (`Live | Sensors | Logs | System | Grafana | Node-RED | Docs`) with seamless Carbon Minimal lazy-loaded `<iframe>` workspaces (`http://127.0.0.1:3000/d/greenhouse/greenhouse-security-monitoring` & `http://127.0.0.1:1880/`), Clean View / Menu toggle, Reload/New Tab controls, offline fallback cards, and full native RBAC login (`GF_SECURITY_ALLOW_EMBEDDING=true`, `GF_SECURITY_COOKIE_SAMESITE=lax`, `GF_SECURITY_COOKIE_SECURE=false`, and `GF_DASHBOARDS_DEFAULT_HOME_DASHBOARD_PATH=/var/lib/grafana/dashboards/greenhouse.json` — `X-Frame-Options` removed while unauthenticated `/api/org` remains `401`).
  - **World / Minimal views (`src/control_panel/minimal.js`):** switch the 3D twin between the night greenhouse and a white void where the trees, plants and glasshouse are gone and only the devices, message lanes and packets remain.
  - **CSV/ZIP and PDF/HTML Report Export Modal (`src/control_panel/exporters.py`):** Export rolling telemetry (up to 2,000 readings) and 500-line in-memory logs across 8 datasets (`telemetry`, `mosquitto`, `nginx_onem2m`, `ubuntu_auth`, `docker_monitoring`, `bridge`, `sensors_proc`, `system_snapshot`) as single RFC-4180 CSV or ZIP archive with configurable timestamps & `#` metadata, or generate a single-theme A4/Letter PDF/HTML report with a live summary, temperature/humidity charts, security posture, VM/Docker status, sanitized log excerpts, and Labs 1–7 compliance matrix (`POST /api/export/csv`, `POST /api/export/report`).
  - **Auto-Scrolling Logs & High-Contrast Polish:** 7 live log streams that automatically pin to the latest line on view/tab switch (`Jump to latest ↓` shown only after manual upward scroll), high-contrast dark & light themes, 1 s non-blocking VM/Host telemetry via verified `.local/known_hosts` SSH, `ESP32 Hardware` swap mode, and formatted Markdown doc viewer.
- **Reproduce on Fresh Windows 11 + VirtualBox:** `powershell -ExecutionPolicy Bypass -File scripts/setup-all.ps1 -Phase all -DryRun` (see [docs/REPRODUCIBLE_SETUP.md](docs/REPRODUCIBLE_SETUP.md) for phased execution).

## Repository Layout

- `src/` — Sensor simulator (`simulator.py`), secure/baseline bridges (`bridge.py`, `baseline_bridge.py`), signed updater (`updater.py`), log shipper (`logshipper.py`), and `netbug` Control Panel (`control_panel/` incl. `exporters.py`, `scene3d.js`).
- `deploy/` — Mosquitto configs/ACLs (`broker/`), Ubuntu/Mobius/nginx/systemd (`platform/`), and Docker Compose/Node-RED/Grafana/backup (`monitoring/`).
- `threatmodel/` — OWASP Threat Dragon v2 model JSON and rendered DFD PNG (`Lab 6`).
- `scripts/` — PKI & 90-day CRL tooling (`generate_pki.py`, `manage_crl.py`), broker setup, phased reproducibility (`setup-all.ps1`), and live verification harnesses (`verify-mqtt.py`, `verify-platform.py`).
- `tests/` — Offline unit tests (`unittest` Python suite + Node monitoring test).

## Security & Publication Scope

Original course materials, private keys, `.env` secrets, credentials, and raw live evidence captures remain local under git-ignored directories (`.local/`, `mainfiles/`, `project_context/`) and are excluded from this public repository.

<!-- live-checkpoint -->
Current checkpoint (2026-12-23 01:17 +08:00): Labs 1–7, Lab 5A, Wave 3 A1–A7 TTDs (all 5 alert rules <60 s + 10 screenshots), 22 Dec compliance remediation, live Grafana iframe embedding (`GF_SECURITY_ALLOW_EMBEDDING=true`, RBAC intact), and Control Panel v2 upgrades (CSV/ZIP & PDF/HTML export modal, embedded Grafana/Node-RED tabs, pipeline-accurate Live/3D Twin states, auto-scrolling Logs, high-contrast UI) verified. VM allocation remains fixed at 3072 MB RAM / 4 cores; SR-13 physical ESP32 deferred pending hardware. Update (2026-12-23 02:08 +08:00): docs synced to the live system (Mosquitto 2.1.2, Node-RED 5.0.10 pinned on the VM, Mobius on `*:7579` behind UFW, Lynis 59 → 63, `verify-mqtt` 9/9, `verify-platform` 12/12).
<!-- /live-checkpoint -->
