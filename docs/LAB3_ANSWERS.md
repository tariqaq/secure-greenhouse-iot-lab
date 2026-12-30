# Lab 3: Device and Communication Security — Verification Report & Reflection Answers

**Updated:** 30 December 2026 (tables of 22 December kept as recorded)  
**Testbed:** Windows 11 Host Gateway (`gw.greenhouse.lab` / `192.168.56.1`, Mosquitto 2.1.2 mTLS `:8883`) + Ubuntu 24.04.5 LTS VM (`192.168.56.10`, Mobius 3.0.1 / nginx `:8443`).  
**Scope Note:** The results of 22 December used two Python sensor simulators (`sensor01`, `sensor02b`). Since 30 December 2026 an ESP32-S3 (DHT22, DHT11) can replace `sensor01`, and the zone A simulator uses its own certificate `sensor01-sim`; its settings are in NVS and its firmware is kept outside this repository. Results with the board are in section 8.

---

## 1. Part A: Group PKI Inventory & Centralized Key-Generation Risk

A dedicated EC P-256 (`secp256r1`) Certificate Authority (`Greenhouse Lab CA`, valid 365 days, `basicConstraints=critical,CA:TRUE,pathlen:0`, `keyUsage=critical,digitalSignature,keyCertSign,cRLSign`, SKI) was created via `scripts/generate_pki.py`. All leaf certificates carry `basicConstraints=critical,CA:FALSE`, unique SKI/AKI, and scoped `extendedKeyUsage` (`serverAuth` for `broker`/`platform`, `clientAuth` for sensors and services); `scripts/generate_pki.py` also enforces `keyUsage=critical,digitalSignature` for newly issued leaf certificates. The CA private key (`ca.key`) is kept encrypted under git-ignored `.local/pki/` (Windows ACL-restricted to `Administrators`, `SYSTEM`, and the owner). This laptop is also the gateway, so the key is not offline, which is a deviation from the sheet. It is never copied to `C:\ProgramData\greenhouse-lab\pki\`, the Ubuntu VM, Docker containers, or Git.

### Certificate Inventory (`.local/pki/inventory.json`)

| Identity (Subject CN) | Serial Number (Decimal) | Expiry (UTC) | Purpose and location | Status |
|---|---|---|---|---|
| `CN=Greenhouse Lab CA` | `373167410511390694178503892553307457782705505123` | `2027-12-15T17:42:06+00:00` | Laptop (`.local/pki/ca.crt`; `ca.key` encrypted on the same laptop) | Active (Root CA) |
| `CN=broker` | `459103911545606503827978569639610565647624581466` | `2027-06-13T17:42:06+00:00` | Windows host gateway (`C:/ProgramData/greenhouse-lab/pki/broker.crt`; SAN `IP:192.168.56.1, DNS:gw.greenhouse.lab`) | Active |
| `CN=platform` | `703912563392912374816193776983618232781263159236` | `2027-06-13T17:42:06+00:00` | Ubuntu VM nginx reverse proxy (`/etc/greenhouse/pki/platform.crt`; SAN `IP:192.168.56.10, DNS:mobius.greenhouse.lab`) | Active |
| `CN=sensor01` | `259031173351044445217356193462308870876020673226` | `2027-06-13T17:42:06+00:00` | Old certificate of the zone A simulator (`.local/pki/sensor01.crt`) | **Revoked** (30 December 2026) |
| `CN=sensor01-sim` | `254362431351525429221527771506932336970407568283` | `2027-06-28T10:51:55+00:00` | Simulator of zone A (`.local/pki/sensor01-sim.crt`) | Active |
| `CN=sensor01` (ESP32 board, first certificate) | `237924519381645273694583252189072939020317541645` | `2027-06-27T17:44:56+00:00` | ESP32-S3; replaced in the revocation drill with the board | **Revoked** (30 December 2026) |
| `CN=sensor01` (ESP32 board, current) | `464668160268226220307703998991164376352097978440` | `2027-06-27T18:58:35+00:00` | ESP32-S3; the key was made on the board (`.local/pki/sensor01-esp32.crt`) | Active |
| `CN=sensor02` | `649618064467982915441243449848635375276220946793` | `2027-06-13T17:42:06+00:00` | Sensor node 2 (`.local/pki/sensor02.crt`; revoked in CRL) | **Revoked** (`2026-12-15T17:47:06Z`) |
| `CN=sensor02b` | `155643412051803439930832001447538115406566038544` | `2027-06-13T17:47:14+00:00` | Replacement sensor node 2b (`.local/pki/sensor02b.crt`; simulated) | Active |
| `CN=bridge` | `655363962820870325100421497367170623315743881608` | `2027-06-13T17:42:06+00:00` | Windows host bridge service (`.local/pki/bridge.crt`) | Active |
| `CN=dashboard` | `185356522527234182714917171420396583690228015628` | `2027-06-13T17:42:06+00:00` | Node-RED MQTT client; also the `Cdashboard` identity on nginx, used by the platform tests (`.local/pki/dashboard.crt`) | Active |
| `CN=panel` | see `inventory.json` | see `inventory.json` | Control Panel, MQTT read only, since 30 December 2026 | Active |
| `CN=logshipper` | `295148194927076575467064446802915281051734019743` | `2027-06-13T17:42:06+00:00` | Windows log shipper (`.local/pki/logshipper.crt`) | Active |
| `CN=logshipper-vm` | see `inventory.json` | see `inventory.json` | VM log shipper (`/etc/greenhouse/pki/`), since 30 December 2026 | Active |
| `CN=admin` | `145058148375964702094465840795477713219083554767` | `2027-06-13T17:42:06+00:00` | Admin verification client (`.local/pki/admin.crt`) | Active |

The CA has issued 14 leaf certificates: 12 up to the afternoon of 30 December 2026 (13 certificates with the CA itself), then `logshipper-vm` and `panel` that evening. Three are revoked and 11 are active. Since 30 December 2026 no two services share a certificate.

**CRL Maintenance (`scripts/manage_crl.py`):** Signed CRL `.local/pki/revoked.crl` is generated with a 90-day validity window (next update 30 March 2027). It has 3 entries: `sensor02`, the old zone A simulator certificate and the first board certificate. It is deployed to both Windows Mosquitto (`C:\ProgramData\greenhouse-lab\pki\revoked.crl`) and Ubuntu nginx (`/etc/greenhouse/pki/revoked.crl`).

### Centralized Key-Generation Lab Shortcut & Production Risk

In this lab, all device and service private keys, except the ESP32 board key, were generated centrally on the security-officer workstation (`scripts/generate_pki.py`) and then copied to their respective hosts/services. **This is an intentional lab shortcut.** In production, each IoT device should generate its own ECDSA key pair inside a hardware secure element (e.g., ATECC608B, TPM 2.0, or MCU TrustZone/HSM) so the private key never leaves the silicon, and only the Certificate Signing Request (CSR) is transmitted to the CA for signing. Generating keys centrally introduces three risks: (1) **single-point key escrow**—compromise of the provisioning workstation or its backups exposes every device's private key simultaneously; (2) **in-transit exposure** while distributing `.key` files to endpoints; and (3) **loss of non-repudiation**, since the provisioning operator possesses a copy of each device's private key and could forge messages indistinguishable from the device.

Since 25 December 2026 the private keys in `.local/pki/` are encrypted (PKCS#8, AES-256), except `broker.key`, because the Mosquitto service cannot ask for a password. The password is protected with Windows DPAPI. The setup package for the team laptops still holds unencrypted copies.

---

## 2. Part B: Broker mTLS, ACLs & Positive/Negative Test Results (T1–T7)

- **Broker configuration:** `deploy/broker/secure.conf` (deployed to `C:\Program Files\mosquitto\mosquitto.conf`) enforces `per_listener_settings true`, `listener 8883 192.168.56.1`, `tls_version tlsv1.2`, `allow_anonymous false`, `require_certificate true`, `use_identity_as_username true`, `crlfile`, and `acl_file`. Resource limits: 40 connections on the listener, 50 clients in total, 16 KB packets, 20 messages in flight, 1000 queued messages or 1 MiB, 128 MiB memory. Mosquitto has no message rate limit; `src/bridge.py` limits each device to 1 message per second (burst 10).
- **Hostname mapping:** `192.168.56.1 gw.greenhouse.lab` configured in `C:\Windows\System32\drivers\etc\hosts`, matching `broker.crt` SAN (`IP:192.168.56.1`, `DNS:gw.greenhouse.lab`).
- **ACL (`deploy/broker/acl` -> `C:\ProgramData\greenhouse-lab\acl`):** Per-device write-only telemetry (`sensor01` and `sensor01-sim` -> `greenhouse/sensor01/telemetry`, `sensor02b` -> `greenhouse/sensor02b/telemetry`; revoked `sensor02` removed), `bridge` read `greenhouse/+/telemetry`, `dashboard` and `panel` read `greenhouse/+/telemetry` & `secmon/#`, `logshipper` writes only `secmon/windows/events`, `logshipper-vm` only `secmon/greenhouse/events`. No `/cmd` topic is granted because the greenhouse monitor is strictly advisory (no actuators).

### Live Verification Table (`scripts/verify-mqtt.py` -> `.local/evidence/lab3-broker/verify-mqtt.json`)

| # | Test | Method / Client | Expected | Actual Observed Result (22 Dec 2026) | Status |
|---|---|---|---|---|---|
| **T1** | Device publishes its own topic | `sensor01.crt` publishes to `greenhouse/sensor01/telemetry` on `gw.greenhouse.lab:8883` | Delivered | `own_topic_delivered: true`; `mosquitto_pub` returned exit code `0` (`x509_publish_exit_code: 0`) | **PASS** |
| **T2** | Dashboard reads all telemetry | `dashboard.crt` subscribes to `greenhouse/+/telemetry` on `gw.greenhouse.lab:8883` | Receives T1 payload | Subscription confirmed (`QoS 1`) and exact T1 UUID token received (`T2_dashboard_reads_telemetry: true`) | **PASS** |
| **T3** | No client certificate | Connect to `gw.greenhouse.lab:8883` with `ca.crt` only (no client cert/key) | TLS handshake fails | `no_certificate_rejected: true`; broker log: `OpenSSL Error ... error:0A0000C7:SSL routines::peer did not return a certificate` -> `disconnected: protocol error.` | **PASS** |
| **T4** | Device spoofs another device's topic | `sensor01.crt` publishes to `greenhouse/sensor02/telemetry` | Not delivered; `Denied PUBLISH` in broker log | `cross_topic_absent: true`, `cross_topic_broker_denial_observed: true`; broker log: `Denied PUBLISH from verify-sensor01 (d0, q1, r0, m2, 'greenhouse/sensor02/telemetry', ... (45 bytes))` | **PASS** |
| **T5** | Plaintext port 1883 | TCP connect to `gw.greenhouse.lab:1883` | Connection refused | `plaintext_1883_closed: true`; `nmap` confirms `1883/tcp closed mqtt` | **PASS** |
| **T6** | Wrong CA (throwaway CA + client cert) | Ephemeral rogue CA signs `CN=sensor01` client cert; connects to `gw.greenhouse.lab:8883` trusting real `ca.crt` | Rejected by broker | `wrong_ca_rejected: true`; broker log: `OpenSSL Error ... error:0A000086:SSL routines::certificate verify failed` -> `disconnected: protocol error.` (Additional client-side check `wrong_server_ca_rejected: true`) | **PASS** |
| **T7** | Hostname mismatch (not in SAN) | Connect to `192.168.56.1:8883` verifying against `server_hostname="wrong-host.invalid"` | Certificate verify failed | `hostname_mismatch_rejected: true`; `[SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: Hostname mismatch, certificate is not valid for 'wrong-host.invalid'.` | **PASS** |

---

## 3. Part C: TLS Clients Summary

- **Simulated Track (`src/simulator.py`, `src/bridge.py`):** Both clients use `paho.mqtt.client` (`CallbackAPIVersion.VERSION2`) with `tls_set()` on port `8883` loading certificate/key paths exclusively from environment variables (zero secrets in source code). Unit tests (`tests/test_bridge.py`, 5/5 PASS on 22 December 2026) and live E2E evidence (`.local/evidence/lab5-platform/secure-e2e.json`) confirm telemetry flows over mTLS `8883` -> bridge -> HTTPS mTLS `8443` -> Mobius (`HTTP 200 / RSC 2000`, `cr: Cbridge`). `git ls-files` confirms zero private keys, certificates, or `secrets.h` files are tracked.
- **Physical Track (ESP32-S3):** deferred on 22 December. Since 30 December 2026 the board connects with mutual TLS as `sensor01`. Its key was made on the board, it checks the broker certificate against the lab CA and the name `gw.greenhouse.lab`, and no secrets are in source code.

---

## 4. Part D: X.509 Mutual TLS vs TLS-PSK Comparison (CLO2)

A temporary TLS-PSK listener was enabled on `192.168.56.1:8884` (`psk_hint greenhouse-iot`, 256-bit random hex PSK for `sensor03`, `use_identity_as_username true`, temporary ACL `topic write greenhouse/sensor03/telemetry`). Live tests verified valid PSK publish succeeded (`psk_valid_exit_code: 0`) and wrong PSK failed (`psk_invalid_exit_code: 14`, `Error: protocol error`), after which port `8884` and the temporary PSK/ACL entry were immediately removed (`port_8884_closed_after: true`, `port_8883_active_after: true`). Both handshakes were captured on `\Device\NPF_Loopback` with `tshark` (`.local/evidence/lab3-broker/lab3_tls.pcapng`, `lab3_psk_handshake.pcapng`, and `psk-comparison.json`).

| Criterion | X.509 Mutual TLS (`:8883`) | TLS-PSK (`:8884`) |
|---|---|---|
| **Handshake bytes (measured)** | **4,977 B TCP payload (5,109 B captured frame length)**, TLS 1.3, 3 frames: `ClientHello` 1,548 B (frame 4); server flight 2,411 B (frame 6: `ServerHello` and encrypted certificate messages); client flight 1,018 B (frame 8: Change Cipher Spec and the encrypted client Certificate, Verify and Finished). 0 plaintext MQTT | **1,846 B TCP payload (2,022 B captured frame length)**, TLS 1.2 PSK, 4 frames: `ClientHello` 261 B, `ServerHello/SKE/SHD` 871 B, `ClientKeyExchange` 456 B, `NewSessionTicket` 258 B. About 63% less than X.509. 0 plaintext MQTT |
| **Unique identity per device?** | **Yes** — cryptographically bound to the CA-signed certificate `CN` (`sensor01`, `sensor02b`, `bridge`, etc.) and mapped via `use_identity_as_username true`. | **Yes (with manual management)** — each device receives a distinct `--psk-identity` (`sensor03`) mapped to a separate 256-bit key in the broker's `psk_file`. |
| **How to revoke one device** | Add the device's certificate serial number to the CA-signed CRL (`scripts/manage_crl.py --revoke <id>`), deploy `revoked.crl` to Mosquitto and nginx, reload services, and remove its ACL/ACP. Revocation propagates uniformly across all services trusting the CA without touching other devices. | Remove the device's identity line from `psk_file` on **every** broker/service that holds a copy, reload each service, and remove its ACL entry. No standard CA-signed CRL/OCSP propagation mechanism exists. |
| **Impact if one key leaks** | **Device key leak:** Attacker can impersonate only that single device on its ACL-scoped topic until revoked via CRL; other devices remain unaffected. **Broker compromise:** Exposes only `broker.key` (not device keys, since broker only verifies public certs). | **Device PSK leak:** Attacker can impersonate that single device until its entry is deleted from `psk_file`. **Broker `psk_file` compromise:** **Catastrophic** — because PSK is symmetric, stealing the broker's `psk_file` exposes the secret keys of **every** device in the fleet simultaneously. |
| **Recommendation for Smart Greenhouse use case** | **Selected for production (`:8883`).** Both our Python simulators and target ESP32 MCUs (ESP32-S3: 240 MHz dual-core, 512 KB SRAM, hardware AES and SHA acceleration) easily absorb the ~5 KB EC P-256 handshake. X.509 mTLS eliminates fleet-wide symmetric key storage on the broker, enables unified CRL revocation across Mosquitto and nginx (`:8443`), and scales cleanly as greenhouse zones grow. | **Not recommended for our main greenhouse fleet.** Reserve TLS-PSK only for ultra-constrained 8/16-bit MCUs (<32 KB RAM, no ECC support) or short-lived local links where X.509 parsing is infeasible, and pair it with strict physical/host protection of `psk_file`. |

Measurement limits: the two listeners negotiated different TLS versions (1.3 for X.509, 1.2 for PSK), so the difference is not only X.509 against PSK. The X.509 figure leaves out TLS 1.3 records sent after the handshake; the PSK figure includes the TLS 1.2 `NewSessionTicket`. One handshake of each was captured. `psk-comparison.json` lists only frames 4 and 6 for X.509 (3,959 B), because the client flight in frame 8 is encrypted and carries no visible handshake type; the 4,977 B figure adds frame 8, read from `lab3_tls.pcapng` with `tshark`.

---

## 5. Part E: Signed Updates & ESP-IDF Hardware Security Discussion

### E1–E3. Live Signed Update & Anti-Rollback Verification (`src/updater.py`)

`src/updater.py` verifies the ECDSA P-256 SHA-256 signature **before** parsing untrusted JSON (`public_key.verify()` first, catching `InvalidSignature` explicitly as `"invalid signature"`), then enforces strict monotonic version progression (`version > current_version`) persisted atomically to disk via `tempfile.mkstemp` + `fsync` + `os.replace`.

- **Offline unit test (`tests/test_updater.py`):** `1/1 PASS` across subprocess restarts.
- **Live verification (`.local/evidence/lab3-broker/updater-live.json`, `all_passed: true`):**

| Step / Lab 3 Case | Input | Exit Code | Observed Output | State Version After |
|---|---|---|---|---|
| Baseline install (`v2`) | Valid signed `v2` (`temp_alarm: 35`) | `0` | `{"status": "applied", "version": 2}` | `2` |
| **Test (b) — Tampered** | `v3` modified (`temp_alarm: 35 -> 95`) without re-signing | `1` | `{"status": "rejected", "error": "invalid signature"}` | `2` (unchanged) |
| Replay (`v2`) | Valid signed `v2` replayed against `state=2` | `1` | `{"status": "rejected", "error": "rollback or replay"}` | `2` (unchanged) |
| **Test (c) — Rollback** | Valid signed `v1` applied against `state=2` | `1` | `{"status": "rejected", "error": "rollback or replay"}` | `2` (unchanged) |
| **Test (a) — Valid upgrade** | Valid signed `v3` (`temp_alarm: 35`) | `0` | `{"status": "applied", "version": 3}` | `3` |

### E4. Physical Track Discussion: ESP-IDF Secure Boot V2 & Flash Encryption

- **Secure Boot V2** burns the SHA-256 digest of the vendor's signing public key (on the ESP32-S3 an RSA-PSS 3072-bit key) into hardware **eFuses**. On every power-on reset, the immutable ROM bootloader verifies the digital signature of the second-stage bootloader, which in turn verifies the application firmware image before execution. **What it protects against:** physical or remote flashing of unauthorized/trojanized firmware, persistent bootkits, and tampering with code stored in external SPI flash (which an attacker with physical access can otherwise rewrite with a cheap programmer).
- **Flash Encryption** generates or provisions a per-device 256-bit AES-XTS key inside hardware eFuses and transparently encrypts the contents of external SPI flash (application partitions, NVS/credentials, certificates, and configuration data) via the ESP32's hardware memory-mapping encryption engine. **What it protects against:** offline physical readout/dumping of external SPI flash chips to extract Wi-Fi passwords, TLS client private keys (the `sensor01` key of the board), firmware IP, or hardcoded secrets, as well as casual byte-patching of flash partitions.
- **Why enabling them is irreversible:** ESP32 eFuses are **one-time programmable (OTP) physical hardware fuses**—blowing a bit changes `0 -> 1` permanently and cannot be reset back to `0`. Once Secure Boot V2 (`SECURE_BOOT_EN`) and Release-mode Flash Encryption (`SPI_BOOT_CRYPT_CNT` maxed / JTAG & UART download disabled) are burned, the silicon permanently refuses to boot any firmware not signed by the burned key digest and cannot decrypt flash with any other key. Losing the signing key or misconfiguring the bootloader permanently bricks the board for reuse—which is why shared university lab boards check signatures in software (`src/updater.py`, and `scripts/update_esp32.py` with the board) rather than burning physical eFuses.

---

## 6. Part F: Encrypted Traffic Capture, Gateway Port Scan & Updated Findings

### F1. Encrypted Traffic Capture (`.local/evidence/lab3-broker/lab3_tls.pcapng`)

Captured on `192.168.56.1:8883` during a live `sensor01` mTLS telemetry publish (`mosquitto_pub`, exit code `0`). `tshark` inspection confirms:
- **Handshake:** TLS 1.3 (`ClientHello` + `ServerHello` + encrypted handshake flight).
- **Encrypted payload:** **9 TLS Application Data packets** (`tls.app_data`) on the stream (10 total in capture).
- **Plaintext MQTT visibility:** **`0` plaintext MQTT packets** (`tshark -r lab3_tls.pcapng -Y mqtt` = 0); topics and JSON readings are completely unreadable on the wire.

### F2. Gateway Port Scan (`.local/evidence/lab3-broker/nmap-gateway.txt`)

```text
Starting Nmap 7.99 ( https://nmap.org ) at 2026-12-22 19:18 +0800
Nmap scan report for gw.greenhouse.lab (192.168.56.1)
Host is up (0.00s latency).

PORT     STATE  SERVICE          VERSION
1883/tcp closed mqtt
8883/tcp open   ssl/secure-mqtt?
8884/tcp closed unknown
```

### F3. Updated Lab 1 Findings Table (After Lab 3 & Downstream Labs 4–5)

| ID | Lab 1 Baseline Finding | Status After Lab 3 | Final Status (Labs 4–5) | Lab 3 / Final Evidence Files |
|---|---|---|---|---|
| **F1** | Anonymous MQTT broker on `1883` allows anyone to subscribe to `greenhouse/#` and read all telemetry | **FIXED** (`1883` closed; `8883` requires mTLS + ACL) | **FIXED** | `.local/evidence/lab3-broker/verify-mqtt.json` (T2, T3, T5), `nmap-gateway.txt`, `deploy/broker/secure.conf`, `deploy/broker/acl` |
| **F2** | Plaintext MQTT telemetry readable on the wire | **FIXED** (mTLS `8883` enforces TLS 1.2+/1.3; `0` plaintext MQTT frames) | **FIXED** | `.local/evidence/lab3-broker/lab3_tls.pcapng`, `psk-comparison.json`, `nmap-gateway.txt` |
| **F3** | Unauthenticated/spoofed telemetry injection (`99.9 °C` & cross-device `sensor01 -> sensor02`) | **FIXED (MQTT side)** — per-device ACL blocks cross-topic publish (`Denied PUBLISH`) & `src/bridge.py` validates schema/device match; **Open (CSE side)** until Lab 5 | **FIXED (Full E2E)** — Lab 5 nginx CN-to-`X-M2M-Origin` (`403`) & Mobius ACPs (`4103`) closed CSE side | Lab 3: `verify-mqtt.json` (T4), `tests/test_bridge.py`; Lab 5: `.local/evidence/lab5-platform/verify-platform.json` |
| **F4** | Direct unauthenticated HTTP access to Mobius CSE on `7579` without ACP enforcement | **Open (deferred to Lab 5)** | **FIXED (Lab 5)** — `7579` blocked externally by UFW; nginx mTLS `:8443` + explicit `/admin-acp` & `/telemetry-acp` enforce default-deny `4103` | `.local/evidence/lab5-platform/verify-platform.json`, `provision.json` |
| **F5** | Unhardened gateway/VM services, missing host RBAC & brute-force controls | **Open (deferred to Lab 4)** | **FIXED (Lab 4)** — UFW host-only `22`/`8443`, SSH key-only, `fail2ban` sshd jail, named RBAC (`secadmin`/`operator`/`auditor`), Lynis hardened | `.local/evidence/lab4-post-hardening/` |
| **F6** | Secrets/credentials exposed in plaintext config or source code (`secrets.h` / hardcoded broker/DB creds) | **FIXED (Device/Broker side)** — env-var cert/key paths, `ca.key` encrypted and only on the laptop, `.gitignore` excludes `*.key`/`*.pem`/`secrets.h`/`.local/`, Windows ACLs on `ProgramData\greenhouse-lab\pki` | **FIXED (Full Stack)** — VM secrets under `0600`/`0640` `/etc/greenhouse/` & `~/monitoring/.env`, zero secrets in Git (search by value on 30 December: 0 hits in tracked files and 203 commits, `.local/evidence/report-2026-12-30/secret-scan.txt`) | `.gitignore`, `src/simulator.py`, `src/bridge.py`, `scripts/configure-secure-broker.ps1`, `.local/pki/inventory.json` |

---

## 7. Section 9: Lab 3 Reflection Questions

1. **Why must the CA private key never be stored on the gateway, even though the gateway runs the broker?**  
   The gateway is an internet- or network-facing operational host exposed to MQTT clients, OS/service vulnerabilities, and physical theft. The broker only needs its own leaf key (`broker.key`), its leaf cert (`broker.crt`), the public `ca.crt`, and `revoked.crl` to authenticate clients. If `ca.key` resided on the gateway, a single gateway compromise would let an attacker silently mint arbitrary valid certificates for **any** identity (`admin`, `bridge`, `dashboard`, `sensor01`, or rogue brokers) and forge signed CRLs—collapsing trust across the entire PKI (including the Ubuntu Mobius/nginx platform) and forcing an emergency root-CA re-key of every device. With an offline `ca.key`, a gateway compromise only requires revoking and reissuing `broker.crt`.
   **Our lab does not meet this rule:** the gateway laptop also holds `ca.key`, encrypted (accepted risk, section 8). A compromise of the laptop together with the key password would let an attacker issue certificates. For field use the CA must be on a separate offline machine.

2. **What would an attacker gain by extracting the `sensor01` key from a stolen ESP32? Which controls limit the damage?**  
   With the board key and its certificate (`CN=sensor01`, `sensor01-esp32`), the attacker can establish a valid mTLS session to `192.168.56.1:8883` and publish forged temperature/humidity readings **solely** to `greenhouse/sensor01/telemetry` (e.g., false alarms or suppressed anomalies). Multiple layered controls limit the blast radius:
   - **Broker ACL (`use_identity_as_username`):** Blocks `sensor01` from publishing to `sensor02b`, subscribing to other sensors' telemetry, or writing to `secmon/+/events` (cross-topic attempts trigger `Denied PUBLISH` and Lab 7 `brute-force` alerts).
   - **Bridge validation & advisory scope (`src/bridge.py`):** Enforces strict JSON schema/type/range checks (`hum` in `[0, 100]`, `device` matches topic) and the system has no actuators, preventing physical actuation damage.
   - **Monitoring & anomaly detection (Lab 7):** Implausible values (`[-10, 60] °C` -> `implausible-value` alert `<1 s`) and publish floods (Welford `rate-anomaly` alert) detect abnormal behavior; the DHT22 and DHT11 disagreement rule (`SR-13`) is deployed, tested with crafted readings only.
   - **Layered CRL revocation & recovery (`scripts/manage_crl.py`, `docs/INCIDENT_PLAYBOOK.md`):** Revoking the serial of the board certificate in `revoked.crl` and reloading Mosquitto/nginx immediately terminates access without affecting `sensor02b`.
   - **What does not help:** signed updates (`scripts/update_esp32.py`) only make the board refuse unsigned images sent over USB. They do not limit what a stolen MQTT key can do; the ACL and the CRL do. Flash Encryption would make key extraction much harder. Secure Boot and Flash Encryption are off on this board.

3. **Recommend X.509 or PSK for a 500-node LoRa-to-gateway farm deployment, and justify your choice.**  
   **Recommendation:** Use **per-device symmetric keys (LoRaWAN AppKey / OTAA session keys or TLS-PSK) on the constrained LoRa RF hop**, and **X.509 mTLS on the gateway-to-cloud/platform backhaul**—do **not** run full X.509 mTLS over LoRaWAN.  
   **Justification:** LoRaWAN operates at very low data rates (0.3–5.5 kbps), strict regional duty cycles (e.g., 1% in EU868 / strict dwell times), and tiny maximum payloads (51–242 bytes depending on spreading factor). Our live `tshark` measurement showed an X.509 mTLS handshake requires **4,977 bytes of TCP payload**, which would fragment into dozens of LoRa airtime frames, exhausting battery life and duty-cycle budgets across 500 nodes. By contrast, symmetric keys (OTAA / PSK) fit inside a single 23-byte Join-Request / 17–33-byte Join-Accept exchange, match ultra-low-power MCU memory budgets, and rely on a hardened Join Server (HSM-backed) to mitigate central key-store exposure and revoke individual DevEUIs. Meanwhile, the gateways themselves have mains/solar power and IP backhaul, so they should authenticate to the central broker/platform using **X.509 mTLS** for scalable CA trust and CRL/OCSP revocation.

4. **Explain how `use_identity_as_username` plus ACL patterns implements least privilege.**  
   When `require_certificate true` and `use_identity_as_username true` are enabled in Mosquitto, the broker derives the client's MQTT username directly from the cryptographically verified X.509 certificate Common Name (`CN`) after validating the CA signature and CRL—completely ignoring any self-declared MQTT `username` or `client_id` sent by the client. The ACL file then binds each verified identity (explicit `user sensor01` entries; a `pattern write greenhouse/%u/telemetry` line would be another way) exclusively to the minimal topic and direction (`read` vs `write`) needed for its role: sensors can only write their own telemetry topic (`sensor01-sim` writes only that of `sensor01`; never read peers or write `secmon/#`), `bridge` can only read `greenhouse/+/telemetry`, each log shipper can only write its own `secmon` topic, and `dashboard` and `panel` are read-only. Because identity cannot be spoofed without possessing another entity's CA-signed private key and Mosquitto enforces default-deny for all unlisted topics, every principal receives strictly the minimum permissions required to perform its function.

---

## 8. Results with the ESP32-S3 (30 December 2026)

Evidence: `.local/evidence/esp32-2026-12-30/`.

**Firmware origin:** the board firmware is based on the existing ESP32 code of the Shadow Hunter project (another group of this course) and was adapted and extended by the group. The group's own parts are the check of the certificate dates, signed updates over USB, time from the relay and the USB PIN. The key made on the board and the second sensor were already in the existing code.

- **T1 to T7:** passed again (`lab3-verify-mqtt.json`).
- **Board capture** (`lab3-esp32-tls.pcapng`, 61 packets): TLS 1.2, `ECDHE-ECDSA-AES256-GCM-SHA384`, server name `gw.greenhouse.lab`, the board sends its client certificate, no readable values. The path is board, hotspot, relay on the laptop (`192.168.137.1:18883`), Mosquitto. The relay passes encrypted bytes, so Mosquitto sees the laptop address, not the board address.
- **Found and fixed:** the TLS library of the ESP32 Arduino core is built without date checks. Firmware `greenhouse-1` accepted a broker certificate that had expired the day before. Firmware `greenhouse-2` checks the dates itself and connects only after it has the time (from NTP then; since `greenhouse-5` from the relay on the laptop). Tested on the board: valid certificate accepted; expired, not yet valid, wrong name and foreign CA refused.
- **Signed board updates (Part E on the real board):** `scripts/update_esp32.py` signs a manifest (board type, version, size, SHA-256) with ECDSA P-256 and sends the image over USB. The board checks the signature before it reads the manifest, then the version, then the hash of the whole image, and only then changes the boot slot.

  | Test on the board (30 December 2026) | Answer of the board |
  | --- | --- |
  | (a) signed image, version 4 | `OK update 4 installed`, board runs `greenhouse-4` |
  | (b) one bit of the image changed | `ERR the image does not match the signed manifest` |
  | Version in the manifest changed | `ERR invalid signature` |
  | Signed with another key | `ERR invalid signature` |
  | (c) correctly signed version 2 | `ERR rollback: version 2 is not newer than 3` |
  | Version 4 sent again | `ERR rollback: version 4 is not newer than 4` |

  Evidence: `.local/evidence/esp32-2026-12-30/lab3-signed-board-update.json`. Limit: without Secure Boot, a person with the board can still flash any firmware with esptool over USB.
- **Accepted by Tariq on 30 December 2026:** Secure Boot and flash encryption stay off for good on this board: final decision, because it cannot be undone. The hardware supports them. `ca.key` stays on the gateway laptop (encrypted). For field use both points have to change.
- **Closed later on 30 December 2026:** the zone A simulator has its own certificate `sensor01-sim`, and its old `sensor01` certificate is revoked. USB serial commands need a PIN (`esptool` goes around it).
