# Resume Runbook — Current Verified Checkpoint

**STATUS: Labs 1–7 are built and run, since 30 December 2026 with a real ESP32-S3. Some sheet items are only partly met: `docs/LAB_AUDIT_REPORT.md`. If the VM hangs: `docs/VM_RECOVERY.md`.**  
Updated: 30 December 2026 (Asia/Kuala_Lumpur). Historical 16 Dec bring-up notes have been retired so this file reflects live operational truth only.  
**Now (since 23:27):** the ESP32 board is unplugged for the cardboard enclosure. The web app is in simulator mode: zone A = `sensor01` simulator (`sensor01-sim`), zone B = `sensor02b`, bridge running.  
**To continue:** read `D:\iot_secure_gh\HANDOFF.md`. The lab runs from `D:\iot_secure_gh\iotproject`; edit in the worktree `D:\iot_secure_gh\build\merge-main`.

---

**Presentation:** `docs/presentation/Smart_Greenhouse_Presentation.pdf` (source `deck.html`; export with headless Chrome). Speaker scripts: `docs/presentation/SCRIPT.md`, two slides for each member. Change both together.

---

## 1. Fixed User Rules & Scope

- **Use Case:** Advisory Smart Greenhouse Temperature & Humidity Monitoring System (no actuators).
- **VM Allocation (Fixed):** `iot_ubuntu_server` **2048 MB RAM and 3 vCPUs** since 24 Dec 2026 (user), before that 3072 MB and 4 vCPUs (`paravirtprovider=default`, set by the user on 23 Dec 2026; IOAPIC/x2APIC/HPET on). Do not alter allocation.
- **Sensor Hardware (`SR-13`):** Since 30 December 2026 a real ESP32-S3 with DHT22 (GPIO 4) and DHT11 (GPIO 5) can run as `sensor01` (firmware `greenhouse-7`, kept on the laptop and in the evidence package, outside git). `sensor02b` stays a Python simulator. The disagreement rule `sensor-mismatch` is deployed and was tested live with crafted readings.
- **Publication Boundary:** Public repo `https://github.com/tariqaq/secure-greenhouse-iot-lab` (`main`). Publish only authored code, tests, and sanitized docs. Never stage `.local/`, `mainfiles/`, `project_context/`, `PROJECT_CONTEXT.md`, `*_handoff*.md`, keys, `.env*`, `*.zip`, or raw captures. Never print passwords, private keys, or API tokens.

---

## 2. Live Topology & Verified Commands

- **Windows 11 Host (`192.168.56.1` / `gw.greenhouse.lab`):**
  - Eclipse Mosquitto 2.1.2 service (`192.168.56.1:8883` mTLS + `tls_version tlsv1.2` + ACL + 90-day CRL; plaintext `:1883` closed). Config in `deploy/broker/secure.conf` & `deploy/broker/acl` (deployed to `C:\Program Files\mosquitto\mosquitto.conf` & `C:\ProgramData\greenhouse-lab\`).
  - Scoped firewall rule `GreenhouseLab-MQTT-HostOnly` (TCP `8883` from `192.168.56.0/24` to `192.168.56.1`).
  - `src/control_panel/server.py` (`netbug` UI + 3D Greenhouse Twin with a 3D External Client node that shows only for a denial or a check + host-only Lab 1–7 Defense Checks panel + full-page 3D Live view + CSV/ZIP & PDF/HTML Export Modal + Embedded Grafana/Node-RED tabs at `http://127.0.0.1:8788`), managing Windows-host `sensor01`, `sensor02b`, and `src/bridge.py` (`Cbridge`), with pipeline-accurate Live/3D state tracking, World/Minimal views and auto-scrolling Logs.
  - `src/relay.py`: only in `ESP32` mode it listens on `192.168.137.1:18883` (Windows mobile hotspot, 2.4 GHz) and passes the still encrypted bytes to `192.168.56.1:8883`. It holds no keys, accepts only the MAC address of the board in `.local/esp32_mac.txt` (without the file all addresses), gives the board the time on the same port, needs a TLS first byte and allows 4 connections in total, 2 per address. Firewall rule `GreenhouseLab-ESP32-Hotspot` (TCP `18883`, from `192.168.137.0/24` only).
  - Windows `src/logshipper.py` shipping Mosquitto events to `secmon/windows/events` over mTLS `:8883`.
- **Ubuntu 24.04.5 Server VM (`iot_ubuntu_server`, `192.168.56.10/24`, `2048 MB / 3 cores`, default paravirtualization):**
  - `mysql` (`127.0.0.1:3306`), `mobius` (`*:7579`, UFW-blocked externally, Mobius 3.0.1 `cd6aa2a`, with `/etc/systemd/system/mobius.service.d/warm-mysql-cache.conf`), `nginx` (`192.168.56.10:8443` HTTPS mTLS + CN-to-`X-M2M-Origin` + CRL + `/var/log/nginx/onem2m.json`, `:80` default removed), `fail2ban` (`30m` sshd jail), `ufw` (`22`/`8443` from `192.168.56.1` only), `greenhouse-logshipper.service`, `greenhouse-backup.timer` (encrypted backup every day at 02:30), and Docker Compose (`influxdb:2.7` 30d retention internal-only, Node-RED 5 `127.0.0.1:1880` with `adminAuth`, Grafana 11.4.0 `127.0.0.1:3000` with RBAC `secadmin`/`operator`/`auditor` and `GF_SECURITY_ALLOW_EMBEDDING=true` for Control Panel iframe embedding).

### Start everything (after a clean shutdown)

Open `Greenhouse.exe`, accept the administrator prompt and click **Start**. On a laptop with `.local/pki/sensor01-esp32.crt`, Start also runs the ESP32 relay. Or run in an administrator terminal `powershell -ExecutionPolicy Bypass -File launcher\greenhouse.ps1 -Action start` (`-Action stop` shuts down).

By hand, from `D:\iot_secure_gh\iotproject` (the worktree has no `.local/`), in this order. Keep the last three running in their own terminals or background tasks.

```powershell
net start mosquitto                                                        # administrator shell
& "C:\Program Files\Oracle\VirtualBox\VBoxManage.exe" startvm iot_ubuntu_server --type gui
# Wait until the SSH check below answers; VM services and containers start by themselves.
# Check the VM clock: run "cat /proc/uptime" over SSH twice, 10 seconds apart. It must advance by about 10.
# Then open the SSH tunnel (below) and run, in a terminal without administrator rights:
.local\Scripts\python.exe src\logshipper.py --log C:/ProgramData/greenhouse-lab/mosquitto.log --host 192.168.56.1 --port 8883 --topic-host windows --ca .local/pki/ca.crt --cert .local/pki/logshipper.crt --key .local/pki/logshipper.key
.local\Scripts\python.exe src\control_panel\server.py
# Only for the ESP32 board, in another terminal without administrator rights:
.local\Scripts\python.exe src\relay.py
# Open http://127.0.0.1:8788 and press Start all.
```

### Standard Verified SSH & Tunnel Commands

```powershell
# Verified SSH to Ubuntu VM (uses .local/known_hosts — never disable host key checks)
ssh -i .local/lab-admin -o BatchMode=yes -o HostKeyAlias=greenhouse-installed -o UserKnownHostsFile=.local/known_hosts -o StrictHostKeyChecking=yes labadmin@192.168.56.10 "systemctl is-active mysql mobius nginx fail2ban ufw docker greenhouse-logshipper"

# Combined SSH tunnel for Grafana (:3000) and Node-RED (:1880)
ssh -N -L 127.0.0.1:3000:127.0.0.1:3000 -L 127.0.0.1:1880:127.0.0.1:1880 -i .local/lab-admin -o BatchMode=yes -o HostKeyAlias=greenhouse-installed -o UserKnownHostsFile=.local/known_hosts -o StrictHostKeyChecking=yes labadmin@192.168.56.10

# Launch local Control Panel (http://127.0.0.1:8788)
.local\Scripts\python.exe src\control_panel\server.py
```

---

## 3. Local Secrets — Locations Only (Never Print or Commit)

- `.local/lab-admin` & `.pub`: VM Ed25519 SSH key pair. `.local/known_hosts`: verified VM host keys (`greenhouse-installed`, `192.168.56.10`).
- `.local/pki/`: EC P-256 CA (`ca.key` stays strictly on host — never copied to VM/containers), leaf cert/key pairs (`broker`, `platform`, `sensor01` [revoked], `sensor01-sim` [zone A simulator, to 28 June 2027], `sensor02` [revoked], `sensor02b`, `bridge`, `dashboard` [Node-RED], `panel` [Control Panel], `logshipper` [Windows], `logshipper-vm`, `admin`), `inventory.json`, 90-day `revoked.crl`, and `revoked.json` (the list has 3 entries, among them `sensor02` and the old `sensor01` simulator certificate; next update 30 March 2027).
- `.local/pki/sensor01-esp32.crt`: certificate of the ESP32 board (CN `sensor01`, until 27 June 2027). Its private key was made on the board and does not leave it. Revoke a lost board with `scripts/manage_crl.py --revoke sensor01-esp32`. Set up with `scripts/provision_esp32.py` over USB (`status`, `wifi`, `cert`, `setup`, `monitor`, `pin`, `showpin`).
- `.local/pki/esp32_pin.enc`: PIN of the USB commands, encrypted with DPAPI (`provision_esp32.py showpin` shows it). If the Windows account is lost, the board must be erased and set up again. `.local/esp32_mac.txt`: the address the relay accepts.
- The key files in `.local/pki/` are encrypted, except `broker.key`. The password is in `.local/pki/key-password.dpapi`, bound to the Windows account. The programs read it themselves. `src/keystore.py` has `protect`, `export`, `recovery` and `recover`.
- `.local/backup/`: private key for the VM backups (`backup.key`, encrypted), `backup.crt` and the copies of the last 30 days. `.local/log-archive/`: security events with a hash chain.
- VM secrets (`0600`/`0640`): `/etc/greenhouse/mobius-secret.json`, `/etc/greenhouse/pki/` (leaf keys + `ca.crt` + `revoked.crl` only), `~/monitoring/.env`, and `~/monitoring/certs/` (`dashboard` leaf, `ca.crt` and the public `backup.crt`).

---

## 4. Verified Component & Evidence Summary

- **Offline tests:** `python tests/run.py` (tests for the changed files) and `python tests/run.py --all` (OK on 30 December 2026: 156 tests in 18 files). In the worktree use `D:\iot_secure_gh\iotproject\.local\Scripts\python.exe tests\run.py`.
- **Evidence package:** `.local/report_submission/Smart_Greenhouse_Evidence.zip`. To build it again: `D:\iot_secure_gh\build\tools\evidence_pack.py` (outside git).
- **Defense Checks:** a check passes only with proof of blocking; `acp-denied` uses `GET`, not `DELETE`. Last live run of all checks: 30 December 2026 with the ESP32 board, 10 of 10 passed.
- **Live page (24 Dec):** the full-page 3D view is in `main` and runs on port 8788. Browser checks on the RTX 4060: 70 of 70 in World, 69 of 69 in Minimal at the high and the low level. Plan, decisions and untested parts: `docs/archive/LIVE_REDESIGN.md`.
- **Live harnesses:** `scripts/verify-mqtt.py` (T1–T7 PASS), `scripts/verify-platform.py` (positive/negative PASS incl. `403/4103` & discovery), `src/updater.py` (`5/5 PASS` across restarts).
- **Lab 7 main run (30 December, with the ESP32 board):** all seven attacks A1 to A7 raised an alert, the slowest A3 at 27.85 s (`docs/LAB7_ANSWERS.md`).
- **Lab 7 first run, Wave 3 TTDs (18 December, simulators; all 4 alert rules of that time `<60 s`; `disk-full` came on 25 December):** A5 `acp-changed` **0.243 s**, A2 `brute-force` **0.552 s**, A6 `implausible-value` **`<1 s`**, A4 `brute-force` **2.035 s** (+ `cse_denied 4103` **0.999 s**), A3 Welford `rate-anomaly` **58.001 s** (`n=11`), plus A1 `tls_failure` **0.383 s** & A7 `fail2ban_ban` **0.277 s**; 10 high-res screenshots in `.local/evidence/lab7-screenshots/` and secret-scanned `.local/Lab7_Complete_Evidence_Package.zip`.
- **Layered Revocation:** `sensor02` revoked in 90-day CRL + `sensor02b` active across Mosquitto (`6.35 s` recovery, `sensor01` uninterrupted) and nginx/Mobius (CRL `400` + `201/2001`).
- **Second laptop:** `Greenhouse.exe` with `share/SETUP.md`; VM and keys in `D:\iot_secure_gh\Share_With_Friends` (never commit or publish it).
- **Complete Docs:** `README.md`, `docs/PROPOSAL_SMART_GREENHOUSE.md`, `docs/GREENHOUSE_DESIGN.md` (Steps 1–10), `docs/DESIGN_DECISIONS.md`, `docs/LAB1_BASELINE.md`, `docs/LAB2_RTM.md`, `docs/LAB3_ANSWERS.md`, `docs/LAB4_5_ANSWERS.md`, `docs/LAB6_THREAT_MODEL.md` (+ `threatmodel/`), `docs/LAB7_REQUIREMENTS.md`, `docs/LAB7_ANSWERS.md`, `docs/INCIDENT_PLAYBOOK.md`, `docs/MINI_PROJECT_REPORT_APPENDICES.md`, `docs/LAB_AUDIT_REPORT.md`, `docs/REPRODUCIBLE_SETUP.md`, `docs/enclosure/README.md` (demo enclosure and 3D build guide), `docs/archive/LAUNCHER_3D_SPEC.md` (launcher and live events), `docs/archive/LIVE_REDESIGN.md` (Live page), `docs/TASKS.md`. Archive: `docs/archive/STATE_HISTORY.md` (older results), `docs/archive/OVERNIGHT_MISSION.md` (finished mission of 16 December).

---

## 5. Next Operational Steps

1. **ESP32 board (`SR-13`):** The board is being built into the enclosure; its readings were tested live on 30 December 2026. `sensor-mismatch` was tested with crafted readings only; a test with a heated real sensor was dropped (30 December 2026). Open: try the board on a second real Wi-Fi network, test a hotspot turned off and on, scan the laptop from a second hotspot device, and remove the demo attack commands from the firmware after the demo. Secure Boot and flash encryption stay off for good on this board. Lab 6 is complete, with notes (submission PDF: `.local/lab6_submission/`, outside git). To use the board: turn on the laptop hotspot (2.4 GHz), start the lab and turn on the `ESP32` switch. The board gets the time from the relay. After switching off, start the simulator `sensor01` with its own switch or **Start all**.
2. **Demo Enclosure:** Measure the wired board, then build the cardboard greenhouse with https://tariqaq.github.io/secure-greenhouse-iot-lab/enclosure/ (cut list: `docs/enclosure/README.md`).
3. **Week 12–14 Final Deliverables:** Assemble the formatted 15–25 page Mini Project Report PDF from `docs/` (not started on purpose, due Thursday 31 December 2026, 5 PM), rehearse the 15-minute Week 13 live demo (slides and showcase videos are ready), and submit individual confidential Week 14 peer evaluation forms.

<!-- live-checkpoint -->
Checked against the running system on 25 December 2026, ESP32 path on 30 December 2026. Running state, VM settings and known boot problems: `STATE.md`.
<!-- /live-checkpoint -->
