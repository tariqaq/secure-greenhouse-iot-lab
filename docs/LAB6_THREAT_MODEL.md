# Lab 6 greenhouse threat model

This is a planned analysis, not evidence that controls or residual risks have been tested. Scope is advisory temperature and humidity monitoring; no actuator or safety control is assumed. Ratings below use preliminary likelihood × impact, each 1–5, for prioritisation; verify the course scale and reassess after measured tests. Residual ratings are targets contingent on successful treatment, not observed outcomes.

```mermaid
flowchart LR
  subgraph Field[Field boundary]
    S[ESP32 dual sensors] 
    SIM[Simulated sensor02]
  end
  subgraph Host[Windows host boundary]
    B[Mosquitto broker]
    L[Broker logs]
  end
  subgraph VM[Ubuntu VM boundary]
    BR[Bridge]
    C[Mobius CSE]
    DB[(MySQL)]
    M[Monitoring]
  end
  U[Authorised operator] -->|HTTPS dashboard| M
  S -->|MQTT telemetry| B
  SIM -->|MQTT telemetry| B
  B -->|subscription| BR
  B --> L -->|security events| M
  BR -->|oneM2M requests| C --> DB
  C -->|events| M
```

The field-to-host network, host-to-VM network, operator access and service-to-database connections cross distinct trust boundaries. A compromised device is not trusted to publish for another device; a compromised bridge is not a platform administrator. Actual network routes, service configuration and permissions require verification.

Assets: A1 readings and their integrity; A2 device/service certificates and keys; A3 broker availability and ACLs; A4 firmware and configuration; A5 operator accounts and audit records; A6 platform resources and ACPs; A7 database and backups; A8 monitoring and alerts. Owners are accountable for coordinating treatment: Amjad (testbed and integration), Fadhil (testing/evidence), Tariq (context and risk), Dasuki (PKI and security controls).

The source mappings use the supplied [MTSFB course draft](../project_context/extracted/016_MTSFB2511R0_IoT_SSP_Management_rev_draft.txt), clause 5: T-Sec-2 firmware exposure, T-Sec-3 weak defaults/misconfiguration, and T-Sec-4 interception/manipulation of communications. These are closest contextual mappings, not claims that the draft contains the exact project scenario. An em dash indicates no precise mapping asserted.

| ID | STRIDE / asset | Threat and course mapping | Initial | Treatment / target residual | Owner |
|---|---|---|---:|---|---|
| G01 | Spoofing A2,A3 | Impersonate sensor; T-Sec-3 | 4×4=16 | Unique mTLS identities and topic ACL; 2×4=8 | Dasuki |
| G02 | Spoofing A2,A6 | Spoof originator; T-Sec-3 | 4×4=16 | Bind client certificate to originator; 2×4=8 | Dasuki |
| G03 | Tampering A1 | Modify telemetry in transit; T-Sec-4 | 4×4=16 | TLS, validation and identity checks; 2×4=8 | Amjad |
| G04 | Tampering A4 | Install malicious or older firmware; T-Sec-2 | 3×5=15 | Signed updates and persistent rollback protection; 2×5=10 | Dasuki |
| G05 | Repudiation A5 | Deny administrative change; T-Sec-3 | 3×3=9 | Named accounts and protected logs; 2×3=6 | Tariq |
| G06 | Repudiation A6 | ACP change lacks attribution; T-Sec-3 | 3×4=12 | Audit identity and ACP changes; 2×4=8 | Dasuki |
| G07 | Disclosure A1,A2 | Read plaintext traffic; T-Sec-4 | 4×3=12 | TLS and close plaintext; 2×3=6 | Dasuki |
| G08 | Disclosure A7 | Read backups or logs without authority; T-Sec-3 | 3×4=12 | Restricted access and protected backups; 2×4=8 | Amjad |
| G09 | Denial of service A3 | Flood broker and interrupt readings; T-Sec-1 | 4×4=16 | Limits, segmentation and alerting; 3×4=12 | Fadhil |
| G10 | Denial of service A7,A8 | Exhaust VM storage; — | 3×4=12 | Retention, capacity alert and backup; 2×4=8 | Amjad |
| G11 | Elevation A6 | Compromised bridge gains admin authority; T-Sec-3 | 3×5=15 | Unprivileged service and scoped ACPs; 2×5=10 | Dasuki |
| G12 | Elevation A6,A8 | Viewer changes protected resources; T-Sec-3 | 3×4=12 | Separate roles and default deny; 2×4=8 | Dasuki |
| G13 | Tampering A1 | Physical sensor manipulation; — | 3×4=12 | Enclosure, disagreement and stale-data alerts; 2×4=8 | Amjad |
| G14 | Disclosure A2 | Physical extraction of device key; T-Sec-3 | 3×5=15 | Physical protection and revocation; 2×5=10 | Dasuki |

The highest initial score is 16, shared by G01, G02, G03 and G09. The following tree examines G01. OR branches: obtain a valid sensor key; exploit anonymous or incorrectly configured broker access; or abuse an overly broad topic ACL with another valid identity. Each leaf should be tested or assessed independently. Protecting keys alone does not resolve misconfiguration or broad ACLs.

## Planned baseline versus current validation

| Comparison | Baseline observation to capture | Current target test | Status |
|---|---|---|---|
| G01 / G07 broker identity | Isolated anonymous plaintext connection and capture | Require client certificate, reject unknown identity, verify 1883 closed and 8883 protected | Pending evidence |
| G01 topic separation | Publish across device topics in isolated baseline | Sensor01 own-topic delivery succeeds; cross-topic publish absent and broker denial recorded | Pending evidence |
| G02 platform impersonation | Baseline originator spoof attempt | Mismatched certificate/originator rejected; authorised request succeeds | Pending evidence |
| G12 platform authorisation | Baseline unauthorised resource access | Explicit ACP blocks forbidden operation, expected 4103; permitted operation succeeds | Pending evidence |

For each test record setup, timestamp, commands, expected and actual results, independent observation and evidence path. Re-rate residual risk only after control verification; document failures and compensating actions. No results above are claimed as completed.


## Checkpoint — 16 December 2026

Current execution status and exact resume steps are in the repository root RESUME.md and STATE.md. VM allocation is fixed at3072MB RAM and4cores. Two virtual random-data sensors are the authorized current setup. Baseline broker/simulator probes passed; platform and monitoring deployment, live security tests and Lab7 completion remain pending. This document describes plans or analysis unless an observed result is explicitly identified.

<!-- live-checkpoint -->
Current checkpoint (2026-12-16 01:01:39 +08:00): STOPPED by explicit user instruction. Guest reboot after Hyper-V paravirtualization change is unverified; package repair pending. No further operations until user resumes; Lab7 incomplete. See root STATE.md and RESUME.md for detailed observed results, pending work and continuation commands. VM allocation remains3072MB RAM/4cores. Planned controls are not verified results.
<!-- /live-checkpoint -->
