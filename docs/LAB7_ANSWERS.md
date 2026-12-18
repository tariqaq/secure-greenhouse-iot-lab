# Lab 7 reflection answers — greenhouse project

Updated 18 December 2026 from measured Wave 3 Lab 7 testbed results (`.local/evidence/lab7-monitoring/attacks-a1-a7.json`, `revocation-drill.json`, `platform-revocation-recovery.json`, `fail2ban-a7.txt`, `influx-alerts.json`).

## Measured Attack Table (A1–A7, 18 December 2026)

| ID | Attack | Start (UTC) | Event / Preventive Result | Alert Rule & Measured TTD |
|---|---|---|---|---|
| A1 | MQTT mTLS connect without client cert (5x) | `08:16:19.376Z` | `tls_failure` ingested in **0.383 s** | Prior `brute-force` on `unknown` fired at `08:11:09.772Z` (rolling 60s window >5) |
| A2 | MQTT cross-device ACL violation (`sensor01` → `sensor02b`, 5x) | `08:13:51.486Z` | `acl_denied` ingested in **0.077 s** | `brute-force` alert in **0.552 s** (`08:13:52.038Z`) |
| A3 | Controlled telemetry rate flood (`sensor02b`, 297 msgs @ 0.05s) | `08:21:59.392Z` | Rate spike `309/min` vs `mean=12.0, sd=0.0, n=11` | Welford `rate-anomaly` alert in **58.001 s** (`08:22:57.393Z`) |
| A4 | Platform originator spoof (`bridge` cert + `Cfake`, 5x) + ACP 4103 | `08:13:54.297Z` | `cse_origin_mismatch` (`403`) + distinct `cse_denied` `4103` (**0.999 s**) | `brute-force` alert in **2.035 s** (`08:13:56.332Z`) |
| A5 | Controlled Mobius ACP modification + restore (`/Mobius/telemetry-acp`) | `08:14:00.932Z` | Mobius ACP subscription notification received | Critical `acp-changed` alert in **0.243 s** (`08:14:01.175Z`) |
| A6 | Implausible telemetry (`sensor01` temp `99.9 °C`) | `08:16:25.941Z` | Telemetry ingested (`out of [-10, 60]`) | `implausible-value` alert **`< 1 s`** (`08:16:25.187Z`; ~0.75 s host-vs-VM clock offset noted) |
| A7 | SSH failed auth (`attacker_lab7@192.168.56.10`, 5x) | `08:14:23.637Z` | `fail2ban` sshd jail banned `192.168.56.1`; unbanned after 18 s | `fail2ban_ban` event ingested in **0.277 s** (`08:14:23.914Z`) |

All 5 alert-generating rules (`brute-force` x2, Welford statistical `rate-anomaly`, critical `acp-changed`, `implausible-value`) fired cleanly under the 60-second rubric target, alongside `tls_failure` and `fail2ban_ban` event ingestion.

## Reflection Questions

1. **Which attack was hardest to detect, and what extra telemetry would help?** In our live Wave 3 run, **A3 (controlled telemetry rate flood)** had the longest TTD (**58.001 s**) because the Welford z-score detector evaluates completed 60-second rate buckets after `n >= 10` warmup intervals (`n = 11`, `rate=309/min` vs `mean=12.0`). More broadly, an authorised compromised sensor sending plausible-but-false readings within `[-10, 60] °C` would evade both ACLs and range checks. Extra telemetry that helps: paired physical sensor disagreement (`SR-13`), short-window hard rate caps alongside Welford z-score, NTP/chrony host-VM clock sync (eliminating the ~0.75 s offset seen in A6), and device health heartbeats.

2. **How would false positives from the z-score detector be reduced for 300 devices?** Maintain per-device baselines segmented by time-of-day and greenhouse zone, enforce a minimum sample count (`n >= 10`) and variance floor (preventing division-by-zero on steady sensors), require sustained consecutive anomalies (e.g., 2–3 windows) or corroboration with broker/platform errors before paging, and track per-rule alert rates in Grafana.

3. **How should monitoring itself be protected?** In our deployed stack: InfluxDB `8086` is internal-only on a Docker bridge network with a 30-day (`720h0m0s`) retention bucket; Node-RED `1880` and Grafana `3000` bind to `127.0.0.1` only (accessed via SSH tunnel), with Node-RED `adminAuth` (`401` unauth), Grafana anonymous access disabled (`401`) and RBAC enforced (`secadmin` Admin, `operator`/`auditor` Viewer — `operator` edit verified `403`); logshippers authenticate to Mosquitto `8883` with unique mTLS certs (`logshipper.crt`); and secrets live in `0600` `.env` excluded from Git. Additional production hardening: immutable off-host log shipping and dead-man's-switch heartbeat alerts.

4. **What severities and notification routes suit the rules?**
   - **Critical** (`acp-changed`, confirmed cert/origin spoofing): immediate page to `secadmin` (Incident Lead).
   - **High** (`brute-force` on A1/A2/A4, `fail2ban` ban on A7): alert to security operator (`secadmin`/`operator`) for triage and potential CRL revocation.
   - **Medium** (`implausible-value` on A6, sustained `rate-anomaly` on A3): route to greenhouse `operator` to verify sensor health/wiring.
   - **Informational** (single denied probe or routine service restart): logged to InfluxDB/Grafana dashboard without paging.


<!-- live-checkpoint -->
Current checkpoint (2026-12-18 16:33 +08:00): Wave 3 Lab 7 A1–A7 TTDs (incl. Welford A3 `58.001 s` with `n=11`, A5 `acp-changed` `0.243 s`, A2 `0.552 s`, A4 `2.035 s`, A6 `<1 s`, A7 `fail2ban_ban` `0.277 s`) & 10 high-res screenshots COMPLETE & VERIFIED.
<!-- /live-checkpoint -->
