# Project Proposal — Secure Smart Greenhouse Temperature & Humidity Monitoring System

> **Submission-ready Milestone 1 proposal** reflecting the approved pivot from the historical Smart Classroom prototype to the **Smart Greenhouse Temperature & Humidity Monitoring System** (advisory monitoring only; no actuators) and aligned with verified Labs 1–7 testbed milestones (Wave 3, 18 December 2026).

---

## 1. Course Metadata, Group Members & Roles

| Field | Details |
| --- | --- |
| **Institution** | Universiti Kuala Lumpur — Malaysian Institute of Information Technology (UniKL MIIT) |
| **Course** | IIB20804 — IoT Application Security |
| **Semester** | October 2026 |
| **Lecturers** | Prof. Dr. Shahrulniza Musa; Ts. Noor Hazlina Abdul Mutalib |
| **Project Title** | Secure Smart Greenhouse Temperature & Humidity Monitoring System |
| **Updated Date** | 30 December 2026 |

| Member | Student ID | Role & Responsibility |
| --- | --- | --- |
| **Abdul Guddus Tariq** | 52215124580 | Group leader; context classification, asset inventory, threat modelling, risk analysis, and governance |
| **Ahmad Amjad Hakim Bin Roslan** | 52215124042 | Testbed and integration; sensor nodes, MQTT broker, Python bridge, Mobius IN-CSE, and system architecture |
| **Fadhil 'Imran bin Abd. Ghani** | 52215124896 | Security testing and evidence; baseline findings, negative/attack tests (A1–A7), verification plan, and report assembly |
| **Dasuki Bin Luqman** | 52215124503 | Security controls and traceability; PKI/CRL, ACLs/ACPs, security requirements (`SR-01`–`SR-13`), and RTM verification |

---

## 2. System Description & IoT Design Methodology Steps 1–2

### 2.1 IoT Design Methodology Step 1 — Purpose & Requirements Specification
Greenhouse growers and agricultural technicians rely on accurate, timely temperature (`°C`) and relative humidity (`% RH`) readings to prevent heat stress, condensation, and fungal disease. Typical low-cost IoT deployments use plaintext MQTT, shared credentials, open HTTP APIs, and unmonitored gateways—leaving telemetry exposed to eavesdropping, spoofing, unauthorized injection, and silent tampering.

- **Purpose:** Continuously collect, validate, store, and display advisory greenhouse temperature and humidity telemetry while enforcing end-to-end authentication, encryption, least-privilege authorization, and `<60 s` security attack detection.
- **Pivot Rationale (Smart Classroom → Smart Greenhouse):** Preserves the full oneM2M/Mosquitto/monitoring architecture while adopting a focused environmental microclimate use case without occupancy/PIR/camera privacy complexity or automated actuation safety hazards.
- **Core Functional & Security Requirements:** Two sensor nodes publishing every 5 s (`greenhouse/<device>/telemetry`), mTLS `:8883` + per-device ACLs + CRL, schema-validating bridge, nginx HTTPS mTLS `:8443` with CN-to-`X-M2M-Origin` binding, Mobius 3.0.1 default-deny ACPs (`4103`), 30-day retention, and multi-layer monitoring (`SR-01`–`SR-13`).

### 2.2 IoT Design Methodology Step 2 — Process Specification
Each sensing cycle executes a deterministic, authenticated pipeline (no actuator feedback loop):
1. **Sense & Publish (5 s interval):** `sensor01` and `sensor02b` generate/read `{device, temperature, hum, unit, ts}` and publish over MQTT mTLS `:8883` to their own ACL-restricted topic `greenhouse/<device>/telemetry`.
2. **Validate & Forward:** `src/bridge.py` (`Cbridge`) receives telemetry over mTLS `:8883`, verifies JSON schema, topic-to-`device` equality, finite numeric types, and humidity `0–100%`, strips unexpected fields, limits each device to 1 message per second (burst 10), attaches a 30-day `et`, and POSTs an oneM2M `contentInstance` (`ty=4`) over HTTPS mTLS `:8443`.
3. **Authorize & Persist:** nginx verifies the client cert against `ca.crt` and `revoked.crl` and enforces `CN == X-M2M-Origin` and rate limits (10 requests per second, burst 40, and 10 connections per certificate, `429`) before proxying locally to Mobius `127.0.0.1:7579`; Mobius enforces `/telemetry-acp` and persists to MySQL `127.0.0.1:3306`.
4. **Monitor & Alert:** Windows `logshipper.py`, Ubuntu `greenhouse-logshipper.service`, nginx `onem2m.json`, and Mobius ACP subscriptions stream events to Node-RED 5 → InfluxDB 2.7 (30d) → Grafana 11.4.0, evaluating 7 alert rules (`brute-force`, Welford `rate-anomaly`, `acp-changed`, `implausible-value`, `disk-full`, `sensor-mismatch`, `sensor-stale`).

*(Complete IoT Design Methodology Steps 1–10 with explicit design and security decisions at every step are documented in [GREENHOUSE_DESIGN.md](GREENHOUSE_DESIGN.md).)*

---

## 3. System Architecture

The system spans four MTSFB TC GXXX:2026 reference layers across a **Windows 11 Host (`192.168.56.1`)** and an **Ubuntu 24.04.5 Server VM (`192.168.56.10`, fixed 2,048 MB RAM / 3 vCPUs since 24 December 2026 (3,072 MB / 4 vCPUs before), VirtualBox Host-Only + NAT)**.

```mermaid
flowchart LR
  subgraph SENSORS["Device Layer (Sensors)"]
    S1["sensor01<br/>(Python simulator, or ESP32 + DHT22 + DHT11 via hotspot and relay)"]
    S2["sensor02b<br/>(Python Simulator; replaces revoked sensor02)"]
  end

  subgraph HOST["Gateway Zone — Windows Host (192.168.56.1)"]
    MQ["Mosquitto 2.1.2<br/>mTLS 8883 + Per-Device ACL + CRL<br/>(Plaintext 1883 CLOSED)"]
    BR["Python Bridge (src/bridge.py)<br/>Payload Validation + Cert Identity"]
    LSW["Windows Logshipper<br/>secmon/windows/events"]
    CP["netbug Dark UI + Three.js 3D Greenhouse<br/>:8788"]
  end

  subgraph VM["Platform & Monitoring Zone — Ubuntu 24.04.5 VM (192.168.56.10)"]
    NG["nginx Reverse Proxy<br/>HTTPS mTLS 8443 + CN->Origin Binding + CRL<br/>JSON Log: /var/log/nginx/onem2m.json"]
    MB["Mobius 3.0.1 oneM2M IN-CSE<br/>:7579 (UFW-blocked ext) + Explicit ACPs"]
    DB["MySQL 8<br/>127.0.0.1:3306 (Local Only)"]
    LSU["Ubuntu Logshipper (systemd)<br/>sshd/fail2ban -> secmon/greenhouse/events"]
    NR["Node-RED 5 (127.0.0.1:1880)<br/>Detection Flows + adminAuth"]
    IX["InfluxDB 2.7 (Internal Only)<br/>Bucket: security (30d Retention)"]
    GR["Grafana 11.4.0 (127.0.0.1:3000)<br/>RBAC: secadmin / operator / auditor"]
  end

  S1 -->|"MQTT mTLS 8883"| MQ
  S2 -->|"MQTT mTLS 8883"| MQ
  MQ -->|"greenhouse/+/telemetry"| BR
  MQ -->|"mosquitto.log"| LSW
  LSW -->|"MQTT mTLS 8883"| MQ
  BR -->|"HTTPS mTLS 8443 (Cbridge)"| NG
  NG -->|"HTTP 7579 (Loopback)"| MB
  MB --> DB
  NG -->|"onem2m.json"| NR
  MB -->|"ACP Notify /onem2m/notify"| NR
  LSU -->|"MQTT mTLS 8883"| MQ
  MQ -->|"secmon/+/events & telemetry"| NR
  NR --> IX
  IX --> GR
  CP -.->|"Controls & Probes"| HOST
```

### 3.1 Telemetry Schema & Topics
- **MQTT Telemetry Topic:** `greenhouse/<device>/telemetry` (QoS 1, every 5 seconds; bridge subscribes to `greenhouse/+/telemetry`).
- **MQTT Security Event Topic:** `secmon/<host>/events` (`secmon/windows/events`, `secmon/greenhouse/events`).
- **Payload Schema:** `{"device": "sensor01", "temperature": 27.4, "hum": 68.2, "unit": "C", "ts": 1765821000}` (validated by `src/bridge.py` for JSON structure, identity match, finite numeric types, and humidity `0–100%`).
- **oneM2M Resource Hierarchy:** Per-device AEs and containers (`/Mobius/sensor01/telemetry`, `/Mobius/sensor02b/telemetry`), service AEs (`/Mobius/bridge`, `/Mobius/dashboard`), and explicit Access Control Policies (`/Mobius/admin-acp`, `/Mobius/telemetry-acp`).

### 3.2 Sensor Deployment Strategy (Simulators and the ESP32 Node)
- **Current Verified Setup:** Two sensor nodes publishing over MQTT mTLS 8883 with unique EC P-256 X.509 certificates: `sensor01` (the ESP32-S3 board, or a Python simulator with certificate `sensor01-sim`) and the simulator `sensor02b` (replacing revoked `sensor02`).
- **Physical Hardware Integration (`SR-13`, partly verified; the text below is the plan as proposed):** Replace virtual `sensor01` with a physical **ESP32-S3** equipped with **a DHT22 and a DHT11 sensor** (implementing dual-sensor disagreement checks for hardware fault/tamper detection) while retaining virtual `sensor02b` as the second node. The Control Panel includes an `ESP32` switch that stops virtual `sensor01` cleanly to prevent identity collision when hardware connects. **Update 30 December 2026:** the board is integrated as `sensor01` and was tested live; current state in `STATE.md`.

---

## 4. Context Classification & Privacy / Retention (Lab 2 Part B)

| Context Question (MTSFB TC GXXX:2026 Clause 6.2) | Yes / No | Justification & Statutory / Control Consequence |
| --- | --- | --- |
| **Personal Data:** Does the system process personal data (directly or by inference)? | **Yes (admin/audit logs)** / **No (telemetry)** | Telemetry carries zero PII (temperature/humidity only). Named accounts (`secadmin`, `operator`, `auditor`) and SSH/security logs identify staff → Malaysia **PDPA 2010** applies → **Control 7 selected** (minimise identifiers, restrict logs to `secadmin`/`auditor`, enforce **30-day `720h0m0s`** retention, provide admin contact for access/correction; LINDDUN privacy lens considered in Lab 6). |
| **Physical Harm:** Can a failure or attack cause physical harm to people, environment or assets? | **No (safety-critical)** | Advisory monitoring only — no actuators or safety-critical control loops. Functional safety threats (`T-Saf-*`), Table 14 **Controls 22–29**, and a SIL study are not required; reassess before any future actuation. |
| **Critical Infrastructure:** Could the system be part of NCII (energy, water, health, transport)? | **No** | Isolated academic prototype; Malaysia **Cyber Security Act 2024** NCII duties do not apply. |
| **Overseas Sale:** Will the product be sold outside Malaysia? | **No** | Non-commercial educational project; **EU Cyber Resilience Act (CRA)** and **UK PSTI** do not legally apply; **ETSI EN 303 645** referenced voluntarily. |
| **Physical Exposure:** Are devices physically accessible to the public? | **No (current lab testbed)** | Current software rebuild runs two simulators on a supervised group laptop/VM; the physical ESP32 (`SR-13`, since 30 December 2026) runs on a supervised bench over the laptop hotspot. **Controls 10 & 11** (`R-Sec-10`) are deferred for the simulated build and must be applied/reassessed before unattended greenhouse deployment. |

---

## 5. Assets, Trust Boundaries & Applicable Threats (Lab 2 Parts C & D)

### 5.1 Harmonized Asset Inventory (`A1–A12`)
| ID | Asset | Type | Location | C | I | A | Why it matters |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **A1** | CA & leaf X.509 certificates and private keys | Credential | Host `.local/pki/` (CA key encrypted, on the laptop only); VM `/etc/greenhouse/pki/` (leaf keys) | H | H | M | Prevent impersonation across MQTT `:8883` and HTTPS `:8443` |
| **A2** | Greenhouse temperature & humidity telemetry | Data | MQTT `greenhouse/+/telemetry`, Mobius, MySQL, InfluxDB | L | H | M | Prevent spoofing, tampering, and silent data loss |
| **A3** | Windows host, Ubuntu VM, and firewall rules | Device / Infra | Windows Host `192.168.56.1` & Ubuntu VM `192.168.56.10` (`2048 MB / 3 vCPU`) | M | H | H | Maintain zone isolation and service availability |
| **A4** | Sensor simulator/firmware & update signing keys | Software / Firmware | Host `src/simulator.py`, `src/updater.py`, signing key in `.local/` | M | H | M | Prevent malicious code execution and version rollback |
| **A5** | Mobius 3.0.1 AEs, containers, and ACPs | Platform Policy / Data | Ubuntu VM `:7579`, UFW-blocked externally (`/Mobius/*`, `/admin-acp`, `/telemetry-acp`) | H | H | H | Enforce default-deny (`4103`) and least-privilege oneM2M access |
| **A6** | Mosquitto 2.1.2 configuration, ACLs, and CRL | Software / Config | Windows Host `C:\Program Files\mosquitto\`, `C:\ProgramData\greenhouse-lab\` | M | H | H | Enforce mTLS, topic isolation, and immediate revocation |
| **A7** | Python bridge (`src/bridge.py`) and `Cbridge` identity | Software / Credential | Windows Host `192.168.56.1` (Control Panel managed; optional VM unit) | M | H | H | Validate payloads and restrict platform write scope |
| **A8** | MySQL 8 database, credentials & backups | Data / Credential | Ubuntu VM `127.0.0.1:3306`; `/etc/greenhouse/mobius-secret.json` (`0640`) | H | H | H | Bind loopback-only and protect persistent oneM2M storage |
| **A9** | Named human accounts, Grafana RBAC & API tokens | Platform Account | Ubuntu VM OS (`secadmin`, `operator`, `auditor`), Grafana `:3000`, Node-RED `:1880` | H | H | M | Prevent unauthorized dashboard/config changes and enforce accountability |
| **A10** | Security logs, InfluxDB `security` bucket & alerts | Data / Monitoring | Host `mosquitto.log`, VM `onem2m.json`, `auth.log`, InfluxDB (30d) | H | H | H | Preserve forensic integrity, `<60 s` alerting, and 30-day retention |
| **A11** | Greenhouse operators, auditors, and admins | People | UniKL MIIT lab team (`secadmin`, `operator`, `auditor`) | M | H | M | Protect staff account privacy and advisory decision quality |
| **A12** | Physical ESP32-S3 + DHT22 + DHT11 node | Device | Supervised lab bench (replaces `sensor01` in `ESP32` mode, `SR-13`) | M | H | M | Detect physical tampering and dual-sensor disagreement (`SR-13`) |

### 5.2 Applicable Threats (MTSFB Clause 5 — Lab 2 Part D) & Trust Boundaries
Four trust boundaries separate: (1) **Sensors ↔ Mosquitto Broker** (mTLS `:8883` + ACL + CRL), (2) **Bridge ↔ Platform nginx** (HTTPS mTLS `:8443` + CN-to-`X-M2M-Origin` binding), (3) **nginx ↔ Internal Mobius/MySQL** (loopback `:7579`/`:3306`, UFW-blocked externally), and (4) **Monitoring Stack** (internal Docker `private` network for InfluxDB; authenticated loopback UIs for Node-RED and Grafana).

| Threat ID | MTSFB Threat Category (Clause 5) | Affected Assets | Realistic Greenhouse Scenario | Lab 1 Evidence |
| --- | --- | --- | --- | --- |
| **T-Sec-1** | Large-scale botnets & mass exploitation (DoS) | A2, A3, A6, A8, A10 | Rogue local client floods Mosquitto with high-rate messages or brute-forces SSH `:22`. | F5 (`nmap-pre.txt`), verified in Lab 7 A3/A7 |
| **T-Sec-2** | High-severity vulnerabilities & firmware exposure | A1, A3, A4, A12 | Unpatched VM packages or tampered/rolled-back device software compromises readings. | F5 (`lynis-pre.txt` 59), F6 |
| **T-Sec-3** | Weak defaults, misconfigurations & open services | A1, A2, A3, A5, A6, A7, A9 | Anonymous broker `#` sub, anonymous injection, cross-topic spoofing, and unauthenticated `X-M2M-Origin: Cattacker`. | F1, F3, F4, F5, F7 |
| **T-Sec-4** | Adversary-in-the-middle & wireless insecurity | A1, A2, A6, A7 | Local observer sniffs plaintext MQTT `:1883` / HTTP `:7579` or injects forged readings in transit. | F2, F3 |
| **T-Sec-6** | Ransomware & extortion via IoT initial access | A3, A5, A8, A9, A10 | Compromised SSH/platform account deletes or corrupts Mobius MySQL storage and logs. | F5 |
| **T-P-2** | Unauthorised data sharing & disclosure | A9, A10, A11 | Unauthorized access to logs/dashboards exposes staff account identities and shift schedules. | F1, F4, F5 |
| **T-P-7** | Data retention beyond purpose | A2, A8, A10, A11 | Default `20991231` expiry retains telemetry and user audit trails indefinitely. | `baseline-resources.json` |

*(Expanded into 14 STRIDE-rated threats `G01`–`G14` and a `G01` spoofing attack tree in [LAB6_THREAT_MODEL.md](LAB6_THREAT_MODEL.md), with `G15`–`G21` for the ESP32 path.)*

---

## 6. Complete MTSFB TC GXXX:2026 Table 14 Control Selection (Lab 2 Part E)

| Control # | Category | Table 14 Control | Applies? (Y/N) | Greenhouse Implementation / Justification | Mapped SR |
| --- | --- | --- | --- | --- | --- |
| **1** | IAM | Mutual authentication & authorisation | **Yes** | EC P-256 mTLS on MQTT `:8883` & nginx `:8443` | SR-01, SR-02, SR-03, SR-05 |
| **2** | IAM | Device identity & unique identification | **Yes** | Unique SKI/AKI leaf certs, inventory, CRL revocation & `sensor02b` replacement | SR-01, SR-12 |
| **3** | IAM | IAAA | **Yes** | Named VM/Grafana RBAC (`secadmin`, `operator`, `auditor`), Node-RED `adminAuth`, topic ACLs, Mobius ACPs | SR-03, SR-04, SR-05 |
| **4** | Data | Communication security | **Yes** | TLS 1.2+/1.3 mTLS; plaintext `:1883` & external `:7579` closed | SR-02 |
| **5** | Data | Data management security | **Yes** | Bridge schema/range validation (`0–100%` RH), 30-day `et`/retention, backup plan | SR-03, SR-06, SR-12 |
| **6** | Data | Cryptographic data protection | **Yes** | Restricted key permissions (Windows ACLs / `0640`), laptop keys encrypted except `broker.key`, `ca.key` excluded from VM/containers | SR-02, SR-07 |
| **7** | Data | User data privacy & protection (PDPA 2010) | **Yes** | PII-free telemetry; named logs minimized, RBAC-restricted & expired after 30 days (`720h0m0s`) | SR-06 |
| **8** | Device | Secure configuration management | **Yes** | Anonymous MQTT disabled, SSH key-only, `fail2ban`, UFW allowlist, Lynis `59 → 63` | SR-01, SR-07, SR-08 |
| **9** | Device | Software & firmware update security | **Yes** | ECDSA SHA-256 signed updates with atomic monotonic anti-rollback (`src/updater.py`) | SR-09 |
| **10** | Device | Physical security | **Yes** *(partly met, reviewed 30 December 2026)* | The ESP32 runs on a supervised bench; closed enclosure before unattended deployment | SR-13 |
| **11** | Device | Hardware-based security (TPM, SE, PUF) | **No** | Simulators and the ESP32-S3 lack a discrete Secure Element, and flash encryption is off; residual risk (`G14`) mitigated via CRL revocation | — |
| **12** | Network | Service provision security | **No** | Self-hosted single-tenant academic testbed; no external multi-tenant provisioning provider | — |
| **13** | Network | Integration of security policies & techniques | **No** | Enterprise-wide multi-vendor orchestration out of prototype scope; covered via Controls 3, 8, 14, 17 | — |
| **14** | Network | Network security & isolation | **Yes** | Host-only segmentation, UFW `22`/`8443` only, UFW-blocked `7579`, loopback `3306`, Docker `private` network | SR-08 |
| **15** | Monitoring | Security audit | **Yes** | Structured JSON logs (`onem2m.json`, Mosquitto, `auth.log`), pre/post `nmap`/Lynis, `auditor` role | SR-08, SR-10 |
| **16** | Monitoring | Vulnerability & patch management | **Yes** | Ubuntu `dpkg --audit`/`apt` updates and pinned component versions | SR-08 |
| **17** | Monitoring | Security logging & monitoring | **Yes** | 4-layer ingestion + Node-RED 5 + InfluxDB 2.7 + Grafana 11.4.0 (`TTD < 60 s`) | SR-10 |
| **18** | Resilience | Supply chain security (SBOM) | **No** | Formal vendor SBOM governance out of educational prototype scope; versions/commits pinned | — |
| **19** | Resilience | Resilience & availability | **Yes** | Isolated services, daily encrypted backup (`backup.sh`), 10-minute recovery objective, uninterrupted `sensor01` | SR-12 |
| **20** | Resilience | Incident response & recovery | **Yes** | 1-page NIST SP 800-61 playbook + rehearsed layered `sensor02` → `sensor02b` revocation | SR-12 |
| **21** | Resilience | Pre-installation security assessment | **No** | Commercial certification out of scope; covered academically by Lab 1 baseline & Lab 6 threat model | — |
| **22–29** | Safety | Functional safety controls | **No** | Advisory monitoring only; zero actuators or safety-critical control loops | — |

---

## 7. Security Requirements Traceability Matrix (`SR-01`–`SR-13`, Lab 2 Part F)

| Req ID | Requirement (SHALL) | Source (SSP / ETSI) | Threat(s) | Layer | Verification Method | Lab | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **SR-01** (`M1`) | Every device and service SHALL authenticate with a unique CA-signed EC P-256 X.509 cert (SKI/AKI); anonymous, wrong-CA, and revoked certs SHALL be rejected. | SSP C1, C2, C8; ETSI 5.1-1 | T-Sec-3, G01 | Device / Gateway / Platform | `inventory.json` check + `verify-mqtt.py` negative mTLS tests | Lab 3 | **Verified** |
| **SR-02** (`M2, M8`) | Device-to-broker traffic SHALL use MQTT mTLS `:8883` and platform traffic SHALL use HTTPS mTLS `:8443`; plaintext `:1883` and external `:7579` SHALL be closed. | SSP C1, C4, C6; ETSI 5.5-1 | T-Sec-4, G03, G07 | Communication | `verify-mqtt.py` (`9/9`), PSK `:8884` closed, `verify-platform.py` `:7579` timeout | Lab 3, 5 | **Verified** |
| **SR-03** (`M3`) | Broker ACLs SHALL confine each sensor to `greenhouse/<cn>/telemetry`, and `src/bridge.py` SHALL validate JSON schema, identity match, numeric types, and humidity `0–100%`. | SSP C1, C3, C5 | T-Sec-3, T-Sec-4 | Gateway | `verify-mqtt.py` cross-topic deny + `test_bridge.py` + live E2E | Lab 3, 5 | **Verified** |
| **SR-04** (`M6`) | VM and Grafana access SHALL enforce named RBAC (`secadmin`, `operator`, `auditor`), and Node-RED SHALL enforce `adminAuth` (`401` unauthenticated). | SSP C3; ETSI 5.1-3 | T-Sec-3, T-Sec-6 | Gateway / Platform | VM `controls-post.txt`, Grafana `200`/`403` role checks, Node-RED `401` probe | Lab 4, 7 | **Verified** |
| **SR-05** (`M7, M8`) | Each Mobius AE/container SHALL link to an explicit ACP returning `403/4103` on unauthorized ops, and nginx `:8443` SHALL enforce `CN == X-M2M-Origin` (`403` mismatch, `400` no cert). | SSP C1, C3, C4 | T-Sec-3, G02, G11 | Platform | `provision_resources.py` + `verify-platform.py` (`14/14`) + `onem2m.json` | Lab 5 | **Verified** |
| **SR-06** (`M12`) | Telemetry SHALL contain zero PII, named logs SHALL be RBAC-restricted, and InfluxDB/Mobius SHALL enforce 30-day (`720h0m0s`) retention/expiry. | SSP C5, C7; PDPA 2010 | T-P-2, T-P-7 | Data / Platform | Schema audit, InfluxDB bucket retention (`720h0m0s`), `bridge.py` `et` check | Lab 2, 5, 7 | **Verified** |
| **SR-07** | Private keys, passwords, and tokens SHALL remain excluded from source/Git under restricted local storage (`.local/`, `/etc/greenhouse/` `0640`), with `ca.key` never copied to VM/containers. | SSP C6, C8; ETSI 5.4-1 | T-Sec-2, T-Sec-3 | All | Git scan, ACL/permission inspection, evidence zip secret scan (0 leaks) | Lab 1, 3, 4 | **Partly verified** (`docs/LAB2_RTM.md`) |
| **SR-08** (`M5`) | Ubuntu VM SHALL enforce SSH key-only login, active `fail2ban`, UFW `22`/`8443` host-only, loopback MySQL `:3306`, and measured pre/post Lynis & `nmap` hardening. | SSP C8, C14, C15, C16 | T-Sec-1, T-Sec-3, T-Sec-6 | Gateway / Network | Pre vs post `nmap`/`lynis` (`59 → 63`), `ufw`, live A7 `fail2ban` ban | Lab 4 | **Verified** |
| **SR-09** (`M4`) | `src/updater.py` SHALL verify ECDSA SHA-256 signatures and SHALL reject tampered, replayed, or lower-version updates across restarts. | SSP C9; ETSI 5.3-1 | T-Sec-2, G04 | Device | `test_updater.py` + live 5-step restart verification (`updater-live.json`) | Lab 3 | **Verified** |
| **SR-10** (`M10`) | Monitoring SHALL ingest ≥2 layers and fire ≥3 alert rules (incl. Welford statistical rule) within `60 s` (`TTD < 60 s`). | SSP C15, C17 | T-Sec-1, T-Sec-3 | Monitoring | `monitoring.test.cjs`, live A1–A7 TTDs (`attacks-a1-a7.json`), Grafana screenshots | Lab 7 | **Verified** |
| **SR-11** (`M9`) | Threat model SHALL document a DFD, ≥12 rated STRIDE threats, an attack tree, and ≥4 measured baseline-vs-current comparisons. | SSP Cl. 8.1–8.3 | All (`G01`–`G14`) | All | Audit `docs/LAB6_THREAT_MODEL.md` (`G01`–`G21`, `G01` tree, 6 comparisons) | Lab 6 | **Verified** |
| **SR-12** (`M11`) | A 1-page NIST SP 800-61 playbook SHALL guide layered `sensor02` revocation and `sensor02b` recovery within 10 min without interrupting `sensor01`. | SSP C2, C19, C20 | T-Sec-3, G01, G14 | All | `docs/INCIDENT_PLAYBOOK.md` + live CRL drill (`6.35 s` broker + nginx/Mobius) | Lab 7 | **Verified** |
| **SR-13** | Physical ESP32-S3 + DHT22 + DHT11 SHALL flag paired disagreement `> 2 °C` or `> 10 % RH` and stale readings. | SSP C5, C10 | G13 | Device | Bench test via the Control Panel `ESP32` switch | Post-Lab 7 | **Partly verified** (30 December 2026) |

*(Detailed evidence links for every row are maintained in [LAB2_RTM.md](LAB2_RTM.md).)*

---

## 8. Lab 1 Baseline Findings Table (`F1–F7`, Milestone 1 Section 7)

| # | Baseline Finding (Lab 1) | Evidence File (`.local/evidence/...`) | MTSFB Threat / Weakness | Fixed In |
| --- | --- | --- | --- | --- |
| **F1** | Broker accepts anonymous clients; anyone can subscribe to `#` and read all topics | `lab1-baseline/baseline-probe.json`, `attack-plaintext-capture.json` | `T-Sec-3` / `R-Sec-5` | Lab 3 |
| **F2** | Telemetry sent in plaintext on MQTT `:1883` & HTTP `:7579`; readable on wire | `lab1-baseline/attack-plaintext-capture.json`, `simulator-baseline.json` | `T-Sec-4` / `R-Sec-3` | Lab 3, Lab 5 |
| **F3** | Anyone can inject fake readings (`99.9 °C`) as `sensor01` into Mobius | `lab1-baseline/attack-anonymous-injection.json`, `bridge.log` | `T-Sec-3`, `T-Sec-4` / `R-Sec-5`, `R-Sec-7` | Lab 3, Lab 5 |
| **F4** | Mobius CSE trusts any `X-M2M-Origin` (`Cattacker` read `2000` & create `2001`) | `lab1-baseline/attack-spoofed-device.json`, `baseline-resources.json` | `T-Sec-3` / `R-Sec-7` | Lab 5 |
| **F5** | Open/unnecessary services pre-hardening (`22`, `80`, `1883`, `7579`; Lynis `59`) | `lab4-pre-hardening/nmap-pre.txt`, `lynis-pre.txt` | `T-Sec-3` / `R-Sec-6` | Lab 4 |
| **F6** | Credential handling / hardcoded-secret risk (reference ESP32 sketch vs env-var simulators) | `src/simulator.py`, `.gitignore` (0 secrets in Git) | `T-Sec-2`, `T-Sec-3` / `R-Sec-1` | Lab 3 |
| **F7** | Cross-device topic spoofing (`sensor01` → `sensor02`) & no payload range validation (`-40 °C`, `150% RH`) | `lab1-baseline/attack-spoofed-device.json`, `src/baseline_bridge.py` | `T-Sec-3`, `T-Sec-4` / `R-Sec-5`, `R-Sec-7` | Lab 3, Lab 5, Lab 7 |

*(Full Lab 1 baseline architecture, D.6 credential audit, and Section 10 Q1–Q4 reflections are in [LAB1_BASELINE.md](LAB1_BASELINE.md).)*

---

## 9. Week-by-Week Project Plan (Weeks 1–13, Milestone 1 Section 8)

| Week | Milestone / Lab Activity | Lead Owner(s) | Deliverable & Verification |
| --- | --- | --- | --- |
| **Week 1** | Group formation, use-case pivot approval, Lab 1 baseline testbed & attacks (`F1–F7`) | Amjad (testbed), Fadhil (attacks) | Working `1883 → 7579` baseline + `.local/evidence/lab1-baseline/` |
| **Week 2** | Lab 2 context classification, asset inventory, MTSFB controls, RTM v1 & **Milestone 1 Proposal** | Tariq (context/assets), Dasuki (controls/RTM) | `docs/PROPOSAL_SMART_GREENHOUSE.md`, `docs/LAB2_RTM.md` |
| **Week 3** | Lab 3 PKI (`generate_pki.py`), Mosquitto mTLS `:8883` + ACL + CRL, PSK `:8884` comparison, `updater.py` | Dasuki (PKI/ACL/updater), Fadhil (`verify-mqtt.py`) | `verify-mqtt.json` (`9/9 PASS`), `updater-live.json` (`5/5 PASS`) |
| **Week 4** | **Design Specification (IoT Steps 1–10)** & Lab 4 VM hardening (SSH, RBAC, UFW, `fail2ban`, Lynis) | Amjad (VM/design), Tariq (Steps 1–10), Fadhil (Lynis/nmap) | `docs/GREENHOUSE_DESIGN.md`, Lynis `59 → 63` |
| **Week 5** | Lab 5 & 5A nginx `:8443` mTLS CN-origin binding, Mobius ACPs (`/admin-acp`, `/telemetry-acp`), secure `bridge.py` | Dasuki (nginx/ACPs), Amjad (`bridge.py`), Fadhil (`verify-platform.py`) | `verify-platform.json` (`12/12 PASS`), `secure-e2e.json` |
| **Week 6** | Lab 6 **Milestone 2 Threat Model**: DFD, 14 STRIDE risks (`G01–G14`), `G01` attack tree, 6 before/after comparisons | Tariq (STRIDE/tree), Fadhil (comparisons) | `docs/LAB6_THREAT_MODEL.md` |
| **Week 7** | Lab 7 Monitoring stack (Node-RED 5, InfluxDB 2.7 `30d`, Grafana 11.4.0 RBAC, multi-layer logshippers) | Amjad (Docker/Node-RED), Dasuki (RBAC/logshipper) | `monitoring.test.cjs` PASS, live Grafana dashboards |
| **Week 8** | Lab 7 Attack validation (A1–A7 `TTD < 60 s`), NIST SP 800-61 playbook & `sensor02`→`sensor02b` revocation drill | Fadhil (A1–A7), Dasuki (CRL drill), Tariq (playbook) | Wave 3 `attacks-a1-a7.json`, `revocation-drill.json`, 10 screenshots |
| **Week 9** | Integration clinic 1: Control Panel (`netbug` UI + 3D twin), reproducible setup (`setup-all.ps1`), compliance audit | Amjad (UI/scripts), All (cross-check) | Clean public repo, `LAB_AUDIT_REPORT.md` |
| **Week 10** | **Progress Review** walkthrough, RTM refresh, physical ESP32-S3 + DHT22 + DHT11 bench integration (`SR-13`) | Amjad & Dasuki (ESP32), Tariq (RTM review) | Live walkthrough; close `SR-13` when hardware available |
| **Week 11** | Integration clinic 2: End-to-end stress test, backup/restore timing (10-min RTO), draft Mini Project Report | Fadhil (evidence/report), Tariq (governance/roadmap) | Complete draft report + Appendices A–E |
| **Week 12** | Full live demo dress rehearsal (15 min + Q&A) & backup demo video recording | All members | Verified rehearsal video + Week 13 slides |
| **Week 13** | **Week 13 Live Demo & Individual Q&A** (normal flow, ≥3 blocked, ≥2 detected `<60 s`, live revocation) | All members (individual Q&A) | Live demo delivery (prepares Week 14 Final Report & Individual Assessment) |

---

## 10. Updated Verified Labs 1–7 Milestones (Wave 3)

| Milestone | Scope | Verified Live Outcome (Wave 3, 18 December 2026) |
| --- | --- | --- |
| **Lab 1** | Insecure Baseline | End-to-end plaintext `1883 → 7579` flow and baseline attacks (sniffing, anonymous injection, cross-topic & `Cattacker` origin spoofing) captured; `F1–F7` & Q1–Q4 documented in [LAB1_BASELINE.md](LAB1_BASELINE.md). |
| **Lab 2** | Context & RTM | Greenhouse Parts A–F, harmonized `A1–A12`, complete Table 14 Controls `1–29`, formal `SHALL` RTM (`SR-01`–`SR-13`), and Q1–Q3 reflections in [LAB2_RTM.md](LAB2_RTM.md). |
| **Lab 3** | Device & Broker Security | Mosquitto mTLS `:8883` + ACL + CRL (`verify-mqtt.py` **9/9 PASS**, `:1883` closed); TLS-PSK `:8884` compared & closed; signed updater **5/5 PASS**. |
| **Lab 4** | Gateway Hardening & RBAC | VM RBAC (`secadmin`, `operator`, `auditor`), SSH key-only, `fail2ban` active, UFW `22`/`8443` host-only, Lynis **59 → 63**. |
| **Lab 5 & 5A** | oneM2M Platform Security | nginx `:8443` mTLS + CN-to-origin binding + structured `onem2m.json`; Mobius ACPs (`verify-platform.py` **12/12 PASS**); secure E2E verified. |
| **Lab 6** | Threat Modelling | Greenhouse DFD, 14 rated STRIDE threats (`G01`–`G14`), `G01` attack tree, and 6 measured before/after comparisons in [LAB6_THREAT_MODEL.md](LAB6_THREAT_MODEL.md). |
| **Lab 7** | Monitoring & Incident Response | Node-RED 5 / InfluxDB 2.7 (`30d`) / Grafana 11.4.0 (RBAC verified); Wave 3 all 4 alert rules fired `< 60 s`: **A5 `acp-changed` `0.243 s`**, **A2 `brute-force` `0.552 s`**, **A6 `implausible-value` `< 1 s`**, **A4 `brute-force` `2.035 s`** (`+ cse_denied 4103` `0.999 s`), **A3 Welford `rate-anomaly` `58.001 s`** (`n=11`), plus **A1 `tls_failure` `0.383 s`** & **A7 `fail2ban_ban` `0.277 s`**; 10 high-res screenshots captured; layered `sensor02` → `sensor02b` revocation & recovery verified across broker (`6.35 s`, `sensor01` uninterrupted) and platform (nginx CRL `HTTP 400`, Mobius `201/2001`). |
| **Hardware** | Physical Node Integration | Physical ESP32-S3 + DHT22 + DHT11 integrated as `sensor01` and tested live with the Control Panel `ESP32` switch on 30 December 2026 (`SR-13`; current state in `STATE.md`). |
