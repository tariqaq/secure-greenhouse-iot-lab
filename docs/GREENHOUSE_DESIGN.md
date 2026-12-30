# Smart Greenhouse Monitoring Design Specification

**Status:** Deployed and verified across Labs 1–7 on the local testbed (Wave 3 verified 18 December 2026; VM then at `3072 MB RAM / 4 vCPU`; 2048 MB / 3 vCPU since 24 December 2026) using two Python random-data sensor simulators (`sensor01`, `sensor02`/`sensor02b`). Since 30 December 2026 a physical **ESP32-S3 + DHT22 + DHT11** node can replace `sensor01` (`SR-13`); the disagreement rule is deployed and was tested live with crafted readings, not yet with a disturbed real sensor. This is a Smart Greenhouse monitoring pivot from the historical classroom prototype. The system reports advisory conditions and security alerts; it does not operate irrigation, ventilation, heaters, or other actuators and must not be relied upon as a safety controller.

---

## 1. Context, Architecture & Deployment Topology

Two sensor nodes (`sensor01` and `sensor02b`) publish greenhouse temperature and relative humidity every 5 seconds. Both are Python simulators; in `ESP32` mode a physical ESP32-S3 + DHT22 + DHT11 node replaces `sensor01`. The zone A simulator has its own certificate `sensor01-sim`; the board keeps `CN=sensor01`. The relay accepts only the MAC address of the board and gives it the time (no internet NTP; the answer is not signed). USB commands on the board need a PIN.
- **Windows 11 Host (`192.168.56.1`)** runs Mosquitto 2.1.2 (mTLS `:8883`, ACL + CRL), `src/bridge.py` (`Cbridge`, managed by the `netbug` Control Panel on `127.0.0.1:8788`; an optional Ubuntu VM systemd unit is also provided in `deploy/platform/install-bridge.sh`), and Windows `logshipper.py`.
- **Ubuntu 24.04.5 Server VM (`192.168.56.10`, `2048 MB RAM / 3 vCPU`)** runs nginx HTTPS mTLS reverse proxy (`:8443`), Mobius 3.0.1 IN-CSE (`*:7579`, UFW-blocked externally), MySQL 8 (`127.0.0.1:3306`), `greenhouse-logshipper.service`, and Dockerized Node-RED 5 (`127.0.0.1:1880`), InfluxDB 2.7 (internal Docker network), and Grafana 11.4.0 (`127.0.0.1:3000`).

```text
Sensors (sensor01, sensor02b simulators, or ESP32 as sensor01)
   -- ESP32 only: hotspot 192.168.137.1:18883 --> src/relay.py (passes encrypted bytes) --> Mosquitto :8883
   -- MQTT mTLS :8883 --> Windows Mosquitto (192.168.56.1:8883, ACL + CRL)
   -- MQTT mTLS :8883 --> Windows Bridge (src/bridge.py, Cbridge; optional VM unit)
   -- HTTPS mTLS :8443 --> Ubuntu nginx (192.168.56.10:8443, CN==X-M2M-Origin, CRL)
   -- HTTP :7579 (loopback) --> Mobius 3.0.1 IN-CSE (explicit ACPs) --> MySQL (127.0.0.1:3306)

Multi-layer Monitoring:
   Windows Mosquitto log + Ubuntu sshd/fail2ban + nginx onem2m.json + Mobius ACP subs
   --> Node-RED 5 (127.0.0.1:1880, adminAuth) --> InfluxDB 2.7 (30d retention) --> Grafana 11.4.0 (RBAC)
```

Trust boundaries separate: (1) **Device ↔ Windows Host (`:8883`, and for the ESP32 the hotspot port `:18883`)**, (2) **Windows Host ↔ Ubuntu VM (`:8443`, `:22`)**, (3) **nginx ↔ Local Mobius/MySQL (`127.0.0.1:7579`/`:3306`)**, and (4) **Operator/Auditor ↔ Monitoring UIs (`127.0.0.1:3000`, `:1880`, `:8788`)**. Plaintext MQTT `:1883` and external HTTP `:7579` were used strictly in the isolated Lab 1 baseline and are closed in the hardened system.

### Telemetry Schema & Retention
- **Topics:** `greenhouse/<device>/telemetry` (publish; `sensor01-sim` writes only that of `sensor01`) and `greenhouse/+/telemetry` (bridge subscription); `secmon/<host>/events` (security logs).
- **Payload Fields:** `device`, `temperature`, `hum`, `unit`, `ts` — validated by `src/bridge.py` for JSON structure, topic-to-`device` match, finite numeric types, and humidity `0–100%` (extra fields stripped). The bridge also refuses readings older than 60 s, more than 10 s in the future or not newer than the last accepted one of the same device (kept in memory only, so after a bridge restart a replay younger than 60 s passes once). The ESP32 board also sends `temp2` and `hum2` (DHT11), which the bridge does not store.
- **Thresholds & Retention:** The DHT22 + DHT11 node (`SR-13`) sends both sensors in one message. The rule `sensor-mismatch` flags, on 3 readings in a row, differences over `2 °C` or a humidity difference more than `10 % RH` away from the normal gap of this sensor pair, measured as 16 % RH (diagnostic thresholds, not horticultural advice). It is deployed and was tested live with crafted readings. Since 30 December 2026 `sensor-stale` warns after two minute ticks without readings and `sensor-mismatch` warns when the second sensor does not answer; the web app shows the board as awaiting after 30 s. Telemetry `cin` expiry (`et`) and InfluxDB `security` bucket retention are set to **30 days (`720h0m0s`)**, paired with 30-day backup pruning (`backup.sh`, daily systemd timer, encrypted; copies on the laptop) and a 10-minute recovery objective.
- **Limits:** Mosquitto: 40 connections, 50 clients, 16 KB packets, 20 in flight, 1000 queued or 1 MiB, 128 MiB. Bridge: 1 message per second per device (burst 10). nginx: 10 requests per second (burst 40) and 10 connections per certificate (`429`). Containers: InfluxDB 384 MB, Node-RED and Grafana 256 MB, 200 processes each.

---

## 2. IoT Design Methodology — Steps 1–10 (Design & Security Decisions)

Per Mini Project Brief §5 & §7 (Week 4 Design Specification), each of the 10 IoT design methodology steps specifies both the **functional design decision** and the **corresponding security decision** mapped to MTSFB TC GXXX:2026 controls and `SR-01`–`SR-13`:

| Step | Methodology Phase | Design Decision (Smart Greenhouse) | Security Decision & Mapped Control / SR |
| --- | --- | --- | --- |
| **1** | **Purpose & Requirements Specification** | Advisory monitoring of greenhouse temperature (`°C`) and relative humidity (`% RH`) every 5 s across two zones (`sensor01`, `sensor02b`) with operational & security dashboards; strictly no actuators. | Context-calibrated scope (MTSFB Cl. 6.2): exclude safety Controls `22–29`; select PDPA Control 7 for named admin/audit logs; codify 13 testable `SHALL` requirements (`SR-01`–`SR-13`, `M1`–`M12`). |
| **2** | **Process Specification** | Linear telemetry flow: Sense (5 s) → MQTT publish → Bridge validate/transform → oneM2M `cin` store → Dashboard & alert evaluation (no closed-loop actuator command path). | Fail-closed validation at every hop: reject unauthenticated MQTT (`:8883`), drop malformed/cross-topic payloads in `src/bridge.py` (`SR-03`), enforce default-deny ACPs (`4103`, `SR-05`), and trigger `<60 s` alerts (`SR-10`). |
| **3** | **Domain Model Specification** | Physical entities: Greenhouse Zones A & B; Virtual entities: `sensor01` & `sensor02b` (oneM2M AEs); Services: Broker, Bridge (`Cbridge`), IN-CSE (Mobius), Dashboard (`Cdashboard`), Monitoring; Users: `secadmin`, `operator`, `auditor`. | Assign every entity a distinct cryptographic or named RBAC identity (`A1`, `A9`); eliminate shared accounts and forbid cross-entity impersonation (`SR-01`, `SR-04`). |
| **4** | **Information Model Specification** | Structured JSON reading `{device, temperature, hum, unit, ts}` mapped to oneM2M hierarchy `/Mobius/<device>/telemetry` (`ty=2` AE → `ty=3` CNT → `ty=4` CIN); security events mapped to InfluxDB `secevents` & `alerts` measurements. | Data minimisation (zero PII in telemetry), strict schema/type/range checks (`0–100%` RH, unknown fields stripped), and 30-day expiry (`et` + InfluxDB `720h0m0s`) (`SR-03`, `SR-06`). |
| **5** | **Service Specifications** | Publish/Subscribe telemetry service (Mosquitto), HTTP/oneM2M resource service (Mobius 3.0.1), Bridge ingestion service (`src/bridge.py`), Log-shipping services (Windows + Ubuntu systemd), Detection/Alerting service (Node-RED 5). | Enforce least-privilege service boundaries: per-device Mosquitto ACLs (`SR-03`), `Cbridge` create-only & `Cdashboard` retrieve-only Mobius ACPs (`SR-05`), Node-RED `adminAuth` (`401`), and signed update verification (`src/updater.py`, `SR-09`). |
| **6** | **IoT Level Specification** | **IoT Level 4 / Multi-node Cloud-style Local Platform:** Multiple independent sensing nodes report via a local gateway broker and validating bridge to a centralized oneM2M IN-CSE + analytical monitoring stack. | Enforce four explicit trust boundaries with network segmentation: VirtualBox Host-Only `192.168.56.0/24`, UFW ingress restricted to `22`/`8443` from `192.168.56.1`, UFW-blocked `7579`, loopback-only `3306`/`1880`/`3000`, and internal Docker network for InfluxDB (`SR-08`). |
| **7** | **Functional View Specification** | Functional groups: Device (`simulator.py` / ESP32-S3), Communication (MQTT + HTTPS), Services (Bridge, Mobius), Management (Control Panel `:8788`, systemd, Docker Compose), Security (PKI/CRL, ACL, nginx, ACP, `fail2ban`), Application (Grafana `:3000`, 3D Twin). | Embed security across all functional groups rather than bolting it on: EC P-256 mTLS at Communication (`SR-02`), ACL/ACP at Services (`SR-03`, `SR-05`), RBAC & Lynis hardening at Management (`SR-04`, `SR-08`), and 4-layer SIEM alerting at Application (`SR-10`; seven alert rules since 30 December 2026). |
| **8** | **Operational View Specification** | Host OS: Windows 11 (`192.168.56.1`, Mosquitto 2.1.2, `bridge.py`, `netbug` Control Panel); Guest OS: Ubuntu 24.04.5 VM (`192.168.56.10`, fixed `2048 MB RAM / 3 vCPU`, nginx, Mobius 3.0.1 `cd6aa2a`, MySQL 8, Docker monitoring stack). | Keep `ca.key` encrypted, only on the laptop in ACL-restricted `.local/pki/` (not offline: the laptop is also the gateway), private keys encrypted except `broker.key`; deploy only leaf certs/keys to VM `/etc/greenhouse/pki/` (keys `0600`); enforce SSH key-only + `fail2ban`; maintain a 1-page NIST SP 800-61 playbook & rehearsed CRL revocation (`SR-07`, `SR-08`, `SR-12`). |
| **9** | **Device & Component Integration** | Current verified integration uses `sensor01` (ESP32-S3, or the Python simulator with certificate `sensor01-sim`) and the simulator `sensor02b` over mTLS `:8883` → Windows `bridge.py` → Ubuntu nginx `:8443` → Mobius/MySQL; the Control Panel `ESP32` switch selects the board with DHT22 + DHT11 (`SR-13`), tested live on 30 December 2026. | Validate end-to-end security with automated positive/negative harnesses (`verify-mqtt.py` `9/9`, `verify-platform.py` `14/14`, `updater.py` `5/5`, `monitoring.test.cjs`, and live A1–A7 attacks + `sensor02` revocation drill) before signing off each layer. |
| **10** | **Application Development** | Full-page 3D Live view (World and Minimal) with Events panel, cards and Defense Checks (`src/control_panel/`, `netbug` dark UI on `:8788`) plus Grafana 11.4.0 security & telemetry dashboard (7 panels, `127.0.0.1:3000`) and Node-RED 5 alert flows (`127.0.0.1:1880`). | Bind all operator UIs to loopback (`127.0.0.1`) only; refuse panel requests with a foreign `Host` or `Origin` (`403`); disable Grafana anonymous access (`401`), enforce Grafana RBAC (`secadmin` Admin, `operator`/`auditor` Viewer `403` on edit), enforce SSH host-key verification in Control Panel probes, and keep all secrets out of public Git (`SR-04`, `SR-07`, `SR-10`). |

---

## 3. Initial STRIDE Risk Register (`G01`–`G14`)

*(Expanded with course MTSFB mappings, owners, target residuals, and 6 measured baseline-vs-current validations in [LAB6_THREAT_MODEL.md](LAB6_THREAT_MODEL.md).)*

`G15` to `G21` for the ESP32 path are in [LAB6_THREAT_MODEL.md](LAB6_THREAT_MODEL.md). Values and owners agreed by the team, 30 December 2026 (recorded by Abdul Guddus Tariq, Context & Risk Lead).

| ID | Category / Element | Threat | L × I | Implemented Treatment & Verification |
| --- | --- | --- | --- | --- |
| G01 | Spoofing / device | Attacker impersonates a sensor | 4 × 4 | Unique mTLS identity & per-device ACL; reject unknown/revoked certs (`verify-mqtt.py` `9/9`). Laptop keys encrypted, except `broker.key`. |
| G02 | Spoofing / platform | Client claims another originator | 4 × 4 | Bind client-cert CN to `X-M2M-Origin` at nginx `:8443`; spoof rejected `403` (`verify-platform.py`). |
| G03 | Tampering / telemetry | Network client modifies readings | 4 × 4 | mTLS `:8883`/`:8443` & `src/bridge.py` schema/range validation (`test_bridge.py` + live E2E). |
| G04 | Tampering / firmware | Malicious firmware or rollback changes readings | 3 × 5 | ECDSA SHA-256 signed updates & persistent version counter (`src/updater.py` `5/5 PASS`). |
| G05 | Repudiation / account | Operator denies an administrative change | 3 × 3 | Named accounts (`secadmin`/`operator`/`auditor`) & timestamped audit logs (`auth.log`, InfluxDB). `admin_command` events and a hash-chained log archive on the laptop. |
| G06 | Repudiation / platform | ACP change cannot be attributed | 3 × 4 | Structured `/var/log/nginx/onem2m.json` + Mobius ACP subscription alerting (`acp-changed` `0.243 s`). |
| G07 | Information disclosure / MQTT | Local observer reads telemetry or credentials | 4 × 3 | MQTT mTLS `:8883` & plaintext `:1883` closed (`verify-mqtt.json`). |
| G08 | Information disclosure / database | Unauthorized user reads logs or backups | 3 × 4 | Loopback MySQL `127.0.0.1:3306`, `0640` secrets, internal Docker InfluxDB, RBAC log restrictions. Backups encrypted (AES-256-GCM), private key only on the laptop. |
| G09 | Denial of service / broker | Flooding prevents new readings | 4 × 4 | Host-only firewalling, `fail2ban`, and Welford `rate-anomaly` detection (`58.001 s` in A3). Connection, rate and memory limits in Mosquitto, bridge, nginx and containers. |
| G10 | Denial of service / VM | Disk exhaustion stops ingestion | 3 × 4 | Verified 30-day (`720h0m0s`) InfluxDB retention, 30-day Mobius `et`, and backup pruning (`backup.sh`, daily). `disk-full` alert from 80 %. |
| G11 | Elevation of privilege / bridge | Compromised bridge alters platform administration | 3 × 5 | Least-privilege `Cbridge` identity & scoped `/telemetry-acp` (delete denied `403/4103`). |
| G12 | Elevation of privilege / dashboard | Viewer changes protected resources | 3 × 4 | Separate roles & default deny: `Cdashboard` create denied `403/4103`; Grafana `operator` edit `403`. |
| G13 | Tampering / physical sensor | Sensor is disconnected or manipulated | 3 × 4 | Supervised bench; planned enclosure. DHT22 + DHT11 disagreement rule deployed, tested live with crafted readings (`SR-13`). The hardware now runs. Reviewed by the risk owner on 30 December 2026 with the ESP32 running, values unchanged (recorded by Abdul Guddus Tariq, Context & Risk Lead). |
| G14 | Information disclosure / device | Physical access exposes private key | 3 × 5 | Restrict physical access, keep `ca.key` encrypted and only on the laptop, and rehearse layered CRL revocation (`6.35 s`); residual extraction risk documented. The ESP32 key is made on the board; flash encryption is off. |

**Attack Tree (`G01` — Produce a false trusted reading):** (1) steal a valid sensor private key and publish under its identity, (2) install tampered or rolled-back firmware/config, (3) intercept/modify a reading in transit, or (4) physically manipulate a sensor. CRL revocation (`SR-12`), signed updates (`SR-09`), mTLS (`SR-02`), and dual-sensor disagreement (`SR-13`) address distinct branches; no single control alone guarantees reading integrity.

---

## 4. Evidence & Lab Progression

1. **Lab 1:** Isolated insecure baseline (`1883` → `7579`) and baseline attacks documented in [LAB1_BASELINE.md](LAB1_BASELINE.md) & `.local/evidence/lab1-baseline/`.
2. **Lab 2:** Context classification, harmonized `A1–A12` assets, Table 14 controls `1–29`, and formal `SHALL` RTM (`SR-01`–`SR-13`) in [LAB2_RTM.md](LAB2_RTM.md) & [PROPOSAL_SMART_GREENHOUSE.md](PROPOSAL_SMART_GREENHOUSE.md).
3. **Lab 3:** EC P-256 PKI, Mosquitto mTLS `:8883` + ACL + CRL (`verify-mqtt.py` `9/9`), PSK `:8884` comparison, and `updater.py` (`5/5`) in `.local/evidence/lab3-broker/`.
4. **Lab 4:** Pre/post VM `nmap` & Lynis (`59 → 63`), SSH key-only, `fail2ban`, UFW segmentation, and named RBAC in `.local/evidence/lab4-pre-hardening/` & `lab4-post-hardening/`.
5. **Lab 5 & 5A:** nginx `:8443` mTLS CN-to-origin binding, explicit Mobius ACPs (`verify-platform.py` `14/14`, `.local/evidence/lab5-config-2026-12-30/`), structured `onem2m.json`, and secure E2E telemetry in `.local/evidence/lab5-platform/`.
6. **Lab 6:** DFD, 21 rated STRIDE risks (`G01`–`G21`), `G01` attack tree, and 6 measured baseline-vs-current comparisons in [LAB6_THREAT_MODEL.md](LAB6_THREAT_MODEL.md).
7. **Lab 7:** 4-layer security monitoring, 4 alert rules all firing `< 60 s` in Wave 3 (`A5` `0.243 s`, `A2` `0.552 s`, `A6` `< 1 s`, `A4` `2.035 s` + `4103` `0.999 s`, `A3` Welford `58.001 s` `n=11`), 10 high-res screenshots, and layered `sensor02` → `sensor02b` revocation/recovery (`6.35 s` broker + nginx CRL + Mobius) in [LAB7_ANSWERS.md](LAB7_ANSWERS.md), [INCIDENT_PLAYBOOK.md](INCIDENT_PLAYBOOK.md), & `.local/evidence/lab7-monitoring/`.

<!-- live-checkpoint -->
Checked against the running system on 25 December 2026, ESP32 path on 30 December 2026. Current state and start-up steps: `STATE.md` and `RESUME.md`.
<!-- /live-checkpoint -->
