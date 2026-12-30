# Lab 7 Requirements and Acceptance — Smart Greenhouse Monitoring

Scope: Advisory smart greenhouse temperature and humidity monitoring; adapts the course lab examples consistently to the greenhouse topology (`192.168.56.1` Windows host + `192.168.56.10` Ubuntu VM). No actuators are assumed. Reference: UniKL MIIT IIB20804 Lab 7 brief and Mini Project Brief.

## Prerequisite Mapping

| Stage | Evidence needed before claiming Lab 7 integration |
| --- | --- |
| Labs 1–2 | Document actual insecure baseline (`docs/LAB1_BASELINE.md`), system boundaries, harmonized `A1–A12` assets, and greenhouse requirements (`docs/LAB2_RTM.md`); retain measured evidence under `.local/evidence/`. |
| Lab 3 | Unique EC P-256 identities, MQTT mTLS `:8883` and per-device ACLs, negative tests (`verify-mqtt.json`) and signed update/rollback verification (`updater-live.json`); broker authentication and denial events. |
| Lab 4 | Gateway pre/post hardening measurements (`nmap`, Lynis `59 -> 63`), UFW segmentation, named roles (`secadmin`, `operator`, `auditor`), `fail2ban` sshd jail, and security logs. |
| Lab 5 | Per-device/application AEs and explicit ACPs (`/admin-acp`, `/telemetry-acp`), default-deny `4103` tests (`verify-platform.json`), Nginx mTLS `:8443` + CN-origin binding, structured `/var/log/nginx/onem2m.json`, and Mobius ACP-change subscriptions. |
| Lab 6 | Greenhouse OWASP Threat Dragon JSON & DFD (`threatmodel/`), trust boundaries, 21 STRIDE/MTSFB threats (`G01`–`G21`), `G01` attack tree, 6 baseline/current comparisons, Part F review, and Q1–Q4 (`docs/LAB6_THREAT_MODEL.md`). |
| Lab 7 | Multi-layer event ingestion, rule + Welford statistical detection (`< 60 s`), Grafana RBAC dashboard, A1–A7 rehearsal, layered `sensor02` -> `sensor02b` revocation/recovery, NIST SP 800-61 playbook, retention & backups. |

Minimum architecture: two sensor nodes (`sensor01`, `sensor02b` Python simulators; physical ESP32-S3 + DHT22 + DHT11 integrated as `sensor01` on 30 December 2026, `SR-13`), gateway broker (`Mosquitto :8883`) and bridge (`src/bridge.py`), Mobius 3.0.1 with an AE per device/application, operational dashboard (`http://127.0.0.1:8788`), and Grafana security dashboard (`http://127.0.0.1:3000`).

## Required Lab 7 Submission

- Sanitized `docker-compose.yml` (`deploy/monitoring/compose.yaml`, without `.env`); Node-RED `flows.json` with credentials removed; `src/logshipper.py` and `deploy/platform/greenhouse-logshipper.service`.
- Grafana dashboard JSON (`deploy/monitoring/grafana/dashboards/greenhouse.json`) and high-resolution screenshots of the full dashboard, triggered alerts, and Organization Users & Roles (`Role` column visible).
- Attack table A1–A7 with measured detection times (`>= 5` attacks detected with `TTD < 60 s` for Checkpoint E).
- Revocation drill commands, outputs (`revocation-drill.json` `all_passed: true`, `platform-revocation-recovery.json`), timestamped incident timeline, and recovery evidence.
- Six-phase NIST SP 800-61 incident response playbook (phase table) with incident log (`docs/INCIDENT_PLAYBOOK.md`) and updated project RTM (`docs/LAB2_RTM.md`, preserving project `SR-01`–`SR-13` numbering).

## Acceptance Checklist

- [x] Normal greenhouse telemetry flows end to end, with sources, identities, timestamps and limitations recorded (`.local/evidence/lab5-platform/secure-e2e.json`).
- [x] Security dashboard displays events from four layers (Windows Mosquitto broker, Ubuntu `greenhouse-logshipper.service` host, Nginx `onem2m.json` + Mobius ACP subs platform, and telemetry device stream) with functioning rule-based and statistical alert rules (`brute-force`, `implausible-value`, `acp-changed`, Welford `rate-anomaly`; `disk-full` added later); Grafana forwarded on `http://127.0.0.1:3000`.
- [x] Dashboard RBAC is configured (`secadmin` Admin, `operator` and `auditor` Viewer; screenshot `06`). Recorded on 22 December: `operator` read `200` / edit `403`, anonymous `401`, Node-RED `adminAuth` `401` (saved on 30 December: `operator` and `auditor` `403` on an edit, no login `401` on Grafana and Node-RED, `.local/evidence/report-2026-12-30/web-login-checks.txt`); exported files contain zero secrets or private keys.
- [x] InfluxDB `security` bucket enforces 30-day retention (`720h0m0s`), and `deploy/monitoring/backup.sh` performs authenticated InfluxDB + MySQL backups into one encrypted file per run (`0640`) with 30-day pruning. Other stores: nginx access log and journal 30 days, `auth.log` and `fail2ban.log` 4 weekly files, `mosquitto.log` on Windows none at that check (`.local/evidence/report-2026-12-30/retention.txt`); added later on 30 December: rotated at lab start and stop, archives deleted after 30 days.
- [x] A1–A7 results distinguish alerts, ingested events and preventive blocks in `docs/LAB7_ANSWERS.md`. Main run (30 December, with the board, `lab7-attacks.json` and `a7-ssh-lockout.txt`): all seven raised an alert, the slowest A3 `rate-anomaly` at 27.85 s. First run (18 December, `attacks-a1-a7.json`): the slowest was A3 at 58.001 s, and A1 raised no new alert.
- [x] Rehearsed layered revocation of `sensor02`, verified denial on Mosquitto `:8883` & Nginx `:8443` (`HTTP 400`), confirmed `user sensor02` absent from live ACL (`all_passed: true`), issued replacement `sensor02b`, restored broker (`6.35 s`) and platform (`201/2001`), and verified `sensor01` uninterrupted (`docs/INCIDENT_PLAYBOOK.md`).
- [x] The 6-phase NIST SP 800-61 playbook covers Detect, Analyse, Contain, Eradicate, Recover, and Lessons Learned with roles, commands, done-criteria, safety fail-safe note, and PDPA/NACSA notification duties, plus incident logs of both revocation drills (`docs/INCIDENT_PLAYBOOK.md`).
- [x] Updated RTM links project `SR-01` through `SR-12` to reproducible evidence (`docs/LAB2_RTM.md`); `SR-13` was marked deferred at that time. **Update 30 December 2026:** the board is integrated as `sensor01`; `SR-13` is verified with one limit; the test with a disturbed real sensor was dropped by decision and is a stated limitation.
- [x] All evidence was captured exclusively on the isolated host-only testbed (`192.168.56.1` / `192.168.56.10`) and packaged in `.local/Lab7_Complete_Evidence_Package.zip` and `.local/lab7_submission/` with zero secret leaks (state of 22 December; not rebuilt with the later files).

<!-- live-checkpoint -->
Checked on 25 December 2026, ESP32 path on 30 December 2026. Measured results are kept as recorded on their test dates. Current state: `STATE.md`.
<!-- /live-checkpoint -->
