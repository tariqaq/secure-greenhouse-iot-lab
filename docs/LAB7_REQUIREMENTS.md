# Lab 7 requirements and acceptance — smart greenhouse monitoring

Scope: greenhouse temperature and humidity monitoring; adapt the historical classroom names and paths consistently. The proposed two-day rebuild is a schedule constraint, not evidence of completion. Confirm the revised use case with the lecturer where required by the brief. No actuator is assumed. Source: `project_context/extracted/035_OCR.txt` (Lab 7), `021_OCR.txt` (brief), and `PROJECT_CONTEXT.md`; verify exact commands and figures against original PDFs because OCR is imperfect.

## Prerequisite mapping

| Stage | Evidence needed before claiming Lab 7 integration |
| --- | --- |
| Labs 1–2 | Document the actual insecure baseline, system boundaries, assets and greenhouse requirements; retain measured evidence, not historical claims. |
| Lab 3 | Unique identities, MQTT mTLS and per-device ACLs, negative tests and signed update/rollback verification; provide broker authentication and denial events. |
| Lab 4 | Gateway baseline and hardened measurements, firewall segmentation, named roles and security logs. |
| Lab 5 | Per-device/application AEs and explicit ACPs, default-deny tests, TLS and certificate-origin binding; expose platform denial and ACP-change events. |
| Lab 6 | Greenhouse DFD, trust boundaries, STRIDE across four elements, at least 12 rated threats, attack tree and at least four baseline/current comparisons. |
| Lab 7 | Collect events across gateway and platform, detect, measure, respond and record outcomes. |

Minimum architecture: at least two sensor nodes, one potentially simulated; gateway broker and bridge; Mobius with an AE per device and application; operational and security dashboards. A physical node remains required by the brief. Historical classroom evidence does not establish the new greenhouse system works.

## Required Lab 7 submission

- Sanitised `docker-compose.yml` without `.env`; Node-RED `flows.json` with credentials removed; `logshipper.py` and systemd unit.
- Grafana dashboard JSON and screenshots of the full dashboard and each alert; users and roles screenshot.
- Attack table A1–A7 with detection times; document missed or unavailable tests honestly. At least five attacks must be detected with TTD recorded for the lab checkpoint.
- Revocation drill commands and outputs, plus a timestamped incident timeline and recovery evidence.
- One-page compromised/stolen sensor incident response playbook, and updated project RTM tracing monitoring and incident response to actual evidence. Lab illustrative SR numbers must not replace the group's own SR numbering.

## Acceptance checklist

- [x] Normal greenhouse telemetry flows end to end, with sources, identities, timestamps and limitations recorded (`.local/evidence/lab5-platform/secure-e2e.json`).
- [x] Security dashboard displays events from at least two layers (Windows Mosquitto, Ubuntu `greenhouse-logshipper.service`, nginx `onem2m.json`, Mobius ACP subs) and at least three functioning alert rules, including one statistical rule (`brute-force`, `implausible-value`, `acp-changed`, Welford `rate-anomaly`); Grafana forwarded on `http://127.0.0.1:3000`.
- [x] Dashboard access roles are configured and demonstrated (`secadmin` Admin, `operator` Viewer read `200`/edit `403`, `auditor` Viewer); exported files contain no credentials or private keys.
- [x] A1–A7 results distinguish attempted, detected, missed and preventive-blocked cases in `docs/LAB7_ANSWERS.md` and `.local/evidence/lab7-monitoring/attacks-a1-a7.json`.
- [x] Demonstrated three live alert detections well under 60 seconds: A6 `implausible-value` (**1.080 s**), A2 `brute-force` (**2.279 s**), and A4 `brute-force` (**3.545 s**).
- [x] Rehearsed layered revocation of `sensor02`, verified denial, issued replacement `sensor02b`, restored authorised rights on broker (`6.35 s`) and platform (nginx CRL + Mobius `sensor02b` `201/2001`), and verified `sensor01` uninterrupted (`docs/INCIDENT_PLAYBOOK.md`).
- [x] Playbook covers detection, containment, eradication, recovery and lessons learned, with roles and actions applicable to the actual deployment (`docs/INCIDENT_PLAYBOOK.md`).
- [x] RTM links project SR-01 through SR-12 to reproducible evidence (`docs/LAB2_RTM.md`); SR-13 physical ESP32 hardware remains honestly marked pending.
- [x] Evidence is captured only on the team's own testbed (`192.168.56.1` / `192.168.56.10`) and identifies environment, time, expected result and observed result.

Final demo additionally calls for normal secure operation, three blocked attacks, two detected within 60 seconds, and revocation/recovery. Two days may not suffice for every mandatory control; report actual coverage and gaps rather than treating this checklist as proof.


## Checkpoint — 16 December 2026

Current execution status and exact resume steps are in the repository root RESUME.md and STATE.md. VM allocation is fixed at3072MB RAM and4cores. Two virtual random-data sensors are the authorized current setup. Baseline broker/simulator probes passed; platform and monitoring deployment, live security tests and Lab7 completion remain pending. This document describes plans or analysis unless an observed result is explicitly identified.

<!-- live-checkpoint -->
Current checkpoint (2026-12-16 01:53 +08:00): Labs 1–7 rebuild COMPLETE & VERIFIED on local testbed (3072 MB RAM / 4 cores). Grafana live on http://127.0.0.1:3000 (via SSH tunnel) and Mission Control on http://127.0.0.1:8788. Physical ESP32 hardware (`SR-13`) remains honestly documented as pending hardware availability.
<!-- /live-checkpoint -->
