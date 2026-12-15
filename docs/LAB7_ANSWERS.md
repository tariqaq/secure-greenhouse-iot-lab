# Lab 7 reflection answers — greenhouse project

Updated 16 December 2026 from measured Lab 7 testbed results (`.local/evidence/lab7-monitoring/attacks-a1-a7.json`, `revocation-drill.json`, `platform-revocation-recovery.json`, `fail2ban-a7.txt`).

## Measured Attack Table (A1–A7)

| ID | Attack | Start (UTC) | Event / Preventive Result | Alert Rule & TTD |
|---|---|---|---|---|
| A1 | MQTT mTLS connect without client cert (5x) | `17:46:04.431Z` | `tls_failure` ingested in **1.327 s** | Prior `brute-force` on `unknown` fired at `17:44:47Z` |
| A2 | MQTT cross-device ACL violation (`sensor01` → `sensor02`, 5x) | `17:46:10.998Z` | `acl_denied` ingested in **1.291 s** | `brute-force` alert in **2.279 s** |
| A3 | Telemetry rate flood (`sensor02`, 50 msgs @ 0.05s) | `17:46:14.320Z` | Recorded in InfluxDB `rates` (`max_rate_count: 50`) | Welford `rate-anomaly` pending `n >= 10` 60s warmup buckets |
| A4 | Platform originator spoof (`dashboard` cert + `Cbridge`, 5x) | `17:46:18.816Z` | `cse_origin_mismatch` (`403`) in **1.525 s** | `brute-force` alert in **3.545 s** |
| A5 | Unauthorized ACP PUT `/Mobius/telemetry-acp` | `17:46:21.354Z` | Blocked by Mobius (`HTTP 403 / RSC 4103`), logged `cse_denied` | Preventive block (no ACP modification occurred) |
| A6 | Implausible telemetry (`sensor01` temp `99.9 °C`) | `17:46:22.934Z` | Telemetry ingested | `implausible-value` alert in **1.080 s** |
| A7 | SSH failed auth (`invaliduser@192.168.56.10`, 5x) | `17:46:39.488Z` | `fail2ban` sshd jail banned `192.168.56.1` (`Total failed: 5`) | Active preventive containment (`fail2ban-a7.txt`) |

## Reflection Questions

1. **Which attack was hardest to detect, and what extra telemetry would help?** In our live run, **A3 (telemetry rate flood)** was hardest to alert on immediately because the Welford z-score detector requires `n >= 10` completed 60-second baseline buckets before computing a meaningful standard deviation (7 buckets were observed at test time, though the spike of 50 msgs was recorded in `rates`). More broadly, an authorised compromised sensor sending plausible-but-false readings within `[-10, 60] °C` would evade both ACLs and range checks. Extra telemetry that helps: paired physical sensor disagreement (`SR-13`), short-window hard rate caps alongside Welford z-score, and device health/uptime heartbeats.

2. **How would false positives from the z-score detector be reduced for 300 devices?** Maintain per-device baselines segmented by time-of-day and greenhouse zone, enforce a minimum sample count (`n >= 10`) and variance floor (preventing division-by-zero on steady sensors), require sustained consecutive anomalies (e.g., 2–3 windows) or corroboration with broker/platform errors before paging, and track per-rule alert rates in Grafana.

3. **How should monitoring itself be protected?** In our deployed stack: InfluxDB `8086` is internal-only on a Docker bridge network with a 30-day (`720h0m0s`) retention bucket; Node-RED `1880` and Grafana `3000` bind to `127.0.0.1` only (accessed via SSH tunnel), with Node-RED `adminAuth` (`401` unauth), Grafana anonymous access disabled (`401`) and RBAC enforced (`secadmin` Admin, `operator`/`auditor` Viewer — `operator` edit verified `403`); logshippers authenticate to Mosquitto `8883` with unique mTLS certs (`logshipper.crt`); and secrets live in `0600` `.env` excluded from Git. Additional production hardening: immutable off-host log shipping and dead-man's-switch heartbeat alerts.

4. **What severities and notification routes suit the rules?**
   - **Critical** (`acp-changed`, confirmed cert/origin spoofing): immediate page to `secadmin` (Incident Lead).
   - **High** (`brute-force` on A1/A2/A4, `fail2ban` ban on A7): alert to security operator (`secadmin`/`operator`) for triage and potential CRL revocation.
   - **Medium** (`implausible-value` on A6, sustained `rate-anomaly` on A3): route to greenhouse `operator` to verify sensor health/wiring.
   - **Informational** (single denied probe or routine service restart): logged to InfluxDB/Grafana dashboard without paging.


## Checkpoint — 16 December 2026

Current execution status and exact resume steps are in the repository root RESUME.md and STATE.md. VM allocation is fixed at3072MB RAM and4cores. Two virtual random-data sensors are the authorized current setup. Baseline broker/simulator probes passed; platform and monitoring deployment, live security tests and Lab7 completion remain pending. This document describes plans or analysis unless an observed result is explicitly identified.

<!-- live-checkpoint -->
Current checkpoint (2026-12-16 01:53 +08:00): Lab 7 reflection answers and measured A1–A7 attack table COMPLETE & VERIFIED from live InfluxDB/fail2ban evidence.
<!-- /live-checkpoint -->
