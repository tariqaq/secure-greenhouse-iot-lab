# Smart Greenhouse IoT — Labs 1–7 & Mini-Project Rubric Audit Report

**Audit Date:** 16 December 2026  
**Scope:** Full repository, documentation, configuration, and live testbed audit against UniKL MIIT **IIB20804 IoT Application Security** course briefs (`Lab 1`–`Lab 7`, `Lab 5A`) and the Mini IoT Project Brief/Rubric (`M1`–`M12`, `SR-01`–`SR-13`, Week 13 Demo Readiness).  
**Testbed:** Windows 11 Host (`192.168.56.1`) + VirtualBox Ubuntu 24.04.5 LTS VM (`iot_ubuntu_server`, `192.168.56.10`).

---

## 1. Executive Summary & Live Testbed Health

The software and simulated Smart Greenhouse Temperature & Humidity Monitoring System rebuild across **Labs 1 through 7** is **complete and live-verified**, with **12 of 12 mandatory controls (`M1`–`M12`)** and **12 of 13 group security requirements (`SR-01`–`SR-12`)** backed by reproducible local testbed evidence under `.local/evidence/`. Two honest remaining items are documented in Section 5: physical **ESP32 + dual-DHT22** hardware integration (`SR-13` / brief minimum physical node) and team capture of **Grafana UI screenshots** from the live `http://127.0.0.1:3000` dashboard.

### Live Ubuntu VM Health Verification (16 Dec 2026)

| Check | Observed State | Status |
| --- | --- | --- |
| VM Allocation | `memory=3072` MB, `cpus=4`, `paravirtprovider="hyperv"`, `VMState="running"` | **PASS** |
| Systemd Services | `mysql`, `mobius`, `nginx`, `fail2ban`, `greenhouse-logshipper`, `docker` — all `active` | **PASS** |
| Docker Monitoring Stack | `monitoring-nodered-1` (`Up`, `healthy`), `monitoring-grafana-1` (`Up`), `monitoring-influxdb-1` (`Up`) | **PASS** |
| UFW Segmentation | `22/tcp` & `8443/tcp` ALLOW from `192.168.56.1` only; `7579/tcp` DENY Anywhere | **PASS** |
| Listening Isolation | MySQL `127.0.0.1:3306`, Grafana `127.0.0.1:3000`, Node-RED `127.0.0.1:1880`, nginx `192.168.56.10:8443` | **PASS** |
| Offline Test Suites | Python `10/10 PASS` (`.local/Scripts/python.exe -m unittest`); Node `tests/monitoring.test.cjs` `PASS` | **PASS** |

---

## 2. Lab-by-Lab Rubric Audit

| Lab | Course Focus | Authored Implementation | Verified Live Evidence | Status |
| --- | --- | --- | --- | --- |
| **Lab 1** | Testbed & Insecure Baseline | `src/simulator.py`, `src/baseline_bridge.py`, `deploy/broker/mosquitto-baseline.conf`, `deploy/platform/bootstrap.sh` (`baseline`) | `.local/evidence/lab1-baseline/`: `sensor01`/`sensor02` -> Mosquitto `1883` -> Mobius `7579` (`HTTP 200 / RSC 2000`), plus all 3 baseline attacks (plaintext wildcard capture, anonymous injection `99.9°C`, cross-device/originator spoof `Cattacker` `201/2001`). | **PASS** |
| **Lab 2** | Security Requirements & Traceability | `docs/LAB2_RTM.md`, `docs/GREENHOUSE_DESIGN.md` | Asset inventory (11 assets), trust boundaries, and `M1`–`M12` / `SR-01`–`SR-13` traceability matrix linked to live evidence (`SR-13` honestly marked pending hardware). | **PASS** |
| **Lab 3** | Device & Communication Security | `scripts/generate_pki.py`, `scripts/configure-secure-broker.ps1`, `deploy/broker/mosquitto-secure.conf`, `deploy/broker/acl`, `src/updater.py`, `scripts/verify-mqtt.py` | `.local/evidence/lab3-broker/`: Unique EC P-256 X.509 certs with SKI/AKI; `verify-mqtt.json` **7/7 PASS** (`1883` closed, `8883` mTLS active, missing/wrong-CA certs rejected, cross-device `Denied PUBLISH` logged); TLS-PSK `8884` compared & closed (`psk-comparison.json`); signed updater **5/5 PASS** across restarts (`updater-live.json`). | **PASS** |
| **Lab 4** | Gateway Hardening & Access Control | `deploy/platform/bootstrap.sh` (`secure`), SSH hardening (`99-greenhouse-hardening.conf`), `fail2ban` `sshd.local`, VM RBAC (`secadmin`, `operator`, `auditor`) | `.local/evidence/lab4-pre-hardening/` vs `.local/evidence/lab4-post-hardening/`: `nmap` + `lynis` Hardening Index **59 → 61**; UFW `22`/`8443` host-only, `7579` denied externally, MySQL loopback-only; `operator` scoped sudo & `auditor` denied sudo (`controls-post.txt`); `fail2ban` live-verified banning `192.168.56.1` on A7 (`fail2ban-a7.txt`). | **PASS** |
| **Lab 5 & 5A** | oneM2M Security on Mobius 3.0.1 | `deploy/platform/initialize-mobius.cjs`, `deploy/platform/provision_resources.py`, `deploy/platform/nginx.conf`, `src/bridge.py`, `scripts/verify-platform.py` | `.local/evidence/lab5-platform/`: Per-device/app AEs & explicit `/admin-acp`, `/telemetry-acp` (`provision.json`); `verify-platform.json` **7/7 PASS** (permitted `200/2000` & `201/2001`, default-deny `403/4103`, origin spoof `403`, missing cert `400`, direct `7579` `TimeoutError`); structured `/var/log/nginx/onem2m.json`; secure E2E telemetry (`secure-e2e.json`); Mobius ACP-change subscriptions (`acp-subscription.json`). | **PASS** |
| **Lab 6** | Threat Modelling | `docs/LAB6_THREAT_MODEL.md` | Smart Greenhouse DFD, trust boundaries, STRIDE across 4 elements, 14 rated threats (`G01`–`G14`), `G01` attack tree, and 6 measured baseline-vs-current control comparisons with post-test residual risk. | **PASS** |
| **Lab 7** | Security Monitoring & Incident Response | `deploy/monitoring/compose.yaml`, `flows.json`, `settings.js`, `grafana/dashboards/greenhouse.json`, `src/logshipper.py`, `deploy/platform/greenhouse-logshipper.service`, `scripts/manage_crl.py`, `docs/INCIDENT_PLAYBOOK.md`, `docs/LAB7_ANSWERS.md` | `.local/evidence/lab7-monitoring/`: Multi-layer ingestion (Windows Mosquitto + Ubuntu `greenhouse-logshipper.service` + nginx `onem2m.json` + Mobius ACP subs) into Node-RED 4 -> InfluxDB 2.7 (30d retention `720h0m0s`) -> Grafana 11.4.0 (RBAC verified); A1–A7 measured (`attacks-a1-a7.json`); layered `sensor02` -> `sensor02b` revocation & recovery (`revocation-drill.json`, `platform-revocation-recovery.json`). | **PASS** |

---

## 3. Mandatory Controls (`M1`–`M12`) & Group `SR-01`–`SR-13` Audit

| Control / SR | Requirement | Audit Verdict |
| --- | --- | --- |
| `M1` / `SR-01` | Unique X.509 device & service identities | **VERIFIED** — 9 unique EC P-256 certs (`ca`, `broker`, `platform`, `sensor01`, `sensor02`, `sensor02b`, `bridge`, `dashboard`, `logshipper`, `admin`) with SKI/AKI. |
| `M2` / `SR-02` | MQTT mTLS 8883, plaintext 1883 closed | **VERIFIED** — `1883` refused; `8883` mTLS enforced; TLS-PSK `8884` compared and closed. |
| `M3` / `SR-03` | Per-device topic ACLs & payload validation | **VERIFIED** — Mosquitto `Denied PUBLISH` on cross-topic; `src/bridge.py` schema/origin validation (`5/5` unit tests + live E2E). |
| `M4` / `SR-09` | Signed updates & rollback protection | **VERIFIED** — `src/updater.py` ECDSA SHA-256 live test (`5/5` accept/tamper/replay/rollback across restarts). |
| `M5` / `SR-08` | Gateway hardening & network segmentation | **VERIFIED** — Lynis `59 -> 61`, SSH hardened, `fail2ban` active, UFW host-only `22`/`8443`, `7579` denied, MySQL loopback. |
| `M6` / `SR-04` | Named roles for people & services | **VERIFIED** — VM `secadmin`/`operator`/`auditor`, Grafana `secadmin` (Admin) / `operator` (Viewer `403` on edit) / `auditor` (Viewer), Node-RED `adminAuth` (`401` unauth). |
| `M7` / `SR-05` | oneM2M ACPs & default deny (`4103`) | **VERIFIED** — Explicit `/admin-acp` & `/telemetry-acp`; unauthorized create/delete return `HTTP 403 / X-M2M-RSC 4103`. |
| `M8` / `SR-02, SR-05` | CSE TLS & cert-CN-to-origin binding | **VERIFIED** — nginx `8443` rejects CN/`X-M2M-Origin` mismatch (`403`) and missing client cert (`400`). |
| `M9` / `SR-11` | STRIDE threat model & risk assessment | **VERIFIED** — `docs/LAB6_THREAT_MODEL.md` (14 threats, attack tree, 6 measured comparisons). |
| `M10` / `SR-10` | Multi-layer monitoring & alerting (<60s) | **VERIFIED** — Live alert TTDs: **A6 `1.080 s`**, **A2 `2.279 s`**, **A4 `3.545 s`**; A1 event `1.327 s`; A3 flood rate `50` recorded; A5 blocked `403/4103`; A7 `fail2ban` ban. |
| `M11` / `SR-12` | Incident response playbook & layered revocation | **VERIFIED** — `docs/INCIDENT_PLAYBOOK.md`; `sensor02` revoked & `sensor02b` recovered across broker (`6.35 s`, `sensor01` uninterrupted) and platform (nginx CRL + Mobius `201/2001`). |
| `M12` / `SR-06` | Data minimisation & retention | **VERIFIED** — No personal identifiers in telemetry; InfluxDB `security` bucket retention `720h0m0s` (30 days). |
| `SR-07` | Secrets handling & zero repo leaks | **VERIFIED** — Private keys/passwords restricted to git-ignored `.local/` and VM `/etc/greenhouse/` (`0640`); `ca.key` never copied to VM/containers. |
| `SR-13` | Physical dual-DHT22 disagreement detection | **PENDING (HARDWARE)** — Two Python simulators authorized for current rebuild; physical ESP32-2432S028R + dual-DHT22 integration planned when hardware is connected. |

---

## 4. Week 13 Mini-Project Demo Readiness

| Demo Requirement | Readiness | Live Command / Evidence |
| --- | --- | --- |
| Normal secure E2E telemetry | **READY** | Control Panel `http://127.0.0.1:8788` (`sensor01`, `sensor02b`, `bridge`) -> Mobius -> Grafana `http://127.0.0.1:3000`. |
| >= 3 Blocked Attacks | **READY** | (1) MQTT no-cert/wrong-CA/plaintext `1883` (`verify-mqtt.py`), (2) Cross-device ACL deny (`A2`), (3) Platform origin spoof `403` & ACP `4103` (`verify-platform.py`, `A4`/`A5`), (4) SSH brute-force `fail2ban` (`A7`). |
| >= 2 Detections within 60s | **READY** | Live measured alert TTDs: **A6 `1.080 s`** (`implausible-value`), **A2 `2.279 s`** (`brute-force`), **A4 `3.545 s`** (`brute-force`). |
| Revocation & Recovery Drill | **READY** | Rehearsed `sensor02` CRL revocation + `sensor02b` recovery across Mosquitto (`6.35 s`) and nginx/Mobius while `sensor01` continued uninterrupted. |
| Sanitized Submission Exports | **READY** | `deploy/monitoring/compose.yaml`, `flows.json`, `settings.js`, `grafana/dashboards/greenhouse.json`, `src/logshipper.py`, `deploy/platform/greenhouse-logshipper.service` — all sanitized, zero secrets. |

---

## 5. Honest Gaps & Optional Polish

1. **Physical Hardware (`SR-13` / Brief Minimum Architecture):** The current testbed uses two authorized Python sensor simulators (`sensor01`, `sensor02b`). Integrating the physical ESP32-2432S028R + dual-DHT22 node (and switching the Control Panel to `ESP32 Hardware` mode) remains required to close `SR-13` before final physical demo.
2. **Grafana UI Screenshots:** Grafana is live at `http://127.0.0.1:3000` with all 7 panels and RBAC users configured; final submission screenshots (full dashboard, alert panels, and Users/Roles page) should be captured directly from the browser for the report appendix.
3. **Default nginx Port-80 Listener (Low/Informational):** Ubuntu's default nginx site still binds `0.0.0.0:80` locally, although UFW blocks `80/tcp` externally. Removing `/etc/nginx/sites-enabled/default` is a minor optional cleanup to eliminate the unused local listener.
