# Lab 7 Reflection Answers & Attack Table — Smart Greenhouse Project

Updated 30 December 2026. The A1–A7 table of 18 December used simulators (`.local/evidence/lab7-monitoring/`); the run with the ESP32 board follows it.

## Measured Attack Table (A1–A7, 18 December 2026)

| ID | Attack (Testbed Only) | Start (UTC) | Event / Preventive Result | Alert Rule & Measured TTD (`< 60 s` target) |
|---|---|---|---|---|
| **A1** | MQTT mTLS connect without client cert (5×) | `08:16:19.376Z` | `tls_failure` ingested in **0.383 s** (`08:16:19.759Z`) | Prior `brute-force` on `unknown` fired at `08:11:09.772Z` (rolling 60 s window remained > 5) |
| **A2** | MQTT cross-device ACL violation (`sensor01` → `sensor02b`, 5×) | `08:13:51.486Z` | `acl_denied` ingested in **0.077 s** (`08:13:51.563Z`) | `brute-force` alert in **0.552 s** (`08:13:52.038Z`) |
| **A3** | Controlled telemetry rate flood (`sensor02b`, 297 msgs @ 0.05 s) | `08:21:59.392Z` | Rate spike `309/min` vs `mean=12.0, sd=0.0, n=11` | Welford `rate-anomaly` alert in **58.001 s** (`08:22:57.393Z`) |
| **A4** | Platform originator spoof (`bridge` cert + `Cfake`, 5×) + ACP `4103` | `08:13:54.297Z` | `cse_origin_mismatch` (`403`) + distinct `cse_denied` `4103` (**0.999 s**) | `brute-force` alert in **2.035 s** (`08:13:56.332Z`) |
| **A5** | Controlled Mobius ACP modification + restore (`/Mobius/telemetry-acp`) | `08:14:00.932Z` | Mobius ACP subscription notification (`POST /onem2m/notify`) received | Critical `acp-changed` alert in **0.243 s** (`08:14:01.175Z`) |
| **A6** | Implausible telemetry (`sensor01` temp `99.9 °C`) | `08:16:25.941Z` | Telemetry ingested (`temp=99.9C out of [-10, 60]`) | `implausible-value` alert **`< 1 s`** (`08:16:25.187Z`; ~0.75 s host-vs-VM clock offset noted) |
| **A7** | SSH failed auth (`attacker_lab7@192.168.56.10`, 5×) | `08:14:23.637Z` | `fail2ban` sshd jail banned `192.168.56.1`; `fail2ban_ban` ingested in **0.277 s** (`08:14:23.914Z`); unbanned after 18 s | `brute-force` (`ssh_auth_failure`) alert **`< 1 s`** (`08:14:23.599Z` in `influx-alerts.json`; ~0.04 s host-vs-VM clock offset noted) |

All four alert rules of that run (`brute-force` on A2/A4/A7, Welford statistical `rate-anomaly` on A3, critical `acp-changed` on A5, and `implausible-value` on A6) fired cleanly under the 60-second rubric target, alongside `tls_failure` (A1) and `fail2ban_ban` (A7) event ingestion.

## Run with the ESP32 Board (30 December 2026)

Seconds from the start of the attack to the alert on the Control Panel, measured with one clock (`.local/evidence/esp32-2026-12-30/lab7-attacks.json`).

| ID | Attack | Result |
|---|---|---|
| A1 | No client certificate | 0.5 s |
| A2 | The board writes to the topic of `sensor02b` | 0.38 s |
| A3 | Message flood from the board (20 per second for 30 s) | `rate-anomaly` in 28 s (567 messages/min; an earlier run: 48 s, 612 messages/min). The rule runs once a minute |
| A4 | oneM2M origin mismatch | 1.7 s |
| A5 | ACP change | 0.49 s |
| A6 | The board sends 99.9 °C | 0.06 s (also raises `sensor-mismatch`) |
| A7 | SSH failed logins | 6 tries as `attacker_lab7` from the laptop, the first at 19:01:31.1 (local time). `brute-force` alert at 19:01:32 (5 failures in 60 s); `fail2ban` banned `192.168.56.1` at 19:01:32.751, about 1.6 s after the first try. A one-time timer on the VM lifted the ban at 19:02:16; afterwards no address was banned and SSH worked. The protection was never switched off. The ban also cut the SSH tunnel to Grafana and Node-RED until the next **Start** |

Defense Checks passed 10 of 10 with the board connected.

The A2, A3 and A6 attacks from the board were repeated later the same day with firmware `greenhouse-5`: writing to the other topic was denied by the ACL and raised `brute-force`; the flood was cut by the rate limit and raised `rate-anomaly` (615 messages/min); the fake reading raised `implausible-value` and `sensor-mismatch`.

Node-RED now has seven alert rules: `brute-force`, `rate-anomaly`, `acp-changed`, `implausible-value`, `disk-full`, `sensor-mismatch` and `sensor-stale`.

- `sensor-stale`: no readings for two minute ticks in a row. It is also raised when a simulator is stopped on purpose. Live test: raised once at 02:37:37, 2 min 9 s after the board was switched off (30 December 2026).
- `sensor-mismatch` also warns "second sensor not answering".
- Board revocation drill: done on 30 December 2026 with the real board. Certificate revoked and list deployed; Mosquitto refused the board from 02:57:57 (last reading 02:57:47), `sensor02b` kept sending. New key made on the board, new certificate installed, first reading at 02:58:42. Recovery took 8 s, counted from the start of the key change. The revoked certificate stays on the list.

## Reflection Questions (Section 10)

1. **Which attack was hardest to detect, and what extra telemetry would help?**  
   In our live Wave 3 run, **A3 (controlled telemetry rate flood)** had the longest TTD (**58.001 s**) because the Welford z-score detector evaluates completed 60-second rate buckets after `n >= 10` warmup intervals (`n = 11`, `rate=309/min` vs `mean=12.0`). More broadly, an authorised compromised sensor sending plausible-but-false readings within `[-10, 60] °C` at the normal cadence would evade ACLs, range checks, and rate statistics. Extra telemetry that helps: paired physical sensor disagreement (`SR-13`), short-window hard rate caps alongside Welford z-score (the bridge now limits each device to 1 message per second, burst 10), NTP/chrony host-VM clock sync (eliminating the ~0.04–0.75 s offset seen in A6/A7), and device health heartbeats.

2. **How would false positives from the z-score detector be reduced for 300 devices?**  
   Maintain per-device or peer-group baselines segmented by greenhouse zone and time-of-day, enforce a minimum sample count (`n >= 10`) and variance floor (preventing division-by-zero on steady sensors), require sustained consecutive anomalies (e.g., 2–3 windows) or corroboration with broker/platform errors before paging, and track per-rule alert rates in Grafana to tune thresholds empirically.

3. **How should monitoring itself be protected?**  
   In our deployed stack: InfluxDB `8086` is internal-only on a Docker `private` network with a 30-day (`720h0m0s`) retention bucket; Node-RED `1880` and Grafana `3000` bind to `127.0.0.1` only (accessed via key-only SSH tunnel), with Node-RED `adminAuth` (`401` unauth), Grafana anonymous access disabled (`401`) and RBAC enforced (`secadmin` Admin, `operator`/`auditor` Viewer — `operator` edit verified `403`); logshippers authenticate to Mosquitto `8883` with unique mTLS certs (`logshipper.crt`); secrets live in `0600` `.env` excluded from Git; and `deploy/monitoring/backup.sh` creates InfluxDB + MySQL backups with 30-day pruning. Since 25 December 2026 each backup is one encrypted file (`0640`, folder `0750`), and the Control Panel keeps a hash-chained event archive on the laptop (`python src/control_panel/archive.py verify`). Additional production hardening: write-once log storage on a separate host and dead-man's-switch heartbeat alerts.

4. **What severities and notification routes suit the rules?**
   - **Critical** (`acp-changed`, confirmed cert/origin spoofing): immediate page/push to `secadmin` (Incident Lead).
   - **High** (`brute-force` on A1/A2/A4/A7, `fail2ban_ban`, `implausible-value`): real-time alert to security operator (`secadmin`/`operator`) for triage and potential CRL revocation.
   - **Medium** (sustained `rate-anomaly` on A3): route to greenhouse `operator` to verify sensor health/wiring before revocation.
   - **Warning** (`sensor-mismatch`, `sensor-stale`): `operator` checks the sensor, wiring and power.
   - **Disk (`disk-full`):** warning from 80 %, critical from 90 %: `operator` frees space before ingestion stops.
   - **Informational** (single denied probe, normal `tls_connect`, or routine service restart): logged to InfluxDB/Grafana dashboard without paging to avoid alert fatigue.

<!-- live-checkpoint -->
Checked on 25 December 2026, ESP32 path on 30 December 2026. Measured results are kept as recorded on their test dates. Current state: `STATE.md`.
<!-- /live-checkpoint -->
