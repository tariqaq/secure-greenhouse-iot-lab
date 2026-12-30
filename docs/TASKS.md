# Mission Task Tracker — Smart Greenhouse IoT (Labs 1–7)

Updated: 30 December 2026 — **Labs 1–7 built and run with a real ESP32-S3 (unplugged since 23:27 for the enclosure, web app in simulator mode); open sheet items below and in `docs/LAB_AUDIT_REPORT.md`**

| Workstream | Owner | Scope & Deliverables | Status |
|---|---|---|---|
| **A — Reproducible Fresh Setup** | `broker-sec` | `scripts/setup-all.ps1` (phased `-Phase`, `-DryRun`, `-SkipExisting`, `.env` var alignment), `docs/REPRODUCIBLE_SETUP.md`, AST/syntax/dry-run & offline unit test verification | `done` |
| **B — Full Labs 1–7 & Rubric Audit** | `vm-platform` | Audit Labs 1–7, Lab 5A, M1–M12, SR-01–SR-13, Week 13 demo readiness; author `docs/LAB_AUDIT_REPORT.md` & verify live VM health (`3072 MB / 4 cores`) | `done` |
| **C — Updated Greenhouse Proposal** | `monitoring` | Rewrite submission-ready `docs/PROPOSAL_SMART_GREENHOUSE.md` (preserving UniKL MIIT / IIB20804 / lecturer & member metadata, harmonized `A1`–`A12`, Table 14 `1–29`, formal `SHALL` RTM) | `done` |
| **D — Control Panel (`netbug` + 3D Twin)** | `ops-dashboard` | `src/control_panel/` (`netbug` dark UI, twilight Three.js 3D greenhouse with `InstancedMesh` & off-tab pause, 1 s non-blocking VM/Host polling via verified `.local/known_hosts` SSH, 7 live log streams, Customize popover, `ESP32` switch, formatted Markdown doc viewer) | `done` |
| **E — Repo Hygiene, README & Git Sync** | `verifier-docs` | `docs/TASKS.md`, secret-free Git hygiene (`.gitignore` guardrails, 0 leaks in history), lecturer-ready `README.md`, `STATE.md`/`RESUME.md`/`AGENTS.md` sync | `done` |
| **F — 22 Dec Compliance Remediation** | `audit-*` swarm | 90-day CRL renewal, Lab 3 T6/T7 + PSK bytes + `lab3_tls.pcapng` + `docs/LAB3_ANSWERS.md`; Lab 4 SSH/nginx `:80`/upgrade/SBOM + Lab 5A `grpLatest`/`lbl` + orphan `/Mobius/greenhouse` removal + `docs/LAB4_5_ANSWERS.md`; Lab 1 `docs/LAB1_BASELINE.md` + Design Steps 1–10; Lab 6 Threat Dragon JSON/PNG + `G01` tree; Lab 7 backup script + screenshot/package rebuild; `docs/MINI_PROJECT_REPORT_APPENDICES.md` (§7 & Appendix E) | `done` |
| **G — 23 Dec Live-State Sync** | `root` | Checked live VM/host against repo and docs; corrected Mosquitto, Node-RED, Mobius bind, Lynis, harness counts, SSH role wording and Lab 6 DFD; synced VM `compose.yaml` to pinned `nodered/node-red:5.0.10` | `done` |
| **H — Dashboard, Report, Slides & Videos** | `root` | World/Minimal 3D views, compact 3-page PDF report, 8-slide presentation, English and Malay showcase videos, explanatory text removed | `done` |
| **J — VM Boot Stability** | `root` | User set paravirtualization to `Default`; clean boot and correct clock observed; kernel crash on 24 December solved by a restart; 2048 MB and 3 cores since then; watching for slowdowns | `monitoring` |
| **K — Audit and Fixes** | `root` | 25 findings across panel, bridge, Node-RED and setup scripts; see `STATE.md` for the two known limits | `done` |
| **L — 3D Speed** | `root` | Fewer draw calls, native refresh rate, 2.1 s transition, no trees in the camera path | `done` |
| **M — Short Videos** | `root` | 1:43 English and 1:51 Malay, 1080p at 30 fps, recordings of the current Control Panel, ElevenLabs voices (third version, 25 Dec) | `done` |
| **N — Second-Laptop Package** | `root` | `share/` guide and scripts, two ZIP files, tested from an empty folder on this laptop | `done` |
| **O — README and Lab 7 Report** | `root` | New README with a simple diagram; submitted Lab 7 PDF in the Docs tab and README. 30 December: PDF removed from the repository, both now show `docs/LAB7_ANSWERS.md` | `done` |
| **P — Speaker Slides and Scripts** | `root` | Slides reordered to two for each member, new traceability slide, `docs/presentation/SCRIPT.md` | `done` |
| **Q — Demo Enclosure Design** | `root` | Cardboard greenhouse for the ESP32-S3: 27 numbered part types, cutting drawings, 20-step 3D guide in `docs/enclosure/`, published with GitHub Pages | `done` |
| **R1 — Launcher App** | `W1` | `Greenhouse.exe`: window, tray icon, status lights, supervision | `done: 29 checks against a fake lab; runs as administrator; Start and Stop clicked by the user on the real lab` |
| **R2 — Lab Script** | `W2` | `launcher/greenhouse.ps1`: base folder, import from Drive files, Mosquitto permission, update, recovery from a hung VM boot | `done: live stop 9 s, full start 63 s, 2 of 2 cycles, 3 of 3 VM reboots` |
| **R3 — Event Engine** | `W3` | Real accepted and denied events from all layers, `GET /api/events` | `done: 9 of 9 real denials shown once with the right layer and reason, in under 1 s` |
| **R4 — Live 3D Packets** | `W4` | Packets only from real events, red packets that shatter where they are blocked, alerts | `done: all 9 kinds of real denial seen in the 3D view, 165 fps during a burst` |
| **R5 — Counters and Feed** | `W5` | Live totals, event feed and stream client in the Control Panel | `done: shown live with real denials, no console errors` |
| **R6 — Review and Live Tests** | `W6`, `root` | Independent review, acceptance tests from `docs/archive/LAUNCHER_3D_SPEC.md` | `done: 8 findings fixed; results in docs/archive/STATE_HISTORY.md` |
| **R7 — 3D External Client Node, Host-Only Defense Checks Panel & Unobstructed Layout** | `root` | 3D External Client node (World + Minimal), host-only Lab 1–7 Defense Checks panel (`security_checks.py`, `GET /api/checks`, `POST /api/check`, 10 bounded checks + Run all), inline `.chart-bar` counters and 40-row scrollable Events + Defense Checks dock below 3D canvas | `done: 91/91 Python unit tests, node --check, node tests/monitoring.test.cjs PASS` |
| **R8 — Defense Checks: Proof of Blocking, No DELETE** | `root`, Sonnet agents | A check passes only with a matching event, alert or exact response; `acp-denied` uses `GET`; pass or fail on each button | `done: 105 Python tests, live 10/10 with proof, forced failures detected; running in the panel since 03:07` |
| **R9 — Live Page Redesign** | `root`, Sonnet agents | Full-page 3D view with the interface on top, acrylic look, farm with the cardboard greenhouse, quality levels for the GPU; plan, feedback and results in `docs/archive/LIVE_REDESIGN.md` | `done: approved by the user and merged into main on 24 December 2026; integrated GPUs and a real touch screen not tested` |
| **S — Code Review** | `root`, 15 agents | Whole project: logic, design, speed, dead code, visual faults, motion; main findings tested on the running lab. Results and verdicts: [CODE_REVIEW.md](CODE_REVIEW.md) | `done` |
| **T — Fixes from the Code Review** | `root`, Opus and Sonnet agents | All 33 findings of [CODE_REVIEW.md](CODE_REVIEW.md), approved by the user on 25 December, 15:00. Order of the work: files, not numbers. Two waves of agents: 6 for the fixes, 8 to check them. The table below shows the state | `done` |

## Fixes from the Code Review (25 December 2026)

| Area | Findings | State |
|---|---|---|
| Sensors, bridge, log shipper | 1, 5, 12, 26 | done, tested live |
| Node-RED, Grafana, nginx | 2, 7, 19, 27 | done, tested live |
| Control Panel server, report, archive | 3, 7, 9, 10, 11, 20, 28 | done, tested live |
| Control Panel page | 3, 4, 8, 11, 14 to 18, 20, 31 to 33 | done, tested live |
| 3D view | 3, 20, 29, 30 | done, tested live |
| Launcher and setup scripts | 6, 13, 21 to 25 | done, tested live except 13 and 24, and the deployment of a renewed revocation list (6) |

## Completed Milestones
- [x] Labs 1–7 live rebuild & Wave 3 verification (Mosquitto mTLS `8883` + ACL + 90-day CRL, `updater.py` `5/5`, VM hardened + `fail2ban` `30m`, nginx `8443` + Mobius ACPs + `grpLatest`, monitoring stack + Grafana RBAC, **all 4 alert rules `<60 s`**: A5 `0.243 s`, A2 `0.552 s`, A6 `<1 s`, A4 `2.035 s` + `4103 0.999 s`, A3 Welford `58.001 s` `n=11`, plus A1 `0.383 s` & A7 `0.277 s`, 10 high-res screenshots, layered `sensor02`→`sensor02b` revocation/recovery).
- [x] `netbug` Carbon Minimal Control Panel v2 (`http://127.0.0.1:8788`): Three.js 3D Greenhouse Twin with pipeline-accurate state sync, CSV/ZIP & headless-Chrome PDF/HTML export modal, seamless embedded Grafana (`kiosk` + default home `greenhouse.json`) & Node-RED tabs, auto-scrolling Logs, verified SSH `known_hosts` polling, non-intrusive TCP listen check (`941a43a`), Windows 11 `Get-CimInstance` logshipper probe (`d0d7af8`), and strict UI copy cleanup.
- [x] New-laptop live verification & full Mini Project Brief / Rubric compliance audit + remediation (22 Dec 2026).

## Remaining Items
- [x] Findings of `docs/CODE_REVIEW.md`: the user chose all 33. Of the 8 "maybe" points, three were done on the way and one in part (marked in section 5 there), four stay open.
- [x] Try the second-laptop package on the other members' laptops.
- [ ] Let Malay speakers review the Malay video.
- [x] Showcase videos made again on 25 December with the current Control Panel (outside git, `D:\iot_secure_gh\showcase`).
- [x] Residual risk of `G13`: 2 × 4 = 8, as signed off, now also in `docs/MINI_PROJECT_REPORT_APPENDICES.md`.
- [x] Risk assessment `G01` to `G14` redone against the running system, same values in Lab 6, appendix and threat model file (25 December 2026).
- [x] `G04`, `G11` and `G14` accepted by the risk owner Dasuki, `G09` by the risk owner Fadhil (25 December 2026).
- [x] LAN viewing removed, bridge and other lab programs without administrator rights, daily backups on the VM (25 December 2026, see `STATE.md`).
- [x] Software fixes for the risk assessment, live and tested (25 December 2026, see `STATE.md`): flood limits (`G09`), encrypted backups with a copy on the laptop and a restore test (`G08`), disk-full alert (`G10`), encrypted key files (`G01`), log archive on the laptop (`G05`).
- [x] `Greenhouse.exe` shows the real state also when the lab is started or stopped outside its window, and has a live log at the bottom (25 December 2026).
- [x] Recovery file for the encrypted keys, kept by the user outside the repository, tested with a copy of the keys (25 December 2026).
- Skipped by the user (25 December 2026): moving the setup package with the unencrypted keys off the laptop. `G01` stays at 8.
- [x] MySQL maintenance account in the VM repaired, `logrotate.service` runs (25 December 2026, see `STATE.md`).
- [ ] Build the cardboard greenhouse enclosure for the demo (guide: `docs/enclosure/README.md`; measure the wired board first).
- [x] Physical **ESP32-S3 + DHT22 + DHT11** integration as `sensor01`, tested live (30 December 2026, see `STATE.md`).
- [x] Path from the board to the broker: laptop hotspot and `src/relay.py` on `192.168.137.1:18883`. The Mosquitto listener and ACL did not change (30 December 2026).
- [x] `SR-13` disagreement rule `sensor-mismatch`: deployed, normal humidity gap measured (16 % RH), tested live with crafted readings (30 December 2026).
- [x] `SR-13` silent sensors: `sensor-stale` deployed and tested live (30 December 2026).
- [x] Check of all lab sheets against the system with the ESP32, live tests repeated (30 December 2026, see `STATE.md`).
- [x] Board firmware checks certificate dates (`greenhouse-2`, 30 December 2026).
- [x] Revocation drill with the board certificate, readings back after 8 s (30 December 2026).
- [x] Signed firmware updates with rollback check on the board (`scripts/update_esp32.py`, 30 December 2026).
- [x] Other Windows services blocked for the two lab networks (30 December 2026).
- [x] Lab 5A: bulb exercise, Newman run and Part F table on a throwaway VM (30 December 2026). Never loosen the project Mobius for it.
- [x] Lab 1: missing screenshots, Wireshark capture and full scans recreated on the throwaway VM (30 December 2026).
- [x] Web app: zone B marked everywhere as virtual simulator data, bold "ESP32", 3D view with a drawn virtual sensor for zone B and the DHT11 as backup check of the DHT22 (30 December 2026).
- [x] Fixes for `G15` to `G19`, approved by Tariq, live tested: relay accepts only the board, time from the relay, USB PIN, own simulator certificate `sensor01-sim` with the old one revoked, bridge refuses old readings; firmware `greenhouse-5` (30 December 2026, see `STATE.md`).
- [x] Lab 7 A7 (SSH) repeated: `fail2ban` ban after about 1.6 s, lifted by a timer on the VM (30 December 2026).
- [x] `G15` to `G21` (`docs/LAB6_THREAT_MODEL.md`): Values and owners agreed by the team, 30 December 2026 (recorded by Abdul Guddus Tariq, Context & Risk Lead).
- [x] Lab 6 complete, with notes (30 December 2026). Submission PDF: `.local/lab6_submission/`, outside git.
- [x] Wi-Fi code of the board simplified, full radio power, `greenhouse-7` installed and tested (30 December 2026, see `STATE.md`).
- [ ] Try the board once on a second real Wi-Fi network before the demo.
- [ ] Remove the demo attack commands from the firmware after the demo.
- [x] Threat model opened in OWASP Threat Dragon 2.6.2, missing labels added (30 December 2026).
- [x] Lab 4: own SSH key for `secadmin`, `operator` and `auditor`, tunnel limited to Grafana, roles tested (30 December 2026).
- [x] Lab 4: sudo password for `secadmin` set (30 December 2026).
- [x] Lab 5: `config` container and own ACP for `sensor01` and `sensor02b`, N3 of the sheet tested (30 December 2026).
- [ ] Scan the laptop from a second device on the hotspot.
- [x] Presentation PDF exported again with the ESP32 pictures (30 December 2026).
- `SR-13`: the test with a heated or cooled real sensor was dropped (decision of Tariq, 30 December 2026). The rule is tested with crafted readings only.
- [ ] Test on the real board: hotspot turned off and on during operation.
- [x] `G03` (Amjad), `G04` and `G14` (Dasuki), `G13` (Tariq): Reviewed by the risk owner on 30 December 2026 with the ESP32 running, values unchanged (recorded by Abdul Guddus Tariq, Context & Risk Lead).
- [x] `G07` (Dasuki) and `G09` (Fadhil) for the relay on the hotspot: reviewed by the risk owners on 30 December 2026, values unchanged (recorded by Abdul Guddus Tariq, Context & Risk Lead).
- [x] Project made ready for the Mini Project Report: gaps against brief, rubric and template closed, own certificates for Control Panel and VM log shipper, limited MySQL account for Mobius, 30-day log retention on the VM, `SECURITY.md`, missing proofs captured (30 December 2026, see `STATE.md`).
- [ ] Write the Mini Project Report. Due 31 December 2026, 5 PM, at most 2 files.
- [x] Rotation for `mosquitto.log` on Windows: at lab start and stop, compressed, archives deleted after 30 days (30 December 2026, tested on temporary files).
- [x] First rotation of the live `mosquitto.log` checked (30 December 2026, 20:13:37, 82 MB to 5.3 MB; fix in commit `5fb2d77`).
- [x] Evidence package for the lecturer built (30 December 2026): `.local/report_submission/Smart_Greenhouse_Evidence.zip`. New pictures and a recorded attack run in `.local/evidence/screens-2026-12-30/`.
- [x] `.local` limited to the lab user, SYSTEM and Administrators; old Lab 7 PDF removed from the repository (30 December 2026).
- [ ] Week 13 rehearsal (slides ready), and individual Week 14 peer evaluation forms.

<!-- live-checkpoint -->
Checked against the running system on 25 December 2026, ESP32 path on 30 December 2026. Current state and start-up steps: `STATE.md` and `RESUME.md`.
<!-- /live-checkpoint -->
