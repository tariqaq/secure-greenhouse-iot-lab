# Lab 2 greenhouse context and requirements traceability

The system is an advisory smart greenhouse temperature and humidity monitor. Two Python nodes currently simulate readings; a physical node is planned and remains necessary for the project minimum architecture. The intended flow is sensors → Mosquitto → bridge → Mobius/MySQL → operational and security dashboards. The Ubuntu 24 installer is in progress with 3,072 MB RAM and four cores. Mobius and monitoring are not yet deployed.

Observed baseline: Windows Mosquitto 2.1.4 on the host-only network accepted anonymous MQTT on port 1883; a hello probe passed. Two Python simulators sent six messages at five-second intervals. These observations establish only the local broker baseline, not end-to-end operation or security. Eight offline Python tests and a Node monitoring test passed; they are not integration evidence.

## Asset inventory

| Asset | Security value | Main exposure |
| --- | --- | --- |
| Sensor nodes and firmware | Reliable measurements and identity | Spoofing, physical access, malicious updates |
| Temperature and humidity telemetry | Integrity and availability of greenhouse observations | Modification, replay, loss |
| Device private keys | Unique device authentication | Theft or disclosure |
| CA signing key | Trust in all issued identities | Compromise enables impersonation |
| MQTT broker and ACLs | Controlled message delivery | Anonymous access and cross-topic publication |
| Bridge and service identity | Validated transfer to platform | Malicious payloads, excessive privileges |
| Ubuntu gateway and configuration | Service availability and isolation | Unpatched services, unsafe access |
| Mobius resources and ACPs | Authorised oneM2M storage | Origin spoofing and unauthorised access |
| MySQL database and backups | Persistence and recovery | Privileged account compromise, data loss |
| Dashboards and security logs | Operational visibility and detection | Tampering, excessive access, outage |
| Update verification key and version state | Authenticity and rollback resistance | Key substitution or state rollback |

## Mandatory control traceability

All security controls below are **pending deployment and integration verification**. Existing local code or offline tests are preparatory evidence only. Group SR numbers follow the documented project mapping and should be reviewed for the revised use case.

| Mandatory | Group SR | Planned verification and acceptance evidence | Status |
| --- | --- | --- | --- |
| M1 unique X.509 identities | SR-01 | Public certificate inventory, unique subjects/keys and certificate authentication checks | Pending |
| M2 MQTT mTLS, plaintext closed | SR-02 | Valid certificate connects on 8883; missing/untrusted certificate and plaintext 1883 rejected; capture and logs | Pending; insecure baseline 1883 observed |
| M3 topic ACLs | SR-03 | Each node publishes own topic; cross-device publish denied with broker evidence | Pending |
| M4 signed updates and rollback protection | SR-09 | New signed version accepted; tampering, replay and rollback rejected after restart; document state protection limits | Pending integration; offline test exists |
| M5 gateway hardening and segmentation | SR-08 | Before/after port/service and hardening measurements; firewall boundary tests | Pending |
| M6 named roles for people and services | SR-04 | Demonstrate permitted and denied operations using distinct identities | Pending |
| M7 ACPs and default deny | SR-05 | ACP inventory for every AE/container; authorised access succeeds and unauthorised access returns 4103 | Pending |
| M8 CSE TLS and certificate-origin binding | SR-02, SR-05 | HTTPS client certificate succeeds, spoofed origin and missing certificate fail; backend externally inaccessible | Pending |
| M9 STRIDE and risk model | SR-11 | Greenhouse DFD and boundaries, at least 12 rated threats, attack tree and validation comparisons | Pending |
| M10 monitoring | SR-10 | Events from at least two layers, at least three alert rules including statistical rule, measured detection times | Pending |
| M11 incident response and revocation | SR-12 | Playbook, recorded certificate/authorisation revocation, replacement and recovery timeline | Pending |
| M12 minimisation and retention when personal data processed | SR-06 | Identify any personal data, justify minimisation and retention, verify configured deletion where applicable | Pending applicability and implementation review |

Additional project requirements: SR-07 secrets handling and SR-13 dual-sensor disagreement remain pending. Confirm SR-13 applicability and threshold for the revised physical greenhouse node. Retain evidence identifiers and actual results in this matrix as work proceeds; do not convert planned tests into passes.


## Checkpoint — 16 December 2026

Current execution status and exact resume steps are in the repository root RESUME.md and STATE.md. VM allocation is fixed at3072MB RAM and4cores. Two virtual random-data sensors are the authorized current setup. Baseline broker/simulator probes passed; platform and monitoring deployment, live security tests and Lab7 completion remain pending. This document describes plans or analysis unless an observed result is explicitly identified.

<!-- live-checkpoint -->
Current checkpoint (2026-12-16 01:01:39 +08:00): STOPPED by explicit user instruction. Guest reboot after Hyper-V paravirtualization change is unverified; package repair pending. No further operations until user resumes; Lab7 incomplete. See root STATE.md and RESUME.md for detailed observed results, pending work and continuation commands. VM allocation remains3072MB RAM/4cores. Planned controls are not verified results.
<!-- /live-checkpoint -->
