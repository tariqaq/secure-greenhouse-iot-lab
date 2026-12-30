# State History, 16 to 30 December 2026

> Archive. Results as recorded on their dates, moved here from `STATE.md` on 25 December 2026 and later. Settings, versions and test counts in this file can be old. Current state: [STATE.md](../../STATE.md).

## 23 Dec 2026 Live-State Sync (observed)
- All 7 VM services and 3 containers active; Windows tunnel, logshipper, Control Panel, `sensor01`, `sensor02b` and bridge running with telemetry reaching Mobius (`201/2001`).
- Repo vs live: broker config, ACL, CRL, nginx, Node-RED flows/settings, Grafana dashboard and logshipper match. VM `compose.yaml` used `nodered/node-red:latest`; now synced to the repo's pinned `5.0.10` (same image ID; previous file kept as `compose.yaml.bak-20261223`).
- `mcp-virtualbox` 0.5.0 registered in Claude Code at user scope and working.
- `operator` and `auditor` have no VM SSH login by design (`AllowGroups sudo`).

## 23 Dec 2026 Dashboard, Report & Presentation Work (observed)
- Minimal view captured headless on the real GPU: transition both ways, all camera presets, persistence across reload and rapid toggling, no console errors.
- Explanatory text removed from the Control Panel, report, slides and film: version hash, ports, addresses, PIDs, feature lists, captions and notes.
- PDF report redesigned as a compact document (3 pages): one theme, numbered sections that flow on, side-by-side charts, no cover, no browser header or file path. Every page inspected.
- `docs/presentation/Smart_Greenhouse_Presentation.pdf` (8 slides, source `deck.html`; two slides for each member: Tariq 1 and 2, Amjad 3 and 4, Dasuki 5 and 6, Fadhil 7 and 8; spoken text and likely questions in `SCRIPT.md`) describes every service for an IoT security class: real terms (mTLS, ACL, CRL, ACP, UFW ports) in short sentences, no everyday metaphors.
- 3D label "Gateway" renamed to "Broker & Bridge" (Mosquitto and the bridge on the laptop); "gateway" now always means the VM side, as in Lab 4 and the videos.
- The panel shows the VM as offline after 15 seconds without data.
- Showcase videos (23 Dec, second version), 1920x1080 at 60 fps with English captions, outside git in `D:\iot_secure_gh\showcase`: `Smart_Greenhouse_English.mp4` (1:28) and `Smart_Greenhouse_Bahasa_Melayu.mp4` (1:29). Both voices are from ElevenLabs (`eleven_v4`; Tyler for English, Ijam for Malay; 2,551 credits for two takes each). The narration uses the real terms: MQTT without TLS, X.509, mutual TLS, ACL, JSON payload, CRL, SSH brute force, origin spoofing. Rendered on the RTX 4060. Frames sampled and both soundtracks checked by speech recognition; a listening check by the team is still needed.

## 23 Dec 2026 Audit, 3D Speed and Second-Laptop Package (observed)

- **Code audit:** 25 findings, fixed or listed here. Main fixes in the running system:
  - The panel keeps one SSH session to the VM. Before, it logged in every few seconds and filled the auth log.
  - Only one panel can use port 8788. Killing it also ends its sensors and bridge (6 child processes before, 0 after).
  - Control requests from another website are refused (`403`). Clear works on every log. Export counts are the real ones.
  - Bridge, simulator and log shipper survive hostile JSON and a broker restart.
  - Node-RED does not repeat old nginx alerts after a restart, and names the verified certificate as the source. Live test: five requests with changing false origins raised one `brute-force` alert for `dashboard`.
  - Container logs are limited to 3 files of 10 MB. `deploy/monitoring/backup.sh` ran on the VM with `BACKUP_OK`; it needs `sudo`.
- **Known limits:** `mosquitto.log` grows by about 22 MB a day, because Mosquitto writes ACL denials only at debug level. In ESP32 mode the panel reads real readings from MQTT; this is untested without a board.
- **3D view:** static meshes merged, shadows at 12 Hz, no lighting in settled Minimal view. World went from 825 to about 230 draw calls and from about 2.0 to 0.6 ms for each frame at full load on the RTX 4060; Minimal from 847 to about 80 calls and from 1.8 to 0.4 ms. It draws at the display's refresh rate. The transition takes 2.1 s instead of 3.9 s. The idle orbit has the same speed at any refresh rate and no longer passes through trees.
- **Node-RED flow:** laid out from left to right in five labelled groups: Inputs, Detection, Storage and two replies.
- **Second-laptop package:** `D:\iot_secure_gh\Share_With_Friends` (outside git; contains private keys) with `iot_ubuntu_server.zip` (VM of 23 Dec, 22:47, with the boot fix), `iotproject.zip` (26 key files, no code) and `SETUP.md`. Code comes from GitHub through `Greenhouse.exe`. `ca.key` is left out. The first version, with batch files, was tested on this laptop and worked on the other members' laptops.
- **First try on a different laptop (23 Dec):** setup worked up to the log shipper, which stopped with `PermissionError`. Mosquitto creates a new `mosquitto.log` for SYSTEM only; the original laptop had an extra read permission from earlier. Reproduced here with a new log. `greenhouse.ps1` and `scripts/configure-secure-broker.ps1` now grant the user read access, `4_Check.bat` checks it, and a program that stops at start shows its real error. The fixed script passed here from the same broken state, and it then worked on the other members' laptops.
- **Lab 7:** the submitted report was `docs/Lab7_IoT_Security_Monitoring_and_Incident_Response.pdf`; the Docs tab and the README showed it. It was removed from the repository on 30 December 2026; the current Lab 7 document is `docs/LAB7_ANSWERS.md`.

## Launcher and Live 3D Events (23 Dec 2026)

Plan and decisions: `docs/archive/LAUNCHER_3D_SPEC.md`. Guide: `share/SETUP.md`. Observed on this laptop:

- **Start and stop:** stop 8 to 9 s, full start 63 to 89 s until readings reach Mobius, without extra administrator prompts.
- **New laptop, rehearsed here:** GitHub clone in a new folder with a space in its name, then setup from one chosen file: 86 s. 26 keys imported, Python environment built, lab running from the clone. The VM and Mosquitto already existed. Unpacking the 3.8 GB VM file was tested separately: 54 s.
- **Update:** the clone was one commit behind. It pulled and restarted only what changed in 7 s.
- **Real denials:** 9 of 9 kinds shown once, right layer and reason, in under 1 s. 1,000 bad messages in 10 s gave exactly 1,000 denials and a `brute-force` alert in 0.97 s.
- **Independent review:** 8 findings, all fixed. 81 Python tests and `node tests/monitoring.test.cjs` pass.
- **Normal run:** 10 minutes, 240 readings through broker, bridge and Mobius, 0 denied, all sources online.
- **Stop in the launcher (24 Dec, 00:49):** the first real click turned off the VM, Mosquitto and tunnel, but the panel, sensors and log shipper kept running and the window said "Done". They had been started from an administrator terminal, and Windows does not let a normal program see or end those. `Greenhouse.exe` now always runs as administrator, and Stop reports an error if any program is left. Stop from an administrator terminal then ended everything: 0 processes and 0 ports left.
- **Start in the administrator launcher (24 Dec, 00:57):** clicked by the user; everything came up and readings reached Mobius.
- **Stop in the administrator launcher (24 Dec, about 01:00):** clicked by the user; everything ended. The window then showed the log shipper as "unknown", because only the stopped Control Panel reported it. The launcher now looks in the process list when the panel is off.
- **Not tested:** Update and Check clicked in the administrator launcher, a laptop without Mosquitto, Python or a Host-Only adapter, booting the VM from the new ZIP file, ESP32 hardware.

## 24 Dec 2026 3D External Client Node, Host-Only Defense Checks Panel & Live Lab 1–7 Verification (observed)

- **Host-only Lab 1–7 Defense Checks panel (`security_checks.py`, `test_security_checks.py`):** `GET /api/checks` and `POST /api/check` expose 10 bounded Lab 1–7 negative security checks plus `Run all` (no SSH brute-force, to avoid fail2ban banning `192.168.56.1`).
- **3D External Client node & unobstructed viewport:** 3D External Client node added outside the greenhouse in both World and Minimal views for unauthenticated/external denied packets. Live accepted/denied counters moved inline into `.chart-bar`, and the Events feed + Defense Checks controls moved to a dock below the 3D canvas so the viewport stays unobstructed.
- **Offline verification:** 91/91 Python unit tests PASS, `node --check` PASS, and `node tests/monitoring.test.cjs` PASS.
- **Live Lab 1–7 `all` defense check run (`POST /api/check {"id":"all"}`, 33.13 s, 10/10 steps `ok: true`):**
  - `no-cert`: `broker` denied `No certificate` (`lane: external`).
  - `untrusted-ca`: `broker` denied `Certificate rejected` (`lane: external`).
  - `revoked-cert`: `broker` denied `Certificate rejected` + `platform` denied `Certificate rejected` (`HTTP 400`, `sensor02`, `lane: external`).
  - `acl-mismatch`: `broker` denied `ACL denied` (`sensor01` → `greenhouse/sensor02b/telemetry`).
  - `origin-mismatch`: `platform` denied `Origin mismatch` (`HTTP 403`, `dashboard`, `lane: uplink`).
  - `acp-denied`: `platform` denied `Access denied` (`HTTP 403 / RSC 4103`, `bridge`, `lane: uplink`).
  - `invalid-json`: `bridge` denied `Invalid reading` (`missing required fields`, `sensor01`).
  - `implausible`: Node-RED `alert` `implausible-value` (`temp=99.9C out of [-10,60]`, `sensor01`).
  - `rate-burst`: 25× `broker` denied `ACL denied` + Node-RED `alert` `brute-force` (`5 failures in 60s (acl_denied)`, `lane: external`).
  - `ufw-probe`: TCP `192.168.56.10:7579` dropped by UFW (`TimeoutError`); no `host` `fw_block` SSE event arrived within the 5 s trailing window (`host.online: true`, `host.denied: 0`).
  - Final `event_totals`: 82 accepted, 33 denied (`broker` 29, `bridge` 1, `platform` 3, `host` 0), plus 2 Node-RED `alert` events.
- **Note added 24 Dec 2026 on the run above:** `ok: true` then meant only that the check ran without an exception. For nine checks the denials or alerts were seen separately at that time. `ufw-probe` had only its timeout as evidence. `acp-denied` then sent `DELETE`.
- **EVENTS feed & live browser verification:** Upgraded `EVENTS` to a scrollable 40-row monotonic newest-first feed (`126px` dock height); live-verified in browser on `http://127.0.0.1:8788` with zero console errors. Lab is currently running.

## 24 Dec 2026 Defense Checks: Proof of Blocking, No DELETE

- **Defect 1:** `ok: true` meant only that the check ran without an exception. It did not prove that the attack was blocked. An open port `7579` would have counted as ok.
- **Fix:** Each check passes only with proof: a matching denied event or alert from the live event engine (MQTT, bridge and Node-RED checks), the exact HTTP status and oneM2M code (platform checks), or for `ufw-probe` a timeout on `7579` together with a successful control connection to `8443`. No proof means fail. The result has `passed`/`total` and the panel shows pass or fail on each button.
- **Defect 2:** `acp-denied` sent a real `DELETE /Mobius/sensor01/telemetry`. If that ACP had broken, the check would have deleted the container.
- **Fix:** it now sends `GET` as `Cbridge`, which has only CREATE there. Mobius answers `403` / RSC `4103` (seen live at 02:58). No check uses a method that can change platform data.
- **Tests:** 105 Python tests, `node tests/monitoring.test.cjs` and `node --check` pass (03:05).
- **Live run of all checks (03:03 +08:00):** 10/10 passed in 34.7 s, started from a script against the running lab with the event stream of the running panel as evidence. The panel was restarted at 03:07 and runs the new code.
- **Repeat and failure cases, same method:** two `rate-burst` runs directly after each other both gave 25 of 25 denials and their own `brute-force` alert; each run uses a new MQTT client id, because Node-RED alerts once for each id in 60 s. The probe pointed at the open port `8443` failed as it should (`not blocked: port 8443 open`), and `no-cert` without an event source failed too (`not confirmed: no broker event`).
- **UFW probe timeout:** 4.0 s instead of 1.5 s. Windows retries a refused connection for about 2 s, so a shorter wait could take a closed but unfiltered port for a filtered one.
- **Not changed:** `scripts/verify-platform.py` still sends the real `DELETE` as test N2 of Lab 5.
- **Not tested:** the new result display with the live panel. It was checked in headless Chrome with sample results at 1366 and 390 px.

## Clean shutdown (25 Dec 2026, 00:07 +08:00)

- Order: sensors and bridge, Mosquitto, nginx, Mobius, MySQL, then Control Panel, log shipper, SSH tunnel and VM. MySQL logged "Shutdown complete", VirtualBox showed `poweroff`. This run had forwarded 2008 readings and rejected 0.

## Earlier check (25 Dec 2026, 00:03 +08:00)

- The Control Panel was restarted at 22:42 on 24 December with the launcher's update action and runs the code of `main` (`a52b104`). From then until 00:03: 1952 readings forwarded, 0 rejected, 0 denied.
- The VM with 2048 MB and 3 cores is up for 1 h 42 min. All 7 services are active, 3 containers are up, no soft lockup, no out-of-memory message.
- The Mosquitto service restarts after a failure.

## Earlier check (24 Dec 2026, 03:07 +08:00)

- The user stopped the lab with `Greenhouse.exe` and started it again at 03:06, to load the Defense Checks fixes (`4cc9639`). Mosquitto, the VM (3072 MB, 4 cores, default paravirtualization), tunnel, log shipper, Control Panel, both sensors and the bridge run.
- All 7 VM services are active and 3 containers are up. All five event sources online. First readings reached Mobius by 03:07, 0 rejected, 0 denied. The earlier run (02:47 to about 03:06) had 100 readings forwarded and 0 rejected at 02:53, before the live checks.
- Tests: 105 Python tests, `node tests/monitoring.test.cjs` and `node --check` pass (03:05).
- The Control Panel runs the new Defense Checks code: `GET /api/checks` lists `acp-denied` with `GET`.

## Live page redesign (merged into `main`, 24 Dec 2026)

- The user approved the redesign on 24 December 2026. The full-page 3D view is in `main` and runs in the Control Panel on port 8788. History and decisions: `docs/archive/LIVE_REDESIGN.md`.
- First version: branch `live-immersive`, commit `9dd0b80`. Measured in headless Chrome on the RTX 4060 at 1600x830: 160 to 165 fps. 105 Python tests pass on the branch.
- Round 1 of the feedback, commit `47bf25d`: Events visible on landing, camera buttons on the right, smooth tab changes.
- Round 2 of the feedback, commit `ace8924`: Events lists every reading, holds the accepted and denied counters and collapses to the left edge; three camera buttons in one row, no Inside button; the 3D view loads in small steps and fades in.
- Commit `9b1fadd`: collapsing Events no longer moves the camera; the buttons stand right under the readings.
- Round 3, commit `91cfd89`: acrylic look for the whole web app, and a new 3D world with the cardboard greenhouse of `docs/enclosure/` on a farm at dusk; Minimal draws the same place. 105 Python tests pass. Measured in headless Chrome on the RTX 4060 at 1600x830: 161 to 165 fps, 107 draw calls and 363 000 triangles with the shadow pass, at most 7 blurred surfaces.
- Small changes after it: smaller heading, Events 14 px from the edge, Defense Checks below the first screen, red Stop all, GitHub icon, longer connection queue in the panel server.
- Scroll cue "Checks & Metrics" on the first screen, commit `cd296ce`.
- Round 4 and the sensor correction, commit `45f9ae5`: the data of Zone A and Zone B starts at the DHT22 and DHT11 in the cardboard model, the floating sensor posts are gone, no label covers the sign. Quality levels high, medium and low follow the measured frame time. On the RTX 4060 at 1534x958 all levels reach 163 to 165 fps. After an artificial load the level is back at high in 75 s.
- 59 of 59 browser checks pass in the World view and in the Minimal view, and 105 Python tests pass. Not tested: integrated GPUs (the laptop runs in NVIDIA-only mode), a real touch screen, a visible Brave window. Details: `docs/archive/LIVE_REDESIGN.md`.
- Evening of 24 December: the default camera is tilted down and Defense Checks stand at the end of the page (`85e330f`, 59 of 59 browser checks in both views); Minimal no longer draws the cardboard model (`69966e1`).
- Last checks before the merge (`d2a7567`, headless Chrome on the RTX 4060): 65 of 65 in World, 64 of 64 in Minimal at the high and the low level, no failure. During one full turn of the scene no label covers the heading, the readings or the buttons.
- After the merge (`5ac6f31`): viewer switches, state of silent sensors, reduced motion and forced colours fixed; Minimal has direct arcs from both sensors to the broker. Full check again: 70 of 70 in World, 69 of 69 in Minimal at the high and the low level. 105 of 105 Python tests pass.
- 25 December, feedback of the user on the merged page: the blur sheet ends softly below Defense Checks, the grain is gone on all tabs, the cut in the World sky is closed (`991bb94`); the External Client is hidden and fades in only for a denied packet or a running Defense Check. Checks: the World run passed; the Minimal run had one failure in the scroll cue check, which then passed 13 of 13 repeats; 10 page loads and simulated denials at the low level without an error; 105 Python tests pass. The External Client was tested with simulated denials, not yet with a real Defense Check.
- Not tested: integrated GPUs, a real touch screen, screen readers. Camera flights between Overview, Zone A and Zone B still move with reduced motion.

## VM kernel crash and new VM size (24 Dec 2026, 22:11 +08:00, solved)

- The Ubuntu kernel crashed at about 22:11:17 after 19 hours of uptime. The console showed repeated page faults and the VM no longer answered on the network. VirtualBox still reported it as running.
- Between 22:11:15 and 22:11:19 Windows loaded a new kernel driver of other software on the laptop. The times match; the cause is not proven.
- The VM was powered off and started again at 22:21:04. SSH answered after 23 s. MySQL finished its crash recovery without an error. All seven services and the three containers are up, and the bridge forwards both sensors.
- Readings between 22:11 and 22:21 are not stored in Mobius: the bridge counted about 240 failed or rejected messages.
- **New size (user, 24 Dec 2026, permanent): 2048 MB RAM and 3 cores**, instead of 3072 MB and 4 cores. Paravirtualization stays at default. Two minutes after the start: 1179 of 1948 MB used, 768 MB available, 41 MB swap used, load 0.55, no soft lockup. After 43 minutes: 1161 MB used, 787 MB available, 108 MB swap used, load 0.96, no soft lockup and no out-of-memory message, all seven services active. After 1 h 42 min: 1135 MB used, 813 MB available, 178 MB swap used, no soft lockup, all seven services active. The load average was 4.9 at that moment with the CPU about 98% idle. A run of a whole day is not tested yet.
- Way back: power the VM off, then `VBoxManage modifyvm iot_ubuntu_server --memory 3072 --cpus 4`.

## Boot problems with the earlier Hyper-V setting (04:26 probably the same hang)

- 04:03, headless: clock correct, load 10 to 14.
- 04:21, window: guest clock ran about 29 times too fast on `tsc-early`. This command corrected it: `echo hpet | sudo tee /sys/devices/system/clocksource/clocksource0/current_clocksource`. Event timestamps from about 04:21 to 04:25 may be wrong.
- 04:26, window: hung in early boot in the `raid6_pq` module and was powered off with `VBoxManage controlvm iot_ubuntu_server poweroff`. MySQL and Mobius had been stopped cleanly before this boot.
- After each start, check that `/proc/uptime` advances at the same rate as the host clock.

## Moved from STATE.md on 30 December 2026

### Lab 7 first run, detection times (18 December, simulators)

- **A5** `acp-changed`: **0.243 s**
- **A2** `brute-force` (`acl_denied`): **0.552 s**
- **A6** `implausible-value` (`99.9 °C`): **`<1 s`** (~0.75 s host-vs-VM clock offset noted)
- **A4** `brute-force` (`cse_origin_mismatch`): **2.035 s** (+ `cse_denied 4103` **0.999 s**)
- **A3** Welford `rate-anomaly`: **58.001 s** (`rate=309/min`, `mean=12.0`, `n=11`)
- Plus **A1** `tls_failure` **0.383 s** & **A7** `fail2ban_ban` **0.277 s**.

### Demo attacks with `greenhouse-5` (30 December)

- **Demo attacks with `greenhouse-5`:** `fake` raised `implausible-value` and `sensor-mismatch`; `topic` was denied by the ACL and raised `brute-force`; `flood` was dropped by the rate limit and raised `rate-anomaly` (615 per minute). Repeated at 23:19 with `greenhouse-7`: the same alerts, `rate-anomaly` 11.1 s after the start of the flood.

### Running state and checks of 25 December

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
- **`logrotate.service` fixed (00:38).** It failed at midnight on 24 and 25 December, because the MySQL account `debian-sys-maint` did not exist: it was lost when the database was initialized again on 16 December. The account exists again with the password of `/etc/mysql/debian.cnf` and only the `RELOAD` privilege. A forced rotation of the MySQL logs and a run of the service pass; the VM has no failed units. The next timer run is on 26 December, 00:00. Copies of the VM made before this fix still have the fault.
- **Audit of all documents and code (25 Dec, 03:40 to 03:55):** four agents checked the lab documents, guides, Python and web code, and launcher; two others checked the result again; the main session reviewed every change.
  - Main finding: `scripts/setup-all.ps1` still built an older lab, without the backup timer, the backup certificate and the GRUB fix, and it started the lab programs with administrator rights. Corrected. `-Phase monitoring` was run on the live lab: exit code 0, all lab programs without administrator rights, all 10 Defense Checks passed afterwards. The phases `host`, `vm` and `platform` were not run on a new machine.
  - The script tested port 8883 with a bare TCP connection, which Mosquitto logs as a failed TLS handshake. The entry of 25 December, 03:45, in the event log comes from this test and is no attack. The script now reads the listener table.
  - A complete read of the enclosure guide, `docs/archive/LIVE_REDESIGN.md`, `docs/archive/LAUNCHER_3D_SPEC.md` and `docs/archive/OVERNIGHT_MISSION.md` followed: the 27 parts and 20 steps of the enclosure guide match its 3D model, six outdated statements in the other three were corrected.
- **Documents compared again with the code (25 Dec, 16:40):** five agents read the guides, specifications, lab answers and risk documents completely; the main session checked every change. Corrected: old names, test counts, one event type and texts about finished steps. The texts of the enclosure guide were read too. In `docs/archive/` only the headers were checked, because both files are history. The README has new pictures of the live page (16:48, 2720 × 1720) and a diagram with the data paths to the Control Panel. The presentation has new pictures on slide 4 (17:13), and three sentences of `docs/presentation/SCRIPT.md` were brought up to date.
- 147 Python tests and the Node-RED function tests passed then. All 10 Defense Checks passed on the live system with the new limits (03:01, 34.8 s, and again at 03:19).

## Archived Bring-Up History (16 Dec 2026 — Historical Reference Only)
- Early Ubuntu 26.04.1 ISO boot stalled; switched to SHA256-verified Ubuntu 24.04.5 LTS under `.local/downloads/` with unattended cloud-init (`labadmin` SSH key).
- Transient VirtualBox KVM paravirtualization watchdog soft lockups during initial MySQL bootstrap were resolved at the time by switching to `paravirtprovider=hyperv` with IOAPIC/x2APIC enabled (keeping `3072 MB RAM / 4 cores`), repairing `dpkg`, reinitializing MySQL, and completing Labs 1–7 live verification on 16 Dec 2026 and Wave 3 on 18 Dec 2026.
- Initial VBox unattended installer password echo was rotated before Ubuntu 24.04 install; all current credentials live solely in git-ignored `.local/` and VM `0600`/`0640` paths.
