# Monitoring Deployment (Verified — Wave 3)

This isolated lab stack runs **Node-RED 5.0.10**, **InfluxDB 2.7** (`720h0m0s` / 30-day retention), and **Grafana 11.4.0** on the Ubuntu Server VM (`192.168.56.10`, fixed 2048 MB RAM / 3 vCPU). InfluxDB has no host port (`private` internal Docker network); Node-RED (`127.0.0.1:1880`) and Grafana (`127.0.0.1:3000`) bind exclusively to VM loopback and are accessed via key-only SSH port-forwarding (bound to `127.0.0.1` on the host). Memory limits: InfluxDB 384 MB, Node-RED and Grafana 256 MB each, with 200 PIDs each.

## Deployment & Security Controls

1. **Secrets & Environment (`.env`)**: Copy `.env.example` to `.env`, replace every placeholder with distinct strong credentials and random tokens, set `chmod 0600 .env`, and keep `.env` excluded from Git. `scripts/setup-all.ps1 -Phase monitoring` automates `.env` generation using exact variable names (`INFLUX_USERNAME`, `INFLUX_PASSWORD`, `INFLUX_ORG`, `INFLUX_BUCKET`, `INFLUX_TOKEN`, `GRAFANA_USER`, `GRAFANA_PASSWORD`, `DASHBOARD_PKI_DIR`, `NODE_RED_ADMIN_USER`, `NODE_RED_ADMIN_HASH`, `NODE_RED_CREDENTIAL_SECRET`).
2. **Start Stack**: Run `sudo docker compose up -d` from `~/monitoring`. Note that changing `DOCKER_INFLUXDB_INIT_*` variables does not reinitialize an existing `influx-data` volume.
3. **Authentication & RBAC**:
   - Node-RED `adminAuth` (`settings.js`) requires login (`GET /flows` -> `401` unauthenticated).
   - Grafana disables anonymous access and self-signup (`GET /api/org/users` -> `401` unauthenticated) and enforces least-privilege RBAC (`secadmin` Admin, `operator` Viewer read `200`/edit `403`, `auditor` Viewer).
   - Provisioned datasource (`Greenhouse InfluxDB`, Flux, `http://influxdb:8086`, bucket `security`) and 7-panel dashboard (`Greenhouse security monitoring`, `uid: greenhouse`) load automatically on startup.

### Updating a running installation

Once, in this order:

1. `scripts/setup-all.ps1 -Phase monitoring` copies the flows and the dashboard to the VM and restarts Node-RED and Grafana. A restart clears the learned message rates.
2. Copy `deploy/platform/provision_resources.py` to `~/platform/` on the VM and run `sudo python3 ~/platform/provision_resources.py`. It adds the missing subscriptions and keeps the existing ones. It stops with `Subscription drift` if an existing one has another address or event list.

On a new installation the platform phase creates the subscriptions before Node-RED runs; notifications are lost until the monitoring phase has run.

## Multi-Layer Ingestion & Detection Flows (`flows.json`)

- **Gateway MQTT (`secmon/+/events`)**: Windows Mosquitto (`src/logshipper.py`) and Ubuntu host (`greenhouse-logshipper.service` for `sshd`/`ufw`/`fail2ban`, `sudo` commands as `admin_command`, disk usage as `disk_usage`) ship classified JSON events over mTLS `:8883` (`logshipper.crt`). Node-RED subscribes with `dashboard.crt` (`DASHBOARD_PKI_DIR` mounted `:ro` at `/pki`).
- **Platform Nginx (`/logs/nginx/onem2m.json`)**: Polled every 2 s (`:ro` mount of `/var/log/nginx`) to classify `tls_no_client_cert`, `tls_cert_rejected` (revoked, expired or another CA, from `ssl_client_verify`), `rate_limited` (`429`), `cse_denied` (`4103`), `cse_origin_mismatch` (`403`), `cse_acp_change`, and `cse_delete`. After a restart, reading begins at the end of the file.
- **Platform Mobius Notifications (`POST /onem2m/notify`)**: Replies `HTTP 200` + `X-M2M-Rsc: 2000`, answers with `X-M2M-RI` copied from the request, ignores `vrq: true` verification handshakes, and raises critical `acp-changed` alerts on Mobius ACP subscription updates (`acp-change-sub` on `telemetry-acp`, `admin-acp`, `acp-sensor01` and `acp-sensor02b`).
- **Platform Telemetry Counts (`POST /onem2m/telemetry`)**: `telemetry-rate-sub` (`net: [3]`) on the telemetry containers of `sensor01` and `sensor02b` notifies each new reading. Node-RED answers the same way, counts per container and writes `platform_rate,device=... count=Ni` on the 60-second tick. No alert and no log line per reading. `deploy/platform/provision_resources.py` creates these two subscriptions and the four `acp-change-sub` subscriptions.
- **Telemetry Stream (`greenhouse/+/telemetry`)**: Counts messages per device on 60-second ticks and raises `implausible-value` alerts outside `[-10, 60] °C`. `rate-anomaly` is a Welford z-score rule: after `n >= 10` learned minutes it alerts on `count - 0.5 > mean + 3*sd`, with `sd` at least 1.5, so that two Defense Check runs in a row stay silent. Minutes without messages and minutes above the limit are not learned. While the rate stays high, the alert repeats once an hour. The new rate is never accepted by itself, because a long flood would then become normal: after an intended faster interval, restart Node-RED. The same helps when the rule learned a minute rate without the simulator, for example from Defense Checks alone. After a restart, `rate-anomaly` needs 10 minutes of data again; a flood in these minutes is learned.
- **Sensor Cross-Check (SR-13)**: `sensor01` sends both of its sensors in one message: DHT22 as `temperature` and `hum`, DHT11 as `temp2` and `hum2`. `sensor-mismatch` (warning) is raised on the 3rd reading in a row where the temperatures differ by more than 2 °C, or the humidity difference `hum - hum2` is more than 10 % RH away from `HUM_GAP`. It then stays silent until the pair was good for 3 readings in a row, or repeats after one hour. `HUM_GAP` (top of the function, now 16) is a measured correction for this one board, whose DHT11 reads steadily lower than its DHT22. A message without finite `temp2` and `hum2` is not compared and restarts the count. If such a message has the field `fw`, as from the board, the 3rd in a row raises `sensor-mismatch` with detail `second sensor not answering`, once, and again only after 3 complete readings. The Python simulator sends no `fw` and raises nothing.
- **Stale Readings (SR-13)**: A device that has sent readings and then sends none for two 60-second ticks in a row raises `sensor-stale` (warning, `no readings for 2 minutes`), once per outage. A device never seen since Node-RED started raises nothing. A simulator stopped on purpose also raises it.
- **Disk Full**: The VM log shipper checks the disk every 60 s. From 80 % used, Node-RED raises `disk-full` (warning, critical from 90 %).
- **Brute-Force Correlation**: Emits `brute-force` alert on the 5th auth/TLS/ACL/SSH/origin/ACP failure per `source` within a rolling 60-second window. For nginx events the source is the verified certificate name, not the origin that the client claims. For a refused certificate the source is the address, and the unverified name is only in `detail`. `rate_limited` does not count: it is a matter of volume, not a failed login.
- **InfluxDB Measurements**: Writes normalized `secevents` (`type`, `source`, `identity`, `layer`, `count`, `detail`), `alerts` (`rule`, `severity`, `source`, `count`, `detail`), `platform_rate` (`device`, `count`), `telemetry_rate` (`device`, `count`), and `rates` (`device`, `count`) to bucket `security` (`720h0m0s` / 30-day retention), with nanosecond precision. The 60-second tick writes only `rates`, `telemetry_rate`, `platform_rate` and alerts. Tag values keep letters, digits, `_`, `-` and `.`; other characters become `_`.
- **Offline Verification**: `node tests/monitoring.test.cjs` and `.local/Scripts/python.exe -m unittest tests/test_logshipper.py` validate all classification, brute-force, `vrq`, nginx certificate, `429` and `4103`-before-`403`, Welford z-score, `implausible-value`, `acp-changed` and dashboard query logic.

## Retention & Backups (`backup.sh`)

- **InfluxDB Retention**: `security` bucket verified live at `720h0m0s` (30 days, `SR-06`).
- **Backups** (daily): `deploy/monitoring/backup.sh` writes one file per run, `/home/labadmin/backups/<UTC>.tar.cms` (folder `root:labadmin 0750`, file `0640`). It is a tar encrypted with OpenSSL CMS (AES-256-GCM) for `/etc/greenhouse/backup.crt` and holds:
  - `influxdb-security.tar.gz` (`influx backup` of org `greenhouse` / bucket `security` via `monitoring-influxdb-1`), and
  - `mobiusdb.sql.gz` (`mysqldump --single-transaction` using `MYSQL_PWD` loaded from `/etc/greenhouse/mysql-admin.json` without exposing credentials on the command line or stdout).
  - Files older than `RETENTION_DAYS` (default `30`) are removed, as are old unencrypted backup folders.
- **Schedule**: `greenhouse-backup.timer` starts `greenhouse-backup.service` daily at 02:30 VM time. A run missed while the VM was off starts after the next boot. `scripts/setup-all.ps1 -Phase monitoring` installs the timer, and so does **Start** in `Greenhouse.exe`.
- **Failure**: a run fails if either database is not backed up. It keeps no unencrypted data and prunes nothing. A missing certificate is a failure. systemd retries after 2 minutes, at most 5 starts in 2 hours.
- **Run now**:
  ```bash
  sudo systemctl start greenhouse-backup.service
  ```
- **Last result**:
  ```bash
  systemctl list-timers greenhouse-backup.timer
  sudo journalctl -u greenhouse-backup.service -n 50
  ```
- **Key**: the VM cannot decrypt its own backups. The private key is on the laptop only (`.local/backup/backup.key`, password protected with DPAPI). `.local\Scripts\python.exe src\vm_backup.py init` creates key and certificate. Without the key or the Windows account the backups are lost.
- **Decrypt** on the laptop, copies are in `.local/backup/copies/`:
  ```powershell
  .local/Scripts/python.exe src/vm_backup.py decrypt .local/backup/copies/<UTC>.tar.cms <folder>
  ```
- **Restore test**: copy the two decrypted files and `restore-test.sh` to the VM, then:
  ```bash
  sudo bash restore-test.sh <folder>
  ```
  It restores into a scratch database and a scratch bucket, prints one result line for each and removes both. Delete the decrypted files afterwards.
- **Real restore** (not tested): decrypt, copy the files to the VM.
  1. MySQL: stop Mobius, run the command below in the folder of the files, start Mobius. MySQL `root` has a password; the command reads it from `/etc/greenhouse/mysql-admin.json` and does not print it.
     ```bash
     sudo bash -c 'set -euo pipefail
     MYSQL_PWD="$(python3 -c "import json; print(json.load(open(\"/etc/greenhouse/mysql-admin.json\"))[\"dbpass\"])")"
     export MYSQL_PWD
     gunzip -c mobiusdb.sql.gz | mysql -h 127.0.0.1 -u root mobiusdb'
     ```
  2. InfluxDB: unpack `influxdb-security.tar.gz`, `docker cp` the folder into `monitoring-influxdb-1`. Stop Node-RED, delete the bucket `security`, run `influx restore <folder> --bucket security` with the admin token, start Node-RED. A new bucket has a new ID, so check token permissions.
  3. Delete the decrypted files.

<!-- live-checkpoint -->
Checked against the running system on 25 December 2026. Current state and start-up steps: `STATE.md` and `RESUME.md`.
<!-- /live-checkpoint -->
