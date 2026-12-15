# Lab 2 greenhouse context and requirements traceability

The system is an advisory smart greenhouse temperature and humidity monitor. Two Python nodes currently simulate readings; a physical node is planned and remains necessary for the project minimum architecture. The intended flow is sensors → Mosquitto → bridge → Mobius/MySQL → operational and security dashboards. The Ubuntu 24 installer is in progress with 3,072 MB RAM and four cores. Mobius and monitoring are not yet deployed.

Observed baseline: Windows Mosquitto 2.1.4 on the host-only network accepted anonymous MQTT on port 1883; a hello probe passed. Two Python simulators sent six messages at five-second intervals. These observations establish only the local broker baseline, not end-to-end operation or security. Eight offline Python tests and a Node monitoring test passed; they are not integration evidence.

## Asset inventory

| Asset | Security value | Main exposure |
| --- | --- | --- |
| Sensor nodes and firmware | Reliable measurements and identity | Spoofing, physical access, malicious updates |
| Temperature and humidity telemetry | Integrity and availability of greenhouse observations | Modification, replay, loss |
| Device private keys | Unique device authentication | Theft or disclosure |
| CA signing key | Trust in all issued identities | Compromise enables impersonation |
| MQTT broker and ACLs | Controlled message delivery | Anonymous access and cross-topic publication |
| Bridge and service identity | Validated transfer to platform | Malicious payloads, excessive privileges |
| Ubuntu gateway and configuration | Service availability and isolation | Unpatched services, unsafe access |
| Mobius resources and ACPs | Authorised oneM2M storage | Origin spoofing and unauthorised access |
| MySQL database and backups | Persistence and recovery | Privileged account compromise, data loss |
| Dashboards and security logs | Operational visibility and detection | Tampering, excessive access, outage |
| Update verification key and version state | Authenticity and rollback resistance | Key substitution or state rollback |

## Mandatory control traceability (Updated 16 December 2026)

Group SR numbers follow the documented project mapping (`SR-01`–`SR-13`). Evidence paths under `.local/evidence/` are retained locally (excluded from public Git per publication rules).

| Mandatory | Group SR | Verification & Observed Evidence (16 Dec 2026) | Status |
| --- | --- | --- | --- |
| M1 unique X.509 identities | SR-01 | Fresh EC P-256 CA + unique SKI/AKI leaf certs (`broker`, `platform`, `sensor01`, `sensor02`, `sensor02b`, `bridge`, `dashboard`, `logshipper`, `admin`) in `.local/pki/inventory.json`. | **Verified** |
| M2 MQTT mTLS, plaintext closed | SR-02 | `scripts/verify-mqtt.py` **7/7 PASS** (`plaintext_1883_closed`, `tls_8883_reachable`, `no_certificate_rejected`, `wrong_ca_rejected`); TLS-PSK 8884 compared & closed (`.local/evidence/lab3-broker/`). | **Verified** |
| M3 topic ACLs & payload validation | SR-03 | `verify-mqtt.json` (`own_topic_delivered`, `cross_topic_absent`, broker `Denied PUBLISH` log); 5/5 `test_bridge.py` + live secure E2E (`.local/evidence/lab5-platform/secure-e2e.json`). | **Verified** |
| M4 signed updates & rollback protection | SR-09 | Live `src/updater.py` ECDSA SHA-256 across restarts: accept v2, reject tampered v3, reject replay v2, reject rollback v1, accept v3 (**5/5 PASS**, `.local/evidence/lab3-broker/updater-live.json`). | **Verified** |
| M5 gateway hardening & segmentation | SR-08 | Pre/post `nmap` + `lynis` (**59 → 61**), SSH hardened, `fail2ban` sshd jail live-verified on A7, UFW `22`/`8443` from `192.168.56.1` only, `7579` denied externally, MySQL `3306` loopback (`.local/evidence/lab4-post-hardening/`). | **Verified** |
| M6 named roles for people & services | SR-04 | VM RBAC (`secadmin`, `operator`, `auditor` verified in `controls-post.txt`); Grafana 11.4.0 RBAC (`secadmin` Admin, `operator` Viewer read `200`/edit `403`, `auditor` Viewer); Node-RED `adminAuth` (`401` unauth). | **Verified** |
| M7 ACPs & default deny | SR-05 | Explicit `/admin-acp` & `/telemetry-acp` provisioned (`provision.json`); `verify-platform.json` **7/7 PASS** (`dashboard` create `403/4103`, `bridge` delete `403/4103`, permitted ops `200/2000` & `201/2001`). | **Verified** |
| M8 CSE TLS & cert-origin binding | SR-02, SR-05 | nginx `8443` mTLS enforces CN-to-`X-M2M-Origin` binding (`origin spoof denied` `403`, `no client certificate` `400`, `external backend inaccessible` TimeoutError; `/var/log/nginx/onem2m.json`). | **Verified** |
| M9 STRIDE & risk model | SR-11 | Greenhouse DFD, 14 rated threats (`G01`–`G14`), G01 attack tree, and 6 measured baseline-vs-current comparisons in `docs/LAB6_THREAT_MODEL.md`. | **Verified** |
| M10 monitoring & alerting | SR-10 | Multi-layer ingestion (Windows Mosquitto + Ubuntu `greenhouse-logshipper.service` + nginx `onem2m.json` + Mobius ACP subs) into Node-RED 4 / InfluxDB 2.7 / Grafana 11.4.0; `node tests/monitoring.test.cjs` PASS; A1–A7 measured in `.local/evidence/lab7-monitoring/attacks-a1-a7.json` (live alert TTDs: A2 **2.279 s**, A4 **3.545 s**, A6 **1.080 s** — all <60 s; A1 event **1.327 s**; A3 flood rate `50` recorded; A5 blocked `403/4103`; A7 live-banned by `fail2ban` in `fail2ban-a7.txt`). | **Verified** |
| M11 incident response & revocation | SR-12 | 1-page playbook in `docs/INCIDENT_PLAYBOOK.md`; layered `sensor02` CRL revocation & `sensor02b` recovery **PASS** across broker (`6.35 s`, `sensor01` uninterrupted, `revocation-drill.json`) and platform (nginx CRL reloaded, Mobius `sensor02b` AE/CNT `201/2001`, `platform-revocation-recovery.json`). | **Verified** |
| M12 minimisation & retention | SR-06 | InfluxDB `security` bucket retention verified `720h0m0s` (30 days); telemetry contains no personal identifiers; named accounts/logs restricted to `secadmin`/`auditor`. | **Verified** |
| — Secrets handling | SR-07 | Fresh credentials/keys under ignored `.local/` (Windows ACL-restricted) and VM `/etc/greenhouse/` (`0640`); CA key never copied to VM/containers; zero secrets in Git. | **Verified** |
| — Dual-sensor disagreement | SR-13 | Two Python random-data simulators authorized for current rebuild; physical ESP32 + dual-DHT22 hardware integration remains pending hardware availability. | **Pending (hardware)** |


## Checkpoint — 16 December 2026

Current execution status and exact resume steps are in the repository root RESUME.md and STATE.md. VM allocation is fixed at3072MB RAM and4cores. Two virtual random-data sensors are the authorized current setup. Baseline broker/simulator probes passed; platform and monitoring deployment, live security tests and Lab7 completion remain pending. This document describes plans or analysis unless an observed result is explicitly identified.

<!-- live-checkpoint -->
Current checkpoint (2026-12-16 01:53 +08:00): SR-01 through SR-12 COMPLETE & VERIFIED with live evidence across Labs 1–7 (`SR-13` physical ESP32 hardware remains documented as pending hardware availability).
<!-- /live-checkpoint -->
