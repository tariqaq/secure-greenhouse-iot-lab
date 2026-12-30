# Lab 7: Monitoring and Incident Response — Smart Greenhouse Project

Updated 30 December 2026. The main attack table is the run of 30 December with the ESP32 board and simulators. A second run with the board was recorded on screen the same evening. The run of 18 December (simulators only) was the first run.

## Monitoring Stack

| Part | Where | Job |
|---|---|---|
| Log shippers (`src/logshipper.py`) | Windows laptop and Ubuntu VM | Send broker and host events to Mosquitto over mutual TLS, each with its own certificate |
| nginx log and ACP subscriptions | Ubuntu VM | Platform events: refusals and access policy changes |
| Node-RED 5.0.10 | `127.0.0.1:1880` | Reads the events and telemetry and raises the alerts |
| InfluxDB 2.7 | Internal Docker network only | Stores events and alerts for 30 days |
| Grafana 11.4.0 | `127.0.0.1:3000` | Dashboard with accounts `secadmin`, `operator` and `auditor` |
| Control Panel | `127.0.0.1:8788` | Shows events and alerts live and keeps a hash-chained log copy on the laptop |

Files: `deploy/monitoring/` (compose file, Node-RED flows, Grafana dashboard, backup script).

## Attack Table: Run with the ESP32 Board (30 December 2026)

All times are local (+08:00) on the laptop clock. TTD is from the start of the attack to the alert on the Control Panel. Sources: `.local/evidence/esp32-2026-12-30/lab7-attacks.json` (A1 to A6); `.local/evidence/g15-g19-2026-12-30/a7-ssh-lockout.txt` (A7); alert lines in `.local/log-archive/2026-12-29.jsonl` (lines 181, 187, 190, 192, 198, 212) and `2026-12-30.jsonl` (line 183), which are dated in UTC.

| ID | Attack | Start | Alert | TTD | Alert rule |
|---|---|---|---|---|---|
| A1 | 6 connections without a client certificate | 02:25:25 | 02:25:25.8 | 0.5 s | `brute-force` (`tls_failure`) |
| A2 | The board writes to the topic of `sensor02b`, 5 times | 02:25:30 | 02:25:31.3 | 0.38 s | `brute-force` (`acl_denied`) |
| A3 | Message flood from the board, 20 per second for 30 s | 02:34:09 | 02:34:37.3 | 27.85 s | `rate-anomaly` (567/min, mean 11.7, sd 2.3, n = 12) |
| A4 | Dashboard certificate claims to be `Cbridge`, 5 times | 02:25:38 | 02:25:39.9 | 1.7 s | `brute-force` (`cse_origin_mismatch`) |
| A5 | Access policy written again | 02:26:52 | 02:26:52.6 | 0.49 s | `acp-changed` |
| A6 | The board sends 99.9 °C, 3 times | 02:26:10 | 02:26:10.2 | 0.06 s | `implausible-value` (also `sensor-mismatch`) |
| A7 | 6 SSH logins as `attacker_lab7` from the laptop | 19:01:31.1 | 19:01:32.2 | about 1.0 s | `brute-force` (`ssh_auth_failure`) |

- All seven raised an alert in under 60 s.
- A3: the flood ran for 30 s, not the 2 minutes of the sheet; the rule counts per minute, and 30 s was enough to pass the threshold. An earlier board run alerted after 48 s (612 messages/min).
- A7: `fail2ban` banned `192.168.56.1` at 19:01:32.751, about 1.6 s after the first try. A one-time timer on the VM lifted the ban at 19:02:16; afterwards no address was banned and SSH worked. The protection was never switched off. The ban also cut the SSH tunnel to Grafana and Node-RED until the next **Start**.
- Defense Checks passed 10 of 10 with the board connected (again at 20:22, `.local/evidence/screens-2026-12-30/12_defense_checks.json`).
- Normal traffic, 30 December 19:08 to 19:38: 720 readings (360 for each sensor), no alert (`.local/evidence/report-2026-12-30/normal-traffic.txt`).
- A2, A3 and A6 were repeated the same evening with firmware `greenhouse-5`: ACL denial and `brute-force`; rate limit drops and `rate-anomaly` (615 messages/min); `implausible-value` and `sensor-mismatch` (`.local/evidence/g15-g19-2026-12-30/board-attacks.txt`).
- The lab sheet's monitoring requirement (SR-05 there) is `SR-10` in the project RTM.

## Recorded Run (30 December 2026, 20:18, ESP32 board)

The board ran as `sensor01`, the simulator as `sensor02b`. Source: `.local/evidence/screens-2026-12-30/lab7-attack-run-esp32.json`. Screen recording: `lab7-attack-run-esp32.mp4` (pauses shortened). One picture for each alert: `attack_A1_alert.png` to `attack_A6_alert.png`, in the same folder.

| ID | Attack | Start | Alert rule | TTD |
|---|---|---|---|---:|
| A1 | 6 connections without client certificate | 20:18:51.721 | `brute-force` | 0.43 s |
| A2 | Board writes to the topic of `sensor02b`, 5 times | 20:19:19.160 | `brute-force` | 0.08 s |
| A3 | Board flood, 20 messages/s for 30 s | 20:19:25.501 | `rate-anomaly` (124/min, mean 12.5, sd 1.8, n 32) | 8.80 s |
| A4 | `dashboard` certificate claims to be `Cbridge`, 5 times | 20:19:04.649 | `brute-force` | 1.44 s |
| A5 | Access policy written again | 20:19:12.167 | `acp-changed` | 0.79 s |
| A6 | Board sends 99.9 °C, 3 times | 20:18:58.451 | `implausible-value` | 0.01 s |

The rate rule runs once a minute, so the A3 time depends on when the flood starts. The same run at 20:15 gave A3 45.98 s and under 2 s for the others; its times were not kept as a file. A7 was not repeated in either run. The Grafana alert list (`07_grafana_alerts.png`) and the InfluxDB Data Explorer (`13_influxdb_alerts.png`) show the alerts.

## First Run (A1–A7, 18 December 2026, simulators)

Times are UTC. The attack start was taken on the Windows host and the event and alert times on the VM, and the two clocks differ. This is why the A6 and A7 alert times are slightly before the start (about 0.75 s and 0.04 s). Source: `.local/evidence/lab7-monitoring/attacks-a1-a7.json`.

| ID | Attack (Testbed Only) | Start (UTC) | Event / Preventive Result | Alert Rule & Measured TTD (`< 60 s` target) |
|---|---|---|---|---|
| **A1** | MQTT mTLS connect without client cert (5×) | `08:16:19.376Z` | `tls_failure` ingested in **0.383 s** (`08:16:19.759Z`) | Prior `brute-force` on `unknown` fired at `08:11:09.772Z` (rolling 60 s window remained > 5) |
| **A2** | MQTT cross-device ACL violation (`sensor01` → `sensor02b`, 5×) | `08:13:51.486Z` | `acl_denied` ingested in **0.077 s** (`08:13:51.563Z`) | `brute-force` alert in **0.552 s** (`08:13:52.038Z`) |
| **A3** | Controlled telemetry rate flood (`sensor02b`, 297 msgs @ 0.05 s) | `08:21:59.392Z` | Rate spike `309/min` vs `mean=12.0, sd=0.0, n=11` | Welford `rate-anomaly` alert in **58.001 s** (`08:22:57.393Z`) |
| **A4** | Platform originator spoof (`bridge` cert + `Cfake`, 5×) + ACP `4103` | `08:13:54.297Z` | `cse_origin_mismatch` (`403`) + distinct `cse_denied` `4103` (**0.999 s**) | `brute-force` alert in **2.035 s** (`08:13:56.332Z`) |
| **A5** | Controlled Mobius ACP modification + restore (`/Mobius/telemetry-acp`) | `08:14:00.932Z` | Mobius ACP subscription notification (`POST /onem2m/notify`) received | Critical `acp-changed` alert in **0.243 s** (`08:14:01.175Z`) |
| **A6** | Implausible telemetry (`sensor01` temp `99.9 °C`) | `08:16:25.941Z` | Telemetry ingested (`temp=99.9C out of [-10, 60]`) | `implausible-value` alert **`< 1 s`** (`08:16:25.187Z`; ~0.75 s host-vs-VM clock offset noted) |
| **A7** | SSH failed auth (`attacker_lab7@192.168.56.10`, 5×) | `08:14:23.637Z` | `fail2ban` sshd jail banned `192.168.56.1`; `fail2ban_ban` ingested in **0.277 s** (`08:14:23.914Z`); unbanned after 18 s | `brute-force` (`ssh_auth_failure`) alert **`< 1 s`** (`08:14:23.599Z` in `influx-alerts.json`; ~0.04 s host-vs-VM clock offset noted) |

In this run A1 raised no new alert: `brute-force` for the source `unknown` had already fired at 08:11:09 and the count stayed above 5. The 0.383 s is the time to ingest the event, not a time to detect by alert. For A7 the 0.277 s is the `fail2ban` ban event.

## Alert Rules

Node-RED, node "Detect attacks" in `deploy/monitoring/flows.json`. Seven rules.

| Rule | Exact trigger | Window and repeat | Severity | Limits |
|---|---|---|---|---|
| `brute-force` | 5th failure from one source (TLS, ACL, SSH, origin mismatch, `4103` and certificate refusals) | Sliding 60 s. Fires only when the count is exactly 5 | high | No second alert while the count stays above 5. All broker TLS failures share the source `unknown` |
| `rate-anomaly` | Messages of one device in a minute, minus 0.5, above mean + 3 × sd (sd at least 1.5) | Checked every 60 s; needs 10 learned minutes; a rate that stays high alerts again after 60 minutes | medium | Up to about 60 s delay. No alert before 10 learned minutes, also after a Node-RED restart. Idle and high minutes are not learned |
| `acp-changed` | Notification from an ACP subscription, or an ACP change in the nginx log | Each event | critical | Seen only for ACPs with a subscription or changes through nginx |
| `implausible-value` | Temperature below -10 or above 60 °C | Each message, no warm-up | high | Temperature only; plausible false values pass |
| `disk-full` | VM log shipper reports the disk at 80 % (warning) or 90 % (critical) | When a level is crossed, then hourly; checked every 60 s | warning or critical | VM disk only |
| `sensor-mismatch` | 3 readings in a row with temperatures more than 2 °C apart, or humidity more than 10 %RH from the measured gap of 16; or 3 board readings without the second sensor | Disagreement repeats hourly | warning | Gap measured for this one board; tested with crafted readings, not a disturbed real sensor |
| `sensor-stale` | No readings from a device for two 60 s ticks in a row | Once for each outage | warning | 1 to 2 minutes delay; also raised when a simulator is stopped on purpose; knows only devices seen since Node-RED started |

The counters are held in Node-RED memory and start again after a restart. A1 to A7 exercise four rules (`brute-force`, `rate-anomaly`, `acp-changed`, `implausible-value`). `sensor-stale` was tested live: raised at 02:37:37, 2 min 9 s after ESP32 mode was switched off (relay closed) (30 December 2026).

**Screenshots:** images `01`, `03` and `08` in `.local/evidence/lab7-screenshots/` are renderings of command or query output, not screenshots of a user interface. The other images show the state of 18 December. Pictures of the evening of 30 December are in `.local/evidence/screens-2026-12-30/`: Control Panel, Grafana, Node-RED, InfluxDB and the test windows.

**Revocation drill with the board (30 December 2026):** revoked at 02:54:18; refused by the broker from 02:57:57 (`certificate verify failed`) after the list was deployed; new key and certificate; first reading at 02:58:42. `sensor02b` kept sending. Timeline: `docs/INCIDENT_PLAYBOOK.md`.

## Incident Response and Revocation

The playbook follows the six phases of NIST SP 800-61: detect, analyse, contain, eradicate, recover and lessons learned. Steps, roles, commands and the full timelines: [INCIDENT_PLAYBOOK.md](INCIDENT_PLAYBOOK.md).

Containment is layered: revoke the certificate and deploy the list to Mosquitto and nginx, then remove the device from the broker ACL and the Mobius access policies. Both drills were planned; no alert started them.

| Drill | Result |
|---|---|
| `sensor02` as a stolen node (15 December 2026) | Replaced by `sensor02b`, delivering again 6.35 s after the broker revocation; platform restored 4 min 29 s after the broker step |
| `sensor02` checked again (30 December 2026) | Refused on 8883 and on 8443 (`HTTP 400`) (`.local/evidence/report-2026-12-30/revoked-sensor02.txt`) |
| ESP32 board (30 December 2026) | Refused after the list was deployed; new key and certificate; readings back 4 min 24 s after the revocation and 8 s after the start of the key change. `sensor02b` kept sending |

A revocation has no effect until the list is deployed: the revoked board still delivered a reading 3 min 29 s after the revocation.

## Reflection Questions (Section 10)

1. **Which attack was hardest to detect, and what extra telemetry would help?**  
   **A3, the message flood.** It took 58.001 s in the first run (`n = 11`, 309/min against a mean of 12.0) and 27.85 s in the board run, because the rule is checked once a minute. Harder than any of A1 to A7 would be a compromised sensor that sends false but plausible values within -10 to 60 °C at the normal rate: the ACL, the range check and the rate rule do not see it. Extra telemetry that helps: the comparison of two physical sensors (`SR-13`), a hard rate cap beside the z-score (the bridge limits each device to 1 message per second, burst 10), synchronised clocks of host and VM, and device health heartbeats.

2. **How would false positives from the z-score detector be reduced for 300 devices?**  
   Maintain per-device or peer-group baselines segmented by greenhouse zone and time-of-day, enforce a minimum sample count (`n >= 10`) and variance floor (preventing division-by-zero on steady sensors), require sustained consecutive anomalies (e.g., 2–3 windows) or corroboration with broker/platform errors before paging, and track per-rule alert rates in Grafana to tune thresholds empirically.

3. **How should monitoring itself be protected?**  
   In our deployed stack: InfluxDB `8086` is internal-only on a Docker `private` network with a 30-day (`720h0m0s`) retention bucket; Node-RED `1880` and Grafana `3000` bind to `127.0.0.1` only (accessed via key-only SSH tunnel), with Node-RED `adminAuth` (`401` unauth), Grafana anonymous access disabled (`401`) and RBAC enforced (`secadmin` Admin, `operator`/`auditor` Viewer ; `operator` and `auditor` edits return `403`, saved in `.local/evidence/report-2026-12-30/web-login-checks.txt`; screenshot `06` shows the roles); logshippers authenticate to Mosquitto `8883` with their own mTLS certificates (`logshipper` on Windows, `logshipper-vm` on the VM); secrets live in `0600` `.env` excluded from Git; and `deploy/monitoring/backup.sh` creates InfluxDB + MySQL backups with 30-day pruning. The nginx access log and the journal are kept 30 days, `auth.log` and `fail2ban.log` 4 weekly files, and `mosquitto.log` on Windows is rotated at lab start and stop, archives deleted after 30 days (`.local/evidence/report-2026-12-30/retention.txt`, `log-rotation.txt`). Since 25 December 2026 each backup is one encrypted file (`0640`, folder `0750`), and the Control Panel keeps a hash-chained event archive on the laptop (`python src/control_panel/archive.py verify`). Additional production hardening: write-once log storage on a separate host and dead-man's-switch heartbeat alerts.

4. **What severities and notification routes suit the rules?**
   - **Critical** (`acp-changed`, confirmed cert/origin spoofing): immediate page/push to `secadmin` (Incident Lead).
   - **High** (`brute-force` on A1/A2/A4/A7, `fail2ban_ban`, `implausible-value`): real-time alert to security operator (`secadmin`/`operator`) for triage and potential CRL revocation.
   - **Medium** (sustained `rate-anomaly` on A3): route to greenhouse `operator` to verify sensor health/wiring before revocation.
   - **Warning** (`sensor-mismatch`, `sensor-stale`): `operator` checks the sensor, wiring and power.
   - **Disk (`disk-full`):** warning from 80 %, critical from 90 %: `operator` frees space before ingestion stops.
   - **Informational** (single denied probe, normal `tls_connect`, or routine service restart): logged to InfluxDB/Grafana dashboard without paging to avoid alert fatigue.

<!-- live-checkpoint -->
Checked on 30 December 2026. Measured results are kept as recorded on their test dates. Current state: `STATE.md`.
<!-- /live-checkpoint -->
