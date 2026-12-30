# Lab 6 Threat Model — Smart Greenhouse Temperature & Humidity Monitoring

**Scope:** Advisory smart greenhouse temperature and humidity monitoring (`sensor01`, `sensor02b` Python simulators; since 30 December 2026 a physical ESP32-S3 + DHT22 + DHT11 can replace `sensor01`, `SR-13`). No actuators or safety-critical control loops are in scope.  
**Methodology:** OWASP Threat Dragon v2 DFD + STRIDE per element + MCMC MTSFB TC GXXX:2026 (`Clause 5` threat catalogue, `Table 13` 5×5 likelihood × impact matrix, `Clause 8.3` risk treatments).  
**Model artifacts:** [threatmodel/greenhouse-threat-model.json](../threatmodel/greenhouse-threat-model.json) (OWASP Threat Dragon v2 JSON) and [threatmodel/greenhouse-dfd.png](../threatmodel/greenhouse-dfd.png) (PNG rendered from `greenhouse-dfd.svg`; the JSON was opened in Threat Dragon 2.6.2 on 30 December 2026, missing labels were added, risk values did not change; the model with the fixes for `G15` to `G19` was opened there again the same evening).  
**Status:** Lab 6 is complete, with notes. Submission PDF: `.local/lab6_submission/`, outside git.

---

## Part A: Data Flow Diagram & Trust Boundaries

The system separates five trust boundaries:
1. **Physical Device Location (`TB1`)**: ESP32-S3 firmware as `sensor01` (`1.0`), DHT22 and DHT11 (`E3`), board flash with key, certificate and Wi-Fi password (`D1`), USB setup PC (`E5`). Flash encryption and Secure Boot are off.
2. **Windows Host Gateway (`TB2`, `192.168.56.1` / `192.168.137.1`)**: TLS relay (`10.0`, `src/relay.py`), Mosquitto mTLS broker (`:8883`), MQTT to oneM2M bridge (`src/bridge.py`), Python simulators (`9.0`, `sensor02b`; `sensor01` outside `ESP32` mode), Windows log shipper, Control Panel (`127.0.0.1:8788`, `8.0`), laptop archive (`D6`), PKI CA (`.local/pki/`).
3. **Ubuntu Server VM Platform & Monitoring (`TB3`, `192.168.56.10`)**: nginx mTLS reverse proxy (`:8443`), Mobius 3.0.1 CSE (`*:7579`, UFW-blocked externally), MySQL (`127.0.0.1:3306`), Ubuntu log shipper, and Docker monitoring stack (Node-RED `127.0.0.1:1880`, Grafana `127.0.0.1:3000`, internal InfluxDB `influxdb:8086`).
4. **Admin / Operator (`TB4`)**: Named accounts (`secadmin`, `operator`, `auditor`). VM SSH (`:22`) is key-only for `sudo`, `operator` and `auditor`; the last two may only open a tunnel to Grafana (since 30 December 2026); monitoring UIs are bound to `127.0.0.1` and reached over SSH tunnels.
5. **Hotspot IoT Network (`TB5`, `192.168.137.0/24`)**: Windows mobile hotspot of the laptop (`11.0`), WPA2/WPA3. The board's default gateway is the laptop.

```mermaid
flowchart LR
  subgraph TB1["TB1: Physical Device Location"]
    E3["E3 DHT22 + DHT11"]
    P1["1.0 ESP32-S3 Firmware<br/>(sensor01)"]
    DS1[("D1 Board Flash NVS<br/>key, cert, Wi-Fi password")]
    E5["E5 USB Setup PC"]
  end

  subgraph TB5["TB5: Hotspot IoT Network"]
    P11["11.0 Mobile Hotspot<br/>(WPA2/WPA3)"]
  end

  subgraph TB2["TB2: Windows Host Gateway"]
    P10["10.0 TLS Relay<br/>(src/relay.py :18883)"]
    P9["9.0 Python Simulators<br/>(sensor02b, sensor01-sim)"]
    P2["2.0 Mosquitto Broker<br/>(mTLS :8883, ACL, CRL)"]
    P3["3.0 Python Bridge"]
    P4["4.0 Windows Logshipper"]
    P8["8.0 Control Panel<br/>(:8788)"]
    DS2[("D2 Mosquitto Log<br/>& Offline PKI/CRL")]
    DS6[("D6 Laptop archive")]
  end

  subgraph TB3["TB3: Ubuntu VM Platform & Monitoring"]
    P5["5.0 nginx<br/>(mTLS :8443)"]
    P6["6.0 Mobius CSE"]
    P7["7.0 Monitoring Stack"]
    DS3[("D3 MySQL")]
    DS4[("D4 nginx JSON Log")]
    DS5[("D5 InfluxDB")]
  end

  subgraph TB4["TB4: Operators & Admins"]
    E1["E1 secadmin"]
    E2["E2 operator, auditor"]
  end

  E3 -->|"F17 GPIO 4/5, unprotected"| P1
  P1 <-->|"F24 NVS, not encrypted"| DS1
  E5 <-->|"F20 USB serial 115200, PIN"| P1
  P1 -->|"F22 Wi-Fi join, WPA2/WPA3"| P11
  P1 <-->|"F19 time request TCP :18883, not signed"| P10
  P1 -->|"F1 MQTT/TLS 1.2 mTLS :18883 over Wi-Fi"| P10
  P10 -->|"F18 same TLS bytes :8883"| P2
  P10 -->|"F21 HTTP loopback :8788 mode poll"| P8
  P9 -->|"F23 MQTT/TLS 1.2 mTLS :8883"| P2
  P2 -->|"F2 MQTT/TLS :8883 mTLS"| P3
  P4 -->|"F3 MQTT/TLS :8883 mTLS"| P2
  P2 -->|"F4 MQTT/TLS :8883 mTLS"| P7
  P3 -->|"F5 HTTPS :8443 mTLS"| P5
  P5 -->|"F6 HTTP loopback :7579, no TLS"| P6
  P6 -->|"F7 MySQL loopback :3306, no TLS"| DS3
  P6 -->|"F8 HTTP loopback :1880, no TLS"| P7
  P7 -->|"F9 HTTP private net :8086, token"| DS5
  E1 -->|"F10 SSH :22 key-only + tunnel"| P7
  E2 -->|"F11 SSH tunnel :3000"| P7
  E1 -->|"F12 HTTP :8788 loopback, no TLS"| P8
  P8 -->|"F13 SSH :22 key only"| P7
  P8 -->|"F14 local start/stop"| P9
  P8 -->|"F14 local start/stop"| P3
  P7 -->|"F15 SSH :22 encrypted backups"| DS6
  P8 -->|"F16 local append, hash chain"| DS6
  P2 -->|"F25 local log write"| DS2
  DS2 -->|"F26 local log read"| P4
  P5 -->|"F27 local log write"| DS4
  DS4 -->|"F28 read-only mount"| P7
```

In `ESP32` mode the board joins the laptop hotspot and connects to `192.168.137.1:18883`. `src/relay.py` passes the still encrypted bytes to Mosquitto, so TLS in flow `F1` runs from the board to the broker. The relay holds no keys, listens only in `ESP32` mode, allows 4 connections in total and 2 per address, accepts only the MAC address of the board (from `.local/esp32_mac.txt`; without that file every address is accepted) and passes on only connections that start with a TLS handshake. On the same port it answers the time request of the board (`F19`): the board sends `T` and 16 random bytes and gets them back with the Unix time in milliseconds. The board no longer uses internet NTP. The simulator of zone A has its own certificate `sensor01-sim`; the board keeps `CN=sensor01`.

Since 30 December 2026 no two services share a certificate: the VM log shipper uses `logshipper-vm`, the Windows log shipper `logshipper`, the Control Panel `panel` and Node-RED `dashboard`.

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
- **A12** Physical ESP32-S3 + DHT22 + DHT11 node (`Amjad`)

Diagram elements for the board: `1.0`, `D1` and `E3` belong to `A12`; `10.0` and `11.0` to `A3`.

---

## Parts B & C: STRIDE per Element & MTSFB 5×5 Threat / Risk Register

**MTSFB Table 13 Risk Scale (`Risk = L × I`):** `1–4 Very Low`, `5–9 Low`, `10–12 Medium`, `15–16 High`, `20–25 Very High`.  
**MTSFB Clause 8.3 Treatment Options:** `Reduce`, `Avoid`, `Transfer`, `Retain` (retained risks require documented justification and risk-owner sign-off).  
**MTSFB Clause 5 Threat Mapping:** Contextual mappings to `MCMC MTSFB TC GXXX:2026 Clause 5` (`T-Sec-1` DoS/availability disruption, `T-Sec-2` firmware/update exposure, `T-Sec-3` weak defaults/auth/access misconfiguration, `T-Sec-4` communications interception/manipulation; `T-Saf-2` sensor manipulation, `G13`).  
**LINDDUN (privacy):** greenhouse temperature and humidity telemetry holds no personal data, so it has no LINDDUN rows. The admin and audit logs (`A9`, `A10`, `A11`) hold account names and IP addresses; this is the only personal data. PDPA 2010 is used as the privacy benchmark under SSP control 7 (the Act regulates commercial transactions; an academic testbed is none). The rows below are not numbered threats and are not in the register totals.

| LINDDUN category | What can happen with the admin and audit logs | Control in place | What remains | MTSFB |
|---|---|---|---|---|
| Linking | Events with the same account name or IP address are joined into an activity history of one person | Only `secadmin` and `auditor` read the log files on the VM; `operator` is refused on `auth.log` and `onem2m.json` and sees security events in a read-only Grafana dashboard | The joining is needed for audit (`SR-10`) | `T-P-2` |
| Identifying | A named account or an address points to a team member | Same access limits; web pages on `127.0.0.1` only | Accounts are named on purpose, for accountability (`G05`) | `T-P-2` |
| Data disclosure | Someone without permission reads the logs or a backup | Grafana and Node-RED logins, InfluxDB on a private network, encrypted backups (`G08`) | The VM disk is not encrypted | `T-P-2` |
| Non-compliance | Logs are kept longer than needed | InfluxDB `security` bucket 30 days; laptop log archive and backup copies 30 days; nginx access log and journal 30 days; `auth.log` and `fail2ban.log` 4 weekly files (`SR-06`) | The laptop archive is pruned only while the Control Panel is used; `mosquitto.log` on Windows is rotated only at lab start and stop (archives deleted after 30 days) | `T-P-7` |

| ID | DFD Element | STRIDE | Assets | Threat Scenario & MTSFB Clause 5 | L | I | Initial Score & Band | Clause 8.3 Treatment & Mitigation | SR / Lab | Residual (After) | Owner |
|---|---|---|---:|---|---:|---:|---|---|---|---|---|
| **G01** | `F1` MQTT Telemetry / `2.0` Mosquitto | **S** | A1, A6 | Rogue client impersonates `sensor01` or publishes to another sensor's topic (`T-Sec-3`) | 4 | 4 | **16 (High)** | **Reduce:** Unique EC P-256 mTLS certs (`:8883`), `:1883` closed, per-device topic ACL & CRL; private keys encrypted on the laptop (PKCS#8, AES-256, password under Windows DPAPI) | SR-01, SR-02, SR-03 / Lab 3 | 2×4 = **8 (Low)**. Controls hold. Private keys on the laptop are encrypted, except `broker.key`. The team setup package still holds unencrypted copies; 1×4 = 4 once they are gone. A program running as the same user can still use the keys. No hardware secure element. | Dasuki |
| **G02** | `F5` oneM2M Request / `5.0` Nginx | **S** | A1, A5 | Attacker spoofs `X-M2M-Origin` header to read or write another AE's resources (`T-Sec-3`) | 4 | 4 | **16 (High)** | **Reduce:** Nginx `:8443` mTLS binds client-cert `CN` to `X-M2M-Origin` (`403` on mismatch); `:7579` blocked externally | SR-02, SR-05 / Lab 5 | 1×4 = **4 (Very Low)**. nginx binds the certificate CN to the originator. | Dasuki |
| **G03** | `F1`, `F5` Data Flows | **T** | A2 | Attacker on host-only/IoT LAN intercepts and alters telemetry payloads in transit (`T-Sec-4`) | 4 | 4 | **16 (High)** | **Reduce:** TLS 1.2/1.3 mTLS on `:8883` and `:8443`; `src/bridge.py` schema/bounds validation & Node-RED `implausible-value` alert | SR-02, SR-03, SR-10 / Labs 3, 5, 7 | 2×4 = **8 (Low)**. TLS on both links. A compromised authorised sensor can still send plausible values. The two-sensor comparison (`SR-13`) runs since 30 December 2026, tested live with crafted readings. Reviewed by the risk owner on 30 December 2026 with the ESP32 running, values unchanged (recorded by Abdul Guddus Tariq, Context & Risk Lead). | Amjad |
| **G04** | `1.0` Sensor / Updater State | **T** | A4 | Attacker installs tampered or older vulnerable firmware/config package (`T-Sec-2`) | 3 | 5 | **15 (High)** | **Reduce:** ECDSA SHA-256 signature verification prior to parsing + persistent anti-rollback version state (`src/updater.py`) | SR-09 / Lab 3 | 2×5 = **10 (Medium)**. Signature and anti-rollback work. The version state is a file; no eFuse or Secure Boot. The ESP32 hardware now runs, without Secure Boot. Reviewed by the risk owner on 30 December 2026 with the ESP32 running, values unchanged (recorded by Abdul Guddus Tariq, Context & Risk Lead). In real production there would be a locked enclosure, Secure Boot and flash encryption. Accepted by the risk owner Dasuki Bin Luqman, 25 December 2026 (recorded by Abdul Guddus Tariq, Context & Risk Lead). | Dasuki |
| **G05** | `E1` Admin / `7.0` Monitoring | **R** | A9, A10 | Administrator or operator denies performing a configuration or SSH change (`T-Sec-3`) | 3 | 3 | **9 (Low)** | **Reduce:** Named RBAC accounts (`secadmin`, `operator`, `auditor`), SSH key-only logging, `greenhouse-logshipper.service` -> InfluxDB (`30d`); `sudo` commands recorded as `admin_command`; hash-chained event archive on the laptop (30 days) | SR-04, SR-10 / Labs 4, 7 | 1×3 = **3 (Very Low)**. Named accounts, `ssh_login` and `admin_command` events, and a hash-chained log archive on the laptop that the VM cannot reach. A person with full access to the laptop could rewrite the chain; it records only while the Control Panel runs. | Tariq |
| **G06** | `6.0` Mobius CSE / `D4` Nginx Log | **R** | A5, A10 | Unauthorized or unattributed ACP modification alters access rights (`T-Sec-3`) | 3 | 4 | **12 (Medium)** | **Reduce:** Explicit `/admin-acp` & `/telemetry-acp`, structured `/var/log/nginx/onem2m.json`, Mobius ACP-change subscription -> critical `acp-changed` alert (`0.243 s`) | SR-05, SR-10 / Labs 5, 7 | 1×4 = **4 (Very Low)**. ACP changes are logged and alerted. | Dasuki |
| **G07** | `F1`, `F5` Data Flows | **I** | A1, A2 | Passive eavesdropper sniffs plaintext telemetry or credentials on `:1883` / `:7579` (`T-Sec-4`) | 4 | 3 | **12 (Medium)** | **Reduce:** Close plaintext `:1883`, UFW-block `:7579`, enforce mTLS on `:8883` & `:8443`, keep `ca.key` encrypted and only on the laptop | SR-02, SR-07 / Labs 3, 5 | 1×3 = **3 (Very Low)**. MQTT and oneM2M are TLS only. The web pages listen on `127.0.0.1` only; Grafana and Node-RED are reached through an SSH tunnel. Reviewed by the risk owner on 30 December 2026 with the ESP32 running, values unchanged (recorded by Abdul Guddus Tariq, Context & Risk Lead). | Dasuki |
| **G08** | `D3` MySQL / `D5` InfluxDB / Backups | **I** | A8, A10 | Unauthorized user reads database dumps, `.env` secrets, or security logs (`T-Sec-3`) | 3 | 4 | **12 (Medium)** | **Reduce:** MySQL loopback (`127.0.0.1:3306`), InfluxDB internal Docker network (`private`), `.env` `0600`, `backup.sh` backup files `0640` in a `0750` folder, zero secrets in Git; Mobius uses the MySQL account `mobius`, limited to `mobiusdb` (30 December 2026); backups encrypted on the VM (OpenSSL CMS, AES-256-GCM, private key only on the laptop), copies on the laptop (30 days); `operator` refused on `auth.log` and `onem2m.json` (`0640`), `auditor` may read | SR-06, SR-07, SR-08 / Labs 4, 7 | 1×4 = **4 (Very Low)**. MySQL loopback, InfluxDB private. Backups are encrypted and the VM cannot decrypt them. Restore into scratch targets tested; restore over live data not tested. The VM disk is not encrypted. | Amjad |
| **G09** | `2.0` Mosquitto / `3.0` Bridge / `5.0` Nginx | **D** | A3, A6 | Compromised node floods telemetry or SSH brute-force exhausts gateway availability (`T-Sec-1`) | 4 | 4 | **16 (High)** | **Reduce + Partial Retain:** UFW host-only segmentation, `fail2ban` sshd jail (`30m`), Node-RED Welford z-score `rate-anomaly` (`58.001 s`) + `brute-force` alerts, layered CRL revocation (`6.35 s`); Mosquitto limits, bridge 1 message/s per device (burst 10), nginx 10 requests/s and 10 connections per certificate (`429`), container memory limits | SR-08, SR-10, SR-12 / Labs 4, 7 | 2×4 = **8 (Low)**. Connection, size, queue and memory limits in Mosquitto; rate limit per device in the bridge; rate and connection limits in nginx; container memory limits. One VM. A flooding device loses its own real readings too. Accepted by the risk owner Fadhil 'Imran bin Abd. Ghani, 25 December 2026 (recorded by Abdul Guddus Tariq, Context & Risk Lead). Reviewed by the risk owner on 30 December 2026 with the ESP32 running, values unchanged (recorded by Abdul Guddus Tariq, Context & Risk Lead). | Fadhil |
| **G10** | `D3` MySQL / `D5` InfluxDB | **D** | A8, A10 | Unbounded telemetry/log growth fills VM storage (`T-Sec-3`) | 3 | 4 | **12 (Medium)** | **Reduce:** InfluxDB `security` bucket 30-day retention (`720h0m0s`), logrotate, daily `backup.sh` (systemd timer) with 30-day pruning, disk usage in the Control Panel; VM disk check every 60 s, Node-RED `disk-full` alert; Mobius `cin` made by the bridge and by the test scripts expire after 30 days | SR-06 / Lab 7 | 1×4 = **4 (Very Low)**. 30-day retention, daily backups. `disk-full` alert from 80 %, critical from 90 %. Log rotation failed on 24 and 25 December, repaired on 25 December. nginx access log and journal 30 days, `auth.log` and `fail2ban.log` 4 weekly files. `mosquitto.log` on Windows is rotated at lab start and stop, archives deleted after 30 days; deletion of expired `cin` was not observed. | Amjad |
| **G11** | `3.0` Python Bridge / `6.0` Mobius | **E** | A5, A7 | Compromised bridge abuses credentials to delete resources or modify ACPs (`T-Sec-3`) | 3 | 5 | **15 (High)** | **Reduce:** Scoped `Cbridge` ACP (create telemetry only; `DELETE` & ACP `PUT` return `403/4103`), Windows bridge runs with normal user rights | SR-04, SR-05 / Labs 4, 5 | 1×5 = **5 (Low)**. The ACP holds. On Windows the bridge runs with the normal rights of the signed-in user. Accepted by the risk owner Dasuki Bin Luqman, 25 December 2026 (recorded by Abdul Guddus Tariq, Context & Risk Lead). | Dasuki |
| **G12** | `7.0` Grafana & Node-RED / `6.0` Mobius / `8.0` Control Panel | **E** | A5, A9 | Read-only viewer (`operator`/`auditor` or `Cdashboard`) modifies dashboards, flows, or Mobius data (`T-Sec-3`) | 3 | 4 | **12 (Medium)** | **Reduce:** Default-deny Mobius ACPs (`Cdashboard` write -> `403/4103`), Grafana RBAC (`operator` edit -> `403`, anon -> `401`), Node-RED `adminAuth` (`401`), Control Panel refuses requests with a foreign `Host` or `Origin` (`403`) | SR-04, SR-05 / Labs 5, 7 | 1×4 = **4 (Very Low)**. Grafana RBAC, Node-RED login, Mobius default deny. All web pages are on loopback. The panel refuses requests with a foreign `Host` or `Origin` (`403`). | Dasuki |
| **G13** | `1.0` Physical Sensor Node (`A12`) | **T** | A2, A12 | Physical tampering with probe (e.g., heating element/ice) injects plausible but false readings (`T-Saf-2`) | 3 | 4 | **12 (Medium)** | **Retain (with Compensating Controls):** Currently **Retained** for the supervised lab testbed: tampering needs physical access to the sensors, and a tamper-proof enclosure is outside the scope of the testbed. Compensating controls: `implausible-value` (`<-10`/`>60 °C`) and the DHT22 + DHT11 disagreement check (`sensor-mismatch`, `SR-13`), which runs since 30 December 2026 and was tested with crafted readings only, not with a heated or cooled real sensor. Reviewed by the risk owner on 30 December 2026 with the ESP32 running, values unchanged (recorded by Abdul Guddus Tariq, Context & Risk Lead). **Risk Owner Sign-Off:** *Abdul Guddus Tariq (Context & Risk Lead), 22 Dec 2026.* | SR-10, SR-13 / Lab 7 & Hardware | 2×4 = **8 (Low)**. Retained, signed off by the Risk Owner on 22 December 2026 (unchanged). The enclosure of this project is cardboard and does not protect the board; in real production there would be a locked enclosure, Secure Boot and flash encryption. | Tariq |
| **G14** | `D1` Device Flash / Key Store | **I** | A1, A12 | Physical extraction of device private key from stolen sensor node (`T-Sec-3`) | 3 | 5 | **15 (High)** | **Reduce (revocation) and retain (no flash encryption):** layered CRL revocation (`scripts/manage_crl.py` -> Mosquitto `:8883` + Nginx `:8443`), ACL/ACP removal, replacement certificate; ESP32 Flash Encryption + Secure Boot V2 in real production only | SR-01, SR-12 / Labs 3, 7 | 3×5 = **15 (High)**. The physical node now runs (30 December 2026); its key was made on the board, flash encryption is off, and a person with the board can read the key and the hotspot password. Reviewed by the risk owner on 30 December 2026 with the ESP32 running, values unchanged (recorded by Abdul Guddus Tariq, Context & Risk Lead). Revocation limits damage (drill with the board on 30 December 2026: certificate `sensor01-esp32` revoked, new key made on the board, first reading with the new certificate 8 s after the new key; earlier simulator drill `sensor02` -> `sensor02b` 6.35 s), it does not prevent extraction. Flash Encryption, Secure Boot and an enclosure are required before field use. The enclosure of this project is cardboard and does not protect the board; in real production there would be a locked enclosure, Secure Boot and flash encryption. Accepted by the risk owner Dasuki Bin Luqman, 25 December 2026 (recorded by Abdul Guddus Tariq, Context & Risk Lead). | Dasuki |
| **G15** | `10.0` Relay / `11.0` Hotspot | **D** | A3, A12 | An unknown hotspot device uses the relay or fills its connections, or the Wi-Fi is jammed, so the board cannot send (`T-Sec-1`) | 3 | 3 | **9 (Low)** | **Reduce:** the relay accepts only the MAC address of the board, limits connections, and is open only in `ESP32` mode; WPA2/WPA3 password. In place since 30 December 2026. | SR-08 / Hardware | 2×3 = **6 (Low)**. A MAC address can be copied. Jamming cannot be prevented; it is only noticed (`sensor-stale`). Without the address file every address is accepted. | Fadhil |
| **G16** | `F19` time request | **T, D** | A2, A12 | The time answer is blocked or faked: readings stop or carry wrong timestamps (`T-Sec-4`) | 2 | 3 | **6 (Low)** | **Reduce:** the board gets its time from the relay on the laptop, not from internet NTP, and the answer must repeat the 16 random bytes of the request. In place since 30 December 2026. | SR-13 / Hardware | 1×3 = **3 (Very Low)**. The time answer is not signed. A person inside the hotspot network could fake it. | Amjad |
| **G17** | `1.0` Board / `F20` USB serial | **E, T** | A4, A12 | USB serial commands change Wi-Fi, gateway, CA or key, or start the demo attacks (`T-Sec-3`) | 2 | 4 | **8 (Low)** | **Reduce:** PIN of 8 digits for USB commands, stored as a salted hash; after 5 wrong tries a wait of 60 s. In place since 30 December 2026. | SR-01 / Hardware | 1×4 = **4 (Very Low)**. `esptool` over USB goes around the PIN. The demo attack commands stay in the firmware behind the PIN until the demo; removing them is planned after the demo. While no PIN is set, all commands work. | Dasuki |
| **G18** | `2.0` Mosquitto | **S, R** | A1, A12 | Board and simulator share `CN=sensor01`, and the broker sees the relayed board as the laptop, so messages cannot be attributed (`T-Sec-3`) | 3 | 3 | **9 (Low)** | **Reduce:** the simulator has its own certificate `sensor01-sim`; the board keeps `CN=sensor01`. Each can be revoked alone; the old simulator certificate `sensor01` is revoked. In place since 30 December 2026. | SR-01 / Lab 3 & Hardware | 1×3 = **3 (Very Low)**. The broker log tells the two apart by certificate name. The address of the board in the log is still that of the relay. | Dasuki |
| **G19** | `3.0` Python Bridge | **T** | A2 | An authorised client sends old readings again (`T-Sec-4`) | 2 | 3 | **6 (Low)** | **Reduce:** TLS stops replay by an on-path attacker. The bridge refuses readings older than 60 s, more than 10 s in the future, or not newer than the last accepted one of the same device. In place since 30 December 2026. | SR-03 / Lab 3 | 1×3 = **3 (Very Low)**. An authorised sensor can still invent new values. The last readings are kept in memory only, so after a bridge restart a replay younger than 60 s passes once. | Amjad |
| **G20** | `1.0` ESP32 Firmware | **T** | A4, A12 | No Secure Boot: a person with the board flashes own firmware with esptool over USB (`T-Sec-2`) | 3 | 5 | **15 (High)** | **Reduce (signed updates) and retain (no Secure Boot):** signed updates with rollback check on the board. The ESP32-S3 supports Secure Boot V2 and flash encryption; both stay off on this board. Justification: burning the eFuses cannot be undone, there is one board, and this is a demo testbed. | SR-09 / Hardware | 3×5 = **15 (High)**, unchanged. Accepted by the risk owner Dasuki Bin Luqman, 30 December 2026 (recorded by Abdul Guddus Tariq, Context & Risk Lead). The enclosure of this project is cardboard and does not protect the board; in real production there would be a locked enclosure, Secure Boot and flash encryption. | Dasuki |
| **G21** | `7.0` Monitoring Stack | **D** | A2, A10 | A silent board or sensor is not noticed (`T-Sec-1`) | 3 | 3 | **9 (Low)** | **Reduce:** `sensor-stale` after two minutes without readings, `sensor-mismatch` when the second sensor does not answer. In place since 30 December 2026. | SR-13 / Lab 7 | 1×3 = **3 (Very Low)**. A silent board is noticed, not prevented. | Fadhil |

`G15` to `G21` were added on 30 December 2026 for the ESP32 path. Fixes approved by Tariq, 30 December 2026. Values and owners agreed by the team, 30 December 2026 (recorded by Abdul Guddus Tariq, Context & Risk Lead).

**Whole register after treatment (`G01` to `G21`, 21 threats):**

| Residual band | Count | Threats |
|---|---:|---|
| High | 2 | `G14`, `G20` |
| Medium | 1 | `G04` |
| Low | 6 | `G01`, `G03`, `G09`, `G11`, `G13`, `G15` |
| Very Low | 12 | `G02`, `G05`, `G06`, `G07`, `G08`, `G10`, `G12`, `G16`, `G17`, `G18`, `G19`, `G21` |

Residual values of `G01` to `G14` were reassessed on 25 December 2026 against the running system. Recorded acceptances (all recorded by Abdul Guddus Tariq, Context & Risk Lead): `G04`, `G11` and `G14` by the risk owner Dasuki Bin Luqman, 25 December 2026; `G09` by the risk owner Fadhil 'Imran bin Abd. Ghani, 25 December 2026; `G20` by the risk owner Dasuki Bin Luqman, 30 December 2026. `G13` is retained, signed off by its risk owner on 22 December 2026.

### Reasons for the likelihood and impact values

The levels are those of MTSFB Table 9 (likelihood: 1 very little chance, 2 relatively little, 3 able, 4 probably) and Tables 10 to 12 (impact: 3 moderate, 4 major, 5 severe). There is no actuator, so no threat has a safety consequence in this testbed; impact is judged on confidentiality (C), integrity (I), availability (A) and, for the logs, privacy (P). Impact is the same before and after treatment.

| ID | Why this likelihood (initial → residual) | Why this impact |
|---|---|---|
| `G01` | 4: the baseline broker accepted anonymous clients. 2: needs a stolen key or code running as the laptop user | 4 I: forged readings are stored and shown as real |
| `G02` | 4: at baseline one header was enough. 1: nginx refuses an originator that differs from the certificate CN | 4 C, I: another AE's resources can be read and written |
| `G03` | 4: plaintext on the network at baseline. 2: TLS on the links; an authorised sensor can still send false values | 4 I: the advice to the operator would rest on altered data |
| `G04` | 3: needs a way to hand the device or updater a package. 2: signature and rollback checks; the version state is a file | 5 I, A: the attacker's code or configuration runs |
| `G05` | 3: needs only an unrecorded change by a user. 1: named accounts and recorded events | 3 I: the record of who did what is lost; readings are not changed |
| `G06` | 3: needs a credential that may change ACPs. 1: ACP changes are limited and alerted | 4 C, I: access rights to all data can be widened |
| `G07` | 4: any host on the network could subscribe at baseline. 1: TLS only on the network | 3 C: climate readings are of low sensitivity; credentials could be seen |
| `G08` | 3: needs access to the VM or a backup file. 1: loopback and private networks, encrypted backups | 4 C, P: the whole database and the logs with account names and IP addresses |
| `G09` | 4: one host can flood or guess passwords with simple tools. 2: rate, size and connection limits, `fail2ban` | 4 A: one gateway and one VM serve every device |
| `G10` | 3: growth needs no attacker skill. 1: 30-day retention, `disk-full` alert | 4 A: a full disk stops the database and the logs |
| `G11` | 3: needs a compromised bridge first. 1: the ACP denies delete and ACP change | 5 I, A: resources and access rules could be destroyed |
| `G12` | 3: needs a read-only login and a permissive service. 1: default deny and RBAC | 4 I: dashboards, flows or stored data can be changed |
| `G13` | 3: needs a person at the sensor with simple heat or ice. 2: supervised testbed; range and two-sensor checks | 4 I: false but plausible readings lead to wrong advice |
| `G14` | 3 → 3: whoever holds the board can read the unencrypted flash; no control prevents it | 5 C, I: the device key and the hotspot password are disclosed and the device can be impersonated |
| `G15` | 3: any radio in range can jam, or join with the password. 2: WPA2/WPA3, address filter, connection limits | 3 A: readings stop until the path returns; stored data is safe |
| `G16` | 2: needs a place inside the hotspot network. 1: the answer must repeat the request's random bytes | 3 I, A: wrong or missing timestamps |
| `G17` | 2: needs the board and a USB cable. 1: PIN and wait after 5 wrong tries (`esptool` is rated in `G20`) | 4 I, A: network, CA or key settings can be replaced |
| `G18` | 3: two certificates were valid as `sensor01`. 1: separate certificate for the simulator | 3 I: a message cannot be attributed to one source |
| `G19` | 2: needs an authorised client or its key. 1: time window and order check | 3 I: old values appear as current ones |
| `G20` | 3 → 3: a person with the board and `esptool` can do it; Secure Boot is off | 5 I, A: the attacker's firmware controls the device and can use its key |
| `G21` | 3: a board or sensor can stop through power, Wi-Fi or a fault. 1: `sensor-stale` and `sensor-mismatch` | 3 A: missing readings, noticed late without the rules |

Values before (22 December 2026): G01 4, G02 4, G03 4, G04 5, G05 3, G06 4, G07 3, G08 6, G09 8, G10 6, G11 5, G12 4, G13 8, G14 8. LAN viewing (23 to 25 December) was removed on 25 December, because it used plain HTTP.

---

## Part D: Attack Tree for Highest-Rated Threat (`G01` — Spoof Sensor Telemetry, Initial Score 16)

Four threats have the highest initial score of 16 (`G01`, `G02`, `G03`, `G09`). The tree is for `G01` because it is where device data enters: a forged reading there is carried on to Mobius, InfluxDB and the dashboards.

Root attacker goal: **Inject forged telemetry into the Smart Greenhouse platform as `sensor01`**.  
Branches below are **OR** alternatives, each with **≥2 leaves**, with the **cheapest attacker path** highlighted (pre-hardening: unauthenticated plaintext `:1883`; now: take the board and read its unencrypted flash) and **a specific mitigation placed at each leaf**.

```mermaid
flowchart TD
  ROOT["GOAL: Inject Forged Telemetry as sensor01<br/>(G01 — Initial Risk 16 High)"]

  B1["OR Branch 1:<br/>Bypass Broker Auth<br/>(CHEAPEST pre-hardening)"]
  B2["OR Branch 2:<br/>Steal Valid sensor01 Key"]
  B3["OR Branch 3:<br/>Abuse Valid Identity / Broad ACL"]

  ROOT --> B1
  ROOT --> B2
  ROOT --> B3

  L1A["Leaf 1.1: Connect anonymously<br/>to plaintext TCP :1883<br/>★ CHEAPEST PATH (Lab 1 baseline)"]
  L1B["Leaf 1.2: Connect to :8883 without<br/>client cert or with self-signed CA"]
  M1A["Mitigation 1.1: Close :1883,<br/>allow_anonymous false (SR-02)"]
  M1B["Mitigation 1.2: require_certificate true,<br/>strict cafile + brute-force alert (SR-02, SR-10)"]

  B1 --> L1A --> M1A
  B1 --> L1B --> M1B

  L2A["Leaf 2.1: Copy a valid sensor key from<br/>the team setup package (not encrypted),<br/>Git repo or a backup"]
  L2B["Leaf 2.2: Physically steal device /<br/>read key from unencrypted flash or host<br/>★ CHEAPEST PATH NOW"]
  L2C["Leaf 2.3: Compromise root ca.key<br/>to mint rogue sensor01 cert"]
  L2D["Leaf 2.4: Flash own firmware over USB<br/>and use the board key (G20)"]
  M2A["Mitigation 2.1: .gitignore secrets,<br/>0600 perms, secret scan (SR-07). Setup package<br/>stays on one laptop; remove it (roadmap)"]
  M2B["Mitigation 2.2: CRL revocation (board drill 8 s).<br/>Flash Encryption: off, G14 accepted (SR-12)"]
  M2C["Mitigation 2.3: Keep ca.key encrypted on the<br/>laptop only, never on VM/containers (SR-01, SR-07)"]
  M2D["Mitigation 2.4: Signed updates only on the update path.<br/>Secure Boot off, G20 accepted. Revoke the certificate (SR-09, SR-12)"]

  B2 --> L2A --> M2A
  B2 --> L2B --> M2B
  B2 --> L2C --> M2C
  B2 --> L2D --> M2D

  L3A["Leaf 3.1: Use sensor02b cert to publish<br/>to greenhouse/sensor01/telemetry"]
  L3B["Leaf 3.2: Use dashboard/bridge cert<br/>to spoof X-M2M-Origin on Mobius"]
  M3A["Mitigation 3.1: use_identity_as_username<br/>+ per-device Mosquitto ACL + A2 alert (SR-03)"]
  M3B["Mitigation 3.2: Nginx CN=X-M2M-Origin<br/>binding (403) + Mobius ACPs (4103) (SR-05)"]

  B3 --> L3A --> M3A
  B3 --> L3B --> M3B

  style L1A fill:#fee2e2,stroke:#dc2626,stroke-width:2px,color:#7f1d1d
  style L2B fill:#fee2e2,stroke:#dc2626,stroke-width:2px,color:#7f1d1d
  style M1A fill:#dcfce7,stroke:#16a34a,color:#14532d
  style M1B fill:#dcfce7,stroke:#16a34a,color:#14532d
  style M2A fill:#dcfce7,stroke:#16a34a,color:#14532d
  style M2B fill:#dcfce7,stroke:#16a34a,color:#14532d
  style M2C fill:#dcfce7,stroke:#16a34a,color:#14532d
  style M2D fill:#dcfce7,stroke:#16a34a,color:#14532d
  style M3A fill:#dcfce7,stroke:#16a34a,color:#14532d
  style M3B fill:#dcfce7,stroke:#16a34a,color:#14532d
```

---

## Part E: Measured Baseline vs. Hardened Validation (Testbed Evidence)

The tests in this table were run only on the local host-only testbed (`192.168.56.1` / `192.168.56.10`); evidence is under git-ignored `.local/evidence/`.

| Threat | Test Performed (Command / Steps) | Result on Baseline (Lab 1) | Result Now (Hardened Labs 3–7) | Control That Made the Difference |
|---|---|---|---|---|
| **G01 / G07** | Probe `192.168.56.1:1883` anonymous sub/pub & connect `:8883` without cert / wrong CA (`scripts/verify-mqtt.py`) | `:1883` accepted anonymous wildcard sub (`greenhouse/#`), plaintext JSON readable, anonymous `99.9 °C` stored in Mobius | `:1883` refused (`plaintext_1883_closed: true`); `:8883` rejects missing cert & wrong CA (`verify-mqtt.py` **PASS**); A1 `tls_failure` ingested in `0.383 s` | Mosquitto mTLS `:8883`, `:1883` closed, EC P-256 SKI/AKI PKI (Lab 3) |
| **G01** | Publish as `sensor01` cert to `greenhouse/sensor02b/telemetry` (`scripts/verify-mqtt.py` & Lab 7 A2) | `sensor01` injected `temperature: -40, hum: 150` into `sensor02` container (`HTTP 200 / RSC 2000`) | Broker blocks cross-topic publish (`Denied PUBLISH`), own-topic succeeds; A2 `brute-force` alert fires in **`0.552 s`** | `use_identity_as_username true` + per-device `deploy/broker/acl` + Node-RED rule (Labs 3, 7) |
| **G02** | Send `POST` to `:7579` directly and to `:8443` with `bridge.crt` + `X-M2M-Origin: Cfake` (`scripts/verify-platform.py` & Lab 7 A4) | Direct `:7579` POST with `X-M2M-Origin: Cattacker` succeeded (`HTTP 201 / RSC 2001`) | `:7579` denied externally by UFW (`TimeoutError`); Nginx `:8443` returns `403` on CN/origin mismatch & `400` without client cert; A4 `brute-force` alert in **`2.035 s`** | UFW segmentation + Nginx mTLS `CN`-to-`X-M2M-Origin` map (Labs 4, 5, 7) |
| **G12** | Attempt `dashboard` create & `bridge` delete on `/Mobius/sensor01/telemetry` (`scripts/verify-platform.py`), plus `operator` Grafana edit | Anonymous read (`HTTP 200 / RSC 2000`) and create (`HTTP 201 / RSC 2001`) succeeded | Mobius denies unauthorized create/delete (`HTTP 403 / RSC 4103`, `cse_denied` logged in `0.999 s`); Grafana `operator` edit returns `403`; Node-RED unauth returns `401` | Explicit Mobius `/admin-acp` & `/telemetry-acp` default-deny + Grafana/Node-RED RBAC (Labs 5, 7) |
| **G04** | Feed signed v2, tampered v3, replayed v2, rollback v1, valid v3 across process restarts (`src/updater.py`) | Not tested at baseline (no Lab 1 evidence) | **5/5 PASS**: accepts valid v2 & v3, rejects tampered v3 (`invalid signature` before JSON parse), rejects replay v2 and rollback v1 | ECDSA SHA-256 signature verification + persistent monotonic version state (Lab 3) |
| **G05 / G09 / G14** | Run SSH password brute-force (Lab 7 A7), telemetry flood (A3), and revoke `sensor02` cert (`scripts/manage_crl.py --revoke sensor02`) | Attacks not tested at baseline. Pre-hardening VM state only: `nmap` open ports, Lynis **59**, no `fail2ban`, no CRL, no rate detection | Lynis improved (**59 → 63**), `fail2ban` bans attacker (`fail2ban_ban` `0.277 s`, `brute-force` `< 1 s`), A3 Welford `rate-anomaly` fires in **`58.001 s`**, `sensor02` rejected on Mosquitto `:8883` & Nginx `:8443` (`HTTP 400`), `sensor02b` recovered in **`6.35 s`** | Hardened SSH + `fail2ban` + Welford z-score + layered CRL revocation (Labs 4, 7) |

**ESP32 board, 30 December 2026, live system.** None of these were tested at baseline.

| Threat | Test Performed | Result Now | Control |
|---|---|---|---|
| **G07** | Capture of the board traffic on the hotspot | TLS 1.2 with client certificate, no readable values | mTLS from board to broker |
| **G03 / G13** | USB command `attack fake` (three 99.9 °C readings) | `implausible-value` alert | Node-RED range rule |
| **G01** | USB command `attack topic` (writes to the topic of `sensor02b`) | Denied by the ACL five times, `brute-force` alert | Per-device ACL |
| **G09** | USB command `attack flood` (20 messages/s for 30 s) | `rate-anomaly` (612 messages/min) after 48 s, in a second run (567 messages/min) after 28 s, and again with `greenhouse-5` (615 messages/min); the bridge dropped most; `sensor02b` not affected | Rate limit in the bridge, Node-RED |
| **G13** | Crafted `sensor01` readings, 24.2 °C and 29.2 °C on the two sensors | `sensor-mismatch` alert; no alert on normal readings. A humidity disagreement also raised the alert (`.local/evidence/report-2026-12-30/sensor-mismatch.txt`). A heated or cooled real sensor was not tested | `SR-13` comparison |
| **G04** | Over USB: changed manifest, other signing key, versions 2 and 3 again, changed image, then version 4 and version 4 again (`.local/evidence/esp32-2026-12-30/lab3-signed-board-update.json`) | Version 4 installed; the six other attempts refused (invalid signature, rollback, image does not match the manifest) | Signed update with version check |
| **G15 / G16** | Time request and TLS start on the relay from a device that is not the board (`.local/evidence/g15-g19-2026-12-30/relay-certificates-bridge.txt`) | No time answer; TLS connection aborted | Relay MAC address filter |
| **G17** | USB commands on a locked board, wrong PINs, hardware reset during the wait (`.local/evidence/g15-g19-2026-12-30/usb-pin.txt`) | Commands refused; 60 s wait after 5 wrong PINs, kept across the reset | USB PIN |
| **G18** | Connect with the old certificate `sensor01` and with `sensor01-sim` (`relay-certificates-bridge.txt`) | Old certificate refused, `sensor01-sim` accepted | Separate certificate, CRL |
| **G19** | Four readings to the bridge: 2 minutes old, 5 minutes ahead, new, the same again (`relay-certificates-bridge.txt`) | 3 of 4 refused | Freshness and order check |

**Repeat on 25 December 2026, 01:17 to 01:18 (+08:00), live system.** All 10 Defense Checks passed (34.8 s):
- MQTT refused: no certificate, untrusted CA, revoked certificate (HTTPS `400`). ACL mismatch denied.
- Origin mismatch `403`. ACP denied `403/4103`. Port `7579` timeout.
- Invalid JSON dropped by the bridge. `99.9 °C` raised `implausible-value`. 25 of 25 burst publishes denied, with a `brute-force` alert.
- After LAN viewing was removed and the bridge lost its administrator rights, all 10 Defense Checks passed again on 25 December 2026, 02:34 to 02:35 (34.9 s). `8788`, `3000` and `1880` are not reachable from the network address of the laptop, from `192.168.56.1` or from the VM. The Control Panel answers `403` to a foreign Host header.

**Limits, backups, keys and logs, 25 December 2026, 02:53 to 02:59 (+08:00), live system.**
- Flood: of 393 valid `sensor01` messages in 75 s the bridge dropped 324; `sensor02b` was not affected. A 20,000 byte packet ended the connection. 12 of 45 extra connections were refused. 253 of 300 fast HTTPS requests got `429`; the bridge forwarded with 0 rejected.
- Restore of the newest backup into a scratch database and bucket: 19 tables, 129,094 rows and 286,350 values equal. Scratch data removed. Old unencrypted backups converted (checksums equal) and removed.
- A file filled the disk to 84 %: `disk-full` alert in the Control Panel after 46 s. File removed.
- `archive.py verify` found a changed line in a copy of the log archive.

Also observed: anonymous Grafana `/api/org` and Node-RED `/flows` return `401`. sshd: no root login, no password login, `MaxAuthTries 3`, `AllowGroups sudo operator auditor`. UFW: default deny incoming, `22` and `8443` only from `192.168.56.1`. MySQL on `127.0.0.1`, MQTT `1883` closed. CRL valid until 30 March 2027 (updated 30 December 2026). VM clock synchronized by NTP.

---

## Part F: Secure-by-Default Design Review

| # | Secure-by-Default Principle | Current System Status | Evidence / Remaining Gap & Plan |
|---|---|---|---|
| 1 | **No universal or default credentials anywhere** (devices, gateway, Mobius, dashboard, Grafana) | **PASS** | Unique per-device EC P-256 certs (`sensor01-sim`, `sensor02b`, `bridge`, the board's own certificate with `CN=sensor01`, `dashboard` for Node-RED, `panel` for the Control Panel, `logshipper` for the Windows log shipper, `logshipper-vm` for the VM log shipper, `admin`); since 30 December 2026 no two services share a certificate; Mobius uses the MySQL account `mobius`, limited to `mobiusdb`; unique random credentials generated in `0600` `.env` and `/etc/greenhouse/mobius-secret.json`; SSH key-only; no defaults in Git. |
| 2 | **Every plaintext port is closed, not just unused** (`1883`, `7579` external, HTTP dashboards) | **PASS** | Mosquitto `:1883` and `:8884` closed; UFW blocks `:7579` externally; nginx `:80` default site removed; MySQL `:3306` loopback; InfluxDB `:8086` on the Docker `private` network. The Control Panel, Grafana and Node-RED listen on `127.0.0.1` only, so their HTTP does not reach a network. |
| 3 | **Deny by default in broker ACLs, oneM2M ACPs, and host firewalls** | **PASS** | Mosquitto `allow_anonymous false` + per-device ACL; Mobius `/admin-acp` & `/telemetry-acp` return `403 / 4103` by default; UFW `default deny incoming` allowing only `22/tcp` and `8443/tcp` from `192.168.56.1`. |
| 4 | **Updates are signed and the device rejects rollback** | **PARTLY** | The config updater `src/updater.py` verifies the ECDSA SHA-256 signature before parsing JSON and rejects rollback (`5/5` live tests passed). The board checks signature, version and hash of its firmware updates since 30 December 2026 (`scripts/update_esp32.py`). Secure Boot is off, so USB flashing goes around it (`G20`). |
| 5 | **Only the minimum personal data is collected; retention is defined** | **PASS** | Telemetry stores only numeric `temperature`, `humidity`, `device_id`, and UTC timestamp (no personal data). Only the admin and audit logs hold personal data (account names, IP addresses; see the LINDDUN table). InfluxDB `security` bucket enforces `720h0m0s` (30-day) retention; the laptop log archive and backup copies are kept 30 days; `deploy/monitoring/backup.sh` runs daily from `greenhouse-backup.timer` and prunes backups older than 30 days. nginx access log and journal are kept 30 days, `auth.log` and `fail2ban.log` 4 weekly files; `mosquitto.log` on Windows is rotated at lab start and stop, archives deleted after 30 days (`.local/evidence/report-2026-12-30/retention.txt`, `log-rotation.txt`). |
| 6 | **The system fails safe when connectivity or verification fails** | **PASS** | System is advisory-only (no actuators, so disconnect cannot cause unsafe physical actuation). TLS handshake failure, CRL revocation, CN-origin mismatch, or invalid update signature fail **closed** (connection/update rejected and logged; existing valid state preserved). `src/bridge.py` drops invalid payloads without crashing and reconnects cleanly. |

**Open tasks for the project plan:**
- Remove the demo attack commands from the firmware after the demo (`G17`).
- Build the cardboard enclosure.
- Sign the time answer of the relay (`G16`).
- For real production: locked enclosure, Secure Boot V2 and flash encryption (`G14`, `G20`). On this board Secure Boot and flash encryption stay off.
- Test from a second hotspot device which laptop ports are reachable.

---

## Section 8: Lab 6 Reflection Questions

1. **Which trust boundary in your system carries the most threats, and why?**  
   **The boundary of the physical device location (`TB1`), where data leaves the device over the hotspot (`TB5`) to the gateway (`TB2`).** Counting the threats that act on the device itself, on the device data path or on the gateway element that receives it gives 12 of 21: `G01`, `G03`, `G04`, `G07`, `G09`, `G13`, `G14`, `G15`, `G16`, `G17`, `G18`, `G20`. Both High residual risks (`G14`, `G20`) are among them. The reason is that the device side is where an attacker can hold the hardware or be near the radio, and where identities are presented to the system; the other boundaries are reached only through the laptop or an SSH account.

2. **Choose one threat you decided to retain. Justify it in terms of likelihood, impact, and cost.**  
   We retained **`G13` (Physical sensor manipulation — post-treatment residual `2 × 4 = 8 Low`)** during the supervised-bench phase (signed off by Risk Owner Tariq, 22 December 2026). Reviewed by the risk owner on 30 December 2026 with the ESP32 running, values unchanged (recorded by Abdul Guddus Tariq, Context & Risk Lead). *Likelihood* is low (`L=2`) because the testbed operates inside a supervised laboratory/host environment rather than an unattended commercial greenhouse. *Impact* is moderate-to-high (`I=4`) on advisory crop decisions, though no physical safety hazard exists because there are no automated actuators. *Cost* of tamper-proof industrial enclosures, sealed conduit, and hardware tamper switches exceeds the project budget at this stage. The enclosure of this project is cardboard and does not protect the board; in real production there would be a locked enclosure, Secure Boot and flash encryption. Instead we apply low-cost compensating controls (`implausible-value` bounds alerting in Lab 7, plus DHT22 + DHT11 disagreement detection `SR-13`, deployed on 30 December 2026 for the ESP32 node and tested live with crafted readings).

3. **How did the validation tests change your likelihood ratings?**  
   Baseline Lab 1 tests confirmed that without controls, spoofing (`G01`, `G02`), tampering (`G03`), and sniffing (`G07`) had **High likelihood (`L=4`)** because any host on the LAN could subscribe/publish anonymously on `:1883` and spoof `X-M2M-Origin` on `:7579` with a single command. After deploying mTLS, per-device ACLs, Nginx CN-to-origin binding, explicit Mobius ACPs, signed updates, and `fail2ban`, repeating the exact attacks (`verify-mqtt.py`, `verify-platform.py`, `updater.py`, and Lab 7 A1–A7) produced 100% deterministic rejection and sub-second-to-58 s detection. That measured evidence reduced likelihood from `L=3..4` down to `L=1..3`. `G01` and `G03` go from **High 16** to **Low 8**, `G02` from **High 16** to **Very Low 4** (reassessed on 25 December 2026). `G09` (DoS) is at `L=2` with the limits in the broker, bridge and nginx. `G14` (physical key theft) is at `L=3`: the keys are files.

4. **Which threats will your security dashboard in Lab 7 need to detect, given that you cannot fully prevent them?**  
   Preventive controls cannot stop an attacker who steals a legitimate sensor's private key (`G14`), floods telemetry from a valid certificate (`G09`), physically manipulates a probe within valid auth (`G13`), probes exposed auth endpoints repeatedly (`G01`/`G02`/`G09`), or abuses an admin credential to alter Mobius ACPs (`G06`). Accordingly, our Lab 7 security dashboard monitors and alerts on:
   - **Message-rate anomalies (`G09`, `G14`)**: Welford z-score `rate-anomaly` (measured TTD `58.001 s` in A3).
   - **Implausible telemetry (`G03`, `G13`)**: Range check outside `[-10, 60] °C` (`implausible-value`, `< 1 s` in A6).
   - **Disagreement of the two board sensors (`G13`)**: `sensor-mismatch` after 3 readings (deployed 30 December 2026). A silent sensor raises `sensor-stale` (`G21`).
   - **Auth/ACL/origin/SSH brute-force probes (`G01`, `G02`, `G09`, `G12`)**: Rolling 5-in-60s `brute-force` alerts (`0.552 s` A2, `2.035 s` A4, `< 1 s` A7) + `fail2ban_ban` (`0.277 s`) and `tls_failure` (`0.383 s`). `fail2ban` does not cover the Grafana and Node-RED login pages.
   - **Unauthorized ACP changes (`G06`, `G11`)**: Real-time Mobius subscription `acp-changed` critical alert (`0.243 s` in A5).
   - **Disk exhaustion (`G10`)**: `disk-full` warning from 80 %, critical from 90 % (46 s in the 25 December test).
   - **Administrative changes (`G05`)**: `ssh_login` and `admin_command` events.

<!-- live-checkpoint -->
Checked on 25 December 2026, ESP32 status updated on 30 December 2026. Measured results are kept as recorded on their test dates. Current state: `STATE.md`.
<!-- /live-checkpoint -->
