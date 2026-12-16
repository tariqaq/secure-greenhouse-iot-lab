# Rebuild state

## Active Phase 1 — Infrastructure & Baseline Bring-Up (Completed 16 Dec 2026)
16 December 2026 (01:38 +08:00): Phase 1 + Lab 1 live baseline + Lab 4 pre-hardening baseline verified.
- **Ubuntu VM (`iot_ubuntu_server`, 3072 MB RAM / 4 cores, Hyper-V paravirtualization):** Guest reboot/SSH verified; corrupted `/var/lib/mysql` reinitialized; `dpkg --audit` clean. MySQL bound to `127.0.0.1:3306`; Mobius 3.0.1 (`cd6aa2a`) active on `*:7579` with UFW baseline allowing `22/tcp` & `7579/tcp` from `192.168.56.1` only.
- **Lab 1 live baseline (verified):** End-to-end `sensor01`/`sensor02` -> Mosquitto `192.168.56.1:1883` -> `src/baseline_bridge.py` -> Mobius `192.168.56.10:7579` (`HTTP 200 / RSC 2000` on `/Mobius/sensor01/telemetry` & `/Mobius/sensor02/telemetry`). All 3 baseline attacks captured under ignored `.local/evidence/lab1-baseline/`: plaintext wildcard sniff (`greenhouse/#`), anonymous MQTT injection (`temperature: 99.9`), and cross-topic device/origin spoofing (`sensor01` -> `sensor02`, plus direct `X-M2M-Origin: Cattacker` `HTTP 201 / RSC 2001`).
- **Lab 4 pre-hardening baseline (verified):** Captured `nmap -sV -Pn 192.168.56.10` (`22/tcp`, `80/tcp` open) and `lynis audit system --quick` (Hardening index: 59, Warnings: 1, Suggestions: 50) under ignored `.local/evidence/lab4-pre-hardening/`.
- **Offline tests:** 10/10 Python unit tests pass (`.local\Scripts\python.exe`). `tests/monitoring.test.cjs` pending VM Node runtime.
- **Mission Control:** Live at `http://127.0.0.1:8788`.
- **Lab 3 live broker mTLS/ACL/PSK/updater (verified):** Windows Mosquitto switched to mTLS `8883` + per-device ACL + CRL (`1883` closed). `scripts/verify-mqtt.py` 7/7 PASS (`plaintext_1883_closed`, `tls_8883_reachable`, `no_certificate_rejected`, `wrong_ca_rejected`, `own_topic_delivered`, `cross_topic_absent`, `cross_topic_broker_denial_observed`). TLS-PSK 8884 comparison completed and 8884 closed. `src/updater.py` 5/5 live accept/tamper/replay/rollback checks PASS across restarts. Evidence under `.local/evidence/lab3-broker/`.
- **Lab 4 VM hardening (verified):** Named RBAC accounts (`secadmin`, `operator`, `auditor`; `labadmin` key login preserved), SSH hardened (`PermitRootLogin no`, `PasswordAuthentication no`), `fail2ban` sshd jail active, UFW allowing `22/tcp` & `8443/tcp` from `192.168.56.1` only (`7579/tcp` denied externally, MySQL `3306` loopback-only). Lynis hardening index improved **59 -> 61** (`.local/evidence/lab4-post-hardening/`).
- **Lab 5 nginx 8443 + Mobius ACPs (verified):** Re-signed `.local/pki/*.crt` with SKI/AKI (keys untouched); deployed `/etc/greenhouse/pki/` + `nginx.conf` (structured JSON `/var/log/nginx/onem2m.json`); provisioned per-device/app AEs & explicit ACPs (`provision_resources.py`); `scripts/verify-platform.py` **7/7 PASS** (dashboard retrieve 200/2000, bridge create 201/2001, dashboard create denied 403/4103, bridge delete denied 403/4103, origin spoof denied 403, no client cert 400, external 7579 timeout). Evidence under `.local/evidence/lab5-platform/`.
- **Lab 7 monitoring & secure E2E (verified):** Secure E2E telemetry (`sensor01`/`sensor02` -> mTLS 8883 -> `src/bridge.py` -> HTTPS 8443 -> Mobius, `HTTP 200 / RSC 2000`) verified in `.local/evidence/lab5-platform/secure-e2e.json`. Mobius ACP-change subscriptions (`HTTP 201 / RSC 2001`) created in `.local/evidence/lab5-platform/acp-subscription.json`. Monitoring stack deployed on Ubuntu VM: `node tests/monitoring.test.cjs` **PASS**, InfluxDB 2.7 (`720h0m0s` 30-day retention) ingesting live events, Node-RED 4 (`127.0.0.1:1880`, `adminAuth`, mTLS 8883, `/onem2m/notify` 200/2000), Grafana 11.4.0 (`127.0.0.1:3000`, RBAC `secadmin`/`operator`/`auditor` verified), Windows `logshipper.py` daemon running.
- **Lab 7 attacks A1–A7 & broker revocation (verified):** Ubuntu `greenhouse-logshipper.service` active (`deploy/platform/greenhouse-logshipper.service`). All 7 attacks A1–A7 executed (`attack-starts.json`), with A7 live-triggering `fail2ban` sshd 600s ban on `192.168.56.1` (~01:47 → ~01:57:30 +08:00). Broker-layer `sensor02` CRL revocation & `sensor02b` recovery **PASS** (`revocation-drill.json`, 6.35 s recovery, `sensor01` uninterrupted). Updated `docs/LAB2_RTM.md`, `docs/LAB6_THREAT_MODEL.md`, and `docs/INCIDENT_PLAYBOOK.md`.
- **Lab 7 final verification (COMPLETE 16 Dec 2026, 01:53 +08:00):** `192.168.56.1` unbanned after saving `fail2ban-a7.txt` (`Total failed: 5`, `Currently banned: 1`). Platform revocation/recovery complete (`revoked.crl` reloaded on nginx, `/Mobius/sensor02b` & `/Mobius/sensor02b/telemetry` provisioned `201/2001`, `platform-revocation-recovery.json`). InfluxDB A1–A7 TTDs measured (`attacks-a1-a7.json`): live alert TTDs **A6 1.080 s**, **A2 2.279 s**, **A4 3.545 s** (all <60 s), A1 event `1.327 s`, A3 flood rate `50` recorded, A5 blocked `403/4103`, A7 live-banned by `fail2ban`. Grafana live on `http://127.0.0.1:3000` (SSH tunnel); Mission Control live on `http://127.0.0.1:8788`. All Lab 2/6/7 docs finalized (`docs/LAB2_RTM.md`, `docs/LAB6_THREAT_MODEL.md`, `docs/LAB7_REQUIREMENTS.md`, `docs/LAB7_ANSWERS.md`, `docs/INCIDENT_PLAYBOOK.md`). Only physical ESP32 hardware (`SR-13`) remains pending hardware availability.

## Prior checkpoint (16 Dec 2026 01:01 — historical)
16December2026: user instructed stop all work, update all Markdown, commit/push/sync immediately and stop. No further setup, installation, guest diagnostics or tests are authorized until the user resumes. Root is saving this checkpoint only; local SSH command sessions are being cancelled. VM is left in its current state rather than issuing another guest operation.

Last operation before stop: clean ACPI shutdown did not stop the kernel-locked guest; VM was powered off, paravirtualization changed fromKVM toHyper-V withIOAPIC/x2APIC on, then started. **3072MB/4cores unchanged.** Installed Ubuntu boot/SSH had previously worked. The recovery reboot's success is unverified. Package setup was interrupted by the prior kernel lockup/restart; inspect and repair dpkg after explicit resume before rerunning bootstrap. No Mobius/monitoring deployment success is claimed.

## Current blocker — guest kernel soft lockups
During platform prerequisite package setup, Ubuntu console showed watchdog soft lockups on CPUs0–3, including mysqld and swapper. SSH sessions23918 and61580 stopped responding. Last successful log showed apt unpacking hundreds of prerequisites; install completion is NOT established. Pause/resume did not restore sustained responsiveness. Keep3072MB/4cores. Next attempt: change only paravirtualization/clock provider toHyper-V and restart guest, then inspect/repair dpkg before resuming bootstrap. No host Hyper-V/VBS changes authorized by this step.

## Live milestone — installed Ubuntu verified
16 December2026: Installed disk boot confirmed (hostname greenhouse), labadmin key-based SSH and passwordless sudo pass, static192.168.56.10 correct. VM remains3072MB/4cores. About2.5GB RAM available, existing2.9GB swap,17GB free disk. Installed SSH alias greenhouse-installed in.local/known_hosts; public fingerprint expected SHA256:bSUy0FGkosUakmzet+qwue9CUSZze1I8K84sMy8/KuM. Pause/resume was needed once for initial SSH responsiveness. Platform bootstrap installation now starting; completion not yet verified.

**LATEST CHECKPOINT — 16 December 2026:** Read [RESUME.md](RESUME.md) first. User requires **3072 MB RAM / 4 cores**; restored and verified. Ubuntu24.04.5 installer over SSH last reported **`curtin: Installation finished.`** Installed reboot/login not yet verified; live installer still had `/target` mounted. All platform, monitoring and Lab7 live acceptance work remains pending. Older resource experiments below are history. GitHub checkpoint is being synced at the user's explicit request.

Updated: 16 December 2026 (Asia/Kuala_Lumpur).

## Objective
Rebuild Labs 1–7 for a smart greenhouse monitor, with Lab 7 demonstration due in two days according to the user. Host: Windows Mosquitto. Guest: Ubuntu platform/monitoring. All measured results remain pending until executed.

## User resource constraint (latest)
The user explicitly requires 3072 MB RAM and 4 CPU cores. Restored this allocation and restarted the VM after the user's correction. Keep these values; earlier resource experiments below are history, not current configuration.

## Observed
- Existing VM iot_ubuntu_server (UUID 5354decb-1f5a-471f-beae-f0394e922bdd) is powered off and user reports no OS installed.
- Attached Ubuntu server ISO: C:\Users\trq\Downloads\ubuntu-26.04.1-live-server-amd64.iso.
- Disk: 25 GB. Current allocation 4 GB RAM, 2 vCPU; 3D disabled; DVD then disk boot. Initial 8 GB was reduced after observing only 5 GB host memory free.
- Adapter 1 already NAT. Configured adapter 2 host-only on VirtualBox Host-Only Ethernet Adapter; Windows address 192.168.56.1.
- Restricted VirtualBox remote-display bind address to 127.0.0.1.
- GitHub CLI works as tariqaq outside the sandbox. Sandbox credential check gave a misleading authentication failure; use elevated execution for authenticated gh operations.
- Source materials and previous context remain local and excluded from public git.

## Next
1. Verify install media and unattended install capability, install Ubuntu and establish SSH.
2. Install Windows Mosquitto and create isolated baseline with real evidence.
3. Deploy platform and security controls, execute positive/negative tests, monitoring and incident drill.
4. Complete sanitized evidence, RTM, Lab 7 answers and repeatable startup documentation.

## Completion gates
No Lab 1–7 completion claimed. See docs/LAB7_REQUIREMENTS.md. Physical sensor availability/integration is unverified; two simulators alone do not satisfy the final project's physical-node requirement.

## Session progress
- Public repository created and initial commit pushed: https://github.com/tariqaq/secure-greenhouse-iot-lab (main).
- User clarified: no hardware available; explicitly requests two random-data Python simulators for now, physical replacement later.
- Simulator/bridge created; five offline validation tests pass, integration not run. Unix numeric timestamps, schema validation and oneM2M status checks implemented.
- Monitoring Compose and Node-RED flows scaffolded, not deployed or acceptance-tested.
- Ubuntu unattended install started with local SSH keys and static guest address 192.168.56.10. Boot hit a kernel soft lockup/stall before installation. Hard powered off blank installer, disabled large pages and paravirtualization, reduced to 2 CPUs and restarted. Installation completion and SSH remain unverified.
- Initial VirtualBox unattended CLI unexpectedly echoed generated installer password to tool output. Logging now redacts password lines. Rotate guest password after first SSH access; current credentials/install media are ignored under .local. Do not print them.
- Mosquitto 2.1.4 installed and service running; UAC helper applied host-only baseline configuration. Real anonymous hello publish/subscribe at192.168.56.1:1883 passed (ignored .local/baseline-probe.json).
- SSH commands to guest require execution outside sandbox; sandbox gives permission denied. Known-host file must remain .local/known_hosts.
- Downloaded Ubuntu24.04.5 LTS and verified SHA256 against Canonical SHA256SUMS. Retried unattended install; installer password rotated and output now redacted. Current VM: 1vCPU,3072MB,KVM paravirtualization,IOAPIC+x2APIC enabled,HPET on,largepages off. This configuration progressed past the previous essential-drivers stall as of last observation; installation not confirmed complete.
- VBox log shows Windows Hyper-V/NEM fallback (AMD-V unavailable to VBox), a likely contributor to boot stalls. No host Hyper-V/security settings were disabled.
- Fresh EC PKI generated under ignored .local/pki, with certificate inventory. .local directory Windows ACL inheritance removed and access granted only current user,SYSTEM,Administrators before key generation.
- Six offline Python tests pass (validation and signed-update persistent version checks); Node monitoring tests also pass. All live platform/detection acceptance tests still pending.
- Latest: eight offline Python tests pass and Node monitoring tests pass after provisioning test additions.
- Actual two-node baseline probe passed: six random readings received at five-second intervals from sensor01 and sensor02. Raw local record .local/simulator-baseline.json. This does not yet establish forwarding to Mobius.
- Four-core Ubuntu boot progressed after pause/resume (no allocation change). SSH to live installer ubuntu-server@192.168.56.10 established with .local/lab-admin key; cloud-init done; installer logs show successful partitioning and active image extraction to /target. Do not interrupt disk installation. Installed labadmin login remains pending.
- Live installer host key is in .local/known_hosts; installed OS may generate a new host key. Verify its public key/fingerprint through console before updating the local known-host entry.

<!-- live-checkpoint -->
Current checkpoint (2026-12-16 09:55 +08:00): ALL WORK COMPLETE & SYNCED FOR SHUTDOWN (VM fixed 3072MB RAM/4cores). Labs 1–7 verified, hardened `scripts/setup-all.ps1` + `docs/REPRODUCIBLE_SETUP.md`, `docs/LAB_AUDIT_REPORT.md`, `docs/PROPOSAL_SMART_GREENHOUSE.md`, `tariqaq/netbug`-styled Control Panel at http://127.0.0.1:8788 with realistic twilight Three.js 3D Greenhouse World (`InstancedMesh` + off-tab pause, live clamped callouts for `sensor01`/`sensor02b`/`Gateway`, unobstructed `Zone A`/`Zone B`/`Inside` views, 4s idle slow-orbit, equal-weight Temp+Humidity hero readouts), Grafana `:3000` + Node-RED `:1880` tunnels, all docs & GitHub synced.
<!-- /live-checkpoint -->
