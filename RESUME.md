# Resume here — current checkpoint

**ACTIVE — Phase 1 & Lab 1 Live Baseline Complete (16 December 2026, 01:39 +08:00).**
- **VM (`iot_ubuntu_server`, 3072 MB RAM / 4 cores, Hyper-V paravirtualization):** `dpkg --audit` clean; MySQL on `127.0.0.1:3306`; Mobius 3.0.1 (`cd6aa2a`) active on `7579`.
- **Lab 1 live baseline (verified):** End-to-end telemetry (`sensor01`/`sensor02` -> Mosquitto `192.168.56.1:1883` -> `baseline_bridge.py` -> Mobius `192.168.56.10:7579`) and all 3 baseline attacks (plaintext wildcard sniff, anonymous injection, cross-topic/origin spoofing) captured in `.local/evidence/lab1-baseline/`.
- **Lab 4 pre-hardening baseline (verified):** `nmap` + `lynis` (Hardening index: 59) captured in `.local/evidence/lab4-pre-hardening/`.
- **Mission Control:** Live at `http://127.0.0.1:8788`.
- **Lab 3 (verified):** Mosquitto mTLS `8883` + ACL + CRL active (`1883` closed), 7/7 `verify-mqtt.py` PASS, PSK 8884 compared & closed, 5/5 live `updater.py` PASS (`.local/evidence/lab3-broker/`).
- **Lab 4 & Lab 5 (verified):** VM hardened (named RBAC `secadmin`/`operator`/`auditor`, SSH hardened, `fail2ban` active, UFW `22`/`8443` from `192.168.56.1` only, `7579` denied externally, Lynis **59 -> 61**); nginx `8443` + Mobius explicit ACPs live with `verify-platform.py` **7/7 PASS** and `/var/log/nginx/onem2m.json` active (`.local/evidence/lab4-post-hardening/`, `.local/evidence/lab5-platform/`).
- **Secure E2E & Lab 7 Monitoring (verified):** Secure E2E telemetry (`HTTP 200 / RSC 2000`) & Mobius ACP-change subscriptions (`HTTP 201 / RSC 2001`) verified; `node tests/monitoring.test.cjs` **PASS** on VM; InfluxDB 2.7 (30d retention), Node-RED 4 (mTLS 8883 + `adminAuth`), Grafana 11.4.0 (RBAC verified), and Windows `logshipper.py` are all live.
- **Lab 7 A1–A7 & Broker Revocation (verified):** Ubuntu `greenhouse-logshipper.service` active; A1–A7 executed (`attack-starts.json`, A7 live-triggered `fail2ban` 600s ban on `192.168.56.1`); broker `sensor02` CRL revocation & `sensor02b` recovery **PASS** (6.35 s, `sensor01` uninterrupted). `docs/LAB2_RTM.md`, `docs/LAB6_THREAT_MODEL.md`, and `docs/INCIDENT_PLAYBOOK.md` updated.
- **Lab 7 Complete (verified 01:53 +08:00):** A7 `fail2ban` proof saved (`fail2ban-a7.txt`), `192.168.56.1` unbanned, nginx `revoked.crl` reloaded & Mobius `sensor02b` provisioned (`201/2001`), InfluxDB A1–A7 TTDs measured (A6 `1.080 s`, A2 `2.279 s`, A4 `3.545 s`), Grafana forwarded on `http://127.0.0.1:3000`, Mission Control on `http://127.0.0.1:8788`, and all Lab 2/6/7 docs finalized. Only physical ESP32 hardware (`SR-13`) remains pending hardware availability.

*Prior stopped checkpoint (01:01 +08:00, historical):* User explicitly requested no further operations beyond documentation and Git sync. Wait for explicit resume. Last guest change: switched paravirtualization KVM→Hyper-V, IOAPIC/x2APIC on, restarted after ACPI shutdown failed to stop a kernel-locked guest. Resource allocation remains3072MB/4cores. Recovery boot/SSH and package integrity have NOT been verified. Installation log remains `/home/labadmin/platform-install.log`; original bootstrap SSH sessions are cancelled during stop. Check `dpkg --audit` before resuming installation. Lab7 remains incomplete.

**Current blocker:** platform dependency setup triggered kernel watchdog soft lockups on all4vCPUs during MySQL startup. SSH unresponsive; console proves guest kernel issue. Keep3072MB/4cores. Guest-only paravirtualization/clock-provider restart is next; inspect `dpkg --audit`, `dpkg --configure -a` and actual install state after recovery. Do not rerun install bootstrap blindly if checkout/secrets exist. Previous installed-SSH milestone remains valid but guest currently unstable.

**Latest milestone:** installed Ubuntu boot and labadmin SSH/sudo verified on16December2026; static192.168.56.10 and3072MB/4cores preserved. Use SSH options `-o HostKeyAlias=greenhouse-installed -o UserKnownHostsFile=.local/known_hosts`. Platform bootstrap starting from guest checkout `/home/labadmin/greenhouse-project`; log `/home/labadmin/platform-install.log`. Earlier installer-pending paragraphs below are historical.

Current installed SSH public fingerprint is `SHA256:cMiGyg6aoGMg3iynlUUDk4FbJHee3EiTJj3z8lQHydU`, read from `/etc/ssh/ssh_host_ed25519_key.pub` after boot; target's earlier pre-first-boot key was regenerated. This matches the installed alias entry. Root started platform install; apt package downloads are observed, completion pending. Process session23918 captures install completion; if session is gone, inspect guest log and services before retrying (bootstrap install refuses an existing checkout/secret).

Saved 16 December 2026, Asia/Kuala_Lumpur, at the user's request because quota is low. This is the current status; historical handoffs and earlier STATE entries do not override it.

## Objective and fixed user instructions

- Pivot to **smart greenhouse temperature/humidity monitoring**. Rebuild prerequisites through Lab7; user says deadline in two days. Exact deadline not checked.
- Windows Mosquitto; Ubuntu VirtualBox platform/bridge/monitoring. SSH, installs and isolated security testing authorized.
- **VM MUST stay 3072 MB RAM and 4 cores.** User explicitly objected to changes; restored and verified running. Do not change allocation again.
- No hardware now: user explicitly requests two Python random-data simulators. Replace one with ESP32 later.
- Public GitHub publication and frequent commit/push/state updates explicitly authorized. User requested GPT-6.1 Terra agents; two have finished independent authoring tasks. Root owns deployment/Git/secrets.

## Repository and publication boundaries

Public: https://github.com/tariqaq/secure-greenhouse-iot-lab , branch main. Run `git log -1` and `git status` to see this checkpoint's exact revision. Earlier pushed revisions:6f010fd and553dcd8; newer checkpoint follows.

Only authored source, tests and sanitized docs are public. `.gitignore` excludes original `mainfiles/`, `project_context/`, root handoffs, PROJECT_CONTEXT.md, `.local/`, keys, credentials and raw evidence. Never indiscriminately stage all workspace files. Git/gh authenticated operations and SSH need execution outside sandbox; sandbox gh gave a misleading invalid-token error, while outside sandbox authenticated `tariqaq` works. Git identity is Tariq/GitHub noreply.

## VM / network / installation

- Name `iot_ubuntu_server`, UUID5354decb-1f5a-471f-beae-f0394e922bdd. Disk25GB. **3072MB/4cores**.
- Adapter1 NAT internet. Adapter2 host-only `VirtualBox Host-Only Ethernet Adapter`, cable on. Windows192.168.56.1; guest192.168.56.10/24 on enp0s8; enp0s3 NAT DHCP10.0.2.15.
- Other current settings: KVM paravirtualization, IOAPIC/x2APIC on, HPET on, largepages off,3D off. Remote display bound127.0.0.1.
- VBox path `C:\Program Files\Oracle\VirtualBox\VBoxManage.exe`. VirtualBox MCP works.
- Original26.04.1 ISO stalled. Downloaded24.04.5 LTS to `.local/downloads/ubuntu-24.04.5-live-server-amd64.iso`; SHA256 verified against Canonical SHA256SUMS. Auxiliary `.local/unattended24-aux-iso.viso` attached IDE0:0, DVD then disk boot.
- VBox log reports Hyper-V/NEM fallback, AMD-V unavailable to VBox. No host Hyper-V/VBS/security settings disabled. **Pause then resume via MCP cleared essential-drivers stalls with4cores**, without allocation changes.
- Latest SSH observation: **`curtin: Installation finished.`** Live environment still mounted `/target`. Final reboot and installed login are NOT verified. Do not interrupt disk writes; inspect first.
- Subsequent observation: installer is running post-install `unattended-upgrades` in `/target`. Installed ED25519 public host-key fingerprint, verified from live target: `SHA256:bSUy0FGkosUakmzet+qwue9CUSZze1I8K84sMy8/KuM`. Compare this after reboot before replacing the live-installer known-host entry.
- Live installer user `ubuntu-server`; target user `labadmin`, hostname greenhouse. Key-based login configured; random password stored locally. Installer set to automatic reboot.

Working live SSH command (outside sandbox):

```powershell
ssh -i .local/lab-admin -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=.local/known_hosts -o ConnectTimeout=10 ubuntu-server@192.168.56.10 'sudo -n tail -n 8 /var/log/installer/curtin-install.log'
```

After reboot use labadmin. Installed SSH host key may differ: verify using VM console/target public key before updating `.local/known_hosts`; do not disable verification globally. A prior pre-install restart left empty optical drive/no bootable disk; reattaching auxiliary VISO restored installation. Do not reinstall blindly if installation is now complete.

## Local secrets — locations only

- `.local/lab-admin` and `.pub`: SSH key pair. `.local/known_hosts`: VM public host keys.
- `.local/ubuntu-password.txt`: current installer password. VBox initially echoed an OLD credential unexpectedly; it was rotated before24.04 install and output now redacts credential lines. Never print user-data/password files.
- `.local/pki/`: fresh EC P-256 CA and unique broker/platform/sensor01/sensor02/bridge/dashboard/logshipper/admin certs/keys, inventory.json, revoked.crl and revoked.json (currently0revoked).
- `.local` Windows ACL inheritance removed; only current user,SYSTEM,Administrators granted access before generating keys. POSIX modes alone do not protect Windows files.
- Never copy CA private key into guest/containers. Transfer only each service's leaf key/cert and public CA, with appropriate ownership.
- Future guest Mobius secret path `/etc/greenhouse/mobius-secret.json`; generated by bootstrap, not deployed yet. Keep secrets out of command arguments/logs.

## Actually completed / observed

1. Windows Mosquitto2.1.4 installed from official site; service running.
2. Active config is **insecure baseline** `deploy/broker/baseline.conf`, bound192.168.56.1:1883 only. UAC helper required for actual service control. Backup original config/log directory `C:\ProgramData\greenhouse-lab`; binaries `C:\Program Files\mosquitto`.
3. Firewall rule GreenhouseLab-MQTT-HostOnly limits1883 to host-only localIP/subnet.
4. Actual anonymous hello probe passed: `.local/baseline-probe.json`.
5. Actual two-simulator run passed:6 random readings at5s from sensor01/sensor02; `.local/simulator-baseline.json`. **Mobius forwarding not yet demonstrated.**
6. Fresh certificates and empty signed CRL generated. Secure broker config NOT applied.
7. Eight offline Python tests passed; Node monitoring function checks passed. This includes payload validation, log parser, mocked provisioning and update tamper/replay/rollback across process restart. These are not live acceptance evidence.
8. GitHub public repository created and pushed; documentation and code checkpoint follows this file.

## Authored files and material limits

- `src/simulator.py`: random readings, Unix timestamps,5s default, secure MQTT default; explicit isolated baseline mode and finite sample option. `check-simulators.py` ran it successfully.
- `src/baseline_bridge.py`: isolated intentionally insecure Lab1 forwarding; NOT RUN.
- `src/bridge.py`: validates fields/topic/device/finite values, strips extra fields, mTLS MQTT, client-cert HTTPS/Cbridge, RVI3 and RSC2001 check,30-day cin expiry. NOT DEPLOYED.
- `src/updater.py`: ECDSA SHA256 and atomic persistent version state; protected single-writer state assumed, no hardware antirollback claim.
- `src/logshipper.py`: broker log parsing + MQTT events; offline tests pass. No running service, rotation or durable queue yet.
- `scripts/generate_pki.py`, `manage_crl.py`: already run. Do not rerun PKI over existing keys; generator refuses overwrite.
- `deploy/broker/secure.conf`, acl: target8883mTLS/CN ACL/CRL; copy only broker leaf key/cert,CA,CRL into ProgramData with service-readable ACLs before applying. Change scoped firewall port and close1883 only after baseline collection.
- `.local/Mobius`: inspection clone tag3.0.1, resolved commit **cd6aa2ac8f4e1bea0b42e1251bc06285fa995d62**. Pin this. Upstream uses ConfStore.create/update+secret sealing; MySQL adapter uses root.
- `deploy/platform/bootstrap.sh`: install/baseline/secure phases, not run. Installs MySQL/Node/nginx/Docker/inspection tools, generates private guest credentials, imports schema, configures Mobius/systemd. Review live errors. MySQL loopback; Mobius wildcard backend requires verified firewall isolation.
- `initialize-mobius.cjs`: uses actual ConfStore API. `provision_resources.py`: per-AE origin, scoped ACPs, structured acpi, Cadmin+private superuser admin, identity/acpi drift checks. Existing ACP rule drift and actual Mobius behavior still need live checks.
- nginx config root fixed invalid CN variable to regex DN extraction; still NOT nginx-tested/deployed.
- `install-bridge.sh`: requires env/key/source provisioning, enables service but does not start until configured.
- `deploy/monitoring/`: Compose Node-RED/InfluxDB2.7/Grafana, per-source failure rule, ACP notification rule, per-device ticked Welford rate rule, MQTTTLS, editor authentication and dashboard provisioning. NOT DEPLOYED. Generate real env credentials/bcrypt, set30-day retention and verify actual log formats/Flux/dashboard/alerts. Detector state resets at restart. Loopback dashboards need SSH forwarding.
- `verify-mqtt.py` and `verify-platform.py`: live harnesses authored, NOT RUN. `check-baseline.py` and `check-simulators.py`: live probes already passed.
- `.gitattributes` enforces LF for guest scripts/configs. Clone Git repo in Ubuntu or verify LF before executing transferred scripts.
- Docs: greenhouse design, LAB2_RTM, LAB6_THREAT_MODEL (14risks/DFD/tree), LAB7_REQUIREMENTS, LAB7_ANSWERS and INCIDENT_PLAYBOOK. Live comparison/detection/revocation results pending; update reflections from real measurements.

## Resume sequence

1. Verify installer final reboot and labadmin SSH/sudo/network/clock/disk. Keep3GB/4cores. Pause/resume boot workaround if necessary. Verify host key; eject installer only after successful installed boot, then snapshot base.
2. Deploy latest public repo to guest and run reviewed platform install phase. Provision required leaf keys/env safely. Use swap if needed rather than changing allocation.
3. Complete real Lab1 baseline end-to-end: simulators→broker→baseline bridge→Mobius, pcaps/scans, injection/spoofing and screenshots before hardening.
4. Secure broker/platform/bridge/ACPs and run live MQTT/platform positive/negative tests. Capture real evidence, signed updates and PSK comparison.
5. Deploy monitoring, prove gateway+platform ingestion, warm statistical detector, detect≥5attacks with measuredTTD, execute layered sensor02revocation/replacement while sensor01continues; measure recovery.
6. Complete backup/retention checks, exports, final RTM/Lab7 answers. **Labs1–7 and Lab7 are NOT complete at this checkpoint.**
7. Update STATE/RESUME/docs and commit/push after meaningful stages. Never imply background work continues after ending the turn.

<!-- live-checkpoint -->
Current checkpoint (2026-12-16 09:55 +08:00): ALL WORK COMPLETE & SYNCED FOR SHUTDOWN (VM fixed 3072MB RAM/4cores). Labs 1–7 verified, hardened `scripts/setup-all.ps1` + `docs/REPRODUCIBLE_SETUP.md`, `docs/LAB_AUDIT_REPORT.md`, `docs/PROPOSAL_SMART_GREENHOUSE.md`, `tariqaq/netbug`-styled Control Panel at http://127.0.0.1:8788 with realistic twilight Three.js 3D Greenhouse World (`InstancedMesh` + off-tab pause, live clamped callouts for `sensor01`/`sensor02b`/`Gateway`, unobstructed `Zone A`/`Zone B`/`Inside` views, 4s idle slow-orbit, equal-weight Temp+Humidity hero readouts), Grafana `:3000` + Node-RED `:1880` tunnels, all docs & GitHub synced.
<!-- /live-checkpoint -->
