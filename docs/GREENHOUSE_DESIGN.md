# Smart greenhouse monitoring design

Status: planned design; no deployment, security control, hardware wiring, or test result is established by this document. This is a greenhouse monitoring pivot from the historical classroom project. The system reports conditions and alerts; it does not operate irrigation, ventilation, heaters, or other actuators and must not be relied upon as a safety controller.

## Context and architecture

A physical ESP32 with two DHT22 sensors and a simulated second device publish greenhouse temperature and relative humidity. The Windows host runs Mosquitto; an Ubuntu VM runs the bridge, Mobius/MySQL and monitoring services. Confirm VM networking, addresses, host firewall and actual board pinout during implementation. Use stable names and configuration rather than hard-coded addresses. Physical readings and simulated readings must be identifiable in dashboards and evidence.

```text
ESP32 / simulator -- MQTT --> Windows Mosquitto -- MQTT --> Ubuntu bridge
                                                        --> Mobius --> MySQL
Ubuntu monitoring: broker/bridge/platform events --> Node-RED/InfluxDB/Grafana
Authorized users --> restricted dashboards and platform endpoints
```

Trust boundaries are device-to-host, host-to-VM, external client-to-VM, and service-to-database. Baseline captures may use MQTT 1883 and HTTP 7579 only in an isolated lab; the target uses MQTT mTLS on 8883, certificate-authenticated HTTPS through nginx on 8443, no exposed plaintext listener, private CSE backend and local-only database. Firewall rules must admit only required source/destination pairs. Service certificates are unique; broker ACLs limit each device to its own publish topic and the bridge to its subscription. Bind platform certificate identities to allowed oneM2M originators; explicitly attach least-privilege ACPs to every AE and container, with default deny. Verify Mobius behavior rather than assuming configuration support.

Use `greenhouse/<device>/telemetry` and bridge subscription `greenhouse/+/telemetry`; payload fields `device`, `temperature`, `hum`, `unit`, `ts`, with validated identity, type, range and timestamp. A five-second interval is planned. Flag paired sensor differences above 2 °C or 10 percentage points RH, and stale/missing readings; these are diagnostic thresholds, not horticultural advice. Store telemetry and security logs for 30 days, rotate daily backups, and measure the planned 10-minute recovery objective. Named user accounts and logs may contain personal data; minimize access and retention. Keep keys and credentials outside source and evidence. Signed firmware/config updates need verified signatures and persistent anti-rollback state.

Assets include sensor accuracy and availability, device/service identities and private keys, MQTT messages, platform resources and ACPs, database and backups, dashboard accounts, logs, and the host/VM configuration. Actors include operators, maintainers, service identities, local network clients and a person with physical device access. Threats below are initial qualitative estimates (likelihood × impact, each 1–5); rescore with course scales and observed conditions.

## Initial STRIDE risk register

| ID | Category / element | Threat | L × I | Planned treatment and verification |
|---|---|---|---|---|
| G01 | Spoofing / device | Attacker impersonates a sensor | 4 × 4 | Unique mTLS identity and per-device ACL; reject unknown certificate. |
| G02 | Spoofing / platform | Client claims another originator | 4 × 4 | Bind certificate to originator at proxy; test mismatched identity. |
| G03 | Tampering / telemetry | Network client modifies readings | 4 × 4 | TLS and schema validation; test malformed and unauthorized messages. |
| G04 | Tampering / firmware | Malicious firmware or rollback changes readings | 3 × 5 | Signed updates and persistent version counter; test altered and older images. |
| G05 | Repudiation / account | Operator denies an administrative change | 3 × 3 | Named accounts and protected time-stamped audit logs; review change records. |
| G06 | Repudiation / platform | ACP change cannot be attributed | 3 × 4 | Log authenticated identity and ACP changes; exercise notification and audit trail. |
| G07 | Information disclosure / MQTT | Local observer reads telemetry or credentials | 4 × 3 | mTLS and close plaintext; verify listener and packet capture. |
| G08 | Information disclosure / database | Unauthorized user reads logs or backups | 3 × 4 | Restrict database and backup access, encrypt backups where supported; test access. |
| G09 | Denial of service / broker | Flooding prevents new readings | 4 × 4 | Limits, firewall and alerts; measure detection and recovery under controlled load. |
| G10 | Denial of service / VM | Disk exhaustion stops ingestion | 3 × 4 | Retention, capacity alerts and backups; test recovery with a safe lab simulation. |
| G11 | Elevation of privilege / bridge | Compromised bridge alters platform administration | 3 × 5 | Unprivileged service account and scoped ACPs; attempt forbidden operation. |
| G12 | Elevation of privilege / dashboard | Viewer changes protected resources | 3 × 4 | Separate roles and default deny; verify unauthorized request returns 4103 where applicable. |
| G13 | Tampering / physical sensor | Sensor is disconnected or manipulated | 3 × 4 | Protect enclosure, compare paired sensors and alert on stale data; exercise both cases. |
| G14 | Information disclosure / device | Physical access exposes private key | 3 × 5 | Restrict physical access, use available hardware protection and rehearse revocation; residual extraction risk remains. |

Attack tree: **produce a false trusted reading** by (1) stealing a device key and publishing under its identity, (2) changing firmware or rolling it back, (3) modifying a reading in transit, or (4) physically manipulating a sensor. Identity revocation, signed updates, TLS and sensor disagreement detection address different branches; none alone proves reading integrity.

## Evidence and lab progression

1. Document an isolated insecure baseline and capture authorized attacks; label all baseline evidence clearly.
2. Update context, assets, requirements and traceability for greenhouse use; preserve historical classroom material as historical.
3. Build PKI, MQTT mTLS and ACLs; demonstrate positive, negative, revocation, signature and rollback cases.
4. Record host/VM inventory, pre/post hardening measurements, segmentation and role tests.
5. Configure platform identities, per-resource ACPs and HTTPS identity binding; demonstrate permitted, denied and spoofed requests. Teaching actuator examples do not extend project scope.
6. Refine DFD, rated STRIDE register and attack tree; compare at least four baseline/current cases using actual evidence.
7. Collect events from at least two layers, implement at least three alert rules including a statistical rule, measure at least five attack detections, and rehearse incident response, certificate revocation and recovery. Record timings and failures rather than asserting targets were met.

For each result retain date, test conditions, commands/configuration with secrets redacted, expected and actual outcome, and evidence reference. Public repository material must exclude private keys, passwords, personal data and unsafe production credentials; scan history and generated artifacts before publication.


## Checkpoint — 16 December 2026

Current execution status and exact resume steps are in the repository root RESUME.md and STATE.md. VM allocation is fixed at3072MB RAM and4cores. Two virtual random-data sensors are the authorized current setup. Baseline broker/simulator probes passed; platform and monitoring deployment, live security tests and Lab7 completion remain pending. This document describes plans or analysis unless an observed result is explicitly identified.

<!-- live-checkpoint -->
Current checkpoint (2026-12-16 01:01:39 +08:00): STOPPED by explicit user instruction. Guest reboot after Hyper-V paravirtualization change is unverified; package repair pending. No further operations until user resumes; Lab7 incomplete. See root STATE.md and RESUME.md for detailed observed results, pending work and continuation commands. VM allocation remains3072MB RAM/4cores. Planned controls are not verified results.
<!-- /live-checkpoint -->
