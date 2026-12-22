# Monitoring Deployment (Verified — Wave 3)

This isolated lab stack runs **Node-RED 5.0.10**, **InfluxDB 2.7** (`720h0m0s` / 30-day retention), and **Grafana 11.4.0** on the Ubuntu Server VM (`192.168.56.10`, fixed 3072 MB RAM / 4 vCPU). InfluxDB has no host port (`private` internal Docker network); Node-RED (`127.0.0.1:1880`) and Grafana (`127.0.0.1:3000`) bind exclusively to VM loopback and are accessed via key-only SSH port-forwarding.

## Deployment & Security Controls

1. **Secrets & Environment (`.env`)**: Copy `.env.example` to `.env`, replace every placeholder with distinct strong credentials and random tokens, set `chmod 0600 .env`, and keep `.env` excluded from Git. `scripts/setup-all.ps1 -Phase monitoring` automates `.env` generation using exact variable names (`INFLUX_USERNAME`, `INFLUX_PASSWORD`, `INFLUX_ORG`, `INFLUX_BUCKET`, `INFLUX_TOKEN`, `GRAFANA_USER`, `GRAFANA_PASSWORD`, `DASHBOARD_PKI_DIR`, `NODE_RED_ADMIN_USER`, `NODE_RED_ADMIN_HASH`, `NODE_RED_CREDENTIAL_SECRET`).
2. **Start Stack**: Run `docker compose up -d` from `~/monitoring`. Note that changing `DOCKER_INFLUXDB_INIT_*` variables does not reinitialize an existing `influx-data` volume.
3. **Authentication & RBAC**:
   - Node-RED `adminAuth` (`settings.js`) requires login (`GET /flows` -> `401` unauthenticated).
   - Grafana disables anonymous access and self-signup (`GET /api/org/users` -> `401` unauthenticated) and enforces least-privilege RBAC (`secadmin` Admin, `operator` Viewer read `200`/edit `403`, `auditor` Viewer).
   - Provisioned datasource (`Greenhouse InfluxDB`, Flux, `http://influxdb:8086`, bucket `security`) and 7-panel dashboard (`Greenhouse security monitoring`, `uid: greenhouse`) load automatically on startup.

## Multi-Layer Ingestion & Detection Flows (`flows.json`)

- **Gateway MQTT (`secmon/+/events`)**: Windows Mosquitto (`src/logshipper.py`) and Ubuntu host (`greenhouse-logshipper.service` for `sshd`/`ufw`/`fail2ban`) ship classified JSON events over mTLS `:8883` (`logshipper.crt`). Node-RED subscribes with `dashboard.crt` (`DASHBOARD_PKI_DIR` mounted `:ro` at `/pki`).
- **Platform Nginx (`/logs/nginx/onem2m.json`)**: Polled every 2 s (`:ro` mount of `/var/log/nginx`) to classify `tls_no_client_cert`, `cse_denied` (`4103`), `cse_origin_mismatch` (`403`), `cse_acp_change`, and `cse_delete`.
- **Platform Mobius Notifications (`POST /onem2m/notify`)**: Replies `HTTP 200` + `X-M2M-Rsc: 2000`, ignores `vrq: true` verification handshakes, and raises critical `acp-changed` alerts on Mobius ACP subscription updates.
- **Telemetry Stream (`greenhouse/+/telemetry`)**: Tracks per-device message rates on 60-second ticks (including zero-count intervals for known devices), evaluates Welford z-score `rate-anomaly` after `n >= 10` warmup intervals (`count > mean + 3*sd`), and raises `implausible-value` alerts outside `[-10, 60] °C`.
- **Brute-Force Correlation**: Emits `brute-force` alert on the 5th auth/TLS/ACL/SSH/origin/ACP failure per `source` within a rolling 60-second window.
- **InfluxDB Measurements**: Writes normalized `secevents` (`type`, `source`, `identity`, `layer`, `count`, `detail`), `alerts` (`rule`, `severity`, `source`, `count`, `detail`), and `rates` (`device`, `count`) to bucket `security` (`720h0m0s` / 30-day retention).
- **Offline Verification**: `node tests/monitoring.test.cjs` and `.local/Scripts/python.exe -m unittest tests/test_logshipper.py` validate all classification, brute-force, `vrq`, nginx `4103`-before-`403`, and Welford z-score logic.

## Retention & Backups (`backup.sh`)

- **InfluxDB Retention**: `security` bucket verified live at `720h0m0s` (30 days, `SR-06`).
- **Automated Backups**: `deploy/monitoring/backup.sh` creates timestamped `0700`/`0600` backups under `/home/labadmin/backups/<UTC>/` containing:
  - `influxdb-security.tar.gz` (`influx backup` of org `greenhouse` / bucket `security` via `monitoring-influxdb-1`), and
  - `mobiusdb.sql.gz` (`mysqldump --single-transaction` using `MYSQL_PWD` loaded from `/etc/greenhouse/mobius-secret.json` without exposing credentials on the command line or stdout).
  - Automatically prunes backup snapshots older than `RETENTION_DAYS` (default `30`).
- **Manual / Cron Usage on VM**:
  ```bash
  sudo bash /home/labadmin/monitoring/backup.sh
  # Optional daily cron at 02:30:
  # 30 2 * * * root /bin/bash /home/labadmin/monitoring/backup.sh >/var/log/greenhouse-backup.log 2>&1
  ```

<!-- live-checkpoint -->
Current checkpoint (2026-12-22): Monitoring stack verified live on Ubuntu VM (`192.168.56.10`, Node-RED `5.0.10`, InfluxDB `2.7` `720h0m0s`, Grafana `11.4.0`). Wave 3 A1–A7 TTDs verified `< 60 s` (A5 `0.243 s`, A2 `0.552 s`, A6 `< 1 s`, A7 `brute-force` `< 1 s` + `fail2ban_ban` `0.277 s`, A4 `2.035 s` + `4103` `0.999 s`, A3 Welford `58.001 s` `n=11`, A1 `tls_failure` `0.383 s`), and `deploy/monitoring/backup.sh` live-tested. Update (2026-12-23 02:08 +08:00): docs synced to the live system (Mosquitto 2.1.2, Node-RED 5.0.10 pinned on the VM, Mobius on `*:7579` behind UFW, Lynis 59 → 63, `verify-mqtt` 9/9, `verify-platform` 12/12).
<!-- /live-checkpoint -->
