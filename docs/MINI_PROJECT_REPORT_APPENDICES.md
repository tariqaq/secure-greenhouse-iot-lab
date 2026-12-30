# Mini Project Report — Section 7 & Appendix E

**Course:** IIB20804 IoT Application Security (UniKL MIIT, Semester October 2026)  
**Project:** Secure Smart Greenhouse Temperature & Humidity Monitoring System  
**Updated:** 30 December 2026  
**Template Alignment:** `Mini_Project_Report_Template.docx` (§7 *Residual Risk and Recommendations* & *Appendix E: Individual Contribution Statement and AI-Use Declaration*) and *IoT Security Mini Project Brief and Rubrics* (§7, §10).

---

## Section 7: Residual Risk, SSP Compliance Summary & Prioritised Roadmap

### 7.1 Post-Mitigation Residual Risk Summary

Following implementation and live verification of Labs 1–7 controls on the local host-only testbed (`192.168.56.1` Windows Host + `192.168.56.10` Ubuntu 24.04.5 VM, `3072 MB RAM / 4 cores` during these tests; 2048 MB / 3 vCPU since 24 December 2026), each threat from `docs/LAB6_THREAT_MODEL.md` (`G01`–`G14`) was reassessed on 25 December 2026 against the running system:

| Threat ID | Summary | Initial (L×I) | Residual (L×I) | Status & Honest Remaining Exposure |
|---|---|---:|---:|---|
| **G01** | Sensor impersonation on MQTT | 4×4 = 16 | 2×4 = 8 (Low) | **Mitigated / Accepted.** mTLS `:8883`, `:1883` closed, per-device ACLs, CRL. Laptop keys are encrypted (PKCS#8, AES-256, DPAPI), except `broker.key`. The setup package still holds unencrypted copies; 1×4 = 4 once they are gone. A program running as the same user can use the keys. No hardware secure element. |
| **G02** | oneM2M originator spoofing | 4×4 = 16 | 1×4 = 4 (Very Low) | **Mitigated / Accepted.** UFW blocks `:7579`. nginx `:8443` binds CN to `X-M2M-Origin` (`403` mismatch, `400` no certificate). |
| **G03** | Telemetry tampering in transit | 4×4 = 16 | 2×4 = 8 (Low) | **Mitigated / Accepted.** TLS on `:8883` and `:8443`, bridge validation, `implausible-value` alert. A compromised authorised sensor can send plausible values; the two-sensor comparison (`SR-13`) runs since 30 December 2026, tested live with crafted readings. Reviewed by the risk owner on 30 December 2026 with the ESP32 running, values unchanged (recorded by Abdul Guddus Tariq, Context & Risk Lead). |
| **G04** | Malicious or rolled-back update | 3×5 = 15 | 2×5 = 10 (Medium) | **Reduced. Accepted by the risk owner Dasuki Bin Luqman, 25 December 2026 (recorded by Abdul Guddus Tariq, Context & Risk Lead).** Signature check and anti-rollback work (`5/5 PASS`). Version state is a file; no eFuse or Secure Boot. In real production there would be a locked enclosure, Secure Boot and flash encryption. The ESP32 hardware now runs, without Secure Boot. Reviewed by the risk owner on 30 December 2026 with the ESP32 running, values unchanged (recorded by Abdul Guddus Tariq, Context & Risk Lead). |
| **G05** | Repudiation of admin changes | 3×3 = 9 | 1×3 = 3 (Very Low) | **Mitigated / Accepted.** Named accounts, key-only SSH, `admin_command` events, hash-chained event archive on the laptop. A person with full laptop access could rewrite the chain; it records only while the Control Panel runs. |
| **G06** | Unattributed ACP modification | 3×4 = 12 | 1×4 = 4 (Very Low) | **Mitigated / Accepted.** `acp-changed` alert (**0.243 s**, `A5`) and authenticated CN in the nginx log. |
| **G07** | Plaintext traffic disclosure | 4×3 = 12 | 1×3 = 3 (Very Low) | **Mitigated / Accepted.** MQTT and oneM2M are TLS only. The web pages listen on `127.0.0.1` only; Grafana and Node-RED are reached through an SSH tunnel. Reviewed by the risk owner on 30 December 2026 with the ESP32 running, values unchanged (recorded by Abdul Guddus Tariq, Context & Risk Lead). |
| **G08** | Unauthorised log/backup read | 3×4 = 12 | 1×4 = 4 (Very Low) | **Mitigated / Accepted.** MySQL loopback, private InfluxDB network. Backups encrypted (AES-256-GCM), private key only on the laptop. Restore into scratch targets tested; restore over live data not tested. VM disk not encrypted. |
| **G09** | Broker/telemetry flood DoS | 4×4 = 16 | 2×4 = 8 (Low) | **Partly mitigated. Accepted by the risk owner Fadhil 'Imran bin Abd. Ghani, 25 December 2026 (recorded by Abdul Guddus Tariq, Context & Risk Lead).** Mosquitto limits (connections, size, queue, memory), bridge rate limit per device, nginx `429` limits, container memory limits. One VM. A flooding device loses its own real readings too. Reviewed by the risk owner on 30 December 2026 with the ESP32 running, values unchanged (recorded by Abdul Guddus Tariq, Context & Risk Lead). |
| **G10** | VM storage exhaustion | 3×4 = 12 | 1×4 = 4 (Very Low) | **Mitigated / Accepted.** 30-day retention, daily backups, `disk-full` alert from 80 % (critical from 90 %). Log rotation failed on 24 and 25 December, repaired on 25 December. |
| **G11** | Bridge privilege escalation | 3×5 = 15 | 1×5 = 5 (Low) | **Reduced. Accepted by the risk owner Dasuki Bin Luqman, 25 December 2026 (recorded by Abdul Guddus Tariq, Context & Risk Lead).** `Cbridge` cannot delete or change ACPs (`403/4103`). On Windows the bridge runs with normal user rights. |
| **G12** | Viewer alters protected resources | 3×4 = 12 | 1×4 = 4 (Very Low) | **Mitigated / Accepted.** Grafana RBAC, Node-RED login, Mobius default deny. All web pages are on loopback. The panel refuses requests with a foreign `Host` or `Origin` (`403`). |
| **G13** | Physical sensor tampering/fault | 3×4 = 12 | 2×4 = 8 (Low) | **Retained (Low), signed off by the Risk Owner** — Retained during the supervised bench phase. `implausible-value` alerting compensates. The DHT22 + DHT11 disagreement check (`SR-13`, `>2 °C`, or `>10% RH` away from the measured normal gap of 16 % RH) is deployed and was tested live with crafted readings. The board and the Control Panel `ESP32` switch were tested live on 30 December 2026. Reviewed by the risk owner on 30 December 2026 with the ESP32 running, values unchanged (recorded by Abdul Guddus Tariq, Context & Risk Lead). The enclosure of this project is cardboard and does not protect the board; in real production there would be a locked enclosure, Secure Boot and flash encryption. |
| **G14** | Physical key extraction | 3×5 = 15 | 3×5 = 15 (High) | **High. Accepted by the risk owner Dasuki Bin Luqman, 25 December 2026 (recorded by Abdul Guddus Tariq, Context & Risk Lead).** The physical node runs since 30 December 2026; its key was made on the board and flash encryption is off. Reviewed by the risk owner on 30 December 2026 with the ESP32 running, values unchanged (recorded by Abdul Guddus Tariq, Context & Risk Lead). Revocation (6.35 s recovery) limits damage, not extraction. The enclosure of this project is cardboard and does not protect the board; in real production there would be a locked enclosure, Secure Boot and flash encryption. |

Totals: 1 High (`G14`), 1 Medium (`G04`), 5 Low (`G01`, `G03`, `G09`, `G11`, `G13`), 7 Very Low (`G02`, `G05`, `G06`, `G07`, `G08`, `G10`, `G12`). `G04`, `G11` and `G14`: Accepted by the risk owner Dasuki Bin Luqman, 25 December 2026 (recorded by Abdul Guddus Tariq, Context & Risk Lead). `G09`: Accepted by the risk owner Fadhil 'Imran bin Abd. Ghani, 25 December 2026 (recorded by Abdul Guddus Tariq, Context & Risk Lead).

**ESP32 path (`G15` to `G21`).** Fixes approved by Tariq, 30 December 2026. Values and owners agreed by the team, 30 December 2026 (recorded by Abdul Guddus Tariq, Context & Risk Lead).

| Threat ID | Summary | Residual | Fix and remaining exposure |
|---|---|---:|---|
| **G15** | Unknown device on the relay, jamming | 2×3 = 6 (Low) | Relay accepts only the board. A MAC address can be copied; jamming is only noticed. |
| **G16** | Faked or blocked time | 1×3 = 3 (Very Low) | Time from the relay. The answer is not signed. |
| **G17** | USB serial commands | 1×4 = 4 (Very Low) | PIN. `esptool` goes around it; demo attack commands stay until after the demo. |
| **G18** | Board and simulator not told apart | 1×3 = 3 (Very Low) | Certificate `sensor01-sim`. The board address in the broker log is that of the relay. |
| **G19** | Old readings sent again | 1×3 = 3 (Very Low) | 60 s window, no repeats; kept in memory, so after a bridge restart a replay younger than 60 s passes once. An authorised sensor can still invent values. |
| **G20** | Own firmware flashed over USB | 3×5 = 15 (High) | Unchanged. Secure Boot and flash encryption are supported but stay off for good on this board, final decision of Tariq: eFuses cannot be undone. |
| **G21** | Silent sensor | 1×3 = 3 (Very Low) | `sensor-stale` runs. |

**Explicitly Retained Lab Architectural Limitations:**
1. **Centralized lab PKI generation:** Leaf keys were generated on the Windows host (`.local/pki/`, Windows ACL-restricted, `ca.key` never copied to VM/containers). The exception is the ESP32 board, whose key was made on the board (30 December 2026). Production deployments must use on-device key generation with CSR signing.
2. **Shared host-only IP (`192.168.56.1`):** Because simulators, bridge, Mosquitto, and SSH client share `192.168.56.1` on the single-laptop testbed, network-layer IP blocking of `192.168.56.1` is unsafe during single-device containment; containment relies on cryptographic CRL revocation + ACL/ACP removal.
3. **Host-vs-VM clock offset:** about 0.75 s was observed in `A6` (`implausible-value` `<1 s`). The VM clock is now synchronized by NTP. The offset has not been measured again here.
4. **Backup limits:** backups are encrypted and copied to the laptop at Start and Stop. A restore over live data was not tested. The VM disk is not encrypted.
5. **Key limits:** `broker.key` is not encrypted; only SYSTEM, administrators and the user can read it. The setup package holds unencrypted key copies. A program running as the same user can use the keys. Without a recovery file (`python src/keystore.py recovery FILE`) a reset Windows password locks all keys.
6. **Log archive limits:** a person with full laptop access could rewrite the chain. It records only while the Control Panel runs.
7. **ESP32 board limits:** flash encryption and Secure Boot are off, so a person with the board can read its key and the hotspot password, and `esptool` over USB goes around the update check and the USB PIN. The enclosure of this project is cardboard and does not protect the board; in real production there would be a locked enclosure, Secure Boot and flash encryption. The board gets its time from the relay; the answer is not signed. The relay accepts only the MAC address of the board, which can be copied. A hotspot turned off and on during operation is not tested with the board. The bridge and Mobius store only the DHT22 values. Firmware before `greenhouse-2` did not check certificate dates.

---

### 7.2 MCMC MTSFB TC GXXX:2026 SSP Compliance Summary

| Baseline / MTSFB Control | Control Objective | Compliance Status | Verified Evidence Pointer |
|---|---|---|---|
| **M1** (Controls 1, 2, 8) | Unique X.509 identity per device & service; no defaults | **Yes** | `.local/pki/inventory.json`, `scripts/generate_pki.py`, `docs/LAB3_ANSWERS.md`; the zone A simulator has its own certificate `sensor01-sim`, the board keeps `sensor01`; the old simulator certificate is revoked |
| **M2** (Controls 4, 6) | MQTT mTLS `:8883`; plaintext `:1883` closed | **Compliant** | `deploy/broker/secure.conf`, `.local/evidence/lab3-broker/verify-mqtt.json`, `lab3_tls.pcapng`, `nmap-gateway.txt` |
| **M3** (Controls 1, 3) | Per-device least-privilege broker ACLs & validation | **Compliant** | `deploy/broker/acl`, `verify-mqtt.json`, `src/bridge.py`, `tests/test_bridge.py` |
| **M4** (Control 9) | Signed updates & persistent anti-rollback | **Partly** | `src/updater.py`, `.local/evidence/lab3-broker/updater-live.json`, `tests/test_updater.py`; board: `scripts/update_esp32.py`, tested 30 December 2026; no Secure Boot |
| **M5** (Controls 8, 14, 16) | Gateway hardening (before/after) & firewall segmentation | **Partly** | `.local/evidence/lab4-pre-hardening/` vs `lab4-post-hardening/`, `docs/LAB4_5_ANSWERS.md`; on the Windows gateway only the two lab networks are blocked (30 December 2026) |
| **M6** (Control 3) | Named human/service RBAC; no shared accounts | **Compliant** | VM `secadmin`/`operator`/`auditor`, Grafana RBAC (`06_grafana_users_roles.png`), Node-RED `adminAuth` (`02a_nodered_auth_login.png`); VM role accounts log in with their own SSH keys since 30 December 2026; the lab programs use `labadmin` |
| **M7** (Controls 1, 3) | oneM2M ACPs on every AE/container; default deny `4103` | **Compliant** | `deploy/platform/provision_resources.py`, `.local/evidence/lab5-platform/verify-platform.json` |
| **M8** (Controls 1, 4) | CSE TLS `:8443` + cert CN bound to `X-M2M-Origin` | **Compliant** | `deploy/platform/nginx.conf`, `.local/evidence/lab5-platform/verify-platform.json`, `onem2m-nginx.json` |
| **M9** (Clause 8.1–8.3) | STRIDE DFD, ≥12 rated threats, attack tree, validation | **Compliant** | `threatmodel/greenhouse-threat-model.json`, `threatmodel/greenhouse-dfd.png`, `docs/LAB6_THREAT_MODEL.md` |
| **M10** (Controls 15, 17) | Multi-layer monitoring (≥2 layers, ≥3 rules incl. statistical, TTD <60 s) | **Compliant** | `deploy/monitoring/`, `docs/LAB7_ANSWERS.md`, `.local/evidence/lab7-monitoring/attacks-a1-a7.json`, 10 screenshots |
| **M11** (Controls 2, 20) | Incident playbook & rehearsed layered revocation | **Compliant** | `docs/INCIDENT_PLAYBOOK.md`, `revocation-drill.json`, `platform-revocation-recovery.json`, `08_revocation_and_recovery.png` |
| **M12** (Control 7) | Privacy minimisation & retention policy | **Compliant** | `docs/PROPOSAL_SMART_GREENHOUSE.md` (§4), InfluxDB `720h0m0s` (30d), `docs/LAB2_RTM.md` |
| **Controls 10, 11** | Physical protection & hardware root of trust (`SR-13`) | **Partly in place** | Physical ESP32-S3 + DHT22 + DHT11 integrated and tested live (30 December 2026); disagreement rule deployed; no flash encryption; cardboard enclosure only |
| **Controls 22–29** | Functional safety (actuators / control loops) | **N/A (Out of Scope)** | Advisory monitoring only; no irrigation, HVAC, or relay actuators controlled |

---

### 7.3 Prioritised Hardening & Delivery Roadmap

| Priority | Horizon | Action Item | Threat / Control Addressed |
|---|---|---|---|
| **P0** | Pre-Demo (Week 12–13) | Test with a disturbed real sensor the disagreement check of the integrated **ESP32-S3 + DHT22 + DHT11** (`sensor01`): `>2 °C`, or `>10% RH` away from the normal gap of the sensor pair | `SR-13`, `G13`, Brief §3 minimum physical node |
| **P0** | Pre-Demo (Week 12–13) | Rehearse 15-minute live demo (slides and showcase videos ready) and compile final Mini Project Report PDF (15–25 pp + Appendices A–E) | Brief §6, §7, §8 |
| **P1** | Near-Term Hardening | Measure the host-vs-VM time offset again (VM uses NTP) and keep the Windows clock synchronized | `G05`, `M10` forensic accuracy |
| **P1** | Near-Term Hardening | Remove the unencrypted keys from the setup package | `G01` |
| **P1** | After the demo | Remove the demo attack commands from the firmware | `G17` |
| **P1** | Near-Term Hardening | Encrypt the VM disk | `G08` |
| **P1** | Near-Term Hardening | Drill a restore over live data | `G08`, `G10` |
| **P2** | Pre-Production | Provision devices via on-device keygen + CSR signing backed by hardware secure element (`ATECC608A` / ESP32 Secure Boot V2 + Flash Encryption) | `G01`, `G04`, `G14`, Controls 10–11 |
| **P2** | Pre-Production | Segment sensors onto dedicated isolated VLAN with per-device IPs, keep write-once logs on a separate host, and automate periodic backup restore drills | `G05`, `G08`, `G10`, Controls 14, 15, 19 |

---

## Appendix E: Individual Contribution Statement & Generative AI-Use Declaration

### E.1 Individual Contribution Statement

> *Per Brief §10, each member submits an independent confidential peer evaluation form in Week 14. Group marks may be adjusted by ±20% based on peer evaluation, Git history, and individual Demo Q&A / Technical Report Assessment performance.*

| Group Member | Primary Role | Key Contributions |
|---|---|---|
| **Abdul Guddus Tariq** | Group Leader — Governance, Threat Modelling & Audit | Context classification (MTSFB Clause 6.2), asset inventory (`A1`–`A12`), Lab 6 STRIDE threat model & attack tree, rubric/compliance auditing, repository hygiene, and report coordination. |
| **Ahmad Amjad Hakim Bin Roslan** | Testbed & Integration Lead | Windows Mosquitto + Ubuntu 24.04.5 VirtualBox testbed (`3072 MB / 4 cores` during the labs; 2048 MB / 3 vCPU since 24 December 2026), Python sensor simulators (`src/simulator.py`), `src/bridge.py`, Mobius 3.0.1 IN-CSE deployment, reproducible setup (`scripts/setup-all.ps1`), and operational Control Panel (`src/control_panel/`). |
| **Fadhil 'Imran bin Abd. Ghani** | Security Testing & Evidence Lead | Lab 1 insecure baseline captures, Lab 3/5 negative verification harnesses, Lab 7 attacks `A1`–`A7` execution & TTD measurements, screenshot & sanitized evidence packaging, and incident response rehearsal timeline. |
| **Dasuki Bin Luqman** | Security Controls & Traceability Lead | EC P-256 PKI & 90-day CRL lifecycle (`scripts/generate_pki.py`, `manage_crl.py`), MQTT mTLS & topic ACLs, VM hardening & RBAC (`Lab 4`), Mobius explicit ACPs & nginx CN-to-origin binding (`Lab 5`/`5A`), signed updater (`src/updater.py`), and RTM (`SR-01`–`SR-13`). |

### E.2 Generative AI-Use Declaration (Mandatory — Brief §7 & §10)

In accordance with the UniKL MIIT **IIB20804** Mini Project Brief (§7, §10), the group declares all use of generative AI tools during learning, scripting, auditing, and drafting:

| Tool / Assistant | Purpose & Scope of Use | Human Understanding & Verification Performed |
|---|---|---|
| **Agentic AI Coding Assistants** (e.g., Codex / Antigravity / LLM assistants) | Assisted with drafting and refactoring Python simulators/bridge/updater/logshipper scripts, PowerShell reproducible setup helpers (`scripts/setup-all.ps1`), nginx/Docker/Node-RED/Grafana configs, Control Panel frontend (`src/control_panel/`), and Markdown documentation structure/compliance cross-checks against course rubrics. | Every configuration, script, and security claim was inspected by team members, syntax- and unit-tested (`unittest`, `node tests/monitoring.test.cjs`), and **executed live on the group's dedicated local testbed** (`192.168.56.1` / `192.168.56.10`). All reported measurements (`nmap`, Lynis, `verify-mqtt.py`, `verify-platform.py`, `updater.py`, `A1`–`A7` InfluxDB TTDs, `fail2ban` ban, CRL revocation/recovery, and 10 screenshots) were produced by live testbed runs—not generated or estimated by AI. |

**Academic Integrity & Secrets Confirmation:**
- No test results, timestamps, packet captures, or screenshots were fabricated.
- Open items (test of the `SR-13` disagreement rule with a disturbed real sensor) and lab limitations (shared host-only IP, centralized lab PKI keygen, ~0.75 s clock offset) are explicitly disclosed.
- All testing was strictly confined to the group's isolated local VirtualBox host-only network (`192.168.56.0/24`).
- No private keys, passwords, API tokens, `.env` files, or raw course PDFs are committed to the public GitHub repository (`git ls-files` and full history audited with 0 leaks).

<!-- live-checkpoint -->
Checked on 25 December 2026, ESP32 status updated on 30 December 2026. Measured results are kept as recorded on their test dates. Current state: `STATE.md`.
<!-- /live-checkpoint -->
