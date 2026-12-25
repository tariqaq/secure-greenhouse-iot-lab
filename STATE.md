# Project Operational State

Updated: 25 December 2026 (Asia/Kuala_Lumpur). Older results, by date: [docs/archive/STATE_HISTORY.md](docs/archive/STATE_HISTORY.md).

## Current Verified State (Labs 1–7, Lab 5A, Wave 3 & 22 Dec Compliance Remediation)

- **Repository & Live Host:** `D:\iot_secure_gh\iotproject` (`https://github.com/tariqaq/secure-greenhouse-iot-lab`, `main`), verified on the current Windows 11 host (`192.168.56.1`) after commit `941a43a` + 22 Dec 2026 rubric compliance fixes.
- **Ubuntu Server VM (`iot_ubuntu_server`, 2048 MB RAM / 3 cores since 24 Dec 2026, default paravirtualization):** `192.168.56.10/24` host-only + NAT; `mysql` (`127.0.0.1:3306`), `mobius` (`*:7579`, UFW-blocked externally, Mobius 3.0.1 `cd6aa2a` with cold-boot `warm-mysql-cache.conf`), `nginx` (`192.168.56.10:8443` mTLS + CRL + `/var/log/nginx/onem2m.json`, unused `:80` default removed), `fail2ban` (`30m` sshd ban), `ufw` (`22/tcp` & `8443/tcp` from `192.168.56.1` only), `greenhouse-logshipper.service`, and `docker` all `active`.
- **Lab 1 Baseline (verified):** Plaintext `1883` -> `baseline_bridge.py` -> Mobius `7579` (`HTTP 200 / RSC 2000`) and baseline attacks (wildcard sniff, anonymous `99.9 °C` injection, cross-device/origin spoof) archived under `.local/evidence/lab1-baseline/`; Findings `F1`–`F7` & Q1–Q4 in `docs/LAB1_BASELINE.md`.
- **Lab 2 Context & RTM (verified):** Context classification, harmonized `A1`–`A12` assets, Table 14 controls `1–29`, IoT Design Methodology Steps 1–10 (`docs/GREENHOUSE_DESIGN.md`), and `SR-01`–`SR-12` traced to live evidence in `docs/LAB2_RTM.md` (`SR-13` physical ESP32 honestly deferred).
- **Lab 3 Broker mTLS / ACL / CRL / PSK / Updater (verified):** Windows Mosquitto `192.168.56.1:8883` (`1883` closed, `tls_version tlsv1.2`, `per_listener_settings true`) + per-device ACL + **90-day CRL** (`sensor02` revoked). `scripts/verify-mqtt.py` T1–T7 PASS (incl. throwaway-CA & SAN hostname mismatch); TLS-PSK `8884` valid+invalid compared with handshake bytes and closed; `nmap-gateway.txt` & `lab3_tls.pcapng` captured; `src/updater.py` **5/5 PASS** across restarts (verify-before-parse). Full write-up in `docs/LAB3_ANSWERS.md`.
- **Lab 4 Gateway Hardening & RBAC (verified):** Named RBAC (`secadmin`, `operator`, `auditor` in `systemd-journal`), SSH key-only (`PermitRootLogin no`, `PasswordAuthentication no`, `MaxAuthTries 3`, `LoginGraceTime 30`, `AllowGroups sudo`), `fail2ban` (`30m` ban, live-verified on A7), UFW host-only `22`/`8443`, unused `:80` removed, packages upgraded, pre/post `nmap`, Lynis, and SBOMs under `.local/evidence/lab4-*-hardening/` (`docs/LAB4_5_ANSWERS.md`).
- **Lab 5 & 5A oneM2M Platform (verified):** nginx `:8443` mTLS CN-to-`X-M2M-Origin` binding + CRL; Mobius per-device/app AEs (`/Mobius/sensor01`, `sensor02b`, `bridge`, `dashboard`), explicit `/admin-acp` & `/telemetry-acp`, orphan `/Mobius/greenhouse` removed, container `lbl`, `<group>` `grpLatest` (`/Mobius/grpLatest/fopt` `200/2000`), Part G monitor-only scope, `scripts/verify-platform.py` positive/negative PASS (`403/4103` default-deny, discovery `?fu=1&ty=4`), secure E2E telemetry (`secure-e2e.json`), and ACP-change subscriptions (`acp-subscription.json`).
- **Lab 6 Threat Model (verified):** OWASP Threat Dragon v2 JSON + PNG DFD (`threatmodel/`), 14 STRIDE risks (`G01`–`G14`, harmonized `A1`–`A12`), Mermaid `G01` attack tree, 6 measured baseline-vs-current comparisons, Part F Secure-by-Default review, and Q1–Q4 (`docs/LAB6_THREAT_MODEL.md`).
- **Lab 7 Monitoring, Wave 3 A1–A7 & Layered Revocation (verified):** Node-RED 5 (`127.0.0.1:1880`, `adminAuth`), InfluxDB 2.7 (`720h0m0s` 30d retention, `private` Docker net), Grafana 11.4.0 (`127.0.0.1:3000`, RBAC `secadmin`/`operator`/`auditor`, iframe embedding & default home dashboard enabled via `GF_SECURITY_ALLOW_EMBEDDING=true`, `GF_SECURITY_COOKIE_SAMESITE=lax`, `GF_SECURITY_COOKIE_SECURE=false`, `GF_DASHBOARDS_DEFAULT_HOME_DASHBOARD_PATH=/var/lib/grafana/dashboards/greenhouse.json` — verified live with `X-Frame-Options` absent on `/login`, `/api/health` `database: ok`, and `/api/org` `401`), Windows & Ubuntu logshippers, and `deploy/monitoring/backup.sh`. **All 4 alert rules fired `<60 s`** in Wave 3 (`.local/evidence/lab7-monitoring/attacks-a1-a7.json`):
  - **A5** `acp-changed`: **0.243 s**
  - **A2** `brute-force` (`acl_denied`): **0.552 s**
  - **A6** `implausible-value` (`99.9 °C`): **`<1 s`** (~0.75 s host-vs-VM clock offset noted)
  - **A4** `brute-force` (`cse_origin_mismatch`): **2.035 s** (+ `cse_denied 4103` **0.999 s**)
  - **A3** Welford `rate-anomaly`: **58.001 s** (`rate=309/min`, `mean=12.0`, `n=11`)
  - Plus **A1** `tls_failure` **0.383 s** & **A7** `fail2ban_ban` **0.277 s**.
  - **10 high-res screenshots** in `.local/evidence/lab7-screenshots/` and secret-scanned `.local/Lab7_Complete_Evidence_Package.zip` (0 leaks).
  - Layered `sensor02` → `sensor02b` revocation & recovery verified across Mosquitto (`6.35 s`, `sensor01` uninterrupted) and nginx/Mobius (CRL `400` + `201/2001`), re-verified `2026-12-18T08:13:57Z`.
- **Control Panel (`netbug` UI + 3D Twin + Exports + Embedded Dashboards):** `src/control_panel/server.py` + `src/control_panel/exporters.py` + `index.html`/`styles.css`/`app.js`/`scene3d.js`/`minimal.js` on `http://127.0.0.1:8788`, managing Windows-host `sensor01`, `sensor02b`, and `src/bridge.py`, polling VM via verified `.local/known_hosts` with non-intrusive local TCP socket check (`941a43a`) and Windows 11 `Get-CimInstance` logshipper check (`d0d7af8`). Upgraded 23 Dec 2026 with:
  - Rolling 2,000-reading telemetry history & 500-line in-memory log buffers backing customizable **CSV/ZIP** (`POST /api/export/csv`) and **single-theme A4/Letter PDF/HTML report** (`POST /api/export/report`, `report.css`, bundled OFL fonts, inline SVG trend charts, headless Chrome/Edge via `.local/chrome-profile` & `.local/export-tmp` with secret redaction and temp cleanup).
  - Embedded **Grafana (`:3000`) & Node-RED (`:1880`)** tabs in the center pill nav with lazy-loaded session-preserving `<iframe>` workspaces, live tunnel probes, Grafana Menu, Refresh and Open buttons, offline fallbacks, and native RBAC login intact.
  - Pipeline-accurate Live dashboard state machine (`computePipelineState`) and upgraded **3D Digital Twin (`scene3d.js`)** with an Ubuntu VM / Mobius CSE (`:8443`) relay mast, bridge→Mobius optical uplink conduit, immediate particle purge & visual state sync on sensor stop / bridge stopped / sensors off / broker or VM/Nginx fault, and 2D callout overlap solver.
  - **World / Minimal switch on the 3D twin** (`minimal.js`): Minimal shows the devices, sensors, wires, message paths and packets with a light line drawing of the farm; the cardboard greenhouse model is not drawn; the choice persists in the browser and reduced motion is respected.
  - Auto-scrolling Logs (pins to latest on open/tab switch; `Jump to latest ↓` only on manual upward scroll `>32px`).
- **Offline & Automated Tests:** Python `unittest` suite (`tests/`, incl. export and PDF tests in `tests/test_control_panel_export.py`) **201 tests PASS** (25 Dec); `node tests/monitoring.test.cjs` and `node tests/panel.test.cjs` (pipeline state, documents, log lines) PASS; `node --check` PASS on `app.js` & `scene3d.js`.
- **Mini Project Report Readiness:** `docs/MINI_PROJECT_REPORT_APPENDICES.md` authored (§7 Residual Risk, MTSFB SSP Compliance Summary, Prioritised Roadmap, and Appendix E Individual Contribution & AI-Use Declaration).

## Running State (checked 25 Dec 2026, 19:13 +08:00)

- **Review fixes (25 Dec, 15:04 to 16:00):** all 33 findings of `docs/CODE_REVIEW.md` are fixed and run on the lab, the last change since 15:47. Test results: section 10 there.
  - The page says "Readings not delivered." when Mobius is off and counts undelivered readings apart from denials. When the Control Panel stops, an open page shows "offline" everywhere.
  - After 30 s without Mosquitto, readings came back in 12.6 s, without a burst. A rotated log is followed without repeats.
  - Stop with a VM that does not answer over SSH: 12 s, with the ACPI power button. Start with VM boot: 72 s.
  - Start and Update deploy a newer revocation list, Check shows the days left (87 on 25 December).
  - three.js and the fonts are local files. The page made no request to another host.
  - The denied events and alerts between 13:13 and 13:18 and between 15:22 and 16:00, the bans of `203.0.113.7` to `.9` and the short outages come from the tests. From 15:59 to 19:13 there was no alert.
- **Restart at 14:03 (25 Dec):** the daily Ubuntu security update restarted services on the VM. Mobius was off for 8 s. This can happen on any day and is no fault.
- Files on the VM, the Mosquitto configuration and the ACL are the same as in the repository (compared by checksum), and all lab programs run the current code. No failed units on the VM, 761 MB memory available, disk 49 % used.
- The lab was stopped and started again with the launcher script at 15:43. Mosquitto, the VM (2048 MB, 3 cores), all 7 VM services, 3 containers, tunnel, log shipper, Control Panel, both sensors and the bridge ran afterwards.
- **Last check of the day (25 Dec, 21:30):** 201 Python tests and both Node test files pass. `greenhouse.ps1 -Action check` reports "Everything matches", 86 days left on both copies of the revocation list, log archive intact. All ten Defense Checks passed again at 20:12 (34.7 s, recorded for the videos). The one rejected message in the bridge counter and the denied events at that time come from this run.
- **This computer only (user, 25 Dec):** LAN viewing is removed from the Control Panel, the launcher and the guides. `8788`, `3000` and `1880` listen on `127.0.0.1`. From the network address of the laptop, from `192.168.56.1` and from the VM all three are not reachable. The Control Panel answers `403` to a foreign Host or Origin.
- **No administrator rights for lab programs (user, 25 Dec):** `Greenhouse.exe` still asks once when it opens. Tunnel, log shipper, Control Panel, bridge and sensors get the normal rights of the signed-in user (process tokens read after the start: no elevation). Stop from an administrator process ended all of them. Mosquitto stays a Windows service under LocalSystem. Not tested: an administrator account that is not the signed-in user.
- **Daily backups on the VM (user, 25 Dec):** `greenhouse-backup.timer`, 02:30, a missed run follows after the next boot (not seen yet). The run of 25 December at 02:30 passed; next run on 26 December.
- **`logrotate.service` fixed (00:38).** It failed at midnight on 24 and 25 December, because the MySQL account `debian-sys-maint` did not exist: it was lost when the database was initialized again on 16 December. The account exists again with the password of `/etc/mysql/debian.cnf` and only the `RELOAD` privilege. A forced rotation of the MySQL logs and a run of the service pass; the VM has no failed units. The next timer run is on 26 December, 00:00. Copies of the VM made before this fix still have the fault.
- **`Greenhouse.exe` (25 Dec, rebuilt 15:13):** shows the real state within a few seconds, also when `greenhouse.ps1` runs outside the window, and names the VM service that is down; live log at the bottom with status changes, script steps, denied packets, undelivered readings and alerts; resizable in width and height; `--background` opens it without taking the focus (0 of 100 samples in front on the real desktop). A first version kept half the width after minimizing; corrected and checked off-screen at 100 % and 150 %.
- **Audit of all documents and code (25 Dec, 03:40 to 03:55):** four agents checked the lab documents, guides, Python and web code, and launcher; two others checked the result again; the main session reviewed every change.
  - Main finding: `scripts/setup-all.ps1` still built an older lab, without the backup timer, the backup certificate and the GRUB fix, and it started the lab programs with administrator rights. Corrected. `-Phase monitoring` was run on the live lab: exit code 0, all lab programs without administrator rights, all 10 Defense Checks passed afterwards. The phases `host`, `vm` and `platform` were not run on a new machine.
  - The script tested port 8883 with a bare TCP connection, which Mosquitto logs as a failed TLS handshake. The entry of 25 December, 03:45, in the event log comes from this test and is no attack. The script now reads the listener table.
  - A complete read of the enclosure guide, `docs/LIVE_REDESIGN.md`, `docs/LAUNCHER_3D_SPEC.md` and `docs/archive/OVERNIGHT_MISSION.md` followed: the 27 parts and 20 steps of the enclosure guide match its 3D model, six outdated statements in the other three were corrected.
- **Documents compared again with the code (25 Dec, 16:40):** five agents read the guides, specifications, lab answers and risk documents completely; the main session checked every change. Corrected: old names, test counts, one event type and texts about finished steps. The texts of the enclosure guide were read too. In `docs/archive/` only the headers were checked, because both files are history. The README has new pictures of the live page (16:48, 2720 × 1720) and a diagram with the data paths to the Control Panel. The presentation has new pictures on slide 4 (17:13), and three sentences of `docs/presentation/SCRIPT.md` were brought up to date.
- To stop the lab, use `Greenhouse.exe`. While it is open, it restarts the panel, tunnel and log shipper as long as the VM and Mosquitto run.
- Do not use `docker stop` for the monitoring containers before a shutdown: with `unless-stopped` they then stay off at the next boot.

### Software fixes for the risk assessment (25 Dec 2026, live since 02:53, checked until 03:02 +08:00)

- **Message flood (`G09`):** Mosquitto limits connections (40), packet size (16 KB), queues and memory. The bridge accepts 1 message per second for each device (burst 10). nginx allows 10 requests per second and 10 connections for each certificate, then `429`. The containers have memory and process limits. Measured: 324 of 393 flood messages dropped, the other sensor not affected; 12 of 45 extra connections refused; 253 of 300 fast HTTPS requests got `429`. In a second flood at 03:14, with a full baseline, Node-RED raised `rate-anomaly` 10 s after the start.
- **Backups (`G08`):** encrypted on the VM (OpenSSL CMS, AES-256-GCM); the private key is only on the laptop. Start and Stop copy new backups to `.local/backup/copies/`, kept 30 days. Restore test into a scratch database and bucket: 19 tables, 129,094 rows and 286,350 values equal. The four older unencrypted backups were converted and removed. Not tested: a restore over the live data.
- **Disk-full alert (`G10`):** from 80 % on, critical from 90 % on. Test at 84 %: alert in the Control Panel after 46 s.
- **Key files (`G01`):** encrypted in `.local/pki/`, except `broker.key`. The password is bound to the Windows account (DPAPI). A recovery file (`.local\Scripts\python.exe src\keystore.py recovery FILE`) exists outside the repository, on the same laptop (user decision). Test with a copy of the keys: it opened all 10 encrypted keys, also `ca.key` and the backup key. It helps after a reset Windows password, not after a loss of the laptop.
- **Log archive (`G05`):** the Control Panel writes every security event it gets while it runs (broker, host with `sudo` commands, refusals by nginx and the bridge, undelivered readings, Node-RED alerts) to `.local/log-archive/` with a hash chain. `python src/control_panel/archive.py verify` found a changed line in a copy.
- 147 Python tests and the Node-RED function tests passed then. All 10 Defense Checks passed on the live system with the new limits (03:01, 34.8 s, and again at 03:19).
- A restart of Node-RED clears the baseline of the `rate-anomaly` rule: it needs 10 minutes of normal data before it can raise an alert.

### Risk assessment (25 Dec 2026, 03:05 +08:00)

- `docs/LAB6_THREAT_MODEL.md`, `docs/MINI_PROJECT_REPORT_APPENDICES.md` and `threatmodel/greenhouse-threat-model.json` have the same 14 residual values: 1 High (`G14`), 1 Medium (`G04`), 5 Low, 7 Very Low. The values of 22 December stay listed in the Lab 6 document.
- `G04`, `G11` and `G14` are accepted by the risk owner Dasuki, `G09` by the risk owner Fadhil (25 December, agreement reported by the user).
- `G01` stays at 8, because the setup package with unencrypted keys stays on the laptop (user decision, 25 December).
- The DFD has the Control Panel (`8.0`) and the laptop archive (`D6`). Its source is `threatmodel/greenhouse-dfd.svg`. The JSON file was checked for structure, not opened in Threat Dragon.

### VM settings (user instruction, 23 Dec 2026)

- The user set Paravirtualization Interface to `Default` (effective provider KVM). RAM and CPU were 3072 MB and 4 cores until 24 Dec 2026, since then 2048 MB and 3 cores. Leave these settings as they are.
- Start the VM with its normal window. Headless was slow because Windows kept it on the efficiency cores.
- First boot with `Default`: SSH ready in 32 s, clock source `tsc`, guest clock at the same rate as the host, no kernel lockups. The load average rose to about 8 in the first 7 minutes with the CPU about 90% idle, then fell below 3. VirtualBox logged four pauses of 4 to 5 seconds.
- If the VM becomes slow, check `sudo dmesg | grep -i lockup`. KVM mode showed soft lockups during the first MySQL setup on 16 Dec.

### Boot hang at "Loading essential drivers" (found and fixed 23 Dec 2026, 22:35)

- Three boots in a row stopped at this line. Ubuntu loads its RAID and btrfs drivers there, and `raid6_pq` measures the CPU by waiting for a timer tick. A lost tick means it waits forever. Earlier boots ran the same measurement and passed. Kernel and VM settings had not changed. That the tick is lost because VirtualBox runs on Hyper-V is likely, not proven.
- The VM uses neither RAID nor btrfs, so `deploy/platform/grub-greenhouse.cfg` keeps those drivers from loading. It also shortens the GRUB menu after an unfinished boot from 30 to 5 seconds. A normal boot shows no menu. VirtualBox settings were not touched.
- After the fix: 3 of 3 reboots (23 to 29 s) and 2 of 2 full stops and starts (63 s until readings reach Mobius).
- The launcher also restarts a VM that hangs this early, at most twice, and only if it has written no more than 64 KB to its disk. The automatic restart worked on the hung VM, but the next boot hung again until the drivers were off.

## Known limits and open tests

- The revocation list ends on 22 March 2027. `scripts/manage_crl.py` without `--revoke` makes a new one, the next Start deploys it. The real deployment of a renewed list is not tested, only the functions with test lists.
- `rate-anomaly` never accepts a higher message rate by itself: it alerts once an hour. After an intended faster interval, restart Node-RED.
- Two full Defense Check runs within 45 s give a `brute-force` alert for the source `unknown`, because Mosquitto writes no address for a failed TLS handshake.
- `mosquitto.log` grows by about 22 MB a day, because Mosquitto writes ACL denials only at debug level.
- ESP32 mode of the Control Panel reads real readings from MQTT. It is not tested without a board.
- Not tested: a restore over the live data, a missed backup run after boot, the phases `host`, `vm` and `platform` of `scripts/setup-all.ps1` on a new machine, booting the VM from the package ZIP file, an administrator account that is not the signed-in user, a run of a whole day with 2048 MB, integrated GPUs, 60 Hz screens, a real touch screen, screen readers, Grafana and Node-RED after login, a click on the buttons of the new `Greenhouse.exe` (their actions were run from the script), a renewed revocation list on the running system.

## Remaining Deferred / Upcoming Items
- **Hardware (`SR-13` — `DEFERRED-HW`):** Physical **ESP32-S3 + DHT22 + DHT11** node is on hand and wired, but not integrated (two Python simulators active now; Control Panel `ESP32` switch ready). Earlier documents planned an ESP32-2432S028R with two DHT22 sensors. Before testing the disagreement check, review its `2 °C` limit: the DHT11 alone is specified at about `±2 °C`, so normal readings could trigger it.
- **Demo enclosure:** cardboard greenhouse, 30 × 24 × 42.6 cm, with the ESP32-S3 in a compartment under the floor. The design and a 20-step 3D build guide are finished: `docs/enclosure/` (`index.html` is the guide, `README.md` the cut list and steps), served by GitHub Pages from `main`, folder `/docs`, at https://tariqaq.github.io/secure-greenhouse-iot-lab/enclosure/. The model is not built yet. Sizes come from photos, so measure the wired board first.
- **Showcase videos (25 December 2026, third version):** 1920x1080 at 30 fps, outside git in `D:\iot_secure_gh\showcase`: `Smart_Greenhouse_English.mp4` (1:43) and `Smart_Greenhouse_Bahasa_Melayu.mp4` (1:51), with captions. They show recordings of the current Control Panel with recorded live data, one real run of all ten Defense Checks (10/10), the first version without security, the secured path, the measured detection times, the revocation drill and the exported PDF report. Voices from ElevenLabs. The version of 23 December is kept in `showcase\old_2026-12-23`.
- **Week 12–14 Packaging:** Final formatted Mini Project Report PDF, Week 13 rehearsal (slides and both showcase videos are ready; the Malay video awaits a check by Malay speakers), and individual Week 14 peer evaluation forms.

## User Resource & Publication Constraints
- Keep VM `iot_ubuntu_server` at **2048 MB RAM and 3 CPU cores** (user, 24 Dec 2026; before that 3072 MB and 4 cores) (`paravirtprovider=default`, set by the user on 23 Dec 2026).
- Publish only authored implementation, tests, and sanitized docs; keep `.local/`, `mainfiles/`, `project_context/`, `PROJECT_CONTEXT.md`, `*_handoff*.md`, keys, `.env*`, and raw captures local and git-ignored.

<!-- live-checkpoint -->
Checked against the running system on 25 December 2026. Current state and start-up steps: `STATE.md` and `RESUME.md`.
<!-- /live-checkpoint -->
