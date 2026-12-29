# Smart Greenhouse IoT — Labs 1–7 & Mini-Project Rubric Audit Report

**Audit Date:** 23 December 2026, verdicts revised on 30 December 2026 after a new check against the lab sheets with the ESP32 (incorporating 16 Dec rebuild, 18 Dec Wave 3 verification, 22 Dec full rubric compliance remediation, and 23 Dec Control Panel v2 & Grafana iframe embedding verification)  
**Scope:** Full repository, documentation, configuration, and live testbed audit against UniKL MIIT **IIB20804 IoT Application Security** course briefs (`Lab 1`–`Lab 7`, `Lab 5A`) and the Mini IoT Project Brief/Rubric (`M1`–`M12`, `SR-01`–`SR-13`, Week 13 Demo Readiness, Week 14 Report Requirements).  
**Testbed:** Windows 11 Host (`192.168.56.1`) + VirtualBox Ubuntu 24.04.5 LTS VM (`iot_ubuntu_server`, `192.168.56.10`, `3072 MB RAM / 4 vCPUs` at the audit (2048 MB / 3 vCPU since 24 December 2026), `paravirtprovider=default` since 23 Dec 2026).

---

## 1. Executive Summary & Live Testbed Health

The software and simulated Smart Greenhouse Temperature & Humidity Monitoring System rebuild across **Labs 1 through 7** is built and tested live; several sheet items are only partly met (table in Section 2). The Lab 5A classroom exercise was run on 30 December 2026 on a separate throwaway VM. The mandatory controls (`M1`–`M12`) and group requirements (`SR-01`–`SR-13`) are backed by local testbed evidence under `.local/evidence/`, 10 high-resolution monitoring screenshots under `.local/evidence/lab7-screenshots/`, and a secret-scanned evidence package (`.local/Lab7_Complete_Evidence_Package.zip`). The physical **ESP32-S3 + DHT22 + DHT11** node is integrated as `sensor01` since 30 December 2026; its `SR-13` rules are deployed and were tested live, the disagreement rule with crafted readings only. Open items are in Section 5.

### Live Ubuntu VM & Host Health Verification

| Check | Observed State | Status |
| --- | --- | --- |
| VM Allocation | `memory=3072` MB, `cpus=4`, `paravirtprovider="default"`, `VMState="running"` at the audit (2048 MB / 3 vCPU since 24 December 2026) | **PASS** |
| Systemd Services | `mysql`, `mobius` (with cold-boot `warm-mysql-cache.conf`), `nginx`, `fail2ban`, `greenhouse-logshipper`, `docker` — all `active` | **PASS** |
| Docker Monitoring Stack | `monitoring-nodered-1` (`Up`, `healthy`, `:1880` embeddable), `monitoring-grafana-1` (`Up`, `:3000` `GF_SECURITY_ALLOW_EMBEDDING=true` without `X-Frame-Options`, `/api/health` `database: ok`, `/api/org` `401` RBAC intact), `monitoring-influxdb-1` (`Up`) | **PASS** |
| UFW Segmentation | `22/tcp` & `8443/tcp` ALLOW from `192.168.56.1` only; `7579/tcp` DENY Anywhere; unused nginx `:80` default site removed | **PASS** |
| Listening Isolation | MySQL `127.0.0.1:3306`, Grafana `127.0.0.1:3000`, Node-RED `127.0.0.1:1880`, nginx `192.168.56.10:8443`, Mosquitto `192.168.56.1:8883` (`1883` closed) | **PASS** |
| Offline Test Suites | Python `unittest` (`tests/`) **30/30 PASS** (incl. 15 CSV/ZIP & headless Chrome PDF export tests); Node `tests/monitoring.test.cjs` `PASS`; Control Panel `app.js`, `scene3d.js` & `minimal.js` syntax + pipeline/3D harnesses `PASS` (at the audit; 201 Python tests and two Node test files on 25 December 2026) | **PASS** |

---

## 2. Lab-by-Lab Rubric Audit

| Lab | Course Focus | Authored Implementation | Verified Live Evidence | Status |
| --- | --- | --- | --- | --- |
| **Lab 1** | Testbed & Insecure Baseline | `src/simulator.py`, `src/baseline_bridge.py`, `deploy/broker/baseline.conf`, `deploy/platform/bootstrap.sh` (`baseline`), `docs/LAB1_BASELINE.md` | `.local/evidence/lab1-baseline/`: `sensor01`/`sensor02` -> Mosquitto `1883` -> Mobius `7579` (`HTTP 200 / RSC 2000`), baseline simulator log, plus baseline attacks (plaintext wildcard capture, anonymous injection `99.9 °C`, cross-device/originator spoof `Cattacker` `201/2001`), Findings `F1`–`F7` & Q1–Q4. | **COMPLETE, with notes**: plaintext capture, screenshots and full scans were recreated on 30 December 2026 on a throwaway VM (`.local/evidence/lab1-recreated-2026-12-30/`), not taken on 16 December; the repository has no `/evidence/lab1/` folder |
| **Lab 2** | Security Requirements & Traceability | `docs/LAB2_RTM.md`, `docs/GREENHOUSE_DESIGN.md`, `docs/PROPOSAL_SMART_GREENHOUSE.md` | Part A–F context classification, harmonized asset inventory (`A1`–`A12`), Table 14 controls `1–29`, IoT Design Methodology Steps 1–10, and `M1`–`M12` / `SR-01`–`SR-13` `SHALL` traceability matrix (`SR-13` partly verified since 30 December 2026). | **PARTLY**: matrix complete; `SR-04`, `SR-07` and `SR-13` partly met; lecturer checkpoint and submitted PDF not checked |
| **Lab 3** | Device & Communication Security | `scripts/generate_pki.py`, `scripts/manage_crl.py`, `scripts/configure-secure-broker.ps1`, `deploy/broker/secure.conf`, `deploy/broker/acl`, `src/updater.py`, `scripts/verify-mqtt.py`, `docs/LAB3_ANSWERS.md` | `.local/evidence/lab3-broker/`: 10 unique EC P-256 certs (Root CA + 9 leaf identities) with SKI/AKI & inventory locations; 90-day CRL (`sensor02` revoked); `secure.conf` (`tls_version tlsv1.2`, `per_listener_settings true`); `verify-mqtt.json` T1–T7 PASS (incl. throwaway-CA & SAN hostname mismatch); TLS-PSK `8884` valid+invalid compared with handshake bytes & closed (`psk-comparison.json`); `nmap-gateway.txt` & `lab3_tls.pcapng`; signed updater **5/5 PASS** across restarts (verify-before-parse, `updater-live.json`). | **PARTLY**: tests passed, also with the board; `ca.key` is on the gateway laptop; board flash not encrypted; signed board updates work since 30 December 2026, but esptool over USB goes around them |
| **Lab 4** | Gateway Hardening & Access Control | `deploy/platform/bootstrap.sh` (`secure`), SSH drop-in (`99-greenhouse-hardening.conf`), `fail2ban` `sshd.local` (`30m`), VM RBAC (`secadmin`, `operator`, `auditor`), `docs/LAB4_5_ANSWERS.md` | `.local/evidence/lab4-pre-hardening/` vs `.local/evidence/lab4-post-hardening/`: external `nmap`, `ports_after.txt`, `lynis` before/after + package upgrades, `sbom_gateway.txt` & `sbom_python.txt`, refused password SSH proof, unused `:80` default site removed, `auditor` in `systemd-journal`, `fail2ban` live-verified banning `192.168.56.1` on A7 (`fail2ban-a7.txt`). | **PARTLY**: VM hardened; admin accounts other than `labadmin` are locked, no bridge service user (the bridge runs on Windows); on the Windows gateway only the lab networks are blocked, the Private profile is off by decision of the owner |
| **Lab 5 & 5A** | oneM2M Security & App Dev on Mobius 3.0.1 | `deploy/platform/initialize-mobius.cjs`, `deploy/platform/provision_resources.py`, `deploy/platform/nginx.conf`, `src/bridge.py`, `scripts/verify-platform.py`, `docs/LAB4_5_ANSWERS.md` | `.local/evidence/lab5-platform/`: Per-device/app AEs (`/Mobius/sensor01`, `sensor02b`, `bridge`, `dashboard`), explicit `/admin-acp` & `/telemetry-acp`, orphan `/Mobius/greenhouse` removed; Lab 5A container `lbl` (`["telemetry", "greenhouse"]`), `<group>` `grpLatest` fan-out (`/Mobius/grpLatest/fopt` `200/2000`), Part G monitor-only scope documented (no physical actuator); `verify-platform.json` positive/negative PASS (`200/2000`, `201/2001`, discovery `?fu=1&ty=4`, `403/4103` default-deny incl. `Cdashboard` ACP update, origin spoof `403`, missing cert `400`, direct `7579` timeout); `/var/log/nginx/onem2m.json`, secure E2E (`secure-e2e.json`), and Mobius ACP subscriptions (`acp-subscription.json`). | **COMPLETE, with notes**: Lab 5 tests passed (14 of 14), each sensor has a `config` container that only it and the administrator can read, N3 and N4 denied (`.local/evidence/lab5-config-2026-12-30/`); sensor requests were tested on the VM, because nginx does not accept sensor certificates. Lab 5A complete: bulb exercise, Newman 32 of 32, Part F table (`.local/evidence/lab5a-2026-12-30/`) |
| **Lab 6** | Threat Modelling | `threatmodel/greenhouse-threat-model.json`, `threatmodel/greenhouse-dfd.png`, `docs/LAB6_THREAT_MODEL.md` | OWASP Threat Dragon v2 JSON + rendered PNG DFD, trust boundaries, STRIDE across all elements, 14 rated threats (`G01`–`G14`), and 7 proposed ones for the ESP32 path (`G15`–`G21`), harmonized to `A1`–`A12` with MTSFB bands & Clause 8.3 treatments, Mermaid `G01` attack tree, 6 measured baseline-vs-current comparisons, Part F Secure-by-Default review, and Q1–Q4. | **PARTLY**: model and diagram show the ESP32 path since 30 December 2026; the team has to agree `G15`–`G21` and review `G03`, `G04`, `G13`, `G14`; JSON opened in Threat Dragon 2.6.2, labels corrected (`.local/evidence/lab6-threat-dragon-2026-12-30/`); submission PDF missing |
| **Lab 7** | Security Monitoring & Incident Response | `deploy/monitoring/compose.yaml`, `flows.json`, `settings.js`, `backup.sh`, `grafana/dashboards/greenhouse.json`, `src/logshipper.py`, `deploy/platform/greenhouse-logshipper.service`, `scripts/manage_crl.py`, `docs/INCIDENT_PLAYBOOK.md`, `docs/LAB7_ANSWERS.md` | `.local/evidence/lab7-monitoring/` & `.local/evidence/lab7-screenshots/`: Multi-layer ingestion (Windows Mosquitto + Ubuntu `greenhouse-logshipper.service` + nginx `onem2m.json` + Mobius ACP subs) into Node-RED 5 -> InfluxDB 2.7 (`720h0m0s` 30d retention) -> Grafana 11.4.0 (7 panels, RBAC verified); **all 4 alert rules fired `<60 s`** in Wave 3 (`attacks-a1-a7.json`); **10 high-res screenshots** captured; layered `sensor02` -> `sensor02b` revocation/recovery (`revocation-drill.json`, `platform-revocation-recovery.json`); backup script verified; secret-scanned `.local/Lab7_Complete_Evidence_Package.zip`. | **COMPLETE, with notes**: all seven attacks detected on 18 December; A1 to A6 again on 30 December with the board running. A7 (SSH) does not involve the board and was not repeated |

---

## 3. Mandatory Controls (`M1`–`M12`) & Group `SR-01`–`SR-13` Audit

| Control / SR | Requirement | Audit Verdict |
| --- | --- | --- |
| `M1` / `SR-01` | Unique X.509 device & service identities | **PARTLY** — 10 unique EC P-256 certificates (Root CA + 9 leaf identities: `broker`, `platform`, `sensor01`, `sensor02` [revoked], `sensor02b`, `bridge`, `dashboard`, `logshipper`, `admin`) with SKI/AKI and inventory locations. Simulator and board certificates are both valid as `sensor01`. |
| `M2` / `SR-02` | MQTT mTLS 8883, plaintext 1883 closed | **VERIFIED** — `1883` refused; `8883` mTLS (`tls_version tlsv1.2`) enforced; TLS-PSK `8884` valid+invalid compared with handshake bytes and closed; encrypted `8883` capture verified. |
| `M3` / `SR-03` | Per-device topic ACLs & payload validation | **VERIFIED** — Mosquitto `Denied PUBLISH` on cross-topic; `src/bridge.py` schema/origin validation (`tests/test_bridge.py` + live E2E). |
| `M4` / `SR-09` | Signed updates & rollback protection | **PARTLY** — `src/updater.py` ECDSA SHA-256 (verified before JSON parse) live test (`5/5` accept/tamper/replay/rollback across restarts). Since 30 December 2026 also on the board (`scripts/update_esp32.py`: signature, version, hash). Without Secure Boot, esptool over USB goes around it. |
| `M5` / `SR-08` | Gateway hardening & network segmentation | **PARTLY** — Pre/post `nmap` + Lynis, SSH hardened (`MaxAuthTries 3`, `AllowGroups sudo`), `fail2ban` (`30m`), UFW host-only `22`/`8443`, `7579` denied, `:80` default removed, MySQL loopback. On the Windows gateway, other services are blocked for the two lab networks since 30 December 2026. |
| `M6` / `SR-04` | Named roles for people & services | **PARTLY** — VM `secadmin`/`operator`/`auditor` (`systemd-journal`), Grafana `secadmin` (Admin) / `operator` & `auditor` (Viewer, `403` on edit), Node-RED `adminAuth` (`401` unauth). 30 December: `secadmin`, `operator` and `auditor` are locked without an SSH key. |
| `M7` / `SR-05` | oneM2M ACPs & default deny (`4103`) | **VERIFIED** — Explicit `/admin-acp`, `/telemetry-acp`, `/acp-sensor01` & `/acp-sensor02b` (each sensor reads only its own `config`); unauthorized create/delete/ACP-update return `HTTP 403 / X-M2M-RSC 4103`; orphan `/Mobius/greenhouse` removed. |
| `M8` / `SR-02, SR-05` | CSE TLS & cert-CN-to-origin binding | **VERIFIED** — nginx `8443` rejects CN/`X-M2M-Origin` mismatch (`403`), revoked cert (`400`), and missing client cert (`400`). |
| `M9` / `SR-11` | STRIDE threat model & risk assessment | **VERIFIED** — `threatmodel/greenhouse-threat-model.json`, `greenhouse-dfd.png`, and `docs/LAB6_THREAT_MODEL.md` (14 threats `A1`–`A12`, `G01` attack tree, 6 measured comparisons). |
| `M10` / `SR-10` | Multi-layer monitoring & alerting (<60s) | **VERIFIED** — Wave 3 live alert TTDs (all 4 alert rules `<60 s`): **A5 `acp-changed` `0.243 s`**, **A2 `brute-force` `0.552 s`**, **A6 `implausible-value` `<1 s`**, **A4 `brute-force` `2.035 s`** (+ `cse_denied 4103` `0.999 s`), **A3 Welford `rate-anomaly` `58.001 s`** (`n=11`), plus **A1 `tls_failure` `0.383 s`** & **A7 `fail2ban_ban` `0.277 s`**; 10 screenshots captured. |
| `M11` / `SR-12` | Incident response playbook & layered revocation | **VERIFIED** — 6-phase NIST SP 800-61 playbook (`docs/INCIDENT_PLAYBOOK.md`); `sensor02` revoked (90-day CRL) & `sensor02b` recovered across broker (`6.35 s`, `sensor01` uninterrupted) and platform (nginx CRL `400` + Mobius `201/2001`). |
| `M12` / `SR-06` | Data minimisation & retention | **VERIFIED** — No personal identifiers in telemetry; InfluxDB `security` bucket retention `720h0m0s` (30 days); Mobius `cin` 30-day expiry. |
| `SR-07` | Secrets handling & zero repo leaks | **PARTLY** — Private keys/passwords restricted to git-ignored `.local/` and VM `/etc/greenhouse/` (`0600`/`0640`); `ca.key` never copied to VM/containers; 0 secrets in `git ls-files` or history. The ESP32 board keeps its key and the hotspot password unencrypted in flash. |
| `SR-13` | Physical DHT22 + DHT11 disagreement detection | **PARTLY**: the board runs as `sensor01`; `sensor-mismatch` and `sensor-stale` are deployed; disagreement tested with crafted readings, no real sensor disturbed yet. |

---

### Checks of 30 December 2026 (ESP32 mode)

Broker tests T1 to T7 and `verify-platform.py` (14/14) passed. The board refuses expired, not yet valid, wrong-name and foreign-CA broker certificates since firmware `greenhouse-2`. A1 to A6 raised alerts in 0.06 to 28 s; A7 (SSH) was not repeated: it does not involve the board, and `fail2ban` would lock out the laptop for 30 minutes. It was detected in 0.28 s on 18 December. Defense Checks 10/10. Revocation drill with the board: refused after the deployment, readings back 8 s after the start of the key change. Signed board updates: five false updates refused, one correct update installed. Lab 1 captures recreated and Lab 5A run on a throwaway VM. Evidence: `.local/evidence/esp32-2026-12-30/`.

---

## 4. Week 13 Mini-Project Demo & Week 14 Report Readiness

| Deliverable / Requirement | Readiness | Live Command / Evidence |
| --- | --- | --- |
| Normal secure E2E telemetry & Demo UI | **READY** | Control Panel `http://127.0.0.1:8788` (`sensor01`, `sensor02b`, `bridge`) -> Mosquitto `8883` -> nginx `8443` -> Mobius, with pipeline-accurate Live dashboard & 3D Digital Twin (incl. Mobius `:8443` relay mast), embedded Grafana (`:3000`) & Node-RED (`:1880`) tabs (native RBAC login intact), auto-scrolling Logs, World/Minimal views, and one-click CSV/ZIP & PDF/HTML report export. |
| >= 3 Blocked Attacks | **READY** | (1) MQTT no-cert/wrong-CA/SAN-mismatch/plaintext `1883` (`verify-mqtt.py`), (2) Cross-device ACL deny (`A2`), (3) Platform origin spoof `403` & ACP `4103` (`verify-platform.py`, `A4`/`A5`), (4) SSH brute-force `fail2ban` (`A7`). |
| >= 2 Detections within 60 s | **READY** | All 4 alert rules verified `<60 s` in Wave 3: **A5 `0.243 s`**, **A2 `0.552 s`**, **A6 `<1 s`**, **A4 `2.035 s`**, **A3 Welford `58.001 s`** (`n=11`). |
| Revocation & Recovery Drill | **READY** | Rehearsed `sensor02` 90-day CRL revocation + `sensor02b` recovery across Mosquitto (`6.35 s`) and nginx/Mobius while `sensor01` continued uninterrupted. Repeated with the real board on 30 December 2026. |
| Sanitized Lab 7 Exports & Screenshots | **READY** | 10 high-res screenshots in `.local/evidence/lab7-screenshots/` + sanitized `.local/Lab7_Complete_Evidence_Package.zip` (0 secret leaks). |
| Report §7 & Appendix E (AI-Use Declaration) | **READY** | Authored in [docs/MINI_PROJECT_REPORT_APPENDICES.md](MINI_PROJECT_REPORT_APPENDICES.md) (residual risk, SSP compliance summary, prioritised roadmap, individual contributions, AI-use declaration). |

---

## 5. Honest Remaining Items (Deferred Hardware & Upcoming Milestones)

1. **Physical hardware (`SR-13`):** the ESP32-S3 node is integrated as `sensor01` (30 December 2026). Open: a test with a disturbed real sensor, and the enclosure.
2. **Week 12–14 Team Submission Packaging:** Compile the final formatted 15–25 page Mini Project Report PDF (combining `docs/PROPOSAL_SMART_GREENHOUSE.md`, `docs/GREENHOUSE_DESIGN.md`, `docs/LAB1_BASELINE.md`–`LAB7_ANSWERS.md`, `docs/INCIDENT_PLAYBOOK.md`, and `docs/MINI_PROJECT_REPORT_APPENDICES.md`), rehearse the Week 13 demo (slides and showcase videos ready), and submit individual confidential Week 14 peer evaluation forms.
3. **Open points (25 December 2026):** restore over live data not tested; VM disk not encrypted; the setup package still holds unencrypted key copies.

<!-- live-checkpoint -->
Checked against the running system on 25 December 2026, ESP32 path on 30 December 2026. Current state and start-up steps: `STATE.md` and `RESUME.md`.
<!-- /live-checkpoint -->
