# Lab 6 Threat Model — Smart Greenhouse Temperature & Humidity Monitoring

**Scope:** Advisory smart greenhouse temperature and humidity monitoring (`sensor01`, `sensor02b` Python simulators; physical ESP32-2432S028R + dual-DHT22 planned under `SR-13`). No actuators or safety-critical control loops are in scope.  
**Methodology:** OWASP Threat Dragon v2 DFD + STRIDE per element + MCMC MTSFB TC GXXX:2026 (`Clause 5` threat catalogue, `Table 13` 5×5 likelihood × impact matrix, `Clause 8.3` risk treatments).  
**Model artifacts:** [threatmodel/greenhouse-threat-model.json](../threatmodel/greenhouse-threat-model.json) (OWASP Threat Dragon v2 JSON) and [threatmodel/greenhouse-dfd.png](../threatmodel/greenhouse-dfd.png) (exported DFD).

---

## Part A: Data Flow Diagram & Trust Boundaries

The system separates four trust boundaries:
1. **Field / Sensor Boundary (`TB1`)**: Sensor nodes (`sensor01`, `sensor02b`; planned ESP32) producing environmental telemetry. Untrusted to publish on behalf of another device.
2. **Windows Host Gateway Boundary (`TB2` — `192.168.56.1`)**: Mosquitto mTLS broker (`:8883`), Python MQTT→oneM2M bridge (`src/bridge.py`), Windows log shipper (`src/logshipper.py`), local Control Panel UI (`127.0.0.1:8788`), and offline PKI CA (`.local/pki/`).
3. **Ubuntu Server VM Platform & Monitoring Boundary (`TB3` — `192.168.56.10`)**: Nginx mTLS reverse proxy (`:8443`), Mobius 3.0.1 oneM2M CSE (`*:7579`, UFW-blocked externally), MySQL (`127.0.0.1:3306`), Ubuntu host log shipper (`greenhouse-logshipper.service`), and Docker monitoring stack (Node-RED `127.0.0.1:1880`, Grafana `127.0.0.1:3000`, internal-only InfluxDB `influxdb:8086`).
4. **Admin / Operator Boundary (`TB4`)**: Named human accounts (`secadmin`, `operator`, `auditor`) for VM and Grafana roles. VM SSH (`:22`) is key-only and restricted to the `sudo` group (`AllowGroups sudo`), so `operator` and `auditor` have no SSH login; monitoring UIs are reached over SSH loopback tunnels.

```mermaid
flowchart LR
  subgraph TB1["Trust Boundary 1: Sensor Nodes (Simulated; Planned ESP32)"]
    P1["1.0 Sensor Nodes<br/>(sensor01, sensor02b)"]
    DS1[("D1 Device Certs &<br/>Updater State")]
    P1 --- DS1
  end

  subgraph TB2["Trust Boundary 2: Windows Host Gateway (192.168.56.1)"]
    P2["2.0 Mosquitto Broker<br/>(mTLS :8883, ACL, CRL)"]
    P3["3.0 Python Bridge<br/>(src/bridge.py)"]
    P4["4.0 Windows Logshipper<br/>(src/logshipper.py)"]
    DS2[("D2 Mosquitto Log<br/>& Offline PKI/CRL")]
    P2 --> DS2
    DS2 --> P4
  end

  subgraph TB3["Trust Boundary 3: Ubuntu VM Platform & Monitoring (192.168.56.10)"]
    P5["5.0 Nginx Reverse Proxy<br/>(mTLS :8443, CN=Origin)"]
    P6["6.0 Mobius 3.0.1 CSE<br/>(*:7579 UFW-blocked, ACPs)"]
    DS3[("D3 MySQL DB<br/>(127.0.0.1:3306)")]
    DS4[("D4 Nginx JSON Log<br/>(/var/log/nginx/onem2m.json)")]
    P7["7.0 Monitoring Stack<br/>(Node-RED :1880, Grafana :3000,<br/>Ubuntu Logshipper)"]
    DS5[("D5 InfluxDB 2.7<br/>(private :8086, 30d)")]
    P5 --> DS4
    P5 -->|"HTTP loopback :7579<br/>(UFW blocked ext)"| P6
    P6 -->|"MySQL loopback :3306"| DS3
    DS4 -->|"RO mount /logs/nginx"| P7
    P6 -->|"HTTP POST /onem2m/notify<br/>(loopback :1880)"| P7
    P7 -->|"HTTP API private net :8086<br/>(Token auth)"| DS5
  end

  subgraph TB4["Trust Boundary 4: Operators & Admins"]
    E1["E1 Security Admin<br/>(secadmin)"]
    E2["E2 Operator / Auditor<br/>(operator, auditor)"]
  end

  P1 -->|"F1 MQTT/TLS :8883 mTLS<br/>(EC P-256 + ACL)"| P2
  P2 -->|"F2 MQTT/TLS :8883 mTLS<br/>(bridge cert)"| P3
  P4 -->|"F3 MQTT/TLS :8883 mTLS<br/>(logshipper cert)"| P2
  P2 -->|"F4 MQTT/TLS :8883 mTLS<br/>(dashboard cert, secmon/# + telemetry)"| P7
  P3 -->|"F5 HTTPS/TLS :8443 mTLS<br/>(Cbridge CN-bound)"| P5
  E1 -->|"F6 SSH :22 (key-only) +<br/>HTTPS/SSH tunnel :3000/:1880"| P7
  E2 -->|"F7 SSH tunnel :3000<br/>(Grafana Viewer RBAC)"| P7
```

### Harmonized Asset Inventory (`A1`–`A12`) & Owners

Asset IDs align directly with `docs/PROPOSAL_SMART_GREENHOUSE.md` and `docs/LAB2_RTM.md`:

- **A1** CA & leaf X.509 certificates and private keys (`Dasuki`)
- **A2** Greenhouse temperature & humidity telemetry (`Amjad`)
- **A3** Windows host, Ubuntu VM, and firewall rules (`Amjad`)
- **A4** Sensor firmware/simulators and update signing keys (`Dasuki`)
- **A5** Mobius AEs, containers, and ACPs (`Dasuki`)
- **A6** Mosquitto configuration, ACLs, and CRL (`Dasuki`)
- **A7** Python bridge (`src/bridge.py`) and service identity (`Amjad`)
- **A8** MySQL database and credentials (`Amjad`)
- **A9** Named accounts, Grafana RBAC, and API tokens (`Tariq`)
- **A10** Security logs, InfluxDB bucket, and backups (`Fadhil`)
- **A11** Greenhouse operators, auditors, and admins (`Tariq`)
- **A12** Planned physical ESP32 + dual-DHT22 node (`Amjad`)

---

## Parts B & C: STRIDE per Element & MTSFB 5×5 Threat / Risk Register

**MTSFB Table 13 Risk Scale (`Risk = L × I`):** `1–4 Very Low`, `5–9 Low`, `10–12 Medium`, `15–16 High`, `20–25 Very High`.  
**MTSFB Clause 8.3 Treatment Options:** `Reduce`, `Avoid`, `Transfer`, `Retain` (retained risks require documented justification and risk-owner sign-off).  
**MTSFB Clause 5 Threat Mapping:** Contextual mappings to `MCMC MTSFB TC GXXX:2026 Clause 5` (`T-Sec-1` DoS/availability disruption, `T-Sec-2` firmware/update exposure, `T-Sec-3` weak defaults/auth/access misconfiguration, `T-Sec-4` communications interception/manipulation).  
**LINDDUN Privacy Applicability:** Greenhouse temperature and humidity telemetry contains **zero personal data** (no staff names, locations, or occupancy PII), so full LINDDUN telemetry modelling is not applicable. Named operator/admin credentials (`A9`, `A11`) are minimised, access-controlled via RBAC, and bounded by 30-day log retention (`SR-06`, Malaysia PDPA 2010 principles).

| ID | DFD Element | STRIDE | Assets | Threat Scenario & MTSFB Clause 5 | L | I | Initial Score & Band | Clause 8.3 Treatment & Mitigation | SR / Lab | Residual (After) | Owner |
|---|---|---|---:|---|---:|---:|---|---|---|---|---|
| **G01** | `F1` MQTT Telemetry / `2.0` Mosquitto | **S** | A1, A6 | Rogue client impersonates `sensor01` or publishes to another sensor's topic (`T-Sec-3`) | 4 | 4 | **16 (High)** | **Reduce:** Unique EC P-256 mTLS certs (`:8883`), `:1883` closed, per-device topic ACL & CRL | SR-01, SR-02, SR-03 / Lab 3 | 1×4 = **4 (Very Low)** *(verified)* | Dasuki |
| **G02** | `F5` oneM2M Request / `5.0` Nginx | **S** | A1, A5 | Attacker spoofs `X-M2M-Origin` header to read or write another AE's resources (`T-Sec-3`) | 4 | 4 | **16 (High)** | **Reduce:** Nginx `:8443` mTLS binds client-cert `CN` to `X-M2M-Origin` (`403` on mismatch); `:7579` blocked externally | SR-02, SR-05 / Lab 5 | 1×4 = **4 (Very Low)** *(verified)* | Dasuki |
| **G03** | `F1`, `F5` Data Flows | **T** | A2 | Attacker on host-only/IoT LAN intercepts and alters telemetry payloads in transit (`T-Sec-4`) | 4 | 4 | **16 (High)** | **Reduce:** TLS 1.2/1.3 mTLS on `:8883` and `:8443`; `src/bridge.py` schema/bounds validation & Node-RED `implausible-value` alert | SR-02, SR-03, SR-10 / Labs 3, 5, 7 | 1×4 = **4 (Very Low)** *(verified)* | Amjad |
| **G04** | `1.0` Sensor / `D1` Updater State | **T** | A4 | Attacker installs tampered or older vulnerable firmware/config package (`T-Sec-2`) | 3 | 5 | **15 (High)** | **Reduce:** ECDSA SHA-256 signature verification prior to parsing + persistent anti-rollback version state (`src/updater.py`) | SR-09 / Lab 3 | 1×5 = **5 (Low)** *(verified)* | Dasuki |
| **G05** | `E1` Admin / `7.0` Monitoring | **R** | A9, A10 | Administrator or operator denies performing a configuration or SSH change (`T-Sec-3`) | 3 | 3 | **9 (Low)** | **Reduce:** Named RBAC accounts (`secadmin`, `operator`, `auditor`), SSH key-only logging, `greenhouse-logshipper.service` -> InfluxDB (`30d`) | SR-04, SR-10 / Labs 4, 7 | 1×3 = **3 (Very Low)** *(verified)* | Tariq |
| **G06** | `6.0` Mobius CSE / `D4` Nginx Log | **R** | A5, A10 | Unauthorized or unattributed ACP modification alters access rights (`T-Sec-3`) | 3 | 4 | **12 (Medium)** | **Reduce:** Explicit `/admin-acp` & `/telemetry-acp`, structured `/var/log/nginx/onem2m.json`, Mobius ACP-change subscription -> critical `acp-changed` alert (`0.243 s`) | SR-05, SR-10 / Labs 5, 7 | 1×4 = **4 (Very Low)** *(verified)* | Dasuki |
| **G07** | `F1`, `F5` Data Flows | **I** | A1, A2 | Passive eavesdropper sniffs plaintext telemetry or credentials on `:1883` / `:7579` (`T-Sec-4`) | 4 | 3 | **12 (Medium)** | **Reduce:** Close plaintext `:1883`, UFW-block `:7579`, enforce mTLS on `:8883` & `:8443`, keep `ca.key` offline | SR-02, SR-07 / Labs 3, 5 | 1×3 = **3 (Very Low)** *(verified)* | Dasuki |
| **G08** | `D3` MySQL / `D5` InfluxDB / Backups | **I** | A8, A10 | Unauthorized user reads database dumps, `.env` secrets, or security logs (`T-Sec-3`) | 3 | 4 | **12 (Medium)** | **Reduce:** MySQL loopback (`127.0.0.1:3306`), InfluxDB internal Docker network (`private`), `.env` `0600`, `backup.sh` `0600`/`0700`, zero secrets in Git | SR-06, SR-07, SR-08 / Labs 4, 7 | 2×3 = **6 (Low)** *(verified)* | Amjad |
| **G09** | `2.0` Mosquitto / `3.0` Bridge / `5.0` Nginx | **D** | A3, A6 | Compromised node floods telemetry or SSH brute-force exhausts gateway availability (`T-Sec-1`) | 4 | 4 | **16 (High)** | **Reduce + Partial Retain:** UFW host-only segmentation, `fail2ban` sshd jail (`30m`), Node-RED Welford z-score `rate-anomaly` (`58.001 s`) + `brute-force` alerts, layered CRL revocation (`6.35 s`) | SR-08, SR-10, SR-12 / Labs 4, 7 | 2×4 = **8 (Low)** *(verified; residual volumetric DoS accepted on isolated lab LAN)* | Fadhil |
| **G10** | `D3` MySQL / `D5` InfluxDB | **D** | A8, A10 | Unbounded telemetry/log growth fills VM storage (`—`) | 3 | 4 | **12 (Medium)** | **Reduce:** InfluxDB `security` bucket 30-day retention (`720h0m0s`), logrotate, scheduled `backup.sh` with 30-day pruning | SR-06 / Lab 7 | 2×3 = **6 (Low)** *(verified)* | Amjad |
| **G11** | `3.0` Python Bridge / `6.0` Mobius | **E** | A5, A7 | Compromised bridge abuses credentials to delete resources or modify ACPs (`T-Sec-3`) | 3 | 5 | **15 (High)** | **Reduce:** Scoped `Cbridge` ACP (create/retrieve telemetry only; `DELETE` & ACP `PUT` return `403/4103`), unprivileged service execution | SR-04, SR-05 / Labs 4, 5 | 1×5 = **5 (Low)** *(verified)* | Dasuki |
| **G12** | `7.0` Grafana & Node-RED / `6.0` Mobius | **E** | A5, A9 | Read-only viewer (`operator`/`auditor` or `Cdashboard`) modifies dashboards, flows, or Mobius data (`T-Sec-3`) | 3 | 4 | **12 (Medium)** | **Reduce:** Default-deny Mobius ACPs (`Cdashboard` write -> `403/4103`), Grafana RBAC (`operator` edit -> `403`, anon -> `401`), Node-RED `adminAuth` (`401`) | SR-04, SR-05 / Labs 5, 7 | 1×4 = **4 (Very Low)** *(verified)* | Dasuki |
| **G13** | `1.0` Physical Sensor Node (`A12`) | **T** | A2, A12 | Physical tampering with probe (e.g., heating element/ice) injects plausible but false readings (`—`) | 3 | 4 | **12 (Medium)** | **Retain (with Compensating Controls):** Currently **Retained** during virtual-simulator / supervised-bench phase because tampering requires physical access to the lab bench and hardware enclosure cost exceeds lab scope. Compensating controls: `implausible-value` (`<-10`/`>60 °C`) now + dual-DHT22 disagreement check (`SR-13`) on physical ESP32 deployment. **Risk Owner Sign-Off:** *Abdul Guddus Tariq (Context & Risk Lead), 22 Dec 2026.* | SR-10, SR-13 / Lab 7 & Hardware | 2×4 = **8 (Low)** *(Retained — signed off)* | Tariq |
| **G14** | `D1` Device Flash / Key Store | **I** | A1, A12 | Physical extraction of device private key from stolen sensor node (`T-Sec-3`) | 3 | 5 | **15 (High)** | **Reduce:** Layered CRL revocation (`scripts/manage_crl.py` -> Mosquitto `:8883` + Nginx `:8443`), ACL/ACP removal, replacement cert (`sensor02b`), and ESP32 Flash Encryption + Secure Boot V2 planned for hardware | SR-01, SR-12 / Labs 3, 7 | 2×4 = **8 (Low)** *(revocation verified)* | Dasuki |

---

## Part D: Attack Tree for Highest-Rated Threat (`G01` — Spoof Sensor Telemetry, Initial Score 16)

Root attacker goal: **Inject forged telemetry into the Smart Greenhouse platform as `sensor01`**.  
Branches below are **OR** alternatives, each with **≥2 leaves**, with the **cheapest attacker path** highlighted (pre-hardening: unauthenticated plaintext `:1883`; post-hardening: physical/host credential theft) and **a specific mitigation placed at each leaf**.

```mermaid
flowchart TD
  ROOT["GOAL: Inject Forged Telemetry as sensor01<br/>(G01 — Initial Risk 16 High)"]

  B1["OR Branch 1:<br/>Bypass Broker Auth<br/>(CHEAPEST pre-hardening)"]
  B2["OR Branch 2:<br/>Steal Valid sensor01 Key"]
  B3["OR Branch 3:<br/>Abuse Valid Identity / Broad ACL"]

  ROOT --> B1
  ROOT --> B2
  ROOT --> B3

  L1A["Leaf 1.1: Connect anonymously<br/>to plaintext TCP :1883<br/>★ CHEAPEST PATH (Lab 1)"]
  L1B["Leaf 1.2: Connect to :8883 without<br/>client cert or with self-signed CA"]
  M1A["Mitigation 1.1: Close :1883,<br/>allow_anonymous false (SR-02)"]
  M1B["Mitigation 1.2: require_certificate true,<br/>strict cafile + brute-force alert (SR-02, SR-10)"]

  B1 --> L1A --> M1A
  B1 --> L1B --> M1B

  L2A["Leaf 2.1: Extract sensor01.key from<br/>Git repo or world-readable backup"]
  L2B["Leaf 2.2: Physically steal device /<br/>extract key from flash or host"]
  L2C["Leaf 2.3: Compromise root ca.key<br/>to mint rogue sensor01 cert"]
  M2A["Mitigation 2.1: .gitignore secrets,<br/>0600 perms, secret scan (SR-07)"]
  M2B["Mitigation 2.2: Layered CRL revocation<br/>(6.35s) + ESP32 Flash Encryption (SR-12)"]
  M2C["Mitigation 2.3: Keep ca.key offline on<br/>host only, never on VM/containers (SR-01, SR-07)"]

  B2 --> L2A --> M2A
  B2 --> L2B --> M2B
  B2 --> L2C --> M2C

  L3A["Leaf 3.1: Use sensor02 cert to publish<br/>to greenhouse/sensor01/telemetry"]
  L3B["Leaf 3.2: Use dashboard/bridge cert<br/>to spoof X-M2M-Origin on Mobius"]
  M3A["Mitigation 3.1: use_identity_as_username<br/>+ per-device Mosquitto ACL + A2 alert (SR-03)"]
  M3B["Mitigation 3.2: Nginx CN=X-M2M-Origin<br/>binding (403) + Mobius ACPs (4103) (SR-05)"]

  B3 --> L3A --> M3A
  B3 --> L3B --> M3B

  style L1A fill:#fee2e2,stroke:#dc2626,stroke-width:2px,color:#7f1d1d
  style M1A fill:#dcfce7,stroke:#16a34a,color:#14532d
  style M1B fill:#dcfce7,stroke:#16a34a,color:#14532d
  style M2A fill:#dcfce7,stroke:#16a34a,color:#14532d
  style M2B fill:#dcfce7,stroke:#16a34a,color:#14532d
  style M2C fill:#dcfce7,stroke:#16a34a,color:#14532d
  style M3A fill:#dcfce7,stroke:#16a34a,color:#14532d
  style M3B fill:#dcfce7,stroke:#16a34a,color:#14532d
```

---

## Part E: Measured Baseline vs. Hardened Validation (Testbed Evidence)

All six validation tests were executed exclusively on the local host-only testbed (`192.168.56.1` / `192.168.56.10`) and retained under git-ignored `.local/evidence/`.

| Threat | Test Performed (Command / Steps) | Result on Baseline (Lab 1) | Result Now (Hardened Labs 3–7) | Control That Made the Difference |
|---|---|---|---|---|
| **G01 / G07** | Probe `192.168.56.1:1883` anonymous sub/pub & connect `:8883` without cert / wrong CA (`scripts/verify-mqtt.py`) | `:1883` accepted anonymous wildcard sub (`greenhouse/#`), plaintext JSON readable, anonymous `99.9 °C` stored in Mobius | `:1883` refused (`plaintext_1883_closed: true`); `:8883` rejects missing cert & wrong CA (`verify-mqtt.py` **PASS**); A1 `tls_failure` ingested in `0.383 s` | Mosquitto mTLS `:8883`, `:1883` closed, EC P-256 SKI/AKI PKI (Lab 3) |
| **G01** | Publish as `sensor01` cert to `greenhouse/sensor02b/telemetry` (`scripts/verify-mqtt.py` & Lab 7 A2) | `sensor01` injected `temperature: -40, hum: 150` into `sensor02` container (`HTTP 200 / RSC 2000`) | Broker blocks cross-topic publish (`Denied PUBLISH`), own-topic succeeds; A2 `brute-force` alert fires in **`0.552 s`** | `use_identity_as_username true` + per-device `deploy/broker/acl` + Node-RED rule (Labs 3, 7) |
| **G02** | Send `POST` to `:7579` directly and to `:8443` with `bridge.crt` + `X-M2M-Origin: Cfake` (`scripts/verify-platform.py` & Lab 7 A4) | Direct `:7579` POST with `X-M2M-Origin: Cattacker` succeeded (`HTTP 201 / RSC 2001`) | `:7579` denied externally by UFW (`TimeoutError`); Nginx `:8443` returns `403` on CN/origin mismatch & `400` without client cert; A4 `brute-force` alert in **`2.035 s`** | UFW segmentation + Nginx mTLS `CN`-to-`X-M2M-Origin` map (Labs 4, 5, 7) |
| **G12** | Attempt `dashboard` create & `bridge` delete on `/Mobius/sensor01/telemetry` (`scripts/verify-platform.py`), plus `operator` Grafana edit | Anonymous read/write succeeded (`HTTP 200 / RSC 2000`) | Mobius denies unauthorized create/delete (`HTTP 403 / RSC 4103`, `cse_denied` logged in `0.999 s`); Grafana `operator` edit returns `403`; Node-RED unauth returns `401` | Explicit Mobius `/admin-acp` & `/telemetry-acp` default-deny + Grafana/Node-RED RBAC (Labs 5, 7) |
| **G04** | Feed signed v2, tampered v3, replayed v2, rollback v1, valid v3 across process restarts (`src/updater.py`) | Unverified plaintext scripts/configs accepted with no version check | **5/5 PASS**: accepts valid v2 & v3, rejects tampered v3 (`invalid signature` before JSON parse), rejects replay v2 and rollback v1 | ECDSA SHA-256 signature verification + persistent monotonic version state (Lab 3) |
| **G05 / G09 / G14** | Run SSH password brute-force (Lab 7 A7), telemetry flood (A3), and revoke `sensor02` cert (`scripts/manage_crl.py --revoke sensor02`) | Pre-hardening VM (`nmap` open ports, Lynis **59**), no `fail2ban`, no CRL, no rate detection | Lynis improved (**59 → 63**), `fail2ban` bans attacker (`fail2ban_ban` `0.277 s`, `brute-force` `< 1 s`), A3 Welford `rate-anomaly` fires in **`58.001 s`**, `sensor02` rejected on Mosquitto `:8883` & Nginx `:8443` (`HTTP 400`), `sensor02b` recovered in **`6.35 s`** | Hardened SSH + `fail2ban` + Welford z-score + layered CRL revocation (Labs 4, 7) |

---

## Part F: Secure-by-Default Design Review

| # | Secure-by-Default Principle | Current System Status | Evidence / Remaining Gap & Plan |
|---|---|---|---|
| 1 | **No universal or default credentials anywhere** (devices, gateway, Mobius, dashboard, Grafana) | **PASS** | Unique per-device EC P-256 certs (`sensor01`, `sensor02b`, `bridge`, `dashboard`, `logshipper`, `admin`); unique random credentials generated in `0600` `.env` and `/etc/greenhouse/mobius-secret.json`; SSH key-only; no defaults in Git. |
| 2 | **Every plaintext port is closed, not just unused** (`1883`, `7579` external, HTTP dashboards) | **PASS** *(minor cleanup tracked)* | Mosquitto `:1883` and `:8884` closed; UFW blocks `:7579` externally; MySQL `:3306`, Node-RED `:1880`, Grafana `:3000` bind `127.0.0.1` only; InfluxDB `:8086` internal Docker `private` network only. *Gap tracked:* default Ubuntu Nginx `:80` listener is UFW-blocked externally and slated for removal in Lab 4 cleanup. |
| 3 | **Deny by default in broker ACLs, oneM2M ACPs, and host firewalls** | **PASS** | Mosquitto `allow_anonymous false` + per-device ACL; Mobius `/admin-acp` & `/telemetry-acp` return `403 / 4103` by default; UFW `default deny incoming` allowing only `22/tcp` and `8443/tcp` from `192.168.56.1`. |
| 4 | **Updates are signed and the device rejects rollback** | **PASS** | `src/updater.py` verifies ECDSA SHA-256 signature before parsing JSON and enforces strictly monotonic persisted version numbers (`5/5` live tests passed). Physical ESP32 Secure Boot V2 + Flash Encryption documented for hardware swap. |
| 5 | **Only the minimum personal data is collected; retention is defined** | **PASS** | Telemetry stores only numeric `temperature`, `humidity`, `device_id`, and UTC timestamp (zero PII). InfluxDB `security` bucket enforces `720h0m0s` (30-day) retention; `deploy/monitoring/backup.sh` enforces 30-day backup pruning. |
| 6 | **The system fails safe when connectivity or verification fails** | **PASS** | System is advisory-only (no actuators, so disconnect cannot cause unsafe physical actuation). TLS handshake failure, CRL revocation, CN-origin mismatch, or invalid update signature fail **closed** (connection/update rejected and logged; existing valid state preserved). `src/bridge.py` drops invalid payloads without crashing and reconnects cleanly. |

---

## Section 8: Lab 6 Reflection Questions

1. **Which trust boundary in your system carries the most threats, and why?**  
   **Trust Boundary 2 ↔ 3 (Windows Host Gateway `192.168.56.1` ↔ Ubuntu Server VM `192.168.56.10`)** and **Trust Boundary 1 ↔ 2 (Sensor Nodes ↔ Mosquitto Broker)** carry the highest concentration of high-severity threats (`G01`, `G02`, `G03`, `G06`, `G07`, `G09`, `G11`, `G14`). The Sensor-to-Broker boundary terminates untrusted/field-exposed identities where a stolen key or misconfigured ACL enables spoofing and flooding, while the Gateway-to-Platform boundary concentrates all aggregated telemetry and privileged administrative traffic (oneM2M origin binding, ACP enforcement, SSH, and log shipping) onto a single server interface.

2. **Choose one threat you decided to retain. Justify it in terms of likelihood, impact, and cost.**  
   We retained **`G13` (Physical sensor manipulation — post-treatment residual `2 × 4 = 8 Low`)** during the current simulated and supervised-bench phase (signed off by Risk Owner Tariq). *Likelihood* is low (`L=2`) because the testbed operates inside a supervised laboratory/host environment rather than an unattended commercial greenhouse. *Impact* is moderate-to-high (`I=4`) on advisory crop decisions, though no physical safety hazard exists because there are no automated actuators. *Cost* of tamper-proof industrial enclosures, sealed conduit, and hardware tamper switches exceeds the project budget at this stage; instead we apply low-cost compensating controls (`implausible-value` bounds alerting in Lab 7, plus planned dual-DHT22 disagreement detection `SR-13` once the ESP32 hardware is attached).

3. **How did the validation tests change your likelihood ratings?**  
   Baseline Lab 1 tests confirmed that without controls, spoofing (`G01`, `G02`), tampering (`G03`), and sniffing (`G07`) had **High likelihood (`L=4`)** because any host on the LAN could subscribe/publish anonymously on `:1883` and spoof `X-M2M-Origin` on `:7579` with a single command. After deploying mTLS, per-device ACLs, Nginx CN-to-origin binding, explicit Mobius ACPs, signed updates, and `fail2ban`, repeating the exact attacks (`verify-mqtt.py`, `verify-platform.py`, `updater.py`, and Lab 7 A1–A7) produced 100% deterministic rejection and sub-second-to-58 s detection. That measured evidence reduced likelihood from `L=3..4` down to `L=1..2` (shifting `G01`–`G03` from **High 16** to **Very Low 4**), while honestly keeping `G09` (DoS) and `G14` (physical key theft) at `L=2` because prevention alone cannot eliminate volumetric floods or physical theft.

4. **Which threats will your security dashboard in Lab 7 need to detect, given that you cannot fully prevent them?**  
   Preventive controls cannot stop an attacker who steals a legitimate sensor's private key (`G14`), floods telemetry from a valid certificate (`G09`), physically manipulates a probe within valid auth (`G13`), probes exposed auth endpoints repeatedly (`G01`/`G02`/`G09`), or abuses an admin credential to alter Mobius ACPs (`G06`). Accordingly, our Lab 7 security dashboard monitors and alerts on:
   - **Message-rate anomalies (`G09`, `G14`)**: Welford z-score `rate-anomaly` (measured TTD `58.001 s` in A3).
   - **Implausible telemetry (`G03`, `G13`)**: Range check outside `[-10, 60] °C` (`implausible-value`, `< 1 s` in A6).
   - **Auth/ACL/origin/SSH brute-force probes (`G01`, `G02`, `G09`, `G12`)**: Rolling 5-in-60s `brute-force` alerts (`0.552 s` A2, `2.035 s` A4, `< 1 s` A7) + `fail2ban_ban` (`0.277 s`) and `tls_failure` (`0.383 s`).
   - **Unauthorized ACP changes (`G06`, `G11`)**: Real-time Mobius subscription `acp-changed` critical alert (`0.243 s` in A5).

<!-- live-checkpoint -->
Current checkpoint (2026-12-22): Lab 6 COMPLETE & VERIFIED — OWASP Threat Dragon v2 JSON (`threatmodel/greenhouse-threat-model.json`) & PNG (`threatmodel/greenhouse-dfd.png`), harmonized `A1–A12` assets, 14-threat MTSFB 5×5 register with Clause 8.3 treatments + signed-off retained risk (`G13`), visual `G01` attack tree, 6 measured baseline-vs-current validations, Part F 6-point Secure-by-Default review, and Section 8 Q1–Q4 complete. Update (2026-12-23 02:08 +08:00): docs synced to the live system (Mosquitto 2.1.2, Node-RED 5.0.10 pinned on the VM, Mobius on `*:7579` behind UFW, Lynis 59 → 63, `verify-mqtt` 9/9, `verify-platform` 12/12).
<!-- /live-checkpoint -->
