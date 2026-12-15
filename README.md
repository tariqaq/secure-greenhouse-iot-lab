# Secure Smart Greenhouse IoT Monitoring

End-to-end IoT security testbed for advisory greenhouse temperature and humidity monitoring (IIB20804, Labs 1–7). Built with Windows Mosquitto, an Ubuntu 24.04 VirtualBox gateway/platform VM (`3072 MB RAM / 4 vCPU`), Mobius 3.0.1 oneM2M IN-CSE, and a Dockerized Node-RED + InfluxDB 2.7 + Grafana 11.4.0 security monitoring stack.

## Architecture

```text
sensor01 / sensor02 (Python simulators)
   ── MQTT mTLS :8883 (EC P-256 + ACL + CRL) ──▶ Windows Mosquitto (192.168.56.1)
                                                        │
   ◀── secmon/+/events (mTLS :8883) ── logshipper.py ───┘
                                                        │
                                                        ▼
Ubuntu VM (192.168.56.10, UFW + fail2ban + RBAC)
   ├── src/bridge.py ── HTTPS mTLS :8443 (nginx CN↔Origin) ──▶ Mobius 3.0.1 (:7579 local) ──▶ MySQL (:3306 local)
   └── Monitoring (Docker): Node-RED (:1880) ──▶ InfluxDB 2.7 (30d retention) ──▶ Grafana 11.4.0 (:3000)
```

## Labs 1–7 Verification Summary

| Lab | Scope | Verified Result |
|---|---|---|
| **Lab 1** | Isolated baseline & attacks | End-to-end plaintext `1883` → `7579` telemetry + 3 baseline attacks captured (wildcard sniff, anonymous injection, cross-topic/origin spoof). |
| **Lab 2** | Context, assets & RTM | Greenhouse design, asset inventory, and `SR-01`–`SR-12` traced to live evidence (`docs/LAB2_RTM.md`). |
| **Lab 3** | PKI, mTLS, ACLs & signed updates | Port `1883` closed; `8883` mTLS + per-device ACL + CRL (`verify-mqtt.py` **7/7 PASS**); TLS-PSK `8884` compared & closed; `updater.py` **5/5 PASS** across restarts. |
| **Lab 4** | Gateway hardening & RBAC | Named RBAC (`secadmin`, `operator`, `auditor`), SSH key-only, `fail2ban` active, UFW `22`/`8443` only, Lynis **59 → 61**. |
| **Lab 5** | Platform TLS & ACPs | nginx `8443` CN-to-`X-M2M-Origin` binding + explicit Mobius ACPs (`verify-platform.py` **7/7 PASS**, `403/4103` default-deny, structured `/var/log/nginx/onem2m.json`). |
| **Lab 6** | Threat model & validation | DFD, 14 STRIDE risks (`G01`–`G14`), G01 attack tree, and 6 measured baseline-vs-current comparisons (`docs/LAB6_THREAT_MODEL.md`). |
| **Lab 7** | Monitoring, A1–A7 & revocation | Multi-layer ingestion + Grafana RBAC; live alert TTDs **A6 1.080 s**, **A2 2.279 s**, **A4 3.545 s** (all <60 s), A7 `fail2ban` live ban; layered `sensor02` → `sensor02b` revocation/recovery verified across broker (**6.35 s**, `sensor01` uninterrupted) and platform (nginx CRL + Mobius `201/2001`). |

> **Hardware note (`SR-13`):** Two Python random-data sensor simulators (`sensor01`, `sensor02`/`sensor02b`) are used for the current verified rebuild; physical ESP32 + dual-DHT22 integration remains pending hardware availability.

## Documentation

| Document | Purpose |
|---|---|
| [docs/GREENHOUSE_DESIGN.md](docs/GREENHOUSE_DESIGN.md) | System architecture, trust boundaries, schema, and STRIDE register |
| [docs/LAB2_RTM.md](docs/LAB2_RTM.md) | Requirements Traceability Matrix (`SR-01`–`SR-13`) with verified evidence |
| [docs/LAB6_THREAT_MODEL.md](docs/LAB6_THREAT_MODEL.md) | Greenhouse DFD, 14 rated threats, attack tree, and 6 measured comparisons |
| [docs/LAB7_REQUIREMENTS.md](docs/LAB7_REQUIREMENTS.md) | Lab 7 submission requirements and completed acceptance checklist |
| [docs/LAB7_ANSWERS.md](docs/LAB7_ANSWERS.md) | Measured A1–A7 attack table (TTDs) and Lab 7 reflection answers |
| [docs/INCIDENT_PLAYBOOK.md](docs/INCIDENT_PLAYBOOK.md) | 1-page NIST SP 800-61 / MTSFB Control 20 playbook & `sensor02` revocation timeline |
| [STATE.md](STATE.md) / [RESUME.md](RESUME.md) | Operational checkpoint and testbed runbook |

## Repository Layout

- `src/` — Sensor simulator (`simulator.py`), secure/baseline bridges (`bridge.py`, `baseline_bridge.py`), signed updater (`updater.py`), and log shipper (`logshipper.py`).
- `deploy/` — Mosquitto configs/ACLs (`broker/`), Ubuntu/Mobius/nginx/systemd (`platform/`), and Docker Compose/Node-RED/Grafana (`monitoring/`).
- `scripts/` — PKI & CRL tooling (`generate_pki.py`, `manage_crl.py`), broker setup, and live verification harnesses (`verify-mqtt.py`, `verify-platform.py`).
- `tests/` — Offline unit tests (`10/10` Python + Node monitoring test passing).

## Security & Publication Scope

Original course materials, private keys, `.env` secrets, credentials, and raw live evidence captures remain local under git-ignored directories (`.local/`, `mainfiles/`, `project_context/`) and are excluded from this public repository.
