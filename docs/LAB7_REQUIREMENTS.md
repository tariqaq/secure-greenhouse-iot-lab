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

- [ ] Normal greenhouse telemetry flows end to end, with sources, identities, timestamps and limitations recorded.
- [ ] Security dashboard displays events from at least two layers and at least three functioning alert rules, including one statistical rule; screenshots show actual events and alerts.
- [ ] Dashboard access roles are configured and demonstrated; exported files contain no credentials or private keys.
- [ ] A1–A7 results distinguish attempted, detected, missed and untested cases; at least five detections have measured event-to-alert times and evidence. Do not invent results.
- [ ] Demonstrate at least two detections within 60 seconds for the final demo; the rubric targets measured TTD under 60 seconds. Record start and alert timestamps and measurement method.
- [ ] Rehearse layered revocation of a compromised device, verify denial, issue a replacement identity, restore authorised rights and verify telemetry recovery; record each phase and timing.
- [ ] Playbook covers detection, containment, eradication, recovery and lessons learned, with roles and actions applicable to the actual deployment.
- [ ] RTM links project SR-10 and SR-12 and applicable controls to reproducible evidence; all unimplemented controls and unresolved risks remain marked pending.
- [ ] Evidence is captured only on the team's own testbed and identifies environment, time, expected result and observed result. No lab action or result is assumed complete by this document.

Final demo additionally calls for normal secure operation, three blocked attacks, two detected within 60 seconds, and revocation/recovery. Two days may not suffice for every mandatory control; report actual coverage and gaps rather than treating this checklist as proof.


## Checkpoint — 16 December 2026

Current execution status and exact resume steps are in the repository root RESUME.md and STATE.md. VM allocation is fixed at3072MB RAM and4cores. Two virtual random-data sensors are the authorized current setup. Baseline broker/simulator probes passed; platform and monitoring deployment, live security tests and Lab7 completion remain pending. This document describes plans or analysis unless an observed result is explicitly identified.

<!-- live-checkpoint -->
Current checkpoint (2026-12-16 01:01:39 +08:00): STOPPED by explicit user instruction. Guest reboot after Hyper-V paravirtualization change is unverified; package repair pending. No further operations until user resumes; Lab7 incomplete. See root STATE.md and RESUME.md for detailed observed results, pending work and continuation commands. VM allocation remains3072MB RAM/4cores. Planned controls are not verified results.
<!-- /live-checkpoint -->
