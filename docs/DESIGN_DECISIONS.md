# Design Decisions: Secure Smart Greenhouse

Material for report chapter 5, with tables for data protection, work beyond the baseline, changes caused by tests and an OWASP IoT Top 10 benchmark. State: 30 December 2026.

How to read:

- "SSP C*n*" is control *n* of Table 14 of MCMC MTSFB TC GXXX:2026 (draft MTSFB2511R0). "G*nn*" is a threat of the register in `LAB6_THREAT_MODEL.md`.
- Alternatives are compared by design reasoning. Only values with a file name or evidence name were measured. Cost is relative: effort and hardware, not money.
- Paths without a folder are in `.local/evidence/` (kept on the lab laptop, not in the repository).

The board firmware is based on the existing ESP32 code of the Shadow Hunter project (another group of this course) and was adapted and extended by the group. Own parts: check of the certificate dates, signed updates over USB, time from the relay, USB PIN. The key made on the board and the second sensor were already in the existing code. The firmware source is not in the repository; the evidence package for the lecturer holds it.

## 5.1 Device security

| Risk IDs | Chosen mitigation | Standard, SSP control | Alternatives considered | Cost, constraint, effectiveness | Why this one | Where implemented and proof |
|---|---|---|---|---|---|---|
| G01, G14, G18 | One X.509 certificate (EC P-256) per device; broker takes the user name from the certificate | SSP C1, C2, C8; ETSI EN 303 645 5.1 | TLS-PSK; user name and password | X.509: CA and CRL to run, 4,977 B handshake against 1,846 B for PSK (table below). PSK: smaller, but the broker stores every device secret. Passwords: least effort, can be guessed or shared, sent to the broker on each connect | One CRL revokes a device on broker and nginx; the broker holds no device secret; the ESP32-S3 handles the handshake | `scripts/generate_pki.py:77-94`, `deploy/broker/secure.conf:14-21`; `lab3-broker/verify-mqtt.json`, `lab3-broker/psk-comparison.json` |
| G01, G14 | Board makes its own private key; only the certificate request leaves it | SSP C2, C6; ETSI 5.4 | Key made on the laptop and copied to the board; secure element | No extra hardware. Key stays readable in flash (G14). Laptop keys are still made centrally | The key is never copied or sent. A secure element needs a part this board does not have | `scripts/provision_esp32.py`; `esp32-2026-12-30/lab7-board-revocation-drill.json` (new key and certificate, readings back after 8 s) |
| G01, G18, G05 | Each service and each simulator has its own certificate: `sensor01-sim`; `logshipper` (Windows) and `logshipper-vm` (VM), each writing only its own topic; `dashboard` (Node-RED) and `panel` (Control Panel, MQTT). No two services share a certificate (30 December 2026) | SSP C1, C2 | One certificate for two services | A few more files to issue and renew | Each identity can be named in a log and revoked alone | `scripts/generate_pki.py:16,52-65`, `deploy/broker/acl`, `src/control_panel/server.py:1205`; `g15-g19-2026-12-30/relay-certificates-bridge.txt` (old `sensor01` refused, `sensor01-sim` accepted); `report-2026-12-30/service-certificates.txt` |
| G12, G14, G01 | Revocation by CRL, 90 days validity | SSP C2, C20 | OCSP; short-lived certificates without revocation | CRL: a file to copy and reload, expires (next update 30 March 2027). OCSP: needs a responder that is always up. Short-lived: needs automatic issuing to every device | Works offline on a host-only lab with the file settings of Mosquitto and nginx | `scripts/manage_crl.py:28`, `deploy/broker/secure.conf:21`, `deploy/platform/nginx.conf` (`ssl_crl`); `lab7-monitoring/revocation-drill.json` (6.35 s), `esp32-2026-12-30/lab7-board-revocation-drill.json` (8 s) |
| G04, G20 | Signed firmware updates over USB with version check (ECDSA P-256, SHA-256). Secure Boot off | SSP C9; ETSI 5.3 | Secure Boot V2 with flash encryption; secure element; unsigned flashing | Signed update: code only, stops wrong, changed and older images sent to the running firmware. It does not stop `esptool`. Secure Boot: also stops that, but burning eFuses cannot be undone and there is one board. Secure element: extra hardware, protects keys, does not by itself check the firmware | Gives update integrity and rollback protection without risking the only board. Residual: G04 10 (Medium), G20 15 (High) | `scripts/update_esp32.py:28-51,76-93`; `esp32-2026-12-30/lab3-signed-board-update.json` (version 4 accepted, 6 refusals). Host demonstration: `src/updater.py:10-32`, `lab3-broker/updater-live.json` |
| G17 | 8-digit PIN for USB commands, salted hash on the board, 60 s wait after 5 wrong tries | SSP C10, C3; ETSI 5.6 | No protection; remove the commands from the firmware | PIN: little effort, keeps setup over USB. `esptool` goes around it. Removing commands: smaller attack surface, but Wi-Fi, CA and key setup need a new way | Setup and demo still work, and casual use of the USB port is refused | `scripts/provision_esp32.py:61-70,286-294`; `g15-g19-2026-12-30/usb-pin.txt` |
| G14, G20 | Retain: flash unencrypted, Secure Boot off; revoke a lost board | SSP C10 "Yes, partly met"; C11 "No, risk accepted" | Flash encryption and Secure Boot V2; secure element; locked enclosure | Retaining costs nothing and leaves key and hotspot password readable. The enclosure is cardboard | Burning the eFuses cannot be undone, one board, demo testbed. Field use needs all three measures | Register G14, G20; `lab7-board-revocation-drill.json` |

G20 acceptance: residual 15 (High) accepted by the risk owner Dasuki Bin Luqman, 30 December 2026 (recorded by Abdul Guddus Tariq, Context & Risk Lead). Treatment: Reduce (signed updates) and retain (no Secure Boot).

## 5.2 Communication security

### Authentication choice, measured

Loopback captures on port 8883 (X.509) and on a temporary port 8884 (PSK, closed afterwards). TCP payload of the handshake, frame by frame (`lab3-broker/lab3_tls.pcapng`, `lab3_psk_handshake.pcapng`).

| | X.509 mutual TLS | TLS-PSK |
|---|---|---|
| Handshake frames | 1,548 (ClientHello) + 2,411 (server flight) + 1,018 (client certificate flight) | 261 + 871 + 456 + 258 |
| Total TCP payload | 4,977 B | 1,846 B (about 63 % smaller) |
| TLS version in the capture | 1.3 | 1.2 |

Limits: the versions differ, later records such as session tickets after the X.509 handshake are not counted, and time and energy were not measured. `psk-comparison.json` lists only the first two X.509 frames (3,959 B); the client flight is encrypted in TLS 1.3 and is frame 8 of the capture.

| Risk IDs | Chosen mitigation | Standard, SSP control | Alternatives considered | Cost, constraint, effectiveness | Why this one | Where implemented and proof |
|---|---|---|---|---|---|---|
| G01, G03, G07 | MQTT over TLS 1.2 or newer with client certificates; port 1883 closed | SSP C1, C4, C6; ETSI 5.5 | HTTPS from each sensor; CoAP with DTLS (with or without OSCORE) | See the protocol table below | One connection per device, then small messages; topic ACLs per device; the bridge and Node-RED subscribe to the same stream | `deploy/broker/secure.conf:11-21`, `src/bridge.py:145-150`; `lab3-broker/verify-mqtt.json`, `esp32-2026-12-30/lab3-esp32-tls.pcapng` (TLS 1.2, `ECDHE-ECDSA-AES256-GCM-SHA384`) |
| G15, G14 | Relay on the laptop: listens on the hotspot, passes the encrypted bytes to the broker | SSP C14 | Open the broker listener to the hotspot | Relay: one more program and failure point; broker log shows the relay address. It holds no key and reads no message; it accepts only the MAC address of the board, 4 connections, 2 per address, TLS first byte. A MAC address can be copied. Broker on the hotspot: fewer parts, but any hotspot client reaches Mosquitto and its listener and firewall must change | The broker stays on the host-only address only; TLS still ends at the broker | `src/relay.py:23-27,208-227`, `launcher/greenhouse.ps1:19` (hotspot rule); `g15-g19-2026-12-30/relay-certificates-bridge.txt` |
| G16 | Board gets the time from the relay; the answer repeats 16 random bytes of the request | SSP C4 | Internet NTP; time without checking certificate dates; authenticated time (NTS) | Relay: no internet needed, answer not signed. NTP: needs internet from the hotspot and is also unauthenticated in its basic form. NTS: more code and a server | The board needs a time to check certificate dates, and the lab network need not reach the internet. Residual 3 (Very Low) | `src/relay.py:229-245`; register G16 |
| G19, G03 | TLS against replay on the path; bridge refuses readings older than 60 s, more than 10 s ahead, or not newer than the last one | SSP C4, C5 | No freshness check; sequence numbers stored on disk; signed messages | Few lines of code. Memory only: after a bridge restart a replay younger than 60 s passes once | Also stops an authorised client that sends old data again, without changing the message format | `src/bridge.py:21-22,77-94`; `g15-g19-2026-12-30/relay-certificates-bridge.txt` (3 of 4 refused, per the folder `README.md`) |

### MQTT compared with HTTP and CoAP (design reasoning)

| Criterion | MQTT over TLS (chosen) | HTTPS per reading | CoAP with DTLS |
|---|---|---|---|
| Transport | TCP, kept open | TCP, request and response | UDP |
| Handshake cost | Once per connection (4,977 B) | Again for every new connection | Once per DTLS session; lower transport overhead |
| Control per device | Broker ACL per topic | Access rules in the server | Access rules in the server; no broker ACL |
| Several readers | Publish and subscribe | Server must store or forward | Observe option or a proxy |
| End-to-end protection | No: the broker sees plaintext | No, if a proxy ends TLS | With OSCORE, also through proxies |
| Effort here | Mosquitto and `paho-mqtt` | New server code | New server and board code; the relay passes TCP only |

Security trade-off: with MQTT the broker ends TLS. It reads every message and is a single point of trust and of failure. This is accepted for one local broker on the group's own laptop. If an untrusted middle node is added, OSCORE or a signature inside the message is needed.

## 5.3 Gateway and network security

| Risk IDs | Chosen mitigation | Standard, SSP control | Alternatives considered | Cost, constraint, effectiveness | Why this one | Where implemented and proof |
|---|---|---|---|---|---|---|
| G02, G09 | Host firewall on the VM (only 22 and 8443 from the laptop, 7579 denied); block rules for other Windows services on the two lab networks | SSP C14, C8 | VLANs on managed switches; separate firewall device | Host firewall: no hardware. It does not stop attacks between devices in one segment. VLAN: managed switch or access point. Simulators, bridge and administrator share `192.168.56.1`, so the firewall does not separate them; certificates do | One laptop and one VM. For a site with many sensors, VLANs plus host firewalls | `deploy/platform/bootstrap.sh:162-169`; `lab4-post-hardening/nmap-post.txt`, `esp32-2026-12-30/lab4-vm-state.txt`. Windows: `LAB4_5_ANSWERS.md` Part 4 |
| G05, G11 | SSH with keys only, no root login, `fail2ban` (5 failures in 10 minutes, 30-minute ban), named accounts | SSP C3, C8; ETSI 5.1 | Passwords; passwords or keys with a second factor (MFA) | Keys: no password to guess. A stolen key file works alone. MFA: better against that, needs a second device or service per person. The ban also cuts the administrator tunnel from the same address | Removes password guessing at low effort. MFA is the next step | `deploy/platform/bootstrap.sh:121-160`; `lab4-post-hardening/ssh-password-refused.txt`, `g15-g19-2026-12-30/a7-ssh-lockout.txt` (ban 1.6 s after the first try), `lab4-roles-2026-12-30/role-tests.txt` |
| G11 | Bridge without administrator rights; scoped `Cbridge` rights | SSP C3 | Own Windows service account; VM service user (`deploy/platform/install-bridge.sh`) | Signed-in user: nothing extra to manage, but shares that user's files. Own account: better containment, more setup on each team laptop | Exception accepted 30 December 2026; the ACP limits what a stolen bridge key can do | `deploy/platform/provision_resources.py:66`; `lab5-platform/verify-platform.json` (bridge delete refused) |
| G08, G11 | Mobius uses the MySQL account `mobius`, limited to the database `mobiusdb`, instead of `root`. Done 30 December 2026 | SSP C3, C8 | Keep `root`; database on a second host | One account and grant. A stolen Mobius password no longer controls the whole database server | Least privilege at almost no cost | `deploy/platform/bootstrap.sh:16-18`; `report-2026-12-30/mysql-account.txt` |
| G08 to G11 | Disclosure policy in `SECURITY.md`; package lists as SBOM; automatic updates on the VM | SSP C16; C18 partly met | Automated SBOM and CVE scan in CI | Lists are manual and not scanned. 5 package updates were waiting on 30 December | Enough to look up a CVE by hand; scanning is on the roadmap | `SECURITY.md`; `lab4-post-hardening/sbom_gateway.txt`, `sbom_python.txt`; `report-2026-12-30/sbom-dpkg.txt`, `sbom-pip.txt` |

## 5.4 oneM2M platform security

| Risk IDs | Chosen mitigation | Standard, SSP control | Alternatives considered | Cost, constraint, effectiveness | Why this one | Where implemented and proof |
|---|---|---|---|---|---|---|
| G02, G06, G07 | nginx ends TLS in front of Mobius, checks the client certificate and CRL, and binds the certificate name to `X-M2M-Origin` | SSP C1, C4 | TLS inside Mobius | nginx: mature TLS and CRL handling, log of refused requests, independent of Mobius versions. One more service; plain HTTP on the VM loopback, so port 7579 must stay blocked | The binding refuses a false originator before it reaches Mobius | `deploy/platform/nginx.conf:4-13,16-25,35`; `lab5-platform/verify-platform.json`, `onem2m-nginx.json` |
| G02, G06, G11, G12 | Default deny; ACPs on every AE and container: one for telemetry (bridge create; dashboard read and discover) and one per active device for its settings | SSP C1, C3 | One telemetry ACP per device; one shared ACP for everything; open default policy | Per device for telemetry: finer, more to maintain, and no gain now because only the bridge writes telemetry and sensors have no certificate at nginx. One ACP for all: a sensor could read the settings of another | Each rule matches a real reader or writer | `deploy/platform/initialize-mobius.cjs:13`, `provision_resources.py:65-92`; `lab5-config-2026-12-30/access-tests.txt` (other identities get 4103) |
| G09 | nginx limits: 10 requests/s (burst 40) and 10 connections per certificate, 16 KB body | SSP C19 | No limit; limit in Mobius; separate gateway product | Configuration only. Does not protect against a flood of the network itself | Sits in front of the only entry to Mobius | `deploy/platform/nginx.conf:15-16,26-34`; `STATE.md` (253 of 300 fast requests got 429) |

## 5.5 Monitoring, detection and response

| Risk IDs | Chosen mitigation | Standard, SSP control | Alternatives considered | Cost, constraint, effectiveness | Why this one | Where implemented and proof |
|---|---|---|---|---|---|---|
| G09, G03 | Statistical rule (Welford): messages per device and minute; alert above mean + 3 standard deviations after 10 learned minutes, deviation at least 1.5; flood minutes are not learned | SSP C17 | Fixed threshold; machine learning model | Fixed: simplest, must be tuned per device. Welford: stores 3 numbers per device, adapts; needs 10 minutes after a restart and runs once a minute. ML: needs training data and attack samples that do not exist here | Adapts to the send rate of each device and can be explained line by line. A fixed limit (1 message/s, burst 10) also runs in the bridge | `deploy/monitoring/flows.json` node "Detect attacks", `src/bridge.py:18-45`; `esp32-2026-12-30/lab7-attacks.json` (A3, 27.85 s) |
| G01 to G03, G06, G13, G21 | 7 rules: brute-force, rate-anomaly, acp-changed, implausible-value, disk-full, sensor-mismatch, sensor-stale (4 exercised by A1 to A7) | SSP C15, C17 | Range and signature checks only | Fixed rules are clear but only find what they describe. Brute-force counts per source name, so a changed MQTT client ID can avoid it | Events from broker, host, nginx and Mobius reach one rule engine | `flows.json`; `lab7-attacks.json`, `g15-g19-2026-12-30/` |
| G05, G10 | Own stack: log shippers, Node-RED, InfluxDB, Grafana | SSP C15, C17 | SIEM product; cloud platform (AWS IoT Core, Azure IoT Hub) | Own stack: runs on one VM, container limits, rules are ours to maintain. SIEM: more memory and setup. Cloud: account, internet and data leaving the lab | Fits the 2048 MB VM and the host-only network; every rule is visible | `deploy/monitoring/compose.yaml`, `settings.js:9-18`; `lab7-screenshots/` |
| G05 | Hash-chained event archive on the laptop | SSP C17 | Write-once store on a second host | No hardware. A person with full access can rewrite the whole chain; records only while the Control Panel runs | Makes single changed or removed lines visible | `src/control_panel/archive.py:22,99-101,144`; `STATE.md` (changed line found in a copy) |
| G01, G14 | Playbook with layered revocation (CRL on broker and nginx, ACL, ACP) | SSP C20 | Block the IP address; stop the broker | IP block also cuts the other devices and the administrator on the shared address | Removes one identity and leaves the others running | `docs/INCIDENT_PLAYBOOK.md`; both revocation drill files |

## 5.6 Privacy and safety

| Risk IDs | Chosen mitigation | Standard, SSP control | Alternatives considered | Cost, constraint, effectiveness | Why this one | Where implemented and proof |
|---|---|---|---|---|---|---|
| G07, G08 | Telemetry holds no personal data (device, temperature, humidity, unit, time); extra fields are removed | SSP C5, C7; PDPA 2010 as benchmark; ETSI 5.8 | Send all fields of the device; add operator or location fields | No cost. Only administrator and audit logs hold personal data | Data minimisation: what is not collected cannot leak | `src/bridge.py:55-74`; `tests/test_bridge.py` |
| G08, G10 | 30-day retention: InfluxDB, Mobius readings (`et`), backups, event archive, nginx access log and journal on the VM (`auth.log`, `fail2ban.log`: 4 weekly files) | SSP C5, C7, C17 | Keep everything; 7 days; 1 year | Longer: more evidence, more data to lose and more disk. Shorter: less to investigate. 30 days covers the demo period with a bounded disk. `mosquitto.log` (about 22 MB a day, `STATE.md`) is rotated when the launcher starts or stops Mosquitto, into a compressed file that is deleted after 30 days | One period for all dated stores, long enough to look back over an incident | `deploy/monitoring/compose.yaml:20`, `src/bridge.py:136-137`, `backup.sh:86`, `archive.py:22`; test-script readings also expire after 30 days (30 December 2026); `deploy/platform/logrotate-greenhouse`, `journald-greenhouse.conf`; `report-2026-12-30/retention.txt` (deletion of expired readings not observed) |
| G03, G13 | Advisory only: no actuator | Controls 22 to 29 not applicable | Automatic fan or irrigation control with fail-safe | No safety functions to build or test; a false reading can only mislead a person | A wrong or forged value cannot move anything. Adding an actuator needs a new safety assessment | `docs/GREENHOUSE_DESIGN.md`, `deploy/broker/acl` (no command topic) |
| G13, G21 | DHT22 and DHT11 compared; silence reported | SSP C10, C19 | One sensor; three sensors with majority vote | One cheap extra sensor. Two sensors show disagreement, not which one is wrong. Humidity offset of 16 % RH measured for this pair | Cheapest way to notice a failed or disturbed sensor | `flows.json` node "Detect attacks"; `report-2026-12-30/sensor-mismatch.txt` (crafted readings). The test with a heated or cooled real sensor was dropped |

PDPA 2010 regulates personal data in commercial transactions. An academic testbed is none, so the Act is used as the privacy benchmark under SSP control 7.

## Protection at rest and in transit

### At rest

| Data and place | Protection | Gap |
|---|---|---|
| Laptop private keys, `.local/pki/` (including `ca.key`) | PKCS#8 AES-256; password protected with Windows DPAPI; Windows access rights | `broker.key` not encrypted. `.local/` is readable only by the Windows account of the lab user, SYSTEM and Administrators. A program of the same user can use the keys. `ca.key` is on the gateway laptop, not offline |
| Firmware signing key, ESP32 PIN, backup private key | Encrypted on the laptop (key password or DPAPI) | Same Windows account |
| Team setup package | None for the keys | Holds unencrypted key copies |
| Broker key and log, `C:\ProgramData\greenhouse-lab\` | Windows access rights | Not encrypted |
| ESP32 flash (private key, hotspot password) | PIN on USB commands only | Flash encryption off: readable with the board (G14) |
| VM keys and secrets, `/etc/greenhouse/` | Linux file modes | Virtual disk not encrypted |
| MySQL (Mobius) and InfluxDB | Database accounts and tokens; loopback or private container network | Data files not encrypted |
| Backups | OpenSSL CMS, AES-256-GCM, RSA-3072 recipient; private key only on the laptop | Restore over live data not tested |
| Event archive on the laptop | SHA-256 hash chain (integrity only) | Not encrypted |

To close the gaps: full-disk encryption of the VM and laptop, flash encryption and Secure Boot on new boards, keys for team members issued per person instead of copied.

### In transit

| Link | Protocol | Gap |
|---|---|---|
| Board to broker, through the relay | MQTT, TLS 1.2 mutual, `ECDHE-ECDSA-AES256-GCM-SHA384` | Time request on the same port is clear and unsigned |
| Simulators, bridge, log shippers, Node-RED to broker | MQTT, TLS 1.2 or newer, mutual | None seen |
| Bridge and Control Panel to nginx `:8443` | HTTPS, TLS 1.2/1.3, mutual | None seen |
| nginx to Mobius `127.0.0.1:7579`; Mobius to MySQL and Node-RED | Loopback on the VM | nginx and notification hops are plain HTTP |
| Node-RED to InfluxDB | HTTP on a private container network | Plain |
| Browser to Grafana and Node-RED | HTTP inside an SSH tunnel | Encrypted by SSH only |
| Browser to Control Panel `127.0.0.1:8788` | HTTP on the laptop only | Plain, loopback |
| Administrator to VM | SSH, Ed25519 keys | No second factor |
| Laptop to board over USB | Serial text, PIN to unlock | Not encrypted |

## Beyond the baseline

| Item | Evidence |
|---|---|
| Real ESP32-S3 with two sensors and mutual TLS; key made on the board | `esp32-2026-12-30/lab3-esp32-tls.pcapng` |
| Signed firmware update on the board, 6 refusal cases | `esp32-2026-12-30/lab3-signed-board-update.json` |
| Certificate date check in the board firmware | `LAB3_ANSWERS.md` section 8 |
| Relay filter, time from the relay, replay and freshness check | `g15-g19-2026-12-30/relay-certificates-bridge.txt` |
| USB PIN with wait after wrong tries | `g15-g19-2026-12-30/usb-pin.txt` |
| 7 alert rules, including sensor comparison and silent sensor | `flows.json`, `STATE.md` |
| Rate and resource limits on broker, bridge, nginx and containers | `secure.conf:3-12`, `nginx.conf:15-34`, `compose.yaml`; values in `STATE.md` |
| Encrypted daily backups with restore test into scratch targets | `backup.sh:80`; `STATE.md` |
| Hash-chained event archive | `src/control_panel/archive.py` |
| Threats G15 to G21 for the board path | `LAB6_THREAT_MODEL.md` |

Not built: MN-CSE, OSCORE or DTLS, secure element, machine-learning detection, cloud platform. The Welford rule is statistics, not machine learning.

## What a test changed

| Test | Finding | Change | Record |
|---|---|---|---|
| Expired broker certificate shown to the board | Firmware `greenhouse-1` accepted it: the TLS library of the board is built without date checks | `greenhouse-2` checks the dates; expired, not yet valid, wrong name and foreign CA refused | `LAB3_ANSWERS.md` section 8 |
| Week of operation and attack A3 | 62 false rate alerts in 7 days | Minimum deviation 1.5, only normal minutes learned; retest alerted after 48 s with no false alert that afternoon | `CODE_REVIEW.md:127` |
| Weekly rotation of `fail2ban.log` | 2 real bans became 1,233 ban events | Log shipper opens the replaced file again | `CODE_REVIEW.md:19` |
| Review of revocation list handling | Start and Update did not deploy a new CRL | Both deploy it; Check shows the days left | `CODE_REVIEW.md:24`, `STATE.md` |
| 120 readings of the two board sensors | DHT11 reads 16 % RH below the DHT22 | Rule corrects the gap | `STATE.md` |
| Port scan of the laptop from the VM | 135, 445 and 8787 answered | Block rules on the two lab networks | `esp32-2026-12-30/lab1-open-ports.txt`, `LAB4_5_ANSWERS.md` Part 4 |
| Check of VM key files against the lab sheet | `platform.key` was mode 640 | Set to 600 | `LAB4_5_ANSWERS.md` Part 4 |

## Benchmark: OWASP IoT Top 10 (2018)

Priority: P1 before any use outside the lab, P2 next, P3 later.

| Item | Status | Evidence | One shortfall | Mitigation, priority |
|---|---|---|---|---|
| I1 Weak, guessable or hardcoded passwords | Met | Certificates for MQTT and oneM2M, key-only SSH, generated passwords; `ssh-password-refused.txt` | Dashboards use one password factor | MFA or single sign-on, P3 |
| I2 Insecure network services | Partly | 1883 closed; `nmap-post.txt` shows 22 and 8443 | Windows rules cover only the two lab networks; the Private profile is off | Turn the firewall on for all profiles with allow rules, P1 |
| I3 Insecure ecosystem interfaces | Met | mTLS and ACPs; web pages on loopback; foreign Host or Origin refused | Plain HTTP between nginx and Mobius on the VM | Unix socket or TLS on that hop, P3 |
| I4 Lack of secure update mechanism | Partly | `lab3-signed-board-update.json` | USB only, no Secure Boot | Secure Boot V2 on new boards and signed updates over the air, P1 |
| I5 Insecure or outdated components | Partly | Pinned container versions, version ranges for Python packages, `sbom_gateway.txt`, `sbom_python.txt`, `unattended-upgrades` | No automated CVE scan of the package lists | Weekly `pip-audit` and package scan, P2 |
| I6 Insufficient privacy protection | Met for telemetry, partly for logs | Field allow-list, 30-day retention, `mosquitto.log` rotated at lab start and stop, archives deleted after 30 days | `mosquitto.log` is rotated only then, so a lab that runs for weeks keeps one growing file | Rotate while Mosquitto runs, or ship to a separate log host, P2 |
| I7 Insecure data transfer and storage | Partly | TLS on all links between machines; encrypted keys and backups | VM disk, databases and board flash not encrypted | Disk encryption for the VM, flash encryption on new boards, P2 |
| I8 Lack of device management | Partly | Certificate inventory, revocation drills, signed update | Renewal and update are manual, one device at a time | Automatic enrolment and renewal with a device list, P3 |
| I9 Insecure default settings | Met | Anonymous MQTT off, default deny in Mobius and UFW, default nginx site removed | Without a PIN set, all USB commands work | Require a PIN at first setup, P2 |
| I10 Lack of physical hardening | Not met | Register G14, G20 (15, High) | Key readable and firmware replaceable by a person with the board; cardboard enclosure | Flash encryption, Secure Boot V2, disabled debug ports and a locked enclosure on new hardware, P1 |

Two areas that comply: I1 and I9. Main shortfall: I10, because it covers the two High risks. Software cannot fix it on this board without burning eFuses, so the mitigation applies to the next hardware.
