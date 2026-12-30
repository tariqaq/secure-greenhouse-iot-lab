# Mini Project Report: Sections 6 and 7, References and Appendices

**Course:** IIB20804 IoT Application Security (UniKL MIIT, semester October 2026). Lecturer: Ts. Noor Hazlina Abdul Mutalib; course leader: Prof. Dr. Shahrulniza Musa.
**Project:** Secure Smart Greenhouse Temperature & Humidity Monitoring System
**Updated:** 30 December 2026
**Source material for:** report §6, §7, References and Appendices A to E (order of the report template).

Short names used below: Dasuki = Dasuki Bin Luqman, Tariq = Abdul Guddus Tariq, Amjad = Ahmad Amjad Hakim Bin Roslan, Fadhil = Fadhil 'Imran bin Abd. Ghani. `EV/` = `.local/evidence/` on the laptop, `evidence/` in the submitted package. Line numbers refer to the repository files.

---

## Section 6: Implementation and Verification

Firmware of the board: based on the existing ESP32 code of the Shadow Hunter project (another group of this course), adapted and extended by the group. Own parts: check of the certificate dates, signed updates over USB, time from the relay, USB PIN. The key made on the board and the second sensor were already in the existing code. Version on the board: `greenhouse-7`. The source is in the evidence package (`firmware/`), not in the repository.

### 6.1 Requirements SR-01 to SR-13

| Req | Control | Positive test result | Negative test result | Evidence file (under EV/) |
|---|---|---|---|---|
| SR-01 (M1) | X.509 EC P-256 certificate for each device and service, CRL | `sensor01-sim` connects: Success. No two services share a certificate (30 December 2026) | Revoked old `sensor01` certificate: connection closed; client without certificate and throwaway CA rejected; publishing outside own topics denied for `panel`, `dashboard` and `logshipper-vm` | g15-g19-2026-12-30/relay-certificates-bridge.txt, verify-mqtt.json; report-2026-12-30/service-certificates.txt; screens-2026-12-30/08_grafana_certificates.png, screens-2026-12-30/23_revoked_certificate.png |
| SR-02 (M2, M8) | Mutual TLS on 8883 and 8443; 1883 and external 7579 closed | `tls_8883_reachable` and `own_topic_delivered` true; board capture shows TLS 1.2 | `plaintext_1883_closed` true; no certificate, wrong CA and wrong host name rejected; 7579: TimeoutError | g15-g19-2026-12-30/verify-mqtt.json; esp32-2026-12-30/lab3-esp32-tls.pcapng; lab5-config-2026-12-30/verify-platform.json; screens-2026-12-30/21_broker_tests.png, screens-2026-12-30/31_wireshark_esp32_tls.png |
| SR-03 (M3) | Topic ACL per device, payload and freshness checks in the bridge | Own topic delivered | Publish to `greenhouse/sensor02/telemetry`: "Denied PUBLISH"; bridge refused 3 of 4 readings (old, future, repeated) | g15-g19-2026-12-30/verify-mqtt.json, relay-certificates-bridge.txt; screens-2026-12-30/21_broker_tests.png, screens-2026-12-30/12_defense_checks.json |
| SR-04 (M6) | Named accounts, RBAC, login on the web pages | `secadmin`, `operator`, `auditor` log in with their own SSH keys; auditor reads `auth.log` | `operator` `sudo cat /etc/shadow` refused; auditor cannot read the Mobius secret; SSH tunnel to 7579, 1880, 3306 refused; Grafana operator edit 403, anonymous Grafana and Node-RED 401; `operator` refused `auth.log` and `onem2m.json` | lab4-roles-2026-12-30/role-tests.txt; report-2026-12-30/web-login-checks.txt, retention.txt; screens-2026-12-30/05_grafana_login_required.png, screens-2026-12-30/09_grafana_roles.png, screens-2026-12-30/10_nodered_login_required.png, screens-2026-12-30/24_roles.png |
| SR-05 (M7, M8) | ACP on each AE and container, default deny; certificate CN bound to `X-M2M-Origin` | 14 of 14 tests passed: retrieve 200/2000, bridge create 201/2001 | Dashboard create, bridge delete, ACP update 403/4103; origin spoof 403; no client certificate 400 | lab5-config-2026-12-30/verify-platform.json, access-tests.txt; esp32-2026-12-30/lab5-n3-n4.txt; screens-2026-12-30/22_platform_tests.png |
| SR-06 (M12) | Minimised payload, 30-day expiry, limited log access | Stored reading holds only device, temperature, hum, unit, ts, with `et` 30 days after creation; InfluxDB retention 720h | Extra fields are removed (unit tests); new readings no longer get the default expiry 20991231; `operator` refused `auth.log` and `onem2m.json` (both 0640), `auditor` reads them. Deletion of expired readings not observed; retention gaps: 7.3 | lab5-platform/secure-e2e.json; report-2026-12-30/retention.txt, unit-tests.txt; screens-2026-12-30/24_roles.png |
| SR-07 | Secrets kept out of Git and off the VM | Secrets searched by value in 148 tracked files and 203 commits: 0 hits | No `ca.key` on the VM; `platform.key` is 600 root, so `auditor` cannot read it | report-2026-12-30/secret-scan.txt, key-permissions.txt; lab4-roles-2026-12-30/role-tests.txt |
| SR-08 (M5) | VM hardening, UFW, fail2ban; Windows firewall block rules | VM answers on 22 and 8443 only; Lynis 59 → 63 | Password SSH: "Permission denied (publickey)"; fail2ban ban about 1.6 s after the first try; laptop services other than the broker do not answer the VM | lab4-pre-hardening/, lab4-post-hardening/; g15-g19-2026-12-30/a7-ssh-lockout.txt; report-2026-12-30/laptop-ports-after.txt, firewall-rules.txt; screens-2026-12-30/20_vm_services.png, screens-2026-12-30/24_roles.png, screens-2026-12-30/26_vm_ports.png |
| SR-09 (M4) | Signed update with rollback check | Simulator updater: v2 and v3 applied. Board: "OK update 4 installed" | Invalid signature, older or same version, and image not matching the manifest refused | lab3-broker/updater-live.json; esp32-2026-12-30/lab3-signed-board-update.json |
| SR-10 (M10) | Events from several layers, alert rules, TTD under 60 s | A1 to A7 alerted in 0.06 to 27.85 s; A7 about 1 s (6.3) | 30 minutes, 720 normal readings (360 per node): 0 alerts | esp32-2026-12-30/lab7-attacks.json; g15-g19-2026-12-30/a7-ssh-lockout.txt; report-2026-12-30/normal-traffic.txt; screens-2026-12-30/07_grafana_alerts.png, screens-2026-12-30/13_influxdb_alerts.png, screens-2026-12-30/attack_A1_alert.png to attack_A6_alert.png, screens-2026-12-30/lab7-attack-run-esp32.json, screens-2026-12-30/lab7-attack-run-esp32.mp4 |
| SR-11 (M9) | DFD with TB1 to TB5, STRIDE register, attack tree | 21 threats rated and treated; baseline compared with the current system | Not applicable (document requirement) | lab6-threat-dragon-2026-12-30/diagram.png, report.pdf |
| SR-12 (M11) | Playbook, revocation and replacement | `sensor02b` delivers after revocation of `sensor02`; board delivers with its new certificate | Revoked `sensor02` refused by Mosquitto and nginx (400); revoked board refused (certificate verify failed) | lab7-monitoring/revocation-drill.json; esp32-2026-12-30/lab7-board-revocation-drill.json; report-2026-12-30/revoked-sensor02.txt; screens-2026-12-30/23_revoked_certificate.png |
| SR-13 | DHT22 and DHT11 disagreement, silent sensor | `sensor-stale` raised 2 min 9 s after ESP32 mode was switched off; `sensor-mismatch` raised for the attack reading 99.9/26.1 °C | Crafted readings: normal gave no alert, 5 C apart and humidity disagreement each gave `sensor-mismatch`. The test with a disturbed real sensor was dropped (limitation) | esp32-2026-12-30/lab7-sensor-stale.txt; g15-g19-2026-12-30/board-attacks.txt; report-2026-12-30/sensor-mismatch.txt, normal-traffic.txt; screens-2026-12-30/01_control_panel_live_esp32.png, screens-2026-12-30/07_grafana_alerts.png |

### 6.2 Mandatory controls M1 to M12

| ID (SR; SSP) | Configuration excerpt and location | Positive test | Negative test | Evidence file (under EV/) |
|---|---|---|---|---|
| M1 (SR-01; 1, 2, 8) | Leaf list `LEAVES` (`scripts/generate_pki.py:16`); log shippers `logshipper` and `logshipper-vm`, Node-RED `dashboard`, Control Panel `panel` | Each service uses its own certificate | Revoked certificate refused | report-2026-12-30/service-certificates.txt; g15-g19-2026-12-30/relay-certificates-bridge.txt; screens-2026-12-30/08_grafana_certificates.png |
| M2 (SR-02; 4, 6) | `listener 8883`, `require_certificate true` (`deploy/broker/secure.conf:11`, `deploy/broker/secure.conf:16`) | TLS connection on 8883 | Plain 1883 closed; no certificate rejected | g15-g19-2026-12-30/verify-mqtt.json; lab3-broker/lab3_tls.pcapng; screens-2026-12-30/21_broker_tests.png, screens-2026-12-30/30_wireshark_lab1_plaintext.png, screens-2026-12-30/31_wireshark_esp32_tls.png |
| M3 (SR-03; 1, 3) | `user sensor01` / `topic write greenhouse/sensor01/telemetry` (`deploy/broker/acl:2`) | Own topic delivered | Cross-device publish denied | g15-g19-2026-12-30/verify-mqtt.json; screens-2026-12-30/21_broker_tests.png |
| M4 (SR-09; 9) | `public_key.verify(...)` then version check (`src/updater.py:12`, `src/updater.py:21`); board sender `scripts/update_esp32.py` (`scripts/update_esp32.py:39`, `scripts/update_esp32.py:43`) | Board installed a signed update | Forged, other key, tampered image, old and same version refused | esp32-2026-12-30/lab3-signed-board-update.json; lab3-broker/updater-live.json |
| M5 (SR-08; 8, 14) | `ufw default deny incoming`, allow 22 and 8443 from the laptop only (`deploy/platform/bootstrap.sh:162`); SSH `PasswordAuthentication no` (`deploy/platform/bootstrap.sh:135`) | Before: VM 22 and 80 open (top 1000 ports), Lynis 59. After: 22 and 8443 only (all ports), Lynis 63 (22 December). Laptop before: 135, 445, 8787 answered; after the block rules no answer | Password SSH refused | lab4-pre-hardening/nmap-pre.txt, lynis-pre.txt; lab4-post-hardening/nmap-post.txt, lynis-post.txt; esp32-2026-12-30/lab1-open-ports.txt (before); report-2026-12-30/laptop-ports-after.txt, firewall-rules.txt; screens-2026-12-30/20_vm_services.png, screens-2026-12-30/24_roles.png, screens-2026-12-30/26_vm_ports.png |
| M6 (SR-04; 3) | `operator` sudo limited to three `systemctl` commands (`deploy/platform/bootstrap.sh:130`); Node-RED `adminAuth` (`deploy/monitoring/settings.js:9`) | Each role logs in with its own key | sudo and tunnels refused; Grafana edit 403, Node-RED 401 | lab4-roles-2026-12-30/role-tests.txt; lab7-screenshots/06_grafana_users_roles.png; report-2026-12-30/web-login-checks.txt; screens-2026-12-30/09_grafana_roles.png, screens-2026-12-30/24_roles.png |
| M7 (SR-05; 1, 3) | `defaultAccessPolicy:'disable'` (`deploy/platform/initialize-mobius.cjs:13`); ACP rules (`deploy/platform/provision_resources.py:75`) | P1 201/2001 | 403/4103 for dashboard create, bridge delete, other sensor's settings | lab5-config-2026-12-30/verify-platform.json, access-tests.txt; report-2026-12-30/acp.json; screens-2026-12-30/22_platform_tests.png |
| M8 (SR-02, SR-05; 1, 4) | `ssl_verify_client on`, map of CN to originator (`deploy/platform/nginx.conf:23`, `deploy/platform/nginx.conf:8`) | Matching CN and originator accepted | Mismatch 403; no certificate 400 | lab5-config-2026-12-30/verify-platform.json; lab5-platform/onem2m-nginx.json; screens-2026-12-30/22_platform_tests.png |
| M9 (SR-11; Clause 8.1 to 8.3) | `threatmodel/greenhouse-threat-model.json`; register and attack tree in `docs/LAB6_THREAT_MODEL.md` | 21 threats (at least 12 required), one attack tree for G01 | Not applicable | lab6-threat-dragon-2026-12-30/report.pdf |
| M10 (SR-10; 15, 17) | Function "Detect attacks" (`deploy/monitoring/flows.json:285`); InfluxDB `DOCKER_INFLUXDB_INIT_RETENTION: 30d` (`deploy/monitoring/compose.yaml:20`) | Alerts for A1 to A7 | 720 normal readings in 30 minutes: 0 alerts | esp32-2026-12-30/lab7-attacks.json; report-2026-12-30/normal-traffic.txt; screens-2026-12-30/06_grafana_dashboard.png, screens-2026-12-30/11_nodered_flow.png, screens-2026-12-30/13_influxdb_alerts.png |
| M11 (SR-12; 2, 20) | `docs/INCIDENT_PLAYBOOK.md`; `scripts/manage_crl.py --revoke`; `ssl_crl` (`deploy/platform/nginx.conf:22`), `crlfile` (`deploy/broker/secure.conf:21`) | Replacement device delivers | Revoked device refused | lab7-monitoring/revocation-drill.json; esp32-2026-12-30/lab7-board-revocation-drill.json; screens-2026-12-30/23_revoked_certificate.png |
| M12 (SR-06; 7) | Allowed fields only (`src/bridge.py:74`); `et` = now + 30 days (`src/bridge.py:136`) | Stored reading has five fields and a 30-day `et` | Extra fields removed | lab5-platform/secure-e2e.json; report-2026-12-30/retention.txt, unit-tests.txt |

Beyond the baseline: physical ESP32-S3 node with two sensors, signed update on the real board, certificate date check, relay device filter, freshness check in the bridge, USB PIN, statistical rate rule and seven alert rules, request rate limits, platform notification count (12 per minute per node in most minutes, report-2026-12-30/platform-rate.txt), encrypted backups, hash-chained log archive. MN-CSE, OSCORE or DTLS, secure element, machine learning and cloud platform are not built.

### 6.3 Attack-and-detect summary

Main run: 30 December 2026 with the ESP32 board. Start and alert were taken on the laptop clock; the alert time is the one the Control Panel showed. Local time is UTC+8. Source: `EV/esp32-2026-12-30/lab7-attacks.json` (written summary of the run); A7: `EV/g15-g19-2026-12-30/a7-ssh-lockout.txt`.

| ID | Attack | Start (local) | Alert rule | Time to detect |
|---|---|---|---|---:|
| A1 | 6 connections without client certificate | 02:25:25 | `brute-force` | 0.5 s |
| A2 | Board writes to the topic of `sensor02b`, 5 times | 02:25:30 | `brute-force` | 0.38 s |
| A3 | Board flood, 20 messages/s for 30 s | 02:34:09 | `rate-anomaly` (567/min, mean 11.7, sd 2.3, n 12) | 27.85 s |
| A4 | `dashboard` certificate claims to be `Cbridge`, 5 times | 02:25:38 | `brute-force` | 1.7 s |
| A5 | Access policy written again | 02:26:52 | `acp-changed` | 0.49 s |
| A6 | Board sends 99.9 °C, 3 times | 02:26:10 | `implausible-value` | 0.06 s |
| A7 | SSH failed logins, 6 tries (repeat) | 19:01:31.1 | `brute-force` at 19:01:32; fail2ban ban 19:01:32.751, unban 19:02:16 | about 1 s |

The A2, A3 and A6 attacks were repeated later on 30 December with firmware `greenhouse-5` (ACL denial, rate limit, `rate-anomaly` at 615/min, `implausible-value` and `sensor-mismatch`) and at 23:19 with `greenhouse-7` (same alerts, `rate-anomaly` 11.1 s after the start of the flood; `EV/esp32-firmware7-2026-12-30/firmware-7.txt`).

Recorded run, 30 December 2026 at 20:18, ESP32 board as `sensor01` and simulator `sensor02b` (`EV/screens-2026-12-30/lab7-attack-run-esp32.json`; screen recording `lab7-attack-run-esp32.mp4` with pauses shortened; one picture for each alert, `attack_A1_alert.png` to `attack_A6_alert.png`):

| ID | Attack | Start (local) | Alert rule | Time to detect |
|---|---|---|---|---:|
| A1 | 6 connections without client certificate | 20:18:51.721 | `brute-force` | 0.43 s |
| A2 | Board writes to the topic of `sensor02b`, 5 times | 20:19:19.160 | `brute-force` | 0.08 s |
| A3 | Board flood, 20 messages/s for 30 s | 20:19:25.501 | `rate-anomaly` (124/min, mean 12.5, sd 1.8, n 32) | 8.80 s |
| A4 | `dashboard` certificate claims to be `Cbridge`, 5 times | 20:19:04.649 | `brute-force` | 1.44 s |
| A5 | Access policy written again | 20:19:12.167 | `acp-changed` | 0.79 s |
| A6 | Board sends 99.9 °C, 3 times | 20:18:58.451 | `implausible-value` | 0.01 s |

The rate rule runs once a minute, so the A3 time depends on when the flood starts. The same run at 20:15 gave A3 45.98 s and under 2 s for the others; its times were not kept as a file. A7 was not repeated in either run.

First run, 18 December 2026, simulators (`EV/lab7-monitoring/attacks-a1-a7.json`; table in `docs/LAB7_ANSWERS.md`):

| ID | Value | What it measures |
|---|---|---|
| A1 | 0.383 s | Event ingestion only; no new alert (`brute-force` had fired at 08:11:09 UTC, before the attack at 08:16:19) |
| A2 | 0.552 s | `brute-force` alert |
| A3 | 58.001 s | `rate-anomaly` alert (309/min, mean 12.0, n 11); the rule runs once a minute |
| A4 | 2.035 s | `brute-force` alert |
| A5 | 0.243 s | `acp-changed` alert |
| A6 | under 1 s | Alert stamp is before the start stamp: host and VM clocks differed by about 0.75 s |
| A7 | under 1 s (ban event 0.277 s) | Alert stamp is before the start stamp: clock offset about 0.04 s |

Seven rules exist: `brute-force`, `rate-anomaly`, `acp-changed`, `implausible-value`, `disk-full`, `sensor-mismatch`, `sensor-stale`. A1 to A7 exercise the first four.

Limits of the rules: `brute-force` fires when the count of one source reaches 5 in 60 s, so continuing failures from that source do not raise it again at once; `rate-anomaly` needs 10 samples and is evaluated once a minute, so detection can approach or pass 60 s for a flood that starts just before a tick.

### 6.4 Revocation drills

| Drill | Time | Step | Result |
|---|---|---|---|
| Simulator `sensor02`, 15 December (UTC) | 17:47:14.314 | Certificate revoked, CRL and ACL deployed to Mosquitto | `sensor02` denied, `sensor01` kept sending |
| | 17:47:20.664 | Replacement `sensor02b` delivering | broker recovery 6.35 s |
| | 17:51:43.028 | CRL on nginx, Mobius AE and container for `sensor02b` | 201/2001; **end to end 4 min 29 s** |
| Board, 30 December (UTC+8) | 02:54:18 | `sensor01-esp32` revoked | |
| | 02:57:40 to 02:58:05 | New CRL deployed to Mosquitto and nginx | |
| | 02:57:47 | Last reading of the board | |
| | 02:57:57 | Board refused (certificate verify failed) | contained after 3 min 39 s; `sensor02b` kept sending |
| | 02:58:34 | New key made on the board | |
| | 02:58:38 | New certificate loaded, board restarted | |
| | 02:58:42 | First reading with the new certificate | **end to end 4 min 24 s** |

Both end-to-end times are within the 10-minute objective. The shorter values are recovery only: 6.35 s is the broker recovery of the simulator drill (issue of `sensor02b` to delivery, excluding nginx and Mobius); 8 s is the board from the start of the key change (02:58:34) to the first new reading. Sources: `EV/lab7-monitoring/revocation-step3.json`, `revocation-drill.json`, `platform-revocation-recovery.json`, `EV/esp32-2026-12-30/lab7-board-revocation-drill.json` (times written down from the logs; file made at 04:27).

---

## Section 7: Residual Risk and Recommendations

### 7.1 Residual risk of all 21 threats

Source and full text: `docs/LAB6_THREAT_MODEL.md`. Score = L × I.

| ID | Threat | Initial | Residual | Treatment | What remains | Owner |
|---|---|---|---|---|---|---|
| G01 | Sensor impersonation on MQTT | 16 High | 2×4 = 8 Low | Reduce | `broker.key` unencrypted; setup package holds unencrypted key copies; a program of the same user can use the keys; no secure element | Dasuki |
| G02 | oneM2M originator spoofing | 16 High | 1×4 = 4 Very Low | Reduce | nginx binds CN to originator | Dasuki |
| G03 | Telemetry tampering in transit | 16 High | 2×4 = 8 Low | Reduce | An authorised compromised sensor can send plausible values | Amjad |
| G04 | Tampered or rolled-back update | 15 High | 2×5 = 10 Medium | Reduce; accepted 25 December 2026 | No Secure Boot or eFuse; version state is a file | Dasuki |
| G05 | Repudiation of admin changes | 9 Low | 1×3 = 3 Very Low | Reduce | Full laptop access can rewrite the log chain | Tariq |
| G06 | Unattributed ACP change | 12 Medium | 1×4 = 4 Very Low | Reduce | Changes are logged and alerted | Dasuki |
| G07 | Eavesdropping on plaintext | 12 Medium | 1×3 = 3 Very Low | Reduce | MQTT and oneM2M are TLS only | Dasuki |
| G08 | Unauthorised read of logs or backups | 12 Medium | 1×4 = 4 Very Low | Reduce | VM disk not encrypted; restore over live data not tested | Amjad |
| G09 | Flood or brute-force denial of service | 16 High | 2×4 = 8 Low | Reduce, partial retain; accepted 25 December 2026 | One VM; a flooding device loses its own real readings | Fadhil |
| G10 | Storage exhaustion | 12 Medium | 1×4 = 4 Very Low | Reduce | `mosquitto.log` is rotated only when the lab starts or stops (7.3) | Amjad |
| G11 | Bridge privilege abuse | 15 High | 1×5 = 5 Low | Reduce; accepted 25 December 2026 | Bridge runs with normal user rights on Windows | Dasuki |
| G12 | Viewer alters protected resources | 12 Medium | 1×4 = 4 Very Low | Reduce | Web pages on loopback only | Dasuki |
| G13 | Physical sensor tampering or fault | 12 Medium | 2×4 = 8 Low | Retain with compensating controls; signed off 22 December, reviewed 30 December 2026 | Cardboard enclosure; disagreement rule not tested with a disturbed real sensor | Tariq |
| G14 | Physical key extraction | 15 High | 3×5 = 15 High | Reduce damage by revocation; residual accepted 25 December, reviewed 30 December 2026 | Board flash holds key and hotspot password unencrypted | Dasuki |
| G15 | Unknown device on the relay, jamming | 9 Low | 2×3 = 6 Low | Reduce | MAC address can be copied; jamming is only noticed | Fadhil |
| G16 | Faked or blocked time | 6 Low | 1×3 = 3 Very Low | Reduce | Time answer is not signed | Amjad |
| G17 | USB serial commands | 8 Low | 1×4 = 4 Very Low | Reduce | `esptool` goes around the PIN (rated in G20); demo attack commands stay until after the demo | Dasuki |
| G18 | Board and simulator not told apart | 9 Low | 1×3 = 3 Very Low | Reduce | Board address in the broker log is that of the relay | Dasuki |
| G19 | Old readings sent again | 6 Low | 1×3 = 3 Very Low | Reduce | After a bridge restart a replay younger than 60 s passes once | Amjad |
| G20 | Own firmware flashed over USB | 15 High | 3×5 = 15 High | Reduce (signed updates) and retain (no Secure Boot) | Accepted by the risk owner Dasuki Bin Luqman, 30 December 2026 (recorded by Abdul Guddus Tariq, Context & Risk Lead): burning the eFuses cannot be undone, one board, demo testbed | Dasuki |
| G21 | Silent sensor | 9 Low | 1×3 = 3 Very Low | Reduce | A silent sensor is noticed, not prevented | Fadhil |

Totals of 21: **2 High** (G14, G20), **1 Medium** (G04), **6 Low** (G01, G03, G09, G11, G13, G15), **12 Very Low** (G02, G05, G06, G07, G08, G10, G12, G16, G17, G18, G19, G21). Values of G15 to G21 and their owners were agreed by the team on 30 December 2026.

Other limits of the testbed: leaf keys except the board key were generated on the Windows host; simulators, bridge, broker and SSH client share `192.168.56.1`, so containment uses certificate revocation, not an IP block; the host-to-VM clock offset seen on 18 December was not measured again; a hotspot turned off and on during operation is not tested with the board; the bridge and Mobius store only the DHT22 values; the disagreement rule was not tested with a disturbed real sensor.

### 7.2 MTSFB SSP compliance summary

Code: MCMC MTSFB TC GXXX:2026 (draft MTSFB2511R0), Table 14.

| No | Control | Status | Reason |
|---|---|---|---|
| 1 | Mutual authentication and authorisation | Met | Mutual TLS on 8883 and 8443, ACL and ACP |
| 2 | Device identity | Met | Own certificate per device, revocable, two drills |
| 3 | IAAA | Partly | Named roles, ACL, ACP; exceptions: lab programs use `labadmin`, Node-RED has one admin login, one InfluxDB admin token is shared by monitoring services |
| 4 | Communication security | Met, with gaps | TLS between hosts; time answer unsigned (G16); loopback and private container links are plain |
| 5 | Data management security | Partly | Validation, 30-day expiry, encrypted backups; database and VM disk not encrypted |
| 6 | Cryptographic data protection | Partly | Board flash (key, hotspot password) and `broker.key` unencrypted |
| 7 | User data privacy | Met | Only admin and audit logs hold personal data (account names, IP addresses). PDPA 2010 is used as the privacy benchmark: it regulates commercial transactions and an academic testbed is none |
| 8 | Secure configuration, no default credentials | Met | Anonymous MQTT off, SSH keys only, generated credentials; Mobius uses the MySQL account `mobius` limited to `mobiusdb` (since 30 December 2026) |
| 9 | Signed updates | Partly | Signature and rollback checks; USB flashing bypasses them without Secure Boot |
| 10 | Physical security | Yes, partly met | USB PIN and cardboard enclosure; debug interface enabled, no tamper detection |
| 11 | Hardware-based security | No, risk accepted | No secure element; eFuses not burned; G14 and G20 stay High |
| 12 | Service provision security | Not applied | Single-tenant testbed with no service provision interface |
| 13 | Integration of security policies | Not applied | No multi-vendor estate |
| 14 | Network isolation | Partly | UFW, host-only network, loopback; on Windows only the two lab networks are blocked |
| 15 | Security audit | Met, with gaps | nginx, broker and authentication logs; the laptop archive records only while the Control Panel runs |
| 16 | Vulnerability disclosure and patching | Met, with gaps | `SECURITY.md` gives the reporting steps, fix targets by severity and how each part is patched; no record of applied patches is kept |
| 17 | Logging and monitoring | Met, with gaps | Seven rules; the hash chain can be rewritten by a laptop administrator |
| 18 | Supply chain (SBOM) | Partly | Package lists captured (dpkg, pip); no automated SBOM |
| 19 | Resilience and availability | Partly | Rate limits, daily backup, 10-minute recovery objective; one VM, no recovery point objective, restore over live data not tested |
| 20 | Incident response | Partly | Playbook and two drills; no exercise interval defined |
| 21 | Pre-installation assessment | Not applied | No formal assessment; Lab 1 and Lab 6 cover part of it |
| 22 to 29 | Functional safety | Not applicable | Advisory monitoring only, no actuator |

### 7.3 Retention per data store

| Store | Retention | Set by |
|---|---|---|
| Mobius readings (`contentInstance`) | 30 days (`et`) | `src/bridge.py:136` |
| Mobius `contentInstance` made by the test scripts | 30 days since 30 December 2026; older test entries may keep the default date | test scripts |
| Mobius AEs, containers, ACPs, device settings | No expiry (default 20991231); configuration, no personal data | Mobius default |
| InfluxDB `security` bucket | 30 days | `deploy/monitoring/compose.yaml:20` |
| Backups on the VM | 30 days | `deploy/monitoring/backup.sh:9` |
| Backup copies on the laptop | 30 days | launcher at Start and Stop |
| Laptop log archive | 30 days, only while the Control Panel runs | `src/control_panel/archive.py:22` |
| Docker container logs | 3 files of 10 MB | `deploy/monitoring/compose.yaml:4` |
| nginx access log `onem2m.json` on the VM | 30 days | `deploy/platform/logrotate-greenhouse` |
| System journal on the VM | 30 days | `deploy/platform/journald-greenhouse.conf` |
| `auth.log` and `fail2ban.log` on the VM | 4 weekly files | Ubuntu `rsyslog` and `fail2ban` logrotate rules |
| `mosquitto.log` on Windows (about 22 MB a day) | Rotated at lab start and stop into a compressed file; archives deleted after 30 days. A lab that runs for weeks keeps one growing file. First live rotation on 30 December 2026 at 20:13:37: 82 MB became a 5.3 MB compressed archive | `launcher/greenhouse.ps1` (`RotateBrokerLog`), `tests/test_lab_script.py` |
| Captures and evidence files | No expiry | kept for the assessment |

Measured values: `EV/report-2026-12-30/retention.txt`. No reading with an expiry was older than 30 days at capture, so deletion of expired readings was not observed. 16 telemetry rows from tests before 30 December keep a later expiry. `operator` is refused `auth.log` and `onem2m.json` (0640); `auditor` can read them.

### 7.4 Prioritised roadmap for production

| Priority | Action | Risks and controls |
|---|---|---|
| P1 | Secure element or eFuse key, Secure Boot V2, flash encryption, on-device keys with CSR for every node, debug interface off, tamper-evident enclosure | G14, G20, G17; controls 6, 10, 11 |
| P1 | Remove unencrypted key copies from the setup package and the demo attack commands from the firmware | G01, G17 |
| P2 | OTA infrastructure: signed images from a release server, staged rollout, rollback protection | G04, G20; control 9 |
| P2 | SIEM on a separate host with write-once logs, alert on duty, web login events; rotate `mosquitto.log` also while Mosquitto runs | G05, G09, G10; controls 15, 17 |
| P2 | Disclosure and patch process (`SECURITY.md` is the start): private reporting channel, patch record, automated SBOM per release, drill interval | G04; controls 16, 18, 20 |
| P3 | Resilience: encrypted disks, second VM, recovery point objective, restore drill over live data, VLAN per device group, signed time | G08, G09, G10, G15, G16; controls 5, 14, 19 |
| P4 | Certification: assessment against the MTSFB SSP code and ETSI EN 303 645, third-party penetration test, pre-installation assessment | All, first G14 and G20; control 21 |

---

## References (IEEE)

"check" = year, version or number not confirmed from the course files.

[1] MCMC and MTSFB, *Internet of Things (IoT) - Safety, Security and Privacy Management*, MCMC MTSFB TC GXXX:2026 (draft MTSFB2511R0), 2026.
[2] MCMC and MTSFB, *Internet of Things (IoT) - Application Security Requirements*, MCMC MTSFB TC G031, year: check.
[3] MCMC and MTSFB, *Internet of Things (IoT) - Device Security Requirements*, MCMC MTSFB TC G045, year: check.
[4] MCMC and MTSFB, *Internet of Things (IoT) - Privacy Requirements*, MCMC MTSFB TC G056, year: check.
[5] ETSI, *CYBER; Cyber Security for Consumer Internet of Things: Baseline Requirements*, ETSI EN 303 645 V3.1.3, year: check.
[6] Laws of Malaysia, *Personal Data Protection Act 2010*, Act 709, as amended by the Personal Data Protection (Amendment) Act 2024, Act A1727.
[7] Laws of Malaysia, *Cyber Security Act 2024*, Act number: check.
[8] P. Cichonski, T. Millar, T. Grance and K. Scarfone, *Computer Security Incident Handling Guide*, NIST SP 800-61 Rev. 2, 2012 (revision and year: check).
[9] S. Rose, O. Borchert, S. Mitchell and S. Connelly, *Zero Trust Architecture*, NIST SP 800-207, 2020 (check).
[10] oneM2M, *Functional Architecture*, TS-0001, year: check.
[11] oneM2M, *Security Solutions*, TS-0003 (ITU-T Y.4500.3), year: check.
[12] oneM2M, *Service Layer Core Protocol Specification*, TS-0004, year: check.
[13] oneM2M, *Developer Guide: Implementing a Smart Home*, TR-0025 (title and year: check).
[14] European Union, *Cyber Resilience Act*, Regulation (EU) 2024/2847 (check).
[15] United Kingdom, *Product Security and Telecommunications Infrastructure Act 2022* (check).
[16] KU Leuven, *LINDDUN privacy threat modelling framework*, year: check.
[17] OWASP, *Threat Dragon*, version 2.6.2, year: check.
[18] UniKL MIIT, *IoT Security Mini Project: Brief and Rubrics*, IIB20804 IoT Application Security, 2026.
[19] UniKL MIIT, *Mini Project Report Template* and lab sheets 1 to 7 and 5A, IIB20804, 2026.

---

## Appendix A: Requirements Traceability Matrix

The final matrix is `docs/LAB2_RTM.md` (Part E controls, Part F SR-01 to SR-13). Test results and evidence files per requirement: table 6.1.

## Appendix B: Configuration Files

Leave out of every file: passwords, password hashes, tokens, private keys, the superuser originator name, the USB PIN, the hotspot name and password, MAC addresses, `.env` files.

| Item | Path | Leave out or note |
|---|---|---|
| Mosquitto configuration | `deploy/broker/secure.conf` | Not `baseline.conf` (insecure baseline) |
| Mosquitto ACL | `deploy/broker/acl` | |
| nginx | `deploy/platform/nginx.conf` | |
| ACP JSON | `EV/report-2026-12-30/acp.json`; rules in `deploy/platform/provision_resources.py` | Superuser originator |
| systemd: log shipper | `deploy/platform/greenhouse-logshipper.service` | |
| systemd: backup | `deploy/monitoring/greenhouse-backup.service`, `greenhouse-backup.timer` | |
| systemd: Mobius and drop-in | written by `deploy/platform/bootstrap.sh` (`deploy/platform/bootstrap.sh:88`) | Include only the unit blocks |
| SSH, sudo, fail2ban, UFW | `deploy/platform/bootstrap.sh` | Include only these blocks |
| Monitoring | `deploy/monitoring/compose.yaml`, `settings.js`, `flows.json`, `backup.sh`, `grafana/` | No `.env`, no Node-RED credential file |
| Windows firewall rules | `EV/report-2026-12-30/firewall-rules.txt` | Adapter MAC addresses |

## Appendix C: Test Logs and Pictures

Caption every picture with its date. Check logs for MAC addresses before pasting (InfluxDB `fw_block` events hold one).

| Lab | Files (under EV/) | Caption |
|---|---|---|
| 1 | lab1-baseline/*.json, *.log | Original baseline logs, December 2026 |
| 1 | lab1-recreated-2026-12-30/*.png, lab1_plain_mqtt.pcapng, nmap-*.txt | "Recreated on 30 December 2026 on a throwaway VM, not the original baseline evidence" (Mosquitto 2.0.18) |
| 3 | lab3-broker/verify-mqtt.json, lab3_tls.pcapng, lab3_psk_handshake.pcapng, psk-comparison.json, updater-live.json; g15-g19-2026-12-30/verify-mqtt.json; esp32-2026-12-30/lab3-* | Date of each run; the last two folders are 30 December |
| 4 | lab4-pre-hardening/, lab4-post-hardening/ | Before (16 December) and after (22 December) |
| 4 | lab4-roles-2026-12-30/role-tests.txt | Role tests, 30 December |
| 5 | lab5-platform/*.json; lab5-config-2026-12-30/; esp32-2026-12-30/lab5-* | ACP and mTLS tests; access-tests.txt was run on the VM against 127.0.0.1:7579 |
| 5A | lab5a-2026-12-30/*.png, newman*.txt, question*.json | "Throwaway VM, 30 December 2026" |
| 6 | lab6-threat-dragon-2026-12-30/diagram.png, report.pdf | Threat Dragon 2.6.2, 30 December |
| 7 | lab7-screenshots/01_docker_compose_services.png, 03_influxdb_data_explorer.png, 08_revocation_and_recovery.png | "Rendering of command or query output, 18 December 2026". 03 is not the Data Explorer |
| 7 | lab7-screenshots/02, 02a, 04, 05, 06, 07, 09 | Screenshots, 18 December 2026 (07: certificate inventory as of that date) |
| 7 | lab7-monitoring/*.json, *.txt | 15 to 22 December, simulators |
| 7 | esp32-2026-12-30/lab7-*; g15-g19-2026-12-30/a7-ssh-lockout.txt, board-attacks.txt, usb-pin.txt, defense-checks.json | Board and repeat runs, 30 December; this `defense-checks.json` was run in simulator mode (ESP32 mode: screens-2026-12-30/12_defense_checks.json) |
| 3, 7 | esp32-firmware7-2026-12-30/firmware-7.txt, defense-checks.json | Board firmware `greenhouse-7`: signed update, restarts, refused commands, demo attacks; Defense Checks 10 of 10 in ESP32 mode, 30 December, 23:14 to 23:22 |
| All | report-2026-12-30/ | Saved checks of 30 December: secret-scan, key-permissions, retention, web-login-checks, laptop-ports-after, firewall-rules, sensor-mismatch, normal-traffic, unit-tests, sbom-pip, sbom-dpkg, service-certificates, mysql-account, revoked-sensor02, platform-rate (.txt), acp.json; also alerts-board-attacks.jsonl, alert-a7-ssh.jsonl, architecture.png |
| All | screens-2026-12-30/ (list below) | Windows and pages of the running lab with the ESP32 board, 30 December 2026, 20:15 to 20:30 |

Files in `EV/screens-2026-12-30/` (the attack pictures carry a caption line added for the recording):

| Files | Shows |
|---|---|
| 01_control_panel_live_esp32.png, 02_control_panel_sensors.png, 03_control_panel_logs.png, 04_control_panel_system.png | Control Panel: live view with the board, sensors and bridge, broker log, VM services and containers |
| 05_grafana_login_required.png, 06_grafana_dashboard.png, 07_grafana_alerts.png, 08_grafana_certificates.png, 09_grafana_roles.png | Grafana: login page, dashboard, alert list, certificate list, user roles |
| 10_nodered_login_required.png, 11_nodered_flow.png | Node-RED: login page and monitoring flow |
| 12_defense_checks.png, 12_defense_checks.json | Defense Checks, 10 of 10 passed at 20:22, ESP32 mode |
| 13_influxdb_alerts.png | Alerts in the InfluxDB Data Explorer |
| 20_vm_services.png, 26_vm_ports.png | VM containers, services, UFW rules, listening ports and a scan of nine ports |
| 21_broker_tests.png, 22_platform_tests.png | Broker tests T1 to T7 passed; platform tests 14 of 14 |
| 23_revoked_certificate.png, 24_roles.png | Revocation list and refused `sensor02`; role and password login refusals |
| 25_unit_tests.png | `tests/run.py --all`: OK, 156 tests in 18 files |
| 30_wireshark_lab1_plaintext.png, 31_wireshark_esp32_tls.png | Readable MQTT of the recreated Lab 1 baseline; TLS 1.2 handshake of the board |
| attack_A1_alert.png to attack_A6_alert.png, lab7-attack-run-esp32.json, lab7-attack-run-esp32.mp4 | The recorded attack run of 20:18 |

## Appendix D: Incident Response Playbook and Revocation Timeline

- Playbook: `docs/INCIDENT_PLAYBOOK.md`, the six-phase table (Detect, Analyse, Contain, Eradicate, Recover, Lessons Learned) and the "ESP32 Board" steps. The broker message for a revoked certificate is "certificate verify failed".
- Timelines and end-to-end times: table 6.4.

| Phase | Board drill of 30 December |
|---|---|
| Detect | Planned drill; no alert started it. After the refusal Node-RED raised `brute-force` (`tls_failure`, source `unknown`) at 02:58:24 |
| Contain | Revoke 02:54:18, board refused 02:57:57 (3 min 39 s; the CRL was deployed by hand) |
| Eradicate | New key made on the board; old certificate stays on the CRL |
| Recover | First new reading 02:58:42 (4 min 24 s from revocation) |
| Lessons (from the measured times) | Most of the time passed between revocation and CRL deployment (02:54:18 to 02:57:40); deploying the list in the same step as revoking would shorten containment |

The drills rehearsed a stolen node; they were not triggered by the A3 alert.

---

## Appendix E: Individual Contribution Statement & Generative AI-Use Declaration

### E.1 Individual Contribution Statement

> *Per Brief §10, each member submits an independent confidential peer evaluation form in Week 14. Group marks may be adjusted by ±20% based on peer evaluation, Git history, and individual Demo Q&A / Technical Report Assessment performance.*

| Group Member | Primary Role | Key Contributions |
|---|---|---|
| **Abdul Guddus Tariq** | Group Leader — Governance, Threat Modelling & Audit | Context classification (MTSFB Clause 6.2), asset inventory (`A1`–`A12`), Lab 6 STRIDE threat model & attack tree, rubric/compliance auditing, repository hygiene, and report coordination. |
| **Ahmad Amjad Hakim Bin Roslan** | Testbed & Integration Lead | Windows Mosquitto + Ubuntu 24.04.5 VirtualBox testbed (`3072 MB / 4 cores` during the labs; 2048 MB / 3 vCPU since 24 December 2026), Python sensor simulators (`src/simulator.py`), `src/bridge.py`, Mobius 3.0.1 IN-CSE deployment, reproducible setup (`scripts/setup-all.ps1`), and operational Control Panel (`src/control_panel/`). |
| **Fadhil 'Imran bin Abd. Ghani** | Security Testing & Evidence Lead | Lab 1 insecure baseline captures, Lab 3/5 negative verification harnesses, Lab 7 attacks `A1`–`A7` execution & TTD measurements, screenshot & sanitized evidence packaging, and incident response rehearsal timeline. |
| **Dasuki Bin Luqman** | Security Controls & Traceability Lead | EC P-256 PKI & 90-day CRL lifecycle (`scripts/generate_pki.py`, `manage_crl.py`), MQTT mTLS & topic ACLs, VM hardening & RBAC (`Lab 4`), Mobius explicit ACPs & nginx CN-to-origin binding (`Lab 5`/`5A`), signed updater (`src/updater.py`), and RTM (`SR-01`–`SR-13`). |

### E.2 Generative AI-Use Declaration (Mandatory — Brief §7 & §10)

In accordance with the UniKL MIIT **IIB20804** Mini Project Brief (§7, §10), the group declares all use of generative AI tools during learning, scripting, auditing, and drafting:

| Tool / Assistant | Purpose & Scope of Use | Human Understanding & Verification Performed |
|---|---|---|
| **Agentic AI Coding Assistants** (e.g., Codex / Antigravity / LLM assistants) | Assisted with drafting and refactoring Python simulators/bridge/updater/logshipper scripts, PowerShell reproducible setup helpers (`scripts/setup-all.ps1`), nginx/Docker/Node-RED/Grafana configs, Control Panel frontend (`src/control_panel/`), and Markdown documentation structure/compliance cross-checks against course rubrics. | Every configuration, script, and security claim was inspected by team members, syntax- and unit-tested (`unittest`, `node tests/monitoring.test.cjs`), and **executed live on the group's dedicated local testbed** (`192.168.56.1` / `192.168.56.10`). All reported measurements (`nmap`, Lynis, `verify-mqtt.py`, `verify-platform.py`, `updater.py`, `A1`–`A7` InfluxDB TTDs, `fail2ban` ban, CRL revocation/recovery, and 10 Lab 7 pictures, of which `01`, `03` and `08` are renderings of command or query output) were produced by live testbed runs—not generated or estimated by AI. |

**Academic Integrity & Secrets Confirmation:**
- No test results, timestamps, packet captures, or screenshots were fabricated.
- The test of the `SR-13` disagreement rule with a disturbed real sensor was dropped, not left open. It is disclosed with the lab limitations (shared host-only IP, centralized lab PKI keygen, ~0.75 s clock offset).
- All testing was strictly confined to the group's isolated local VirtualBox host-only network (`192.168.56.0/24`).
- No private keys, passwords, API tokens, `.env` files, or raw course PDFs are committed to the public GitHub repository (`git ls-files` and full history audited with 0 leaks).

<!-- live-checkpoint -->
Checked on 25 December 2026, ESP32 status updated on 30 December 2026. Measured results are kept as recorded on their test dates. Current state: `STATE.md`.
<!-- /live-checkpoint -->
