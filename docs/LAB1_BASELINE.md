# Lab 1 — Insecure Baseline Testbed, Findings Table & Reflections

**Course:** IIB20804 IoT Application Security — Smart Greenhouse Temperature & Humidity Monitoring System  
**Baseline Execution Date:** 16 December 2026 (isolated host-only testbed prior to Lab 3–7 hardening)  
**Testbed:** Windows 11 Host (`192.168.56.1`, Mosquitto 2.1.4 at the 16 Dec 2026 baseline run; the current host runs 2.1.2) + Ubuntu 24.04.5 Server VM (`192.168.56.10`, `3072 MB RAM / 4 vCPU` at that run; 2048 MB / 3 vCPU since 24 December 2026, Mobius 3.0.1 + MySQL 8)

> **Scope & Honesty Note:** Per project rules, two Python random-data sensor simulators (`sensor01`, `sensor02`) represent the device tier during the software rebuild (the physical ESP32-S3 + DHT22 + DHT11 node has run as `sensor01` since 30 December 2026, after this baseline). All baseline evidence was captured on the isolated VirtualBox host-only network (`192.168.56.0/24`) under git-ignored `.local/evidence/lab1-baseline/`. Structured JSON logs and `nmap` pre-hardening scans document every baseline flow and attack; the Wireshark capture, the terminal screenshots and the full port scans were not taken on 16 December. They were made on 30 December 2026 on a recreated insecure setup (section "Baseline recreated on 30 December 2026") and are always marked with that date.

---

## 1. Lab 1 Insecure Baseline Architecture

```mermaid
flowchart LR
  subgraph Devices["Tier 1 — Sensor Layer (Simulated Track)"]
    S1["sensor01<br/>src/simulator.py (LAB1_BASELINE=1)"]
    S2["sensor02<br/>src/simulator.py (LAB1_BASELINE=1)"]
  end

  subgraph Gateway["Tier 2 — Gateway & Bridge (Windows Host 192.168.56.1)"]
    MQ["Mosquitto 2.1.4<br/>Plaintext TCP :1883<br/>allow_anonymous true<br/>(deploy/broker/baseline.conf)"]
    BR["src/baseline_bridge.py<br/>No TLS, No Schema Validation<br/>Trusts MQTT Topic -> X-M2M-Origin"]
  end

  subgraph Platform["Tier 3 — oneM2M Platform (Ubuntu VM 192.168.56.10)"]
    MOB["Mobius 3.0.1 IN-CSE<br/>Plaintext HTTP :7579<br/>No ACPs (Default Open)"]
    DB[("MySQL 8<br/>127.0.0.1:3306")]
  end

  subgraph Users["Tier 4 — Users / Attacker on 192.168.56.0/24"]
    USR["curl / Python client<br/>(GET /la, POST cin)"]
    ATK["Local Attacker<br/>Anonymous sub '#', spoofed pub, spoofed X-M2M-Origin"]
  end

  S1 -->|"Plaintext MQTT :1883<br/>greenhouse/sensor01/telemetry"| MQ
  S2 -->|"Plaintext MQTT :1883<br/>greenhouse/sensor02/telemetry"| MQ
  MQ -->|"Plaintext MQTT :1883<br/>greenhouse/+/telemetry"| BR
  BR -->|"Plaintext HTTP :7579<br/>X-M2M-Origin: Csensor01/02"| MOB
  MOB --> DB
  USR -->|"Plaintext HTTP :7579"| MOB
  ATK -.->|"Eavesdrop / Inject :1883"| MQ
  ATK -.->|"Spoof Cattacker :7579"| MOB
```

### Baseline Verification Summary (Parts A–C)
- **Part A (Broker & Hello Probe):** `deploy/broker/baseline.conf` bound `listener 1883 192.168.56.1` with `allow_anonymous true`. `scripts/check-baseline.py` confirmed anonymous publish/subscribe (`greenhouse/test` → `hello`, `pass: true`) in `.local/evidence/lab1-baseline/baseline-probe.json`.
- **Part B (Two Sensor Simulators):** `scripts/check-simulators.py` recorded 6 readings from `sensor01` and `sensor02` at 5-second intervals in `.local/evidence/lab1-baseline/simulator-baseline.json` (plus end-to-end run logs `sensor01.log`, `sensor02.log`).
- **Part C (Mobius Provisioning, Bridge & `/la`):** `scripts/provision-baseline.py` created `/Mobius/sensor01`, `/Mobius/sensor01/telemetry`, `/Mobius/sensor02`, and `/Mobius/sensor02/telemetry` (`HTTP 201 / X-M2M-RSC: 2001`, no `acpi`, saved in `baseline-resources.json`). `src/baseline_bridge.py` forwarded 9 live messages with `HTTP 201 / RSC 2001` (`bridge.log`), and `/la` retrieval returned `HTTP 200 / RSC 2000` with the newest readings (`mobius-latest.json`).

---

### Deviations and later checks

- The gateway is the Windows 11 laptop (Mosquitto), not a Raspberry Pi or Ubuntu gateway: the project runs on one laptop with one server VM.
- The evidence stays in the git-ignored `.local/evidence/` folder. This repository has no `/evidence/lab1/` folder.

**Check of the hardened system, 30 December 2026** (`ESP32` mode, `.local/evidence/esp32-2026-12-30/`):

| Check | Result |
| --- | --- |
| TCP 1883 on `192.168.56.1` and `192.168.137.1` | Closed |
| Mobius 7579 from the laptop | Not reachable |
| Plain MQTT `CONNECT` to the hotspot relay | Closed without an answer |
| Scan of the laptop from the VM | First 135, 445 and 8787 (another program of the owner) answered; blocked for the lab networks since 02:58. 1883, 1880, 3000, 7579, 8788 and 18883 filtered |
| Windows firewall | On for the Public profile, off for the Domain and Private profiles |
| Ports reachable from a second hotspot device | Not tested |

### Baseline recreated on 30 December 2026

The insecure setup of 16 December no longer exists. To get the missing captures without weakening the project, the setup was built again on a separate throwaway VM (`192.168.56.20`, host-only network). It has Mosquitto 2.0.18 on 1883 with anonymous access, the same Mobius 3.0.1 without ACPs and a bridge without checks. Two simulated sensors sent readings every 5 seconds from the laptop. Difference from 16 December: broker, bridge and Mobius ran on one VM.

Evidence: `.local/evidence/lab1-recreated-2026-12-30/`.

| Sheet item | Result | File |
| --- | --- | --- |
| A1 anonymous publish and subscribe | `hello` received | `A1_hello.png` |
| B1 two sensors | Readings of `sensor01` and `sensor02` | `B1_two_sensors.png` |
| C1 bridge | `201 2001` for each reading | `C1_bridge_2001.png`, `bridge.log` |
| C2 latest reading | `200 / 2000` on `/la` | `C2_latest_reading.png` |
| Wildcard subscribe by a stranger | All topics readable | `A_sub_all.png` |
| Wireshark | Topic and values readable in the PUBLISH packet | `lab1_plain_mqtt.pcapng`, `D2_wireshark_publish.png` |
| False reading, 99.9 °C | Stored in Mobius as `Csensor01` | `A3_fake_reading.png`, `attack-injection.json` |
| False originator `Chacker` | Read `200 / 2000`, write `201 / 2001` (-40 °C stored) | `A4_false_originator.png`, `attack-false-originator.json` |
| `nmap -sV -p-` and `-p 1-10000` | Open: 22, 80, 1883, 7579 | `nmap-gateway-all-ports.txt`, `nmap-server-1-10000.txt` |

---

## 2. Section 8 — Baseline Findings Table (F1–F7)

Every finding maps to **MCMC MTSFB TC GXXX:2026** Clause 5 Threat Categories (`T-Sec-*`) and Risk/Weakness Categories (`R-Sec-*`).

| # | Finding | Evidence File(s) (`.local/evidence/...`) | MTSFB Threat / Weakness | Fixed In |
| --- | --- | --- | --- | --- |
| **F1** | Broker accepts anonymous clients (`allow_anonymous true`); any host on `192.168.56.0/24` can subscribe to wildcard topics (`#` / `greenhouse/#`) and read all telemetry without authentication. | `lab1-baseline/baseline-probe.json`, `lab1-baseline/attack-plaintext-capture.json` *(JSON capture; screenshot `A_sub_all.png` recreated on 30 December)* | `T-Sec-3` (Weak defaults, misconfigurations and open services) / `R-Sec-5` (Insecure default settings) | Lab 3 (`deploy/broker/secure.conf`, mTLS `:8883`, `allow_anonymous false`, per-device `acl`) |
| **F2** | Telemetry is transmitted in plaintext over MQTT TCP `1883` and HTTP TCP `7579`; JSON payloads (`device`, `temperature`, `hum`, `ts`) are directly readable by any passive observer on the link. | `lab1-baseline/attack-plaintext-capture.json`, `lab1-baseline/simulator-baseline.json` *(application-layer capture; Wireshark capture and PUBLISH screenshot recreated on 30 December)* | `T-Sec-4` (Adversary-in-the-middle attacks and wireless insecurity) / `R-Sec-3` (Insecure data transfer and storage) | Lab 3 (MQTT mTLS `:8883`, `:1883` closed) & Lab 5 (nginx HTTPS mTLS `:8443`) |
| **F3** | Anyone on the testbed network can publish forged sensor readings (`temperature: 99.9`, `hum: 5.0`, `injected_by: "anon-attacker"`) as `sensor01`, and the bridge stores them directly in Mobius (`HTTP 200 / RSC 2000` on `/la`). | `lab1-baseline/attack-anonymous-injection.json`, `lab1-baseline/bridge.log` | `T-Sec-3`, `T-Sec-4` / `R-Sec-5`, `R-Sec-7` (Insecure ecosystem interfaces) | Lab 3 (mTLS + per-device topic ACLs) & Lab 5 (bridge payload/identity validation + Mobius ACPs) |
| **F4** | Mobius IN-CSE (`:7579`) has no ACPs attached and trusts any caller-supplied `X-M2M-Origin` header: an unauthenticated caller claiming `X-M2M-Origin: Cattacker` read `/la` (`HTTP 200 / RSC 2000`) and created a `contentInstance` (`HTTP 201 / RSC 2001`). | `lab1-baseline/attack-spoofed-device.json` (`mobius_direct_http_spoof`), `lab1-baseline/baseline-resources.json` | `T-Sec-3` / `R-Sec-7` (Insecure ecosystem interfaces) | Lab 5 (nginx `:8443` CN-to-`X-M2M-Origin` binding `403`, explicit `/admin-acp` & `/telemetry-acp` returning `4103`, UFW blocks `:7579`) |
| **F5** | Unnecessary and plaintext network services exposed on the gateway/platform before hardening: pre-hardening VM `nmap` showed `22/tcp` (OpenSSH) and `80/tcp` (default nginx) open alongside Mobius `7579/tcp` (allowed via baseline UFW) and host Mosquitto `1883/tcp`. | `lab4-pre-hardening/nmap-pre.txt`, `lab4-pre-hardening/lynis-pre.txt` *(VM top-1000 scan; full scans recreated on 30 December)* | `T-Sec-3` / `R-Sec-6` (Insecure network services) | Lab 4 (UFW allowlist `22`/`8443` host-only, `7579` denied externally, SSH key-only, `fail2ban`, MySQL `127.0.0.1:3306`) |
| **F6** | Credential handling & hardcoded-secret risk (Part D.6 audit): in the Lab 1 reference ESP32 sketch (`WIFI_PASS`), credentials are hardcoded in source code; in our simulated Python baseline (`src/simulator.py`), secrets are absent only because baseline authentication is disabled entirely, creating risk if credentials are later embedded in code, scripts, or Git. | Code inspection: `src/simulator.py:10-20`, `src/baseline_bridge.py:19-26`, `.gitignore` (0 secrets committed to Git; credentials isolated under ACL-restricted `.local/` and VM `/etc/greenhouse/` `0640`) | `T-Sec-2`, `T-Sec-3` / `R-Sec-1` (Weak, guessable, or hardcoded passwords) | Lab 3 (unique EC P-256 X.509 certs via env vars, zero hardcoded credentials, `.gitignore` + Windows ACLs on `.local/pki/`) |
| **F7** | **Greenhouse-specific finding — Cross-device topic spoofing & absent payload validation:** `sensor01` published implausible telemetry (`temperature: -40.0 °C`, `hum: 150.0 %`, `spoofed_by: "sensor01"`) to `greenhouse/sensor02/telemetry`; neither Mosquitto nor `baseline_bridge.py` enforced topic-to-client ownership or range/schema checks, so Mobius stored the physically impossible reading under `sensor02` (`HTTP 200 / RSC 2000`). | `lab1-baseline/attack-spoofed-device.json` (`mqtt_cross_topic_spoof`), `src/baseline_bridge.py:14-20` | `T-Sec-3`, `T-Sec-4` / `R-Sec-5`, `R-Sec-7` | Lab 3 (Mosquitto per-device `acl`), Lab 5 (`src/bridge.py` schema/identity/range validation `0–100%` RH), & Lab 7 (`implausible-value` alert `< 1 s`) |

---

## 3. Part D.6 — Credential Hunting Assessment (F6)

1. **Source code audit (`src/simulator.py`, `src/baseline_bridge.py`, `scripts/`):** No passwords, Wi-Fi PSKs, API tokens, or private keys are hardcoded in any tracked Python, PowerShell, or configuration file. `src/simulator.py` reads `MQTT_CA`, `MQTT_CERT`, and `MQTT_KEY` from environment variables in secure mode and uses unauthenticated host-only `1883` strictly when `LAB1_BASELINE=1` and `MQTT_HOST == 192.168.56.1`.
2. **Comparison to physical ESP32 track (`SR-13`):** The Lab 1 Arduino baseline template hardcodes `WIFI_SSID` and `WIFI_PASS` in plaintext flash/source (`esp32_baseline.ino`). The integrated firmware (30 December 2026) has no hotspot password or device key in source code. Both are stored in board flash (NVS), and flash encryption is off, so a person with the board can read them.
3. **Repository & secret storage boundary:** All generated secrets, PKI private keys (`.local/pki/`), SSH keys (`.local/lab-admin`), and VM credentials (`/etc/greenhouse/mobius-secret.json`, Docker `.env`) are excluded via `.gitignore` and protected with restricted OS permissions (Windows ACL inheritance disabled on `.local/`; `0600`/`0640` on Ubuntu VM).

---

## 4. Section 10 — Lab 1 Reflection Questions

### Q1. Which finding would an attacker exploit first in a real deployment, and why?
An attacker on the same network (or reaching an exposed port) would exploit **F1 (anonymous MQTT broker access)** combined with **F2 (plaintext MQTT traffic)** first, because they require zero credentials, zero exploitation skill, and leave almost no noisy failures. Subscribing to `#` immediately discloses topic hierarchies (`greenhouse/sensor01/telemetry`), device IDs, publish intervals, and payload schemas. Using that reconnaissance, the attacker immediately pivots to **F3/F7 (anonymous/cross-topic fake data injection)** or **F4 (direct `X-M2M-Origin` spoofing on Mobius `:7579`)** to poison stored telemetry without ever triggering an authentication error.

### Q2. Map findings F1–F6 to the four security domains (device, communication, gateway, cloud/platform).
| Finding | Primary Security Domain(s) | Explanation |
| --- | --- | --- |
| **F1** Anonymous broker access & wildcard subscribe | **Gateway** (MQTT broker) | Broker fails to authenticate clients or authorize topic subscriptions/publications. |
| **F2** Plaintext MQTT (`1883`) & HTTP (`7579`) telemetry | **Communication** | Lack of transport encryption (TLS/mTLS) exposes payloads to eavesdropping and MitM tampering. |
| **F3** Unauthenticated fake reading injection | **Gateway** & **Communication** (impacting **Cloud/Platform**) | Missing broker authentication/ACLs and unvalidated bridge ingestion allow forged data into Mobius. |
| **F4** Mobius CSE trusts any `X-M2M-Origin` without ACPs | **Cloud / Platform** | oneM2M IN-CSE lacks transport identity binding and default-deny Access Control Policies. |
| **F5** Open/unnecessary ports & services (`22`, `80`, `1883`, `7579`) | **Gateway** & **Cloud / Platform** | Broad host/VM attack surface exposes administrative and backend services beyond minimum need. |
| **F6** Hardcoded Wi-Fi / device credentials risk | **Device** | Storing static or shared secrets in device source/flash enables credential extraction and cloning. |

*(Extended finding **F7** spans **Device**, **Gateway**, and **Cloud/Platform**: cross-device topic spoofing + missing payload validation.)*

### Q3. Why is "the lab network is private" not a sufficient security control? Relate your answer to zero trust.
Perimeter isolation ("the lab/greenhouse LAN is private") assumes every host, laptop, contractor device, or compromised sensor inside the network can be trusted. In reality, a single compromised sensor, misconfigured Wi-Fi AP, rogue laptop, or lateral movement from an office PC places an attacker inside the perimeter—at which point F1–F4 allow complete takeover of telemetry and Mobius storage. **Zero Trust (NIST SP 800-207)** rejects implicit network-location trust ("never trust, always verify"): every connection must authenticate with a unique cryptographic identity (EC P-256 mTLS on `:8883` and `:8443`), enforce least-privilege authorization per request (per-device Mosquitto ACLs, nginx CN-to-`X-M2M-Origin` binding, default-deny Mobius ACPs returning `4103`), and continuously monitor telemetry and logs across layers (Lab 7).

### Q4. For your chosen use case, describe one safety harm and one privacy harm that the baseline weaknesses could cause.
- **Safety / Physical-Asset Harm (Greenhouse Crop Damage):** Although our Smart Greenhouse system is advisory-only (no automated actuators), growers rely on its temperature and humidity alerts to manually open vents, run shade/misting, or protect seedlings. Exploiting **F3/F7** to inject false normal readings (masking a real 42 °C heat spike) or extreme false spikes (`99.9 °C` / `-40 °C`, `150% RH`) can cause growers to either miss lethal heat stress or take damaging emergency actions, destroying high-value crops and causing financial/environmental asset loss.
- **Privacy Harm (Operational & Staff Accountability Exposure):** While raw temperature/humidity readings contain no personal identifiers, the surrounding platform (SSH access logs, Grafana/dashboard accounts, Mobius request logs) records named operator identities (`secadmin`, `operator`, `auditor`), login times, and shift activity. Under **F2/F4/F5**, an attacker sniffing unencrypted traffic or accessing unprotected platform interfaces can harvest staff schedules, workplace presence patterns (when growers/admins inspect the greenhouse), and administrative credentials—violating Malaysia's **PDPA 2010** security and retention principles (`T-P-2`, `T-P-5`, `T-P-7`).

---

## 5. Lab 1 Evidence Checklist Status

| Lab 1 Deliverable (PDF §9) | Status | Local / Repo Path |
| --- | --- | --- |
| Architecture sketch / diagram | **Complete** | Section 1 above; `docs/GREENHOUSE_DESIGN.md`; `docs/PROPOSAL_SMART_GREENHOUSE.md` |
| Part A–C baseline proofs (broker, 2 sensors, Mobius AE/CNT, bridge `2001`, `/la`) | **Complete (JSON logs)** | `.local/evidence/lab1-baseline/baseline-probe.json`, `simulator-baseline.json`, `baseline-resources.json`, `bridge.log`, `mobius-latest.json`, `sensor01.log`, `sensor02.log` *(screenshots A1, B1, C1, C2 recreated on 30 December)* |
| Part D attacks (eavesdropping, injection, cross-topic & originator spoof) | **Complete (JSON logs)** | `.local/evidence/lab1-baseline/attack-plaintext-capture.json`, `attack-anonymous-injection.json`, `attack-spoofed-device.json` *(Wireshark capture and screenshot recreated on 30 December)* |
| `nmap` baseline scan output | **Complete, full scans recreated** | `.local/evidence/lab4-pre-hardening/nmap-pre.txt` (16 December, VM top-1000 ports); full scans of 30 December in `.local/evidence/lab1-recreated-2026-12-30/` |
| Completed Baseline Findings Table (`F1–F7`) & Reflections (`Q1–Q4`) | **Complete** | Sections 2–4 of this document (`docs/LAB1_BASELINE.md`) |
| Publication boundary (zero secrets in public Git) | **Complete** | Raw captures kept in git-ignored `.local/evidence/`; sanitized analysis published in `docs/` |
