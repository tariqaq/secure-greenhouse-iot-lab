# Project Operational State

Updated: 23 December 2026 (Asia/Kuala_Lumpur).

## Current Verified State (Labs 1–7, Lab 5A, Wave 3 & 22 Dec Compliance Remediation)

- **Repository & Live Host:** `D:\iot_secure_gh\iotproject` (`https://github.com/tariqaq/secure-greenhouse-iot-lab`, `main`), verified on the current Windows 11 host (`192.168.56.1`) after commit `941a43a` + 22 Dec 2026 rubric compliance fixes.
- **Ubuntu Server VM (`iot_ubuntu_server`, fixed 3072 MB RAM / 4 cores, Hyper-V paravirtualization):** `192.168.56.10/24` host-only + NAT; `mysql` (`127.0.0.1:3306`), `mobius` (`*:7579`, UFW-blocked externally, Mobius 3.0.1 `cd6aa2a` with cold-boot `warm-mysql-cache.conf`), `nginx` (`192.168.56.10:8443` mTLS + CRL + `/var/log/nginx/onem2m.json`, unused `:80` default removed), `fail2ban` (`30m` sshd ban), `ufw` (`22/tcp` & `8443/tcp` from `192.168.56.1` only), `greenhouse-logshipper.service`, and `docker` all `active`.
- **Lab 1 Baseline (verified):** Plaintext `1883` -> `baseline_bridge.py` -> Mobius `7579` (`HTTP 200 / RSC 2000`) and baseline attacks (wildcard sniff, anonymous `99.9 °C` injection, cross-device/origin spoof) archived under `.local/evidence/lab1-baseline/`; Findings `F1`–`F7` & Q1–Q4 in `docs/LAB1_BASELINE.md`.
- **Lab 2 Context & RTM (verified):** Context classification, harmonized `A1`–`A12` assets, Table 14 controls `1–29`, IoT Design Methodology Steps 1–10 (`docs/GREENHOUSE_DESIGN.md`), and `SR-01`–`SR-12` traced to live evidence in `docs/LAB2_RTM.md` (`SR-13` physical ESP32 honestly deferred).
- **Lab 3 Broker mTLS / ACL / CRL / PSK / Updater (verified):** Windows Mosquitto `192.168.56.1:8883` (`1883` closed, `tls_version tlsv1.2`, `per_listener_settings true`) + per-device ACL + **90-day CRL** (`sensor02` revoked). `scripts/verify-mqtt.py` T1–T7 PASS (incl. throwaway-CA & SAN hostname mismatch); TLS-PSK `8884` valid+invalid compared with handshake bytes and closed; `nmap-gateway.txt` & `lab3_tls.pcapng` captured; `src/updater.py` **5/5 PASS** across restarts (verify-before-parse). Full write-up in `docs/LAB3_ANSWERS.md`.
- **Lab 4 Gateway Hardening & RBAC (verified):** Named RBAC (`secadmin`, `operator`, `auditor` in `systemd-journal`), SSH key-only (`PermitRootLogin no`, `PasswordAuthentication no`, `MaxAuthTries 3`, `LoginGraceTime 30`, `AllowGroups sudo`), `fail2ban` (`30m` ban, live-verified on A7), UFW host-only `22`/`8443`, unused `:80` removed, packages upgraded, pre/post `nmap`, Lynis, and SBOMs under `.local/evidence/lab4-*-hardening/` (`docs/LAB4_5_ANSWERS.md`).
- **Lab 5 & 5A oneM2M Platform (verified):** nginx `:8443` mTLS CN-to-`X-M2M-Origin` binding + CRL; Mobius per-device/app AEs (`/Mobius/sensor01`, `sensor02b`, `bridge`, `dashboard`), explicit `/admin-acp` & `/telemetry-acp`, orphan `/Mobius/greenhouse` removed, container `lbl`, `<group>` `grpLatest` (`/Mobius/grpLatest/fopt` `200/2000`), Part G monitor-only scope, `scripts/verify-platform.py` positive/negative PASS (`403/4103` default-deny, discovery `?fu=1&ty=4`), secure E2E telemetry (`secure-e2e.json`), and ACP-change subscriptions (`acp-subscription.json`).
- **Lab 6 Threat Model (verified):** OWASP Threat Dragon v2 JSON + PNG DFD (`threatmodel/`), 14 STRIDE risks (`G01`–`G14`, harmonized `A1`–`A12`), Mermaid `G01` attack tree, 6 measured baseline-vs-current comparisons, Part F Secure-by-Default review, and Q1–Q4 (`docs/LAB6_THREAT_MODEL.md`).
- **Lab 7 Monitoring, Wave 3 A1–A7 & Layered Revocation (verified):** Node-RED 5 (`127.0.0.1:1880`, `adminAuth`), InfluxDB 2.7 (`720h0m0s` 30d retention, `private` Docker net), Grafana 11.4.0 (`127.0.0.1:3000`, RBAC `secadmin`/`operator`/`auditor`, iframe embedding & default home dashboard enabled via `GF_SECURITY_ALLOW_EMBEDDING=true`, `GF_SECURITY_COOKIE_SAMESITE=lax`, `GF_SECURITY_COOKIE_SECURE=false`, `GF_DASHBOARDS_DEFAULT_HOME_DASHBOARD_PATH=/var/lib/grafana/dashboards/greenhouse.json` — verified live with `X-Frame-Options` absent on `/login`, `/api/health` `database: ok`, and `/api/org` `401`), Windows & Ubuntu logshippers, and `deploy/monitoring/backup.sh`. **All 5 alert rules fired `<60 s`** in Wave 3 (`.local/evidence/lab7-monitoring/attacks-a1-a7.json`):
  - **A5** `acp-changed`: **0.243 s**
  - **A2** `brute-force` (`acl_denied`): **0.552 s**
  - **A6** `implausible-value` (`99.9 °C`): **`<1 s`** (~0.75 s host-vs-VM clock offset noted)
  - **A4** `brute-force` (`cse_origin_mismatch`): **2.035 s** (+ `cse_denied 4103` **0.999 s**)
  - **A3** Welford `rate-anomaly`: **58.001 s** (`rate=309/min`, `mean=12.0`, `n=11`)
  - Plus **A1** `tls_failure` **0.383 s** & **A7** `fail2ban_ban` **0.277 s**.
  - **10 high-res screenshots** in `.local/evidence/lab7-screenshots/` and secret-scanned `.local/Lab7_Complete_Evidence_Package.zip` (0 leaks).
  - Layered `sensor02` → `sensor02b` revocation & recovery verified across Mosquitto (`6.35 s`, `sensor01` uninterrupted) and nginx/Mobius (CRL `400` + `201/2001`), re-verified `2026-12-18T08:13:57Z`.
- **Control Panel (`netbug` UI + 3D Twin + Exports + Embedded Dashboards):** `src/control_panel/server.py` + `src/control_panel/exporters.py` + `index.html`/`styles.css`/`app.js`/`scene3d.js` on `http://127.0.0.1:8788`, managing Windows-host `sensor01`, `sensor02b`, and `src/bridge.py`, polling VM via verified `.local/known_hosts` with non-intrusive local TCP socket check (`941a43a`) and Windows 11 `Get-CimInstance` logshipper check (`d0d7af8`). Upgraded 23 Dec 2026 with:
  - Rolling 2,000-reading telemetry history & 500-line in-memory log buffers backing customizable **CSV/ZIP** (`POST /api/export/csv`) and **single-theme A4/Letter PDF/HTML report** (`POST /api/export/report`, `report.css`, bundled OFL fonts, inline SVG trend charts, headless Chrome/Edge via `.local/chrome-profile` & `.local/export-tmp` with secret redaction and temp cleanup).
  - Embedded **Grafana (`:3000`) & Node-RED (`:1880`)** tabs in the center pill nav with lazy-loaded session-preserving `<iframe>` workspaces, live tunnel probes, Fullscreen/Reload controls, offline fallbacks, and native RBAC login intact.
  - Pipeline-accurate Live dashboard state machine (`computePipelineState`) and upgraded **3D Digital Twin (`scene3d.js`)** with an Ubuntu VM / Mobius CSE (`:8443`) relay mast, bridge→Mobius optical uplink conduit, immediate particle purge & visual state sync on sensor stop / `BRIDGE PAUSED` / `STANDBY / SENSORS OFF` / broker or VM/Nginx fault, and 2D callout overlap solver.
  - **World / Minimal switch on the 3D twin** (`minimal.js`): a white void that keeps only devices, lanes and packets; trees, plants and the glasshouse shatter and disappear during the triangulated transition; the choice persists in the browser and reduced-motion is respected.
  - Auto-scrolling Logs (pins to latest on open/tab switch; `Jump to latest ↓` only on manual upward scroll `>32px`) and high-contrast dark & light theme polish.
- **Offline & Automated Tests:** Python `unittest` suite (`tests/`, incl. 14 new export/PDF tests in `tests/test_control_panel_export.py`) **24/24 PASS**; VM `node tests/monitoring.test.cjs` PASS; `node --check` PASS on `app.js` & `scene3d.js` plus 12/12 pipeline-state checks and 9/9 3D state-machine scenarios PASS.
- **Mini Project Report Readiness:** `docs/MINI_PROJECT_REPORT_APPENDICES.md` authored (§7 Residual Risk, MTSFB SSP Compliance Summary, Prioritised Roadmap, and Appendix E Individual Contribution & AI-Use Declaration).

## 23 Dec 2026 Live-State Sync (observed)
- All 7 VM services and 3 containers active; Windows tunnel, logshipper, Control Panel, `sensor01`, `sensor02b` and bridge running with telemetry reaching Mobius (`201/2001`).
- Repo vs live: broker config, ACL, CRL, nginx, Node-RED flows/settings, Grafana dashboard and logshipper match. VM `compose.yaml` used `nodered/node-red:latest`; now synced to the repo's pinned `5.0.10` (same image ID; previous file kept as `compose.yaml.bak-20261223`).
- `mcp-virtualbox` 0.5.0 registered in Claude Code at user scope and working.
- `operator` and `auditor` have no VM SSH login by design (`AllowGroups sudo`).

## 23 Dec 2026 Dashboard, Report & Presentation Work (observed)
- Minimal view captured headless on the real GPU: transition both ways, all camera presets, persistence across reload and rapid toggling, no console errors.
- Explanatory text removed from the Control Panel, report, slides and film: version hash, ports, addresses, PIDs, feature lists, captions and notes.
- PDF report redesigned as a compact document (3 pages): one theme, numbered sections that flow on, side-by-side charts, no cover, no browser header or file path. Every page inspected.
- `docs/presentation/Smart_Greenhouse_Presentation.pdf` (8 slides, source `deck.html`) explains every service in plain language, using recorded results and live screenshots.
- LAN access enabled at the user's request: panel run with `--lan`, tunnel bound to `0.0.0.0`. Checked from the VM as a second machine: all three pages load, control requests return `403`. The host is on the campus network and Windows Firewall is off for its Private profile, so these three ports are reachable by any device there.
- 3D label "Gateway" renamed to "Broker & Bridge" (Mosquitto and the bridge on the laptop); "gateway" now always means the VM side, as in Lab 4 and the videos.
- VM status needs two missed polls before showing offline. `unittest` 25/25 PASS.
- Showcase videos finished, 1920x1080 at 60 fps with English captions, stored outside git in `D:\iot_secure_gh\showcase`: `Smart_Greenhouse_English.mp4` (2:15, ElevenLabs voice, 1,663 credits) and `Smart_Greenhouse_Bahasa_Melayu.mp4` (2:54, local Chatterbox Multilingual voice). Music and effects are synthesised by `showcase/audio/score.py`. Frames sampled and both soundtracks checked by speech recognition; a listening check by the team is still needed.

## Remaining Deferred / Upcoming Items
- **Hardware (`SR-13` — `DEFERRED-HW`):** Physical **ESP32-2432S028R + dual-DHT22** node remains pending hardware availability per user rule (two Python simulators active now; Control Panel `ESP32 Hardware` swap mode ready).
- **Week 12–14 Packaging:** Final formatted Mini Project Report PDF, Week 13 demo slides + backup screen video, and individual Week 14 peer evaluation forms.

## User Resource & Publication Constraints
- Keep VM `iot_ubuntu_server` fixed at **3072 MB RAM and 4 CPU cores** (`paravirtprovider=hyperv`).
- Publish only authored implementation, tests, and sanitized docs; keep `.local/`, `mainfiles/`, `project_context/`, `PROJECT_CONTEXT.md`, `*_handoff*.md`, keys, `.env*`, and raw captures local and git-ignored.

## Archived Bring-Up History (16 Dec 2026 — Historical Reference Only)
- Early Ubuntu 26.04.1 ISO boot stalled; switched to SHA256-verified Ubuntu 24.04.5 LTS under `.local/downloads/` with unattended cloud-init (`labadmin` SSH key).
- Transient VirtualBox KVM paravirtualization watchdog soft lockups during initial MySQL bootstrap were resolved permanently by switching to `paravirtprovider=hyperv` with IOAPIC/x2APIC enabled (keeping `3072 MB RAM / 4 cores`), repairing `dpkg`, reinitializing MySQL, and completing Labs 1–7 live verification on 16 Dec 2026 and Wave 3 on 18 Dec 2026.
- Initial VBox unattended installer password echo was rotated before Ubuntu 24.04 install; all current credentials live solely in git-ignored `.local/` and VM `0600`/`0640` paths.

<!-- live-checkpoint -->
**Running (2026-12-23 04:18 +08:00):** restarted after the clean shutdown, with the VM headless and the panel and tunnel in LAN mode. All 7 VM services, 3 containers, both sensors, the bridge and the log shipper are up, and readings are being forwarded.

**Known issue:** since the VM started headless, its load has stayed between 10 and 14 (about 1 in the previous session), and the Control Panel shows the VM as offline because status replies take over 6 seconds. Windows runs the windowless VM on the four efficiency cores, which sit at 100% while the performance cores are mostly idle. Raising the VirtualBox process priority had no effect and was reverted to default.

Last running checkpoint (2026-12-23 03:45 +08:00, panel and tunnel running in LAN mode): Ubuntu VM `iot_ubuntu_server` running (fixed 3072 MB RAM / 4 cores; all 7 systemd services + 3 Docker containers active). Live Grafana iframe embedding & default home dashboard (`GF_SECURITY_ALLOW_EMBEDDING=true`, `GF_SECURITY_COOKIE_SAMESITE=lax`, `GF_SECURITY_COOKIE_SECURE=false`, `GF_DASHBOARDS_DEFAULT_HOME_DASHBOARD_PATH=/var/lib/grafana/dashboards/greenhouse.json`) verified on `http://127.0.0.1:3000` (`X-Frame-Options` removed, `/api/health` ok, `/api/org` 401 RBAC intact) and Node-RED live on `http://127.0.0.1:1880`. Control Panel v2 Carbon Minimal (`1758b31`: CSV/ZIP & Chrome PDF export modal, seamless Grafana/Node-RED tabs, pipeline-accurate Live & 3D Twin states, auto-scrolling Logs, UI copy cleanup) verified live in browser (`node --check` + `24/24` Python `unittest` PASS). Labs 1–7, Lab 5A, Wave 3 A1–A7 TTDs, and 22 Dec compliance remediation (`fa27dce`) COMPLETE; SR-13 physical ESP32 deferred. Ready for agent handoff (`D:\iot_secure_gh\HANDOFF.md`). Update (2026-12-23 02:08 +08:00): docs synced to the live system (Mosquitto 2.1.2, Node-RED 5.0.10 pinned on the VM, Mobius on `*:7579` behind UFW, Lynis 59 → 63, `verify-mqtt` 9/9, `verify-platform` 12/12).
<!-- /live-checkpoint -->
