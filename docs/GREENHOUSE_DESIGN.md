# Smart Greenhouse Monitoring Design Specification

**Status:** Deployed and verified on the local testbed (Labs 1–7, 18 December 2026, with two Python simulators; the ESP32 path on 30 December 2026). Since 30 December 2026 a physical **ESP32-S3 + DHT22 + DHT11** node can replace the `sensor01` simulator (`SR-13`). The system reports advisory conditions and security alerts. It does not operate irrigation, ventilation, heaters or other actuators and is not a safety controller.

---

## 1. Context, Architecture & Deployment Topology

Two sensor nodes (`sensor01` and `sensor02b`) publish greenhouse temperature and relative humidity every 5 seconds. `sensor02b` is a Python simulator. `sensor01` is either a Python simulator (certificate `sensor01-sim`) or, in `ESP32` mode, the ESP32-S3 board (certificate `CN=sensor01`). The relay accepts only the MAC address of the board and gives it the time (no internet NTP; the answer is not signed). USB commands on the board need a PIN.
- **Windows 11 laptop, the gateway (`192.168.56.1`; hotspot `192.168.137.1`):** Mosquitto 2.1.2 (mTLS `:8883`, ACL + CRL), `src/relay.py` (`:18883`), `src/bridge.py` (`Cbridge`, started by the web app; optional VM unit in `deploy/platform/install-bridge.sh`), `src/logshipper.py` and the web app (`netbug` Control Panel, `127.0.0.1:8788`).
- **Ubuntu 24.04.5 Server VM (`192.168.56.10`, `2048 MB RAM / 3 vCPU`):** nginx HTTPS mTLS reverse proxy (`:8443`), Mobius 3.0.1 IN-CSE (`*:7579`, blocked by UFW from outside), MySQL 8 (`127.0.0.1:3306`), `greenhouse-logshipper.service`, and in Docker Node-RED 5 (`127.0.0.1:1880`), InfluxDB 2.7 (internal network only) and Grafana 11.4.0 (`127.0.0.1:3000`).

```text
sensor01 simulator, sensor02b simulator
   -- MQTT mTLS :8883 --> Mosquitto (192.168.56.1:8883, ACL + CRL)
ESP32-S3 board (sensor01)
   -- Wi-Fi hotspot, TLS :18883 --> src/relay.py (passes the encrypted bytes) --> Mosquitto :8883
Mosquitto
   -- MQTT mTLS --> src/bridge.py (Cbridge)
   -- HTTPS mTLS :8443 --> nginx (CN == X-M2M-Origin, CRL) -- HTTP loopback :7579 --> Mobius --> MySQL :3306
   -- MQTT mTLS --> web app (certificate panel; live view reads MQTT, not the CSE)
   -- MQTT mTLS --> Node-RED (certificate dashboard) --> InfluxDB --> Grafana
Monitoring inputs
   mosquitto.log (logshipper) + sshd / fail2ban / disk (logshipper-vm) + nginx onem2m.json + Mobius subscriptions --> Node-RED
```

No two services share a certificate (30 December 2026): the Windows log shipper uses `logshipper`, the VM log shipper `logshipper-vm`, the web app `panel` and Node-RED `dashboard`.

The system has five trust boundaries, as in the data flow diagram of [LAB6_THREAT_MODEL.md](LAB6_THREAT_MODEL.md): **TB1** physical device location, **TB2** Windows host gateway, **TB3** Ubuntu VM platform and monitoring, **TB4** administrators and operators, **TB5** hotspot IoT network. Plaintext MQTT `:1883` and external HTTP `:7579` were used only in the isolated Lab 1 baseline and are closed in the hardened system.

### 1.1 Four layers of the MTSFB SSP reference model

Layers as in MCMC MTSFB TC GXXX:2026 (draft MTSFB2511R0), Clause 7.1–7.4. Gateway capabilities are part of the device layer (7.4 b). The placement of the components is our own.

| Layer | Components | Security role of the layer | Main controls (SR) |
| --- | --- | --- | --- |
| **Application** (7.1) | Web app `:8788`, Grafana `:3000` | Show data and alerts only to the intended people | Loopback only, Host/Origin check in the web app; Grafana login, Admin/Viewer roles (`SR-04`) |
| **Service support and application support** (7.2) | nginx, Mobius IN-CSE, MySQL, Node-RED, InfluxDB, PKI and CRL | Platform: authorise each request, store, detect, manage identities | **Platform control:** nginx binds the certificate CN to `X-M2M-Origin` and Mobius ACPs deny by default (`SR-05`); 7 alert rules (`SR-10`); revocation (`SR-12`) |
| **Network** (7.3) | Hotspot, host-only network `192.168.56.0/24`, MQTT and HTTPS over TLS, UFW, Windows firewall rules | Protect data in transit and limit what can be reached | mTLS on `:8883` and `:8443` (`SR-02`); UFW allows `22` and `8443` from the laptop only (`SR-08`) |
| **Device** (7.4) | Devices: ESP32-S3 + DHT22 + DHT11, two simulators. Gateway capabilities: relay, Mosquitto, bridge | Give each node an identity; check data before it goes further (protocol conversion MQTT → oneM2M) | Unique certificates (`SR-01`), topic ACL and payload checks (`SR-03`), signed updates (`SR-09`), sensor comparison (`SR-13`) |

Management and SSP capabilities (7.5, 7.6) cut across the four layers: named accounts, logging, backup and recovery. The "four layers" of the Lab 7 monitoring (`SR-10`) are four log sources, not these layers.

### 1.2 Context classification and its effect on control selection

| Question (Clause 6.2) | Answer | Effect on control selection |
| --- | --- | --- |
| Personal data | Only account names and IP addresses in admin and audit logs; none in telemetry | Control 7 selected. PDPA 2010 is used as the privacy benchmark (it regulates commercial transactions; an academic testbed is none) |
| Physical harm | No: advisory only, no actuators | Controls 22–29 (functional safety) not selected |
| Critical infrastructure (NCII) | No | No NCII duties added |
| Sale outside Malaysia | No | EU CRA and UK PSTI do not apply; ETSI EN 303 645 used voluntarily |
| Physical exposure | Supervised bench, cardboard enclosure | Control 10 selected, partly met. Control 11 not applied, risk accepted (`G14`); revocation limits damage |

### 1.3 Where data is most exposed between device and user

| Point on the path | State of the data | Remaining exposure |
| --- | --- | --- |
| Sensor wires and board | Clear; key and hotspot password in unencrypted flash | Physical access: false readings or key theft (`G13`, `G14`) |
| Board → relay → broker | TLS, end to end from board to Mosquitto | Time answer of the relay is not signed |
| Inside Mosquitto and the bridge | Clear | A compromised laptop sees and can change readings |
| Bridge → nginx | HTTPS mTLS | None in transit |
| nginx → Mobius → MySQL and Node-RED, Node-RED → InfluxDB | Clear on VM loopback and the internal Docker network | Readable by root on the VM |
| MySQL and InfluxDB at rest | Not encrypted (VM disk not encrypted) | Copy of the VM disk; backups are encrypted |
| Grafana and web app → user | HTTP on loopback; Grafana from another machine only through an SSH tunnel | A user or program on the laptop; the web app has no login |

The weakest point is the board: it is the only part outside the protected laptop and VM, and its key is enough to send trusted false readings. The longest stretch in clear is on the platform side.

### Telemetry Schema & Retention
- **Topics:** `greenhouse/<device>/telemetry` (publish; `sensor01-sim` writes only that of `sensor01`) and `greenhouse/+/telemetry` (bridge subscription); `secmon/<host>/events` (security logs).
- **Payload Fields:** `device`, `temperature`, `hum`, `unit`, `ts` — validated by `src/bridge.py` for JSON structure, topic-to-`device` match, finite numeric types, and humidity `0–100%` (extra fields stripped). The bridge also refuses readings older than 60 s, more than 10 s in the future or not newer than the last accepted one of the same device (kept in memory only, so after a bridge restart a replay younger than 60 s passes once). The ESP32 board also sends `temp2` and `hum2` (DHT11), which the bridge does not store.
- **Thresholds & Retention:** The DHT22 + DHT11 node (`SR-13`) sends both sensors in one message. The rule `sensor-mismatch` flags, on 3 readings in a row, differences over `2 °C` or a humidity difference more than `10 % RH` away from the normal gap of this sensor pair, measured as 16 % RH (diagnostic thresholds, not horticultural advice). It is deployed and was tested live with crafted readings. Since 30 December 2026 `sensor-stale` warns after two minute ticks without readings and `sensor-mismatch` warns when the second sensor does not answer; the web app shows the board as awaiting after 30 s. Telemetry `cin` expiry (`et`) and InfluxDB `security` bucket retention are set to **30 days (`720h0m0s`)**, paired with 30-day backup pruning (`backup.sh`, daily systemd timer, encrypted; copies on the laptop) and a 10-minute recovery objective (timed for revocation only; a restore was tested into scratch targets, not over live data).
- **Limits:** Mosquitto: 40 connections, 50 clients, 16 KB packets, 20 in flight, 1000 queued or 1 MiB, 128 MiB. Bridge: 1 message per second per device (burst 10). nginx: 10 requests per second (burst 40) and 10 connections per certificate (`429`). Containers: InfluxDB 384 MB, Node-RED and Grafana 256 MB, 200 processes each.

---

## 2. IoT Design Methodology — Steps 1–10 (Design & Security Decisions)

Per Mini Project Brief §5 & §7 (Week 4 Design Specification), each of the 10 IoT design methodology steps specifies both the **functional design decision** and the **corresponding security decision** mapped to MTSFB TC GXXX:2026 controls and `SR-01`–`SR-13`:

| Step | Methodology Phase | Design Decision (Smart Greenhouse) | Security Decision & Mapped Control / SR |
| --- | --- | --- | --- |
| **1** | **Purpose & Requirements Specification** | Advisory monitoring of greenhouse temperature (`°C`) and relative humidity (`% RH`) every 5 s across two zones (`sensor01`, `sensor02b`) with operational & security dashboards; strictly no actuators. | Context-calibrated scope (MTSFB Cl. 6.2): exclude safety Controls `22–29`; select PDPA Control 7 for named admin/audit logs; codify 13 testable `SHALL` requirements (`SR-01`–`SR-13`, `M1`–`M12`). |
| **2** | **Process Specification** | Linear telemetry flow: Sense (5 s) → MQTT publish → bridge validate/transform → oneM2M `cin` store → dashboard and alert evaluation (no command path to actuators). | Fail closed at every hop: reject unauthenticated MQTT (`:8883`), drop malformed or cross-topic payloads in `src/bridge.py` (`SR-03`), default-deny ACPs (`4103`, `SR-05`), alert in `<60 s` (`SR-10`). Abuse cases: table 2.1. |
| **3** | **Domain Model Specification** | Physical entities: zones A and B, ESP32-S3 board with DHT22 and DHT11, gateway laptop with its hotspot, VM. Virtual entities: oneM2M AEs `sensor01`, `sensor02b`, `bridge`, `dashboard`. Services: relay, broker, bridge (`Cbridge`), IN-CSE (Mobius), monitoring, web app. Users: `secadmin`, `operator`, `auditor`. Model: figure 2.2. | Each device, service and person has its own certificate or named account (`A1`, `A9`); no shared accounts; a sensor cannot write as another (`SR-01`, `SR-04`). The relay holds no key. |
| **4** | **Information Model Specification** | JSON reading `{device, temperature, hum, unit, ts}` stored as a `contentInstance` under `/Mobius/<device>/telemetry`; security events in the InfluxDB `security` bucket. Model: figure 2.3. | No personal data in telemetry; type and range checks, unknown fields removed; 30-day expiry (`et` and InfluxDB `720h0m0s`) (`SR-03`, `SR-06`). Classification: table 2.4. |
| **5** | **Service Specifications** | Services: TLS relay, publish/subscribe (Mosquitto), bridge ingestion, oneM2M resource service (nginx + Mobius), log shipping, detection and alerting (Node-RED), dashboards (Grafana, web app). | Each service has a named caller, authentication, authorisation, limits and a log: table 2.5. |
| **6** | **IoT Level Specification** | **IoT level 5** (our classification): several end nodes and one coordinator (the gateway laptop). Definition: table 2.6. | Five trust boundaries (TB1–TB5). The nodes reach only the gateway; the platform accepts only the laptop: host-only network, UFW `22`/`8443` from `192.168.56.1`, `7579` blocked, `3306`/`1880`/`3000` on loopback, InfluxDB internal (`SR-08`). |
| **7** | **Functional View Specification** | Functional groups: Device (`simulator.py`, ESP32-S3), Communication (Wi-Fi hotspot, relay, MQTT, HTTPS), Services (broker, bridge, Mobius), Management (web app `:8788`, systemd, Docker Compose), Security (PKI/CRL, ACL, nginx, ACP, `fail2ban`), Application (Grafana, 3D view). | Security in every group: EC P-256 mTLS in Communication (`SR-02`; the relay only passes TLS through), ACL and ACP in Services (`SR-03`, `SR-05`), named accounts and hardening in Management (`SR-04`, `SR-08`), seven alert rules (`SR-10`). |
| **8** | **Operational View Specification** | Windows 11 laptop (hotspot `192.168.137.1`, host-only `192.168.56.1`): relay, Mosquitto, bridge, log shipper, web app. Ubuntu 24.04.5 VM (`192.168.56.10`, `2048 MB RAM / 3 vCPU`): nginx, Mobius 3.0.1 `cd6aa2a`, MySQL 8, Docker monitoring stack. ESP32-S3 board on the hotspot. | `ca.key` encrypted, only on the laptop (not offline: the laptop is also the gateway); private keys on the laptop encrypted except `broker.key`; the VM gets leaf keys only. The relay listens only in `ESP32` mode. SSH keys only, `fail2ban`, incident playbook (NIST SP 800-61) and CRL revocation (`SR-07`, `SR-08`, `SR-12`). |
| **9** | **Device & Component Integration** | `sensor01` (ESP32-S3 board or simulator) and `sensor02b` → Mosquitto → bridge → nginx → Mobius/MySQL. The web app `ESP32` switch selects the board (`SR-13`), tested live on 30 December 2026. The board firmware is based on the existing ESP32 code of the Shadow Hunter project (another group of this course) and was adapted and extended by the group (own parts: check of the certificate dates, signed updates over USB, time from the relay, USB PIN). | The board makes its own key; it checks CA, broker name and certificate dates; updates must be signed and newer; USB commands need a PIN. Positive and negative tests per layer: `verify-mqtt.py` (9 checks), `verify-platform.py` (`14/14`), `updater.py` (`5/5`), signed update on the board, attacks A1–A7, revocation drills. |
| **10** | **Application Development** | Web app (3D live view, events, cards, Defense Checks; `src/control_panel/`, `:8788`), Grafana 11.4.0 dashboard (7 panels, `:3000`), Node-RED 5 alert flows (`:1880`). The live view of the web app reads MQTT, not the CSE. | All user interfaces on loopback; the web app refuses a foreign `Host` or `Origin` (`403`) and has no login of its own; Grafana has no anonymous access, `secadmin` is Admin, `operator` and `auditor` are Viewers (`SR-04`, `SR-10`). |

### 2.1 Step 2: abuse cases

Evidence folder: `.local/evidence/`.

| # | Actor | Step attacked | Control | Proof |
| --- | --- | --- | --- | --- |
| AC1 | Client with no certificate or a wrong CA | Publish | mTLS on `:8883` | `g15-g19-2026-12-30/verify-mqtt.json`; A1 in `esp32-2026-12-30/lab7-attacks.json` |
| AC2 | Valid sensor writing to the other zone | Publish | Topic ACL, `brute-force` rule | A2 in `lab7-attacks.json` |
| AC3 | Holder of one certificate claiming another originator | Store | nginx CN == `X-M2M-Origin`, ACP | A4 in `lab7-attacks.json`; `lab5-config-2026-12-30/verify-platform.json` |
| AC4 | Sender of old or repeated readings | Validate | Bridge freshness check (60 s old, 10 s ahead, not newer than the last) | `g15-g19-2026-12-30/relay-certificates-bridge.txt` (readings sent), `g15-g19-2026-12-30/README.md` (3 of 4 refused) |
| AC5 | Flooding device | Validate | Bridge 1 message/s (burst 10), `rate-anomaly` rule | A3 in `lab7-attacks.json` |
| AC6 | Device sending impossible values | Store and monitor | `implausible-value` rule | A6 in `lab7-attacks.json` |
| AC7 | Thief of a device key | All | CRL revocation, new key | `esp32-2026-12-30/lab7-board-revocation-drill.json` (4 min 24 s from revocation to the first reading with the new certificate) |
| AC8 | Sender of a forged, changed or older firmware update | Device update | ECDSA signature, version and SHA-256 check | `esp32-2026-12-30/lab3-signed-board-update.json` |
| AC9 | Another device on the hotspot | Publish, time request | Relay MAC allow-list (a MAC address can be copied) | `g15-g19-2026-12-30/relay-certificates-bridge.txt` |
| AC10 | Someone changing access rights | Platform policy | ACP on ACPs, `acp-changed` rule | A5 in `lab7-attacks.json` |
| AC11 | SSH password guesser | Management | Key-only SSH, `fail2ban` | `g15-g19-2026-12-30/a7-ssh-lockout.txt` |
| AC12 | `operator` or `auditor` reaching beyond the role | Management | Restricted `sudo` and SSH tunnel targets | `lab4-roles-2026-12-30/role-tests.txt` |
| AC13 | Person holding the board | Device | Not prevented (no Secure Boot, no flash encryption); accepted (`G14`, `G20`) | Not tested |

### 2.2 Step 3: domain model

```mermaid
flowchart LR
  Z["Physical entity<br/>Greenhouse zone A / B"] -->|measured by| D["Device<br/>ESP32-S3 + DHT22 + DHT11,<br/>or simulator"]
  D -->|represented by| V["Virtual entity<br/>AE sensor01 / sensor02b"]
  D -->|publishes to| G["Gateway services<br/>relay, broker, bridge"]
  G -->|writes| R["Resources<br/>containers and readings"]
  V --- R
  R -->|held by| C["IN-CSE (Mobius)"]
  G -->|feeds| A["Monitoring and web app"]
  U["Users<br/>secadmin, operator, auditor"] -->|use| A
```

### 2.3 Step 4: information model

```mermaid
flowchart TD
  B["CSEBase Mobius"] --> S1["AE sensor01"]
  B --> S2["AE sensor02b"]
  B --> S3["AE bridge, AE dashboard"]
  B --> P["ACPs: admin-acp, telemetry-acp,<br/>acp-sensor01, acp-sensor02b"]
  B --> GL["Group grpLatest<br/>latest value of both zones"]
  S1 --> T1["CNT telemetry"] --> I1["CIN: device, temperature, hum, unit, ts<br/>et = 30 days"]
  S1 --> C1["CNT config"] --> K1["CIN: device, interval_s, unit"]
  S2 --> T2["CNT telemetry"] --> I2["CIN reading"]
  S2 --> C2["CNT config"] --> K2["CIN settings"]
```

The revoked `sensor02` AE and container are still in the tree. ACP changes and new readings are sent to Node-RED by subscriptions. Settings instances have no 30-day expiry; `cin` created by the test scripts get 30 days (30 December 2026).

### 2.4 Step 4: data classification

- **Public:** may be shown to anyone without harm.
- **Internal:** operating data of the project; disclosure does little harm.
- **Confidential:** personal data or security detail that helps an attacker; named roles only.
- **Secret:** gives access or an identity on its own.

| Data | Class | C-I-A | At rest | In transit | Retention | Who has access |
| --- | --- | --- | --- | --- | --- | --- |
| CA and leaf certificates, CRL | Public | L-H-H | Files, not encrypted | Sent in the TLS handshake | Leaf 180 days, CA 365 days | All components |
| Readings (`temperature`, `hum`) | Internal | L-H-M | MySQL and InfluxDB, not encrypted | TLS to the CSE; clear on VM loopback | 30 days | `Cbridge` creates; `Cdashboard` may read; Grafana users; web app user |
| Board extras (`temp2`, `hum2`, `seq`, `rssi`, `fw`) | Internal | L-M-L | Not stored in Mobius; a mismatch alert keeps the two values | MQTT TLS | 30 days (alerts) | Web app user, Node-RED |
| Sensor settings | Internal | L-M-L | MySQL | HTTP on VM loopback | No expiry | The sensor's originator and administrator |
| ACPs, ACL, service configuration | Confidential | M-H-H | Files and MySQL | SSH, loopback | Life of the system | Administrators |
| Security and audit logs (account names, IP addresses) | Confidential | M-H-M | Log files, InfluxDB, hash-chained archive on the laptop; not encrypted | MQTT TLS, SSH | InfluxDB and archive 30 days; `mosquitto.log` rotated at lab start and stop, archives 30 days | `secadmin`, `auditor`; Grafana users see events; laptop user |
| Backups | Confidential | H-H-M | Encrypted, AES-256-GCM | SSH to the laptop | 30 days | Laptop user (holds the private key) |
| Private keys (CA, TLS, firmware signing, backup) | Secret | H-H-M | Laptop: encrypted except `broker.key`; VM: file mode restricted; board: unencrypted flash | Board key never leaves the board; leaf keys copied over SSH | Until expiry or revocation | Owning service; administrators |
| Passwords, tokens, USB PIN, hotspot password | Secret | H-H-M | Restricted files on the VM; PIN under DPAPI; hotspot password in board flash | SSH tunnel, USB; InfluxDB token clear on the Docker network | Until changed | Owning service; administrators |

### 2.5 Step 5: service security

| Service, endpoint | Caller | Authentication | Authorisation | Validation and limits | Log | SR |
| --- | --- | --- | --- | --- | --- | --- |
| Relay, `192.168.137.1:18883` | Board | MAC allow-list; TLS is checked by the broker | Only in `ESP32` mode | TLS handshake first; 4 connections, 2 per address; 90 s idle. Time request has no authentication | Console lines | SR-02 |
| Mosquitto, `192.168.56.1:8883` | Sensors, board, bridge, log shippers, web app, Node-RED | mTLS, CN is the user name, CRL | Topic ACL | TLS 1.2; 40 connections, 16 KB packets, queue and memory limits | `mosquitto.log` | SR-01, SR-02, SR-03 |
| Bridge (no listening port) | Broker subscription | mTLS to broker (`bridge`) and nginx (`Cbridge`) | Reads `greenhouse/+/telemetry`; creates `cin` only | Fields, types, topic = device, humidity 0–100, age; 1 message/s, burst 10 | Process output, "rejected or failed" | SR-03, SR-06 |
| nginx, `192.168.56.10:8443` | Bridge (tests also `dashboard`, `admin`) | mTLS TLS 1.2/1.3, CRL | CN must match `X-M2M-Origin` | 10 requests/s (burst 40), 10 connections (`429`), 16 KB body, 10 s timeouts | `onem2m.json` | SR-02, SR-05 |
| Mobius, `:7579` | nginx; scripts on the VM | None of its own: trusts the originator set behind nginx | ACPs, default deny (`4103`) | oneM2M resource checks; UFW blocks outside access | nginx log, ACP subscriptions | SR-05 |
| MySQL, `127.0.0.1:3306` | Mobius, backup | Password | Account `mobius` limited to `mobiusdb` (30 December 2026) | Loopback only | MySQL default | SR-07, SR-08 |
| Node-RED, `127.0.0.1:1880` | Mobius notifications, `secadmin` | Editor login (`adminAuth`); the notification inputs have none | One administrator | Loopback; 256 MB | Container log | SR-04, SR-10 |
| InfluxDB, `influxdb:8086` | Node-RED, Grafana, backup | Token | Token scope | Internal Docker network, no TLS; 384 MB | Container log | SR-04 |
| Grafana, `127.0.0.1:3000` | `secadmin`, `operator`, `auditor` | Password | Admin or Viewer | No anonymous access, no sign-up; SSH tunnel from outside | Container log | SR-04 |
| Web app, `127.0.0.1:8788` | Person at the laptop | None (loopback) | Whoever uses the laptop | `Host`/`Origin` check (`403`), body limit 256 KB | Event archive with hash chain | SR-10 |
| SSH, `192.168.56.10:22` | Named accounts, web app | Keys only | `sudo` rules; `operator`/`auditor` tunnel to `:3000` only | UFW from `192.168.56.1`; `fail2ban` | `auth.log` | SR-04, SR-08 |
| Log shippers (MQTT clients) | `logshipper`, `logshipper-vm` | mTLS | `logshipper` writes only `secmon/windows/events`, `logshipper-vm` only `secmon/greenhouse/events` | Broker limits | `mosquitto.log` | SR-10 |
| Board update over USB | `scripts/update_esp32.py` | USB PIN; signed manifest | Signing key holder | ECDSA P-256, newer version, SHA-256 | Script output | SR-09 |

### 2.6 Step 6: IoT level

Levels after Bahga and Madisetti, *Internet of Things: A Hands-On Approach*. **Level 5:** several end nodes and one coordinator node; the end nodes sense or actuate, the coordinator collects their data and sends it on, and storage and analysis are done centrally ("cloud").

| Point | This system | Fit |
| --- | --- | --- |
| End nodes | Two, sensing only, no local analysis | Yes (rules out level 4, where nodes analyse locally) |
| Coordinator | Gateway laptop (relay, broker, bridge) collects and forwards | Yes |
| Central storage and analysis | Mobius, MySQL, Node-RED on the VM | Yes, on a local VM instead of a public cloud |
| Level 6 | Independent nodes that send straight to the cloud | No: all traffic goes through the gateway |

This is our classification. The bridge also validates readings, which is more than collecting.

---

## 3. Risk Register

The register is kept in [LAB6_THREAT_MODEL.md](LAB6_THREAT_MODEL.md): 21 threats (`G01`–`G21`), owners, treatments and the attack tree. After treatment: 2 High (`G14`, `G20`), 1 Medium (`G04`), 6 Low (`G01`, `G03`, `G09`, `G11`, `G13`, `G15`), 12 Very Low.

`G20` (own firmware flashed over USB), residual 15 (High): **Reduce** (signed updates) **and retain** (no Secure Boot). Burning the eFuses cannot be undone, there is one board, and this is a demo testbed. Accepted by the risk owner Dasuki Bin Luqman, 30 December 2026 (recorded by Abdul Guddus Tariq, Context & Risk Lead).

**Stated limitation:** `sensor-mismatch` was tested with crafted readings. A test with a disturbed real sensor was not done.

---

## 4. Evidence & Lab Progression

1. **Lab 1:** Isolated insecure baseline (`1883` → `7579`) and attacks: [LAB1_BASELINE.md](LAB1_BASELINE.md), `.local/evidence/lab1-baseline/`.
2. **Lab 2:** Context classification, assets `A1`–`A12`, Table 14 controls, requirements `SR-01`–`SR-13`: [LAB2_RTM.md](LAB2_RTM.md).
3. **Lab 3:** EC P-256 PKI, Mosquitto mTLS + ACL + CRL, PSK comparison, `updater.py` (`5/5`): `.local/evidence/lab3-broker/`.
4. **Lab 4:** VM `nmap` and Lynis before and after (`59 → 63`), SSH key-only, `fail2ban`, UFW, named accounts: `lab4-pre-hardening/`, `lab4-post-hardening/`.
5. **Lab 5 & 5A:** nginx CN-to-origin binding, Mobius ACPs (`14/14`, `lab5-config-2026-12-30/`), end-to-end telemetry (`lab5-platform/`).
6. **Lab 6:** Data flow diagram, 21 STRIDE threats, `G01` attack tree, 6 baseline-vs-current comparisons: [LAB6_THREAT_MODEL.md](LAB6_THREAT_MODEL.md).
7. **Lab 7:** 7 alert rules, 4 of them exercised by the attacks A1–A7. Main run: 30 December 2026 with the board (`esp32-2026-12-30/lab7-attacks.json`) and the A7 repeat (`g15-g19-2026-12-30/a7-ssh-lockout.txt`). First run: 18 December with simulators (`lab7-monitoring/`; the laptop and VM clocks differ by up to about 0.75 s). Images `01`, `03` and `08` in `lab7-screenshots/` are renderings of command or query output. [LAB7_ANSWERS.md](LAB7_ANSWERS.md), [INCIDENT_PLAYBOOK.md](INCIDENT_PLAYBOOK.md).
