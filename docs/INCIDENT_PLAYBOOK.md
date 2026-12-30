# Incident Response Playbook — Compromised or Stolen Sensor Node

**Framework:** NIST SP 800-61 & MCMC MTSFB TC GXXX:2026 (draft MTSFB2511R0), control 20  
**Scenario:** A greenhouse sensor node (`sensor02`) is compromised or physically stolen.  
**Scope:** Smart greenhouse advisory temperature/humidity system (`sensor01`, `sensor02`/`sensor02b` -> Windows host `192.168.56.1` Mosquitto mTLS `:8883` & `src/bridge.py` -> Ubuntu VM `192.168.56.10` Nginx mTLS `:8443` -> Mobius 3.0.1 `:7579` / MySQL `:3306` -> Node-RED / InfluxDB 2.7 / Grafana 11.4.0).  
**Safety & Regulatory Duties:**
- **Safety / Actuator Fail-Safe:** This deployment is **advisory monitoring only** (no irrigation, vent, or heating actuators are connected), so immediate containment and certificate revocation leave the greenhouse in a safe state without physical hazard. If actuators are added in a future release, containment must first transition actuators to a manual/safe-off fail-safe state before isolating the node.
- **Breach Notification Duties:** Environmental telemetry (`temperature`, `humidity`, `device_id`, `timestamp`) holds **no personal data**; only the admin and audit logs do. The project uses the **Personal Data Protection Act 2010 (PDPA)** as its privacy benchmark under SSP control 7. The Act regulates commercial transactions and this academic testbed is none. If the system were used commercially and an incident exposed account or contact data, assess the PDPA breach notification duty. This testbed is **not** designated National Critical Information Infrastructure (NCII); in a designated NCII food-supply facility, notify **NACSA** under the **Cyber Security Act 2024**.

---

## 6-Phase Incident Response Playbook (NIST SP 800-61)

| Phase | Trigger / Actions | Who | Tools & Commands | Done When |
|---|---|---|---|---|
| **1. Detect** | Grafana / Node-RED raises `rate-anomaly`, `implausible-value`, `brute-force`, `acp-changed`, `disk-full`, `sensor-mismatch`, `sensor-stale`, or repeated `acl_denied`/`tls_failure` alerts; or greenhouse staff report a missing/tampered enclosure. | Operator (`operator`) / Security Analyst (Fadhil) | Grafana (`http://127.0.0.1:3000` Recent Alerts & Rate panels), Node-RED debug (`:1880`), InfluxDB `alerts` / `secevents`, `C:\ProgramData\greenhouse-lab\mosquitto.log` | Alert acknowledged; UTC detection timestamp, affected CN (`sensor02`), certificate serial (`.local/pki/inventory.json`), and source IP recorded in the incident log. |
| **2. Analyse** | Correlate Mosquitto logs, Nginx `/var/log/nginx/onem2m.json`, `fail2ban` status, and Mobius readings to distinguish genuine compromise/key theft from benign sensor drift or network jitter; verify `sensor01` baseline remains healthy. | Incident Lead (`secadmin` / Tariq) & Analyst (Fadhil) | InfluxDB Flux queries on `secevents`/`alerts`; inspect `/var/log/nginx/onem2m.json`; verify the laptop log archive (`python src/control_panel/archive.py verify`); `sudo fail2ban-client status sshd`; check `.local/pki/inventory.json` | Compromise confirmed, blast radius bounded to `sensor02`, severity classified, and containment authorized by Incident Lead. |
| **3. Contain** | Execute **layered revocation**: (1) **Transport:** revoke `sensor02` cert, regenerate CRL, deploy to Windows Mosquitto & Ubuntu Nginx, reload both; (2) **Service:** remove `sensor02` from Mosquitto ACL & Mobius ACPs; (3) **Network:** block dedicated sensor IP at UFW (for physical nodes; omit on shared host-only IP `192.168.56.1` to preserve `sensor01`/bridge/SSH). | PKI Officer (`secadmin` / Dasuki) & Platform Lead (`operator` / Amjad) | `.\.local\Scripts\python.exe scripts\manage_crl.py --revoke sensor02`; copy `.local\pki\revoked.crl` to `C:\ProgramData\greenhouse-lab\pki\` & `/etc/greenhouse/pki/`; `Restart-Service mosquitto`; `sudo nginx -t && sudo systemctl reload nginx`; remove `user sensor02` from ACL; ESP32 board: see "ESP32 board" below (a UFW rule on the VM cannot stop it, because the broker is on Windows) | `sensor02` TLS handshake rejected by both Mosquitto `:8883` (log: `certificate verify failed`) and Nginx `:8443` (`HTTP 400`), `sensor02` absent from ACL/ACP, and `sensor01` continues streaming uninterrupted. |
| **4. Eradicate** | Identify root cause (stolen key, compromised host, or misconfiguration); purge compromised private key (never reuse); audit Mobius `/Mobius/telemetry-acp`, `/Mobius/admin-acp`, and `/var/log/nginx/onem2m.json` for rogue AEs or unauthorized `PUT`/`DELETE` persistence; preserve forensic evidence. | Platform Lead (Amjad) & Auditor (`auditor` / Fadhil) | Inspect `/Mobius/telemetry-acp` & `/Mobius/admin-acp`; grep `/var/log/nginx/onem2m.json` for `PUT`/`DELETE`; archive evidence under `.local/evidence/lab7-monitoring/` | Root cause documented, compromised key destroyed, Mobius ACPs & broker ACL match approved baseline, and forensic logs preserved. |
| **5. Recover** | Issue fresh unique EC P-256 leaf identity (`sensor02b`, SKI/AKI) from existing CA; add least-privilege `user sensor02b` entry to broker ACL; provision `/Mobius/sensor02b` AE & `/Mobius/sensor02b/telemetry` container; deploy replacement node and verify E2E telemetry. | PKI Officer (Dasuki) & Platform Lead (Amjad) | Generate `sensor02b.crt`/`.key` under `.local/pki/`; add `user sensor02b` to `deploy/broker/acl` & `C:\ProgramData\greenhouse-lab\acl`; reload Mosquitto; provision `/Mobius/sensor02b/telemetry` (`201/2001`); verify live data in Grafana & Control Panel | Old `sensor02` remains denied, `sensor02b` telemetry flows E2E into Mobius & Grafana, `sensor01` uninterrupted, and recovery completed within `< 10 min` RTO (measured broker recovery: **`6.35 s`**). |
| **6. Lessons Learned** | Measure TTD, containment, and recovery times against objectives (`TTD < 60 s`, `RTO < 10 min`); tune Welford z-score/alert rules; verify 30-day log retention (`720h0m0s`) and `deploy/monitoring/backup.sh` backups (restore steps: `deploy/monitoring/README.md`); update RTM, Threat Model, and Playbook. | Full Team (Lead: Tariq; Auditor: Fadhil) | Review `lab7-attacks.json`, `attacks-a1-a7.json` & `revocation-drill.json`; update `docs/INCIDENT_PLAYBOOK.md`, `docs/LAB6_THREAT_MODEL.md`, `docs/LAB2_RTM.md`; verify `deploy/monitoring/backup.sh` | Post-incident timeline signed off, action items tracked, and sanitized documentation committed. |

---

## ESP32 Board (`sensor01`, certificate `sensor01-esp32`)

1. **Contain:** turn `ESP32` mode off in the Control Panel (this closes the relay).
2. **Revoke:** `.\.local\Scripts\python.exe scripts\manage_crl.py --revoke sensor01-esp32`, then launcher **Start** (deploys the list).
3. If the board is lost, change the hotspot password: the board flash holds it unencrypted.
4. **Recover:** send `newkey` on the serial port (first `unlock <PIN>`; `scripts\provision_esp32.py showpin` shows the PIN), run `scripts\provision_esp32.py cert` (the scripts unlock by themselves), then reboot the board. If the Windows account is lost, so is the PIN: erase the board and set it up again.

Keep `user sensor01` in the broker ACL: the board uses it. The zone A simulator has its own certificate `sensor01-sim` and ACL entry and is revoked on its own (`--revoke sensor01-sim`). The old simulator certificate `sensor01` was revoked on 30 December 2026. Behind the relay, Mosquitto sees the laptop address; the relay output is the only record of the board address. An ACP on Mobius can be restored only by the sealed superuser, because Mobius refuses the change by `Cadmin`.

The drill with the real board is recorded in the incident log below.

---

## Incident Log — Board Revocation Drill (30 December 2026, +08:00)

Source: `.local/evidence/esp32-2026-12-30/lab7-board-revocation-drill.json` (times written down from the logs during the drill).

| Phase | Time | What happened |
|---|---|---|
| Detection | 02:58:24 | This was a planned drill; no alert started it. After the refusal, Node-RED raised `brute-force` (`tls_failure`, source `unknown`; `.local/log-archive/2026-12-29.jsonl` line 242) |
| Containment | 02:54:18 to 02:57:57 (**3 min 39 s**) | 02:54:18 certificate `sensor01-esp32` revoked; 02:57:40 to 02:58:05 new list deployed to Mosquitto and nginx; 02:57:47 last reading of the board; 02:57:57 board refused (`certificate verify failed`); `sensor02b` kept sending |
| Eradication | 02:58:34 | New key made on the board; the old certificate stays on the revocation list |
| Recovery | 02:58:38 to 02:58:42 | New certificate loaded and board restarted; first reading at 02:58:42. 8 s from the start of the key change; 4 min 24 s from the revocation (target under 10 min) |

**Lessons learned:**

- Revoking a certificate in the CA list changes nothing until the list is deployed: the board still delivered a reading at 02:57:47, 3 min 29 s after the revocation. Deploy the list at once.
- The broker alert for a refused certificate has the source `unknown` and does not name the device. Identify the device from the Mosquitto log and the certificate inventory.
- The gap in readings was 55 s (02:57:47 to 02:58:42). Most of the 4 min 24 s was the manual deployment of the list, during which the revoked board was still accepted.

## Proposed Drill Interval (proposal, not yet adopted)

Rehearse the revocation once each semester, and again after any change to the PKI, the broker configuration or the nginx certificate settings.

---

## Incident Log — `sensor02` Revocation & `sensor02b` Recovery

| Phase / Event | UTC Timestamp | Observed Evidence / Result |
|---|---|---|
| **Contain (Broker CRL + ACL)** | `2026-12-15T17:47:14.314Z` | `sensor02` (serial `649618064467982915441243449848635375276220946793`) revoked in `.local/pki/revoked.crl`, deployed to Windows Mosquitto `:8883` & reloaded; `old_sensor02_denied: true`, `sensor01_uninterrupted: true` (`.local/evidence/lab7-monitoring/revocation-step3.json`). |
| **Recover (Broker Replacement `sensor02b`)** | `2026-12-15T17:47:20.664Z` | Replacement `sensor02b` EC P-256 cert issued (SKI/AKI), `user sensor02` removed and `user sensor02b` added to `deploy/broker/acl` & `C:\ProgramData\greenhouse-lab\acl`; `sensor02b_telemetry_delivered: true` (2/2 QoS 1 msgs). **Broker recovery time: `6.35 s`** (vs 10-min RTO). |
| **Contain & Recover (Platform Nginx + Mobius)** | `2026-12-15T17:51:43.028Z` | Updated `revoked.crl` (`revoked_entries_in_crl: 1`) installed to `/etc/greenhouse/pki/revoked.crl`, `nginx -t` OK & reloaded; provisioned `/Mobius/sensor02b` AE & `/Mobius/sensor02b/telemetry` container (`HTTP 201 / RSC 2001`, `.local/evidence/lab7-monitoring/platform-revocation-recovery.json`). |
| **Live Re-Verification (Wave 3 & Audit Fix)** | `2026-12-18T08:13:57.416Z` *(re-checked 22 Dec 2026)* | Confirmed `sensor02` in CRL, rejected by Mosquitto `:8883` and Nginx `:8443` (`HTTP 400`), `user sensor02` absent from live `C:\ProgramData\greenhouse-lab\acl` (`sensor02_absent_from_mosquitto_acl: true`, `all_passed: true`), and `sensor01` + `sensor02b` operational E2E (`.local/evidence/lab7-monitoring/revocation-drill.json`). Shared-host `192.168.56.1` UFW IP block intentionally omitted to avoid disrupting `sensor01`/`sensor02b`/bridge/SSH. |

The drill rehearsed `sensor02` as a stolen node. It was not started by an alert: `sensor02` was revoked on 15 December, before the A3 flood runs of 18 and 30 December, so no A3 alert led to it. The broker log line of the refusal was not saved for this drill (`revocation-step3.json`: `broker_revoked_lines` is empty).

| Phase | Record |
|---|---|
| Detection | Planned drill; no alert |
| Containment | Broker: revoked 17:47:14 UTC (15 December). nginx: list installed by 17:51:43 UTC |
| Eradication | `user sensor02` removed from the broker ACL; certificate stays on the revocation list |
| Recovery | `sensor02b` delivering at 17:47:20 UTC (6.35 s); platform restored at 17:51:43 UTC |

**Lessons learned:** the platform step finished 4 min 29 s after the broker step, so do both in one step. Save the broker refusal line as proof.

<!-- live-checkpoint -->
Checked on 25 December 2026, ESP32 steps added on 30 December 2026. Measured results are kept as recorded on their test dates. Current state: `STATE.md`.
<!-- /live-checkpoint -->