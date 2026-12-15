# Project Proposal — Secure Smart Greenhouse Temperature & Humidity Monitoring System

> **Submission-ready updated proposal** reflecting the approved pivot from the historical Smart Classroom prototype to the **Smart Greenhouse Temperature & Humidity Monitoring System** (advisory monitoring only; no actuators) and incorporating verified Labs 1–7 testbed milestones.

---

## 1. Course Metadata, Group Members & Roles

| Field | Details |
| --- | --- |
| **Institution** | Universiti Kuala Lumpur — Malaysian Institute of Information Technology (UniKL MIIT) |
| **Course** | IIB20804 — IoT Application Security |
| **Semester** | October 2026 |
| **Lecturers** | Prof. Dr. Shahrulniza Musa; Ts. Noor Hazlina Abdul Mutalib |
| **Project Title** | Secure Smart Greenhouse Temperature & Humidity Monitoring System |
| **Updated Date** | 16 December 2026 |

| Member | Student ID | Role & Responsibility |
| --- | --- | --- |
| **Abdul Guddus Tariq** | 52215124580 | Group leader; context classification, asset inventory, threat modelling, risk analysis, and governance |
| **Ahmad Amjad Hakim Bin Roslan** | 52215124042 | Testbed and integration; sensor nodes, MQTT broker, Python bridge, Mobius IN-CSE, and system architecture |
| **Fadhil 'Imran bin Abd. Ghani** | 52215124896 | Security testing and evidence; baseline findings, negative/attack tests (A1–A7), verification plan, and report assembly |
| **Dasuki Bin Luqman** | 52215124503 | Security controls and traceability; PKI/CRL, ACLs/ACPs, security requirements (`SR-01`–`SR-13`), and RTM verification |

---

## 2. Problem Statement & Scope Pivot Rationale

### 2.1 Problem Statement
Greenhouse growers and agricultural technicians rely on accurate, timely temperature and relative humidity readings to prevent heat stress, condensation, and fungal disease. Typical low-cost IoT monitoring deployments use plaintext MQTT, shared credentials, open HTTP APIs, and unmonitored gateways—leaving environmental telemetry exposed to eavesdropping, spoofing, unauthorized injection, and silent tampering.

### 2.2 Pivot Rationale (Smart Classroom → Smart Greenhouse)
The group pivoted the use case from a Smart Classroom monitor to a **Smart Greenhouse Temperature & Humidity Monitoring System** while preserving the exact core security architecture, oneM2M platform stack, and course requirements:
- **Clearer advisory environmental use case**: Greenhouse microclimate monitoring naturally requires continuous temperature (`°C`) and relative humidity (`% RH`) telemetry with strict integrity and availability, without needing occupancy/PIR sensing, cameras, or CO2 sensors.
- **Advisory-only safety boundary**: No irrigation, ventilation, or heating actuators are controlled by the system; readings are advisory only, keeping functional safety controls (MTSFB Table 14 Controls 22–29) out of scope unless actuation is added in future work.
- **Consistent domain naming**: Topics (`greenhouse/<device>/telemetry`), Mobius resources (`/Mobius/sensor01/telemetry`, `/Mobius/sensor02b/telemetry`), PKI identities, and dashboards are standardized to the greenhouse domain.

---

## 3. System Architecture

The system spans four MTSFB TC GXXX:2026 reference layers across a **Windows 11 Host (`192.168.56.1`)** and an **Ubuntu 24.04.5 Server VM (`192.168.56.10`, fixed 3,072 MB RAM / 4 vCPUs, VirtualBox Host-Only + NAT)**.

```mermaid
flowchart LR
  subgraph SENSORS["Device Layer (Sensors)"]
    S1["sensor01<br/>(Python Simulator -> Planned ESP32 + Dual DHT22)"]
    S2["sensor02b<br/>(Python Simulator; replaces revoked sensor02)"]
  end

  subgraph HOST["Gateway Zone — Windows Host (192.168.56.1)"]
    MQ["Mosquitto 2.1.4<br/>mTLS 8883 + Per-Device ACL + CRL<br/>(Plaintext 1883 CLOSED)"]
    BR["Python Bridge (src/bridge.py)<br/>Payload Validation + Cert Identity"]
    LSW["Windows Logshipper<br/>secmon/windows/events"]
    CP["Material Design 3 Control Panel<br/>127.0.0.1:8788"]
  end

  subgraph VM["Platform & Monitoring Zone — Ubuntu 24.04.5 VM (192.168.56.10)"]
    NG["nginx Reverse Proxy<br/>HTTPS mTLS 8443 + CN->Origin Binding + CRL<br/>JSON Log: /var/log/nginx/onem2m.json"]
    MB["Mobius 3.0.1 oneM2M IN-CSE<br/>127.0.0.1:7579 + Explicit ACPs"]
    DB["MySQL 8<br/>127.0.0.1:3306 (Local Only)"]
    LSU["Ubuntu Logshipper (systemd)<br/>sshd/fail2ban -> secmon/greenhouse/events"]
    NR["Node-RED 4 (127.0.0.1:1880)<br/>4 Detection Flows + adminAuth"]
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
- **MQTT Telemetry Topic**: `greenhouse/<device>/telemetry` (QoS 1, every 5 seconds; bridge subscribes to `greenhouse/+/telemetry`).
- **MQTT Security Event Topic**: `secmon/<host>/events` (`secmon/windows/events`, `secmon/greenhouse/events`).
- **Payload Schema**: `{"device": "sensor01", "temperature": 27.4, "hum": 68.2, "unit": "C", "ts": 1765821000}` (validated by `src/bridge.py` for JSON structure, identity match, numeric types, and humidity `0–100%`).
- **oneM2M Resource Hierarchy**: Per-device AEs and containers (`/Mobius/sensor01/telemetry`, `/Mobius/sensor02b/telemetry`), service AEs (`/Mobius/bridge`, `/Mobius/dashboard`), and explicit Access Control Policies (`/Mobius/admin-acp`, `/Mobius/telemetry-acp`).

### 3.2 Sensor Deployment Strategy (Simulators Now → Physical Hardware Next)
- **Current Verified Setup**: Two Python random-data sensor simulators (`sensor01` and `sensor02b`, replacing revoked `sensor02`) publishing over MQTT mTLS 8883 with unique EC P-256 X.509 certificates.
- **Planned Physical Hardware Integration (`SR-13`)**: Replace virtual `sensor01` with a physical **ESP32-2432S028R** equipped with **two DHT22 sensors** (implementing dual-sensor disagreement checks for hardware fault/tamper detection) while retaining virtual `sensor02b` as the second node. The Control Panel includes a dedicated `ESP32 Hardware` mode that stops virtual `sensor01` cleanly to prevent identity collision when the physical node is connected.

---

## 4. Context Classification & Privacy / Retention

| Context Dimension | Classification & Security Impact (MTSFB TC GXXX:2026 Clause 6.2) |
| --- | --- |
| **Personal Data** | **Telemetry**: No personal identifiers (temperature/humidity only). **Administrative Data**: Named accounts (`secadmin`, `operator`, `auditor`) and security/SSH logs identify users → **Control 7 selected**: minimize identifiers, restrict log access (`secadmin`/`auditor`), enforce **30-day retention** (`InfluxDB 720h0m0s`), and provide administrator contact for access/correction requests. |
| **Physical Harm** | **Advisory only** — no actuators or safety-critical control loops. Functional safety controls (Table 14 Controls 22–29) are not selected; reassess before any future actuation integration. |
| **Critical Infrastructure** | Educational prototype; no NCII deployment. |
| **Overseas Sale** | No commercial distribution; ETSI EN 303 645 used as a supplementary reference. |
| **Physical Exposure** | Host and VM are under group control. Planned physical ESP32 will operate on a supervised bench; apply Control 10 (physical protection) and reassess Control 11 (hardware security) prior to unattended greenhouse deployment. |

---

## 5. Assets, Trust Boundaries & Threat Summary

### 5.1 Key Assets
| ID | Asset | C / I / A | Protection Goal |
| --- | --- | --- | --- |
| A1 | CA & leaf X.509 certificates and private keys | H / H / M | Prevent impersonation; keep `ca.key` offline on host |
| A2 | Greenhouse temperature & humidity telemetry | L / H / M | Prevent spoofing, tampering, and silent data loss |
| A3 | Windows host, Ubuntu VM, and firewall rules | M / H / H | Maintain zone isolation and service availability |
| A4 | Sensor firmware/simulators and update signing keys | M / H / M | Prevent malicious code execution and rollback |
| A5 | Mobius AEs, containers, and ACPs | H / H / H | Enforce default-deny and least-privilege oneM2M access |
| A6 | Mosquitto configuration, ACLs, and CRL | M / H / H | Enforce mTLS, topic isolation, and immediate revocation |
| A7 | Python bridge (`src/bridge.py`) and service identity | M / H / H | Validate payloads and restrict platform write scope |
| A8 | MySQL database and credentials | H / H / H | Bind loopback-only (`127.0.0.1:3306`) and protect dumps |
| A9 | Named accounts, Grafana RBAC, and API tokens | H / H / M | Prevent unauthorized dashboard/config changes |
| A10 | Security logs, InfluxDB bucket, and backups | H / H / H | Preserve forensic integrity and 30-day retention |
| A11 | Greenhouse operators, auditors, and admins | M / H / M | Protect account privacy and operational decisions |
| A12 | Planned physical ESP32 + dual-DHT22 node | M / H / M | Detect physical tampering and sensor disagreement (`SR-13`) |

### 5.2 Trust Boundaries & Threat Summary
Four trust boundaries separate: (1) **Sensors ↔ Mosquitto Broker** (mTLS 8883 + ACL + CRL), (2) **Bridge ↔ Platform nginx** (HTTPS mTLS 8443 + CN-to-`X-M2M-Origin` binding), (3) **nginx ↔ Internal Mobius/MySQL** (loopback `7579`/`3306`, UFW-blocked externally), and (4) **Monitoring Stack** (internal Docker `private` network for InfluxDB; authenticated loopback UIs for Node-RED and Grafana).

Lab 1 baseline testing confirmed plaintext sniffing (`T-Sec-4`), anonymous MQTT injection (`T-Sec-3`/`T-Sec-4`), cross-device topic spoofing, and unauthenticated Mobius originator spoofing. Lab 6 expanded this into **14 STRIDE-rated threats (`G01`–`G14`)** and a `G01` spoofing attack tree documented in [LAB6_THREAT_MODEL.md](LAB6_THREAT_MODEL.md).

---

## 6. Selected MTSFB TC GXXX:2026 Table 14 Controls

| Control # | Table 14 Control | Greenhouse Implementation | Mapped SR |
| --- | --- | --- | --- |
| 1 | Mutual authentication & authorisation | EC P-256 mTLS on MQTT 8883 & nginx 8443 | SR-01, SR-02, SR-03, SR-05 |
| 2 | Device identity & unique identification | Unique SKI/AKI leaf certs, inventory, CRL revocation & replacement (`sensor02b`) | SR-01, SR-12 |
| 3 | IAAA | Named VM/Grafana RBAC (`secadmin`, `operator`, `auditor`), topic ACLs, Mobius ACPs | SR-03, SR-04, SR-05 |
| 4 | Communication security | TLS 1.2+/1.3 mTLS; plaintext 1883 & external 7579 closed | SR-02 |
| 5 | Data management security | Bridge schema/range validation, 30-day retention, backup plan | SR-03, SR-06, SR-12 |
| 6 | Cryptographic data protection | Restricted key permissions (`0600`/`0640`), `ca.key` excluded from VM/containers | SR-02, SR-07 |
| 7 | User data privacy & protection | Telemetry free of PII; named logs minimized & expired after 30 days | SR-06 |
| 8 | Secure configuration management | SSH key-only, `fail2ban`, UFW allowlist, anonymous disabled, Lynis hardened | SR-01, SR-07, SR-08 |
| 9 | Software & firmware update security | ECDSA SHA-256 signed updates with monotonic anti-rollback (`src/updater.py`) | SR-09 |
| 14 | Network security & isolation | Host-only segmentation, UFW, loopback `7579`/`3306`, Docker `private` network | SR-08 |
| 15 | Security audit | Structured JSON logs (`onem2m.json`, Mosquitto, auth.log) and before/after scans | SR-08, SR-10 |
| 16 | Vulnerability & patch management | Ubuntu package audit/updates and software inventory | SR-08 |
| 17 | Security logging & monitoring | Multi-layer logshippers + Node-RED 4 + InfluxDB 2.7 + Grafana 11.4.0 | SR-10 |
| 19 | Resilience & availability | Isolated services, daily backup procedure, 10-minute recovery target | SR-12 |
| 20 | Incident response & recovery | 1-page NIST SP 800-61 playbook + rehearsed layered `sensor02` revocation drill | SR-12 |

---

## 7. Security Requirements (`SR-01`–`SR-13`) & Mandatory Baseline (`M1`–`M12`)

| Group SR | Requirement Summary | Brief Baseline | Current Status |
| --- | --- | --- | --- |
| **SR-01** | Unique CA-signed X.509 certificates; no shared/default credentials; reject untrusted/revoked certs | M1 | **Verified** |
| **SR-02** | MQTT mTLS on 8883; CSE HTTPS mTLS on 8443; close plaintext 1883 and external 7579 | M2, M8 | **Verified** |
| **SR-03** | Per-device topic ACLs; bridge validates identity, JSON schema, numeric types, humidity 0–100% | M3 | **Verified** |
| **SR-04** | Named human RBAC (`secadmin`, `operator`, `auditor`) and least-privilege service identities | M6 | **Verified** |
| **SR-05** | Explicit Mobius ACPs (default-deny `4103`) and nginx client-CN-to-`X-M2M-Origin` binding (`403`) | M7, M8 | **Verified** |
| **SR-06** | Minimize account/log identifiers and enforce 30-day retention (`720h0m0s`) | M12 | **Verified** |
| **SR-07** | Protect private keys/credentials in restricted local storage; zero secrets in Git | — | **Verified** |
| **SR-08** | Harden Ubuntu VM (SSH, `fail2ban`, UFW, Lynis before/after) and isolate internal services | M5 | **Verified** |
| **SR-09** | Verify ECDSA-signed updates and reject tampered, replayed, or older versions across restarts | M4 | **Verified** |
| **SR-10** | Multi-layer security monitoring with rule-based and statistical alerting (`TTD < 60 s`) | M10 | **Verified** |
| **SR-11** | Greenhouse DFD, STRIDE (14 rated threats), attack tree, and baseline-vs-current risk comparison | M9 | **Verified** |
| **SR-12** | Compromised-sensor incident response playbook and rehearsed layered revocation/recovery | M11 | **Verified** |
| **SR-13** | Physical ESP32-2432S028R dual-DHT22 disagreement check | — | **Pending (hardware)** |

---

## 8. Updated Verified Labs 1–7 Milestones

| Milestone | Scope | Verified Live Outcome (16 December 2026) |
| --- | --- | --- |
| **Lab 1** | Insecure Baseline | End-to-end plaintext 1883 → 7579 flow and 3 baseline attacks (sniffing, anonymous injection, origin spoofing) captured. |
| **Lab 2** | Context & RTM | Greenhouse asset inventory, MTSFB controls, and `SR-01`–`SR-13` RTM traced in [LAB2_RTM.md](LAB2_RTM.md). |
| **Lab 3** | Device & Broker Security | Mosquitto mTLS 8883 + ACL + CRL (`verify-mqtt.py` **7/7 PASS**, 1883 closed); TLS-PSK 8884 compared & closed; signed updater **5/5 PASS**. |
| **Lab 4** | Gateway Hardening & RBAC | VM RBAC (`secadmin`, `operator`, `auditor`), SSH key-only, `fail2ban` active, UFW `22`/`8443` only, Lynis **59 → 61**. |
| **Lab 5** | oneM2M Platform Security | nginx 8443 mTLS + CN-to-origin binding + structured `onem2m.json`; Mobius ACPs (`verify-platform.py` **7/7 PASS**); secure E2E verified. |
| **Lab 6** | Threat Modelling | Greenhouse DFD, 14 rated STRIDE threats (`G01`–`G14`), `G01` attack tree, and 6 measured before/after comparisons in [LAB6_THREAT_MODEL.md](LAB6_THREAT_MODEL.md). |
| **Lab 7** | Monitoring & Incident Response | Node-RED 4 / InfluxDB 2.7 (`30d`) / Grafana 11.4.0 (RBAC verified); A1–A7 measured (**A6 `1.080 s`**, **A2 `2.279 s`**, **A4 `3.545 s`**, A1 event `1.327 s`, A7 `fail2ban` ban); layered `sensor02` → `sensor02b` revocation & recovery verified across broker (`6.35 s`, `sensor01` uninterrupted) and platform (nginx CRL + Mobius `201/2001`). |
| **Hardware** | Physical Node Integration | Pending physical ESP32-2432S028R + dual-DHT22 assembly (`SR-13`); Control Panel `ESP32 Hardware` swap mode ready. |
