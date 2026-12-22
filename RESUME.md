# Resume Runbook — Current Verified Checkpoint

**STATUS: Labs 1–7, Lab 5A, Wave 3 & 22 Dec 2026 Compliance Audit COMPLETE & VERIFIED.**  
Updated: 23 December 2026 (Asia/Kuala_Lumpur). Historical 16 Dec bring-up notes have been retired so this file reflects live operational truth only.

---

**Presentation:** `docs/presentation/Smart_Greenhouse_Presentation.pdf` (source `deck.html`; export with headless Chrome).

---

## 1. Fixed User Rules & Scope

- **Use Case:** Advisory Smart Greenhouse Temperature & Humidity Monitoring System (no actuators).
- **VM Allocation (Fixed):** `iot_ubuntu_server` **MUST remain 3072 MB RAM and 4 vCPUs** (`paravirtprovider=default`, set by the user on 23 Dec 2026; IOAPIC/x2APIC/HPET on). Do not alter allocation.
- **Sensor Hardware (`SR-13`):** Two Python random-data simulators (`sensor01`, `sensor02b`) are authorized now; physical ESP32-2432S028R + dual-DHT22 integration is deferred pending hardware availability.
- **Publication Boundary:** Public repo `https://github.com/tariqaq/secure-greenhouse-iot-lab` (`main`). Publish only authored code, tests, and sanitized docs. Never stage `.local/`, `mainfiles/`, `project_context/`, `PROJECT_CONTEXT.md`, `*_handoff*.md`, keys, `.env*`, `*.zip`, or raw captures. Never print passwords, private keys, or API tokens.

---

## 2. Live Topology & Verified Commands

- **Windows 11 Host (`192.168.56.1` / `gw.greenhouse.lab`):**
  - Eclipse Mosquitto 2.1.2 service (`192.168.56.1:8883` mTLS + `tls_version tlsv1.2` + ACL + 90-day CRL; plaintext `:1883` closed). Config in `deploy/broker/secure.conf` & `deploy/broker/acl` (deployed to `C:\Program Files\mosquitto\mosquitto.conf` & `C:\ProgramData\greenhouse-lab\`).
  - Scoped firewall rule `GreenhouseLab-MQTT-HostOnly` (TCP `8883` from `192.168.56.0/24` to `192.168.56.1`).
  - `src/control_panel/server.py` (`netbug` UI + 3D Greenhouse Twin + CSV/ZIP & PDF/HTML Export Modal + Embedded Grafana/Node-RED tabs at `http://127.0.0.1:8788`), managing Windows-host `sensor01`, `sensor02b`, and `src/bridge.py` (`Cbridge`), with pipeline-accurate Live/3D state tracking, auto-scrolling Logs, and high-contrast dark/light themes.
  - Windows `src/logshipper.py` shipping Mosquitto events to `secmon/windows/events` over mTLS `:8883`.
- **Ubuntu 24.04.5 Server VM (`iot_ubuntu_server`, `192.168.56.10/24`, `3072 MB / 4 cores`, default paravirtualization):**
  - `mysql` (`127.0.0.1:3306`), `mobius` (`*:7579`, UFW-blocked externally, Mobius 3.0.1 `cd6aa2a`, with `/etc/systemd/system/mobius.service.d/warm-mysql-cache.conf`), `nginx` (`192.168.56.10:8443` HTTPS mTLS + CN-to-`X-M2M-Origin` + CRL + `/var/log/nginx/onem2m.json`, `:80` default removed), `fail2ban` (`30m` sshd jail), `ufw` (`22`/`8443` from `192.168.56.1` only), `greenhouse-logshipper.service`, and Docker Compose (`influxdb:2.7` 30d retention internal-only, Node-RED 5 `127.0.0.1:1880` with `adminAuth`, Grafana 11.4.0 `127.0.0.1:3000` with RBAC `secadmin`/`operator`/`auditor` and `GF_SECURITY_ALLOW_EMBEDDING=true` for Control Panel iframe embedding).

### Start everything (after a clean shutdown)

Run from the repo root, in this order. Keep the last three running in their own terminals or background tasks.

```powershell
net start mosquitto                                                        # administrator shell
& "C:\Program Files\Oracle\VirtualBox\VBoxManage.exe" startvm iot_ubuntu_server --type gui
# Wait until the SSH check below answers; VM services and containers start by themselves.
# Then open the SSH tunnel (LAN version below), and run:
.local\Scripts\python.exe src\logshipper.py --log C:/ProgramData/greenhouse-lab/mosquitto.log --host 192.168.56.1 --port 8883 --topic-host windows --ca .local/pki/ca.crt --cert .local/pki/logshipper.crt --key .local/pki/logshipper.key
.local\Scripts\python.exe src\control_panel\server.py --lan
# Open http://127.0.0.1:8788 and press Start all.
```

### Standard Verified SSH & Tunnel Commands

```powershell
# Verified SSH to Ubuntu VM (uses .local/known_hosts — never disable host key checks)
ssh -i .local/lab-admin -o BatchMode=yes -o HostKeyAlias=greenhouse-installed -o UserKnownHostsFile=.local/known_hosts -o StrictHostKeyChecking=yes labadmin@192.168.56.10 "systemctl is-active mysql mobius nginx fail2ban ufw docker greenhouse-logshipper"

# Combined SSH tunnel for Grafana (:3000) and Node-RED (:1880)
ssh -N -L 127.0.0.1:3000:127.0.0.1:3000 -L 127.0.0.1:1880:127.0.0.1:1880 -i .local/lab-admin -o BatchMode=yes -o HostKeyAlias=greenhouse-installed -o UserKnownHostsFile=.local/known_hosts -o StrictHostKeyChecking=yes labadmin@192.168.56.10

# Same, reachable from other devices on the network (use with --lan below)
ssh -N -L 0.0.0.0:3000:127.0.0.1:3000 -L 0.0.0.0:1880:127.0.0.1:1880 -i .local/lab-admin -o BatchMode=yes -o HostKeyAlias=greenhouse-installed -o UserKnownHostsFile=.local/known_hosts -o StrictHostKeyChecking=yes labadmin@192.168.56.10

# Launch local Control Panel (http://127.0.0.1:8788)
.local\Scripts\python.exe src\control_panel\server.py

# Same, viewable from other devices on the network (controls stay host-only)
.local\Scripts\python.exe src\control_panel\server.py --lan
```

---

## 3. Local Secrets — Locations Only (Never Print or Commit)

- `.local/lab-admin` & `.pub`: VM Ed25519 SSH key pair. `.local/known_hosts`: verified VM host keys (`greenhouse-installed`, `192.168.56.10`).
- `.local/pki/`: EC P-256 CA (`ca.key` stays strictly on host — never copied to VM/containers), 9 unique leaf cert/key pairs (`broker`, `platform`, `sensor01`, `sensor02` [revoked], `sensor02b`, `bridge`, `dashboard`, `logshipper`, `admin`), `inventory.json`, 90-day `revoked.crl`, and `revoked.json` (1 revoked: `sensor02`).
- VM secrets (`0600`/`0640`): `/etc/greenhouse/mobius-secret.json`, `/etc/greenhouse/pki/` (leaf keys + `ca.crt` + `revoked.crl` only), `~/monitoring/.env`, and `~/monitoring/certs/` (`dashboard` leaf + `ca.crt`).

---

## 4. Verified Component & Evidence Summary

- **Offline unit tests:** Python `unittest` (`tests/`, 25/25 PASS incl. `test_control_panel_export.py` CSV/ZIP/HTML/PDF export tests), `node --check` + pipeline/3D harnesses PASS, and VM `node tests/monitoring.test.cjs` PASS.
- **Live harnesses:** `scripts/verify-mqtt.py` (T1–T7 PASS), `scripts/verify-platform.py` (positive/negative PASS incl. `403/4103` & discovery), `src/updater.py` (`5/5 PASS` across restarts).
- **Lab 7 Wave 3 verified TTDs (all 5 alert rules `<60 s`):** A5 `acp-changed` **0.243 s**, A2 `brute-force` **0.552 s**, A6 `implausible-value` **`<1 s`**, A4 `brute-force` **2.035 s** (+ `cse_denied 4103` **0.999 s**), A3 Welford `rate-anomaly` **58.001 s** (`n=11`), plus A1 `tls_failure` **0.383 s** & A7 `fail2ban_ban` **0.277 s**; 10 high-res screenshots in `.local/evidence/lab7-screenshots/` and secret-scanned `.local/Lab7_Complete_Evidence_Package.zip`.
- **Layered Revocation:** `sensor02` revoked in 90-day CRL + `sensor02b` active across Mosquitto (`6.35 s` recovery, `sensor01` uninterrupted) and nginx/Mobius (CRL `400` + `201/2001`).
- **Complete Docs:** `README.md`, `docs/PROPOSAL_SMART_GREENHOUSE.md`, `docs/GREENHOUSE_DESIGN.md` (Steps 1–10), `docs/LAB1_BASELINE.md`, `docs/LAB2_RTM.md`, `docs/LAB3_ANSWERS.md`, `docs/LAB4_5_ANSWERS.md`, `docs/LAB6_THREAT_MODEL.md` (+ `threatmodel/`), `docs/LAB7_REQUIREMENTS.md`, `docs/LAB7_ANSWERS.md`, `docs/INCIDENT_PLAYBOOK.md`, `docs/MINI_PROJECT_REPORT_APPENDICES.md`, `docs/LAB_AUDIT_REPORT.md`, `docs/REPRODUCIBLE_SETUP.md`.

---

## 5. Next Operational Steps

1. **Physical ESP32 Hardware (`SR-13`, when available):** Flash `sensor01` credentials + dual-DHT22 sketch onto ESP32-2432S028R, toggle `ESP32 Hardware Mode` in Control Panel (`:8788`), and record live hardware telemetry + disagreement test evidence.
2. **Week 12–14 Final Deliverables:** Assemble the formatted 15–25 page Mini Project Report PDF from `docs/`, rehearse the 15-minute Week 13 live demo + backup screen recording, and submit individual confidential Week 14 peer evaluation forms.

<!-- live-checkpoint -->
**Running (2026-12-23 04:46 +08:00):** all 7 VM services, 3 containers, both sensors, the bridge, log shipper, SSH tunnel and Control Panel are up in LAN mode, after a laptop reboot.

**VM setting changed by the user (23 Dec 2026):** Paravirtualization Interface is now `Default` (effective provider KVM) instead of Hyper-V. RAM and CPU stay at 3072 MB and 4 cores. Do not change it back unless the user asks. First boot: SSH ready in 32 s, clock source `tsc`, guest clock at the same rate as the host over 7 minutes, no kernel lockups. The load average climbs to about 8 while the CPU is about 90% idle and no task is waiting, so read CPU use instead. VirtualBox logs occasional pauses of about 4 to 5 seconds. KVM mode showed soft lockups during the first MySQL setup on this VM (see the 16 Dec notes), so check `sudo dmesg | grep -i lockup` if it slows down. `scripts/setup-all.ps1` and the dated lab documents still describe the original Hyper-V setting.

**Earlier VM boot problems, with the Hyper-V setting (cause not fully known):** the VM ran well for 3 hours on the 00:47 boot. Later boots: (1) headless, 04:03: clock correct, but Windows kept it on the efficiency cores, load 10 to 14; (2) window, 04:21: fast, but the guest clock ran about 29 times too fast on `tsc-early`; switching to `hpet` with `echo hpet | sudo tee /sys/devices/system/clocksource/clocksource0/current_clocksource` corrected it; (3) window, 04:26: hung in early boot in the `raid6_pq` module, SSH never came up and ACPI shutdown was ignored, so it was powered off with `VBoxManage controlvm ... poweroff`. MySQL and Mobius had been stopped cleanly before boot 3. VirtualBox runs in its Hyper-V fallback mode (`VT-x is not available`), which was also true of the good boot. After each start, check that `/proc/uptime` advances at the same rate as the host clock. Event timestamps from about 04:21 to 04:25 may be wrong.

Last running checkpoint (2026-12-23 03:45 +08:00, panel and tunnel running in LAN mode): Ubuntu VM `iot_ubuntu_server` running (fixed 3072 MB RAM / 4 cores; 7 systemd services + 3 Docker containers active). Grafana iframe embedding & default home dashboard (`GF_SECURITY_ALLOW_EMBEDDING=true`, `GF_DASHBOARDS_DEFAULT_HOME_DASHBOARD_PATH=/var/lib/grafana/dashboards/greenhouse.json`, native RBAC intact) verified live on `127.0.0.1:3000`; Control Panel v2 Carbon Minimal (`1758b31`: CSV/ZIP & PDF/HTML export modal, seamless Grafana/Node-RED tabs, pipeline-accurate Live & 3D Twin states, auto-scrolling Logs, UI copy cleanup) verified live in browser (`node --check` & `24/24` Python `unittest` PASS). Synced with Wave 3 Lab 7 TTDs and 22 Dec compliance remediation (`fa27dce`); SR-13 ESP32 deferred. Ready for agent handoff (`D:\iot_secure_gh\HANDOFF.md`). Update (2026-12-23 02:08 +08:00): docs synced to the live system (Mosquitto 2.1.2, Node-RED 5.0.10 pinned on the VM, Mobius on `*:7579` behind UFW, Lynis 59 → 63, `verify-mqtt` 9/9, `verify-platform` 12/12).
<!-- /live-checkpoint -->
