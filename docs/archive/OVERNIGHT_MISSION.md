# Overnight Mission Specification — Smart Greenhouse IoT Project

> Archive. The VM settings in this file are old. The VM has 2048 MB RAM and 3 vCPUs since 24 December 2026, and default paravirtualization since 23 December 2026.

- **Created**: `2026-12-16 04:40 +08:00` (Asia/Kuala_Lumpur)
- **Scheduled Start**: `2026-12-16 06:01 +08:00` (immediately after `2026-12-15T21:59:59Z` 5-hour quota reset to 100%)
- **Mode**: Autonomous AFK swarm execution (user is sleeping; do NOT wait for user answers).
- **Status**: `COMPLETE & VERIFIED (Archived 16 Dec Mission Spec — Superseded by 18 Dec Wave 3 & 22 Dec 2026 Compliance Audit)`
- **Note**: kept as written on 16 December. Some settings have since changed; see `STATE.md`.

---

## Non-Negotiable Rules & Safety Guardrails

1. **VM Allocation**: Keep `iot_ubuntu_server` fixed at **3072 MB RAM and 4 vCPUs** (`paravirtprovider=hyperv`).
2. **Host Specs**: Laptop has **16 GB RAM** and 16 logical CPUs. Poll/adjust test intensity safely so the host never stalls or OOMs.
3. **Skip Very Risky Actions**: If any operation is genuinely high-risk (e.g., wiping/rebuilding the working live VM, modifying unrelated host firewall or Hyper-V/VBS settings, or exposing secrets), **note it clearly in this file and `STATE.md`, and skip it cleanly**.
4. **Publication & Secret Boundaries**: NEVER stage or commit `.local/`, `mainfiles/`, `project_context/`, root handoffs, `PROJECT_CONTEXT.md`, private keys, `.env`, passwords, or raw packet captures. Always use selective `git add` and verify `git diff --cached`.
5. **Continuous MD & Git Sync**: Update `STATE.md`, `RESUME.md`, `AGENTS.md`, `docs/TASKS.md`, and this file after every verified milestone, committing and pushing cleanly to `origin/main`.
6. **Honesty**: Never fabricate test results, script verifications, or rubric compliance.

---

## Workstream A — Reproducible Fresh Windows 11 + VirtualBox Setup & Verification

**Goal**: Anyone with a fresh Windows 11 laptop + VirtualBox installed (and optionally VirtualBox MCP in an AI agent) can `git clone https://github.com/tariqaq/secure-greenhouse-iot-lab`, run the setup scripts, and reproduce the exact same working environment end-to-end.

1. **Author clean, modular, idempotent semi-unattended setup scripts**:
   - Unified entrypoint `scripts/setup-all.ps1` with phased flags (`-Phase host|vm|platform|monitoring|verify|all`, `-DryRun`, `-SkipExisting`) and clear preflight checks (Windows 11, Administrator/UAC check, VirtualBox `VBoxManage`, Python 3, host RAM check).
   - Modular phase helpers covering:
     * **Host Phase**: Eclipse Mosquitto download/install, host-only adapter `192.168.56.1`, scoped Windows Firewall rule (`GreenhouseLab-MQTT-HostOnly`), fresh EC P-256 PKI + CRL generation (refusing overwrite if `.local/pki` exists), secure Mosquitto 8883 mTLS + ACL + CRL deployment, Python `.local` venv setup.
     * **VM Phase**: Ubuntu 24.04.5 LTS ISO download + SHA256 verify, VM creation/config (`3072 MB RAM`, `4 vCPUs`, `paravirtprovider=hyperv`, IOAPIC/x2APIC/HPET on, NAT + Host-Only `192.168.56.10`, VRDE bound `127.0.0.1`), unattended autoinstall VISO + SSH key setup.
     * **Platform Phase**: Mobius 3.0.1 (`cd6aa2a`) + MySQL 8.0 (`127.0.0.1:3306`) + nginx mTLS `8443` + CRL + `/var/log/nginx/onem2m.json` + UFW + `fail2ban` + SSH hardening + named RBAC accounts + per-device/app AEs & ACPs + `greenhouse-logshipper.service`.
     * **Monitoring Phase**: Docker Compose (`influxdb:2.7` 30d retention, `nodered/node-red:latest`, `grafana/grafana:11.4.0`), `.env` secret generation, Grafana RBAC (`secadmin`/`operator`/`auditor`), SSH port-forward (`127.0.0.1:3000`, `1880`), and Control Panel launch (`http://127.0.0.1:8788`).
   - Author `docs/REPRODUCIBLE_SETUP.md` (clean step-by-step guide for both direct PowerShell execution and VirtualBox MCP agent automation).
2. **Swarm Verification of Setup Scripts** (respecting 16 GB host RAM and non-destructive to working VM):
   - PowerShell syntax/AST parse & `-DryRun` execution of every phase.
   - Bash syntax check (`bash -n`) and LF line-ending verification for all Linux scripts.
   - Python unit tests (`.local\Scripts\python.exe -m unittest discover -s tests -v`) + Node monitoring test on VM.
   - Non-destructive idempotency checks against the live host/VM verifying preflight, detection of existing components, and zero unintended mutations.

---

## Workstream B — Full Labs 1–7 & Mini-Project Rubric Compliance Audit

**Goal**: Audit the entire repository, docs, and live testbed against every lab file (`Lab 1`–`Lab 7`, `Lab 5A`) and the **Mini IoT Project Brief / Rubric** in `mainfiles/` & `project_context/`.

1. Inspect `project_context/extracted/` and `PROJECT_CONTEXT.md` for every lab objective and rubric criterion (M1–M12, SR-01–SR-13, Week 13 demo checklist: 3 blocked attacks, 2 detections < 60s, revocation & recovery, sanitized exports, screenshots/evidence).
2. Produce **`docs/LAB_AUDIT_REPORT.md`** mapping each lab (1–7) and each rubric item to:
   - Required goal
   - Actual verified implementation & evidence
   - Any gaps found & fixed during the 6:00 AM run (or honestly marked hardware-pending for physical ESP32 + dual DHT22).
3. Fix any real software, config, or documentation gaps uncovered during the audit and re-verify live.

---

## Workstream C — Rewrite Updated Smart Greenhouse Project Proposal

**Goal**: Rewrite the group's original Smart Classroom proposal into a clean, submission-ready **Smart Greenhouse Temperature & Humidity Monitoring System Proposal**.

1. Inspect the original proposal in `mainfiles/` / `project_context/` to preserve exact course metadata:
   - Course: **IIB20804 IoT Application Security**, UniKL MIIT, October 2026 semester.
   - Lecturers: **Prof. Dr. Shahrulniza Musa** and **Ts. Noor Hazlina Abdul Mutalib**.
   - Group members & student IDs (exact from `PROJECT_CONTEXT.md`):
     * Ahmad Amjad Hakim Bin Roslan (`52215124042`)
     * Fadhil 'Imran bin Abd. Ghani (`52215124896`)
     * Abdul Guddus Tariq (`52215124580`)
     * Dasuki Bin Luqman (`52215124503`)
2. Author **`docs/PROPOSAL_SMART_GREENHOUSE.md`** covering:
   - Problem statement & pivot rationale (Smart Classroom → Smart Greenhouse advisory temperature & relative-humidity monitoring; no actuators).
   - System architecture (Windows Mosquitto mTLS 8883, Python bridge, Ubuntu VM nginx 8443 + Mobius 3.0.1/MySQL, Node-RED/InfluxDB/Grafana, virtual simulators now + physical ESP32-2432S028R + dual DHT22 plan).
   - Assets, trust boundaries, threat summary, security requirements (`SR-01`–`SR-13`), MTSFB TC GXXX:2026 Table 14 controls, privacy & 30-day retention, team roles, and updated project schedule/status.

---

## Workstream D — Major Control Panel (`src/control_panel/`) Overhaul

**Goal**: Elevate `src/control_panel/` (`http://127.0.0.1:8788`) into an ultra-clean, minimal, non-AI-slop Google **Material Design 3** operations console.

1. **Refined Multi-Layered Material Design 3 Color Palette & Motion**:
   - Keep `Roboto`, `Roboto Mono`, `Material Symbols Rounded`, and clean M3 tonal surfaces — upgrade beyond flat monochrome green by introducing layered dark slate-charcoal surfaces, muted botanical sage primary, cool steel-teal secondary accents, warm amber/terracotta status accents, and subtle depth layering.
   - Add smooth, tasteful Material motion (`cubic-bezier(0.2, 0, 0, 1)`) for button ripples/state layers, live indicator pulses, smooth dialog/drawer transitions, and clean tabular-num updates. Zero AI slop, zero neon glows, zero clutter.
2. **1-Second Live Polling + Ubuntu VM & Windows Host Telemetry**:
   - Upgrade `src/control_panel/server.py` with a lightweight, non-blocking background collector thread (so `GET /api/state` responds in <20 ms at **1 Hz / 1s polling** without stalling the UI!).
   - Collect live **Ubuntu VM stats** (CPU %, RAM used/3072 MB, Load avg, Disk %, Uptime, active systemd & Docker container status) and **Windows Host stats** (CPU/RAM, Mosquitto status).
3. **Individual Live Log Streams**:
   - Expose separate live log buffers in `/api/state` (e.g., `sensor01`, `sensor02b`, `bridge`, `mosquitto`, `nginx_onem2m`, `ubuntu_auth`, `docker_monitoring`) with per-stream filtering/selection so the user can inspect each service's logs individually in real time.
4. **Separate M3 Customize Dashboard Dialog**:
   - Add a `Customize` button in the Top App Bar opening a clean **Material Design 3 Modal Dialog** with M3 Switches letting the user toggle EVERY dashboard widget (Sensors & Controls, Ubuntu VM Stats, Infrastructure Health, Lab 1–7 Strip, and each individual live log stream) on or off — persisted in `localStorage`.
5. **Preserve & Polish Existing Features**:
   - Formatted HTML Markdown Side Sheet (`Lab 7 Answers`, `Playbook`, `RTM`, plus `Proposal` and `Lab Audit`), Virtual vs ESP32 mode switch, Start/Stop sensor & bridge controls, direct links to Grafana (`:3000`), Node-RED (`:1880`), and GitHub.
   - Verify live in the built-in browser at `http://127.0.0.1:8788` with zero console errors!

---

## Workstream E — Repo Organization, Lecturer-Ready README, MD System & Continuous Git Sync

1. Organize the repository cleanly for lecturer review (keep all working paths intact and all ignored local/course files excluded).
2. Create/update `docs/TASKS.md`, `STATE.md`, `RESUME.md`, `AGENTS.md`, and `README.md` (clean, lecturer-ready, with Mermaid diagram, reproducible setup quick-start, Labs 1–7 results, proposal & audit links).
3. Commit and push clean, verified, secret-free commits to `origin/main` after EVERY completed workstream.

---

## Completion Status (Archived — Finalized 16 Dec 2026; Updated 22 Dec 2026)

**COMPLETE & VERIFIED.** All Workstreams A–E plus post-mission upgrades (`netbug`-styled Control Panel at `http://127.0.0.1:8788` with realistic twilight Three.js 3D Greenhouse Twin, `InstancedMesh` GPU optimization + off-tab pause, clamped callouts, unobstructed `Zone A`/`Zone B`/`Inside` views, 4 s idle slow-orbit, equal-weight Temp+Humidity hero readouts, verified SSH `known_hosts` VM polling; Grafana `:3000` + Node-RED `:1880` tunnels; Wave 3 all 5 Lab 7 alert rules `<60 s` + 10 high-res screenshots; and 22 Dec 2026 full rubric compliance remediation) are verified. See `STATE.md` and `docs/TASKS.md` for current operational state.

<!-- live-checkpoint -->
Current checkpoint (2026-12-22 19:20 +08:00): Overnight mission archived as COMPLETE & VERIFIED. Wave 3 Lab 7 TTDs (all 5 rules <60 s, 10 screenshots) and 22 Dec compliance audit remediation complete; VM allocation remains 3072 MB RAM / 4 cores.
<!-- /live-checkpoint -->
