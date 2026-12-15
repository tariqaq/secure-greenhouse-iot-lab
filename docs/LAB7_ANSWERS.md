# Lab 7 reflection answers — greenhouse project

These are provisional answers. Windows Mosquitto anonymous 1883 and two Python simulator messages have been observed; the Ubuntu installer is in progress. Mobius, log collection, dashboards, alerts and incident response have not been deployed or measured. Offline tests do not establish integration or detection.

1. **Which attack was hardest to detect, and what extra telemetry would help?** No attack detection comparison has been measured yet. A plausible difficult case is an authorised, compromised sensor sending plausible but false readings: authentication and topic ACLs alone would not distinguish it from valid traffic. Device identity, timestamps, historical readings, sensor health, and independent environmental measurements could support investigation. Compare actual missed detections and times after testing.

2. **How would false positives from the z-score detector be reduced for 300 devices?** Establish an adequate per-device or comparable-peer baseline, account for time of day and greenhouse conditions, enforce a minimum sample count and variance floor, and require sustained anomalies or corroborating signals before escalation. Evaluate against labelled normal and incident periods, tune thresholds and monitor alert rates; no threshold or false-positive rate has been measured here.

3. **How should monitoring itself be protected?** Use separate least-privilege identities, TLS, restricted network access and named dashboard roles; protect and rotate secrets, retain logs and backups, monitor collector and dashboard health, and alert on missing events or service failure. Test recovery and tamper resistance on the deployed system. These are planned controls, not observed protections.

4. **What severities and notification routes suit the rules?** Proposed critical: confirmed certificate/origin spoofing or unauthorised ACP change, routed immediately to the incident lead and administrator. High: repeated authentication or ACL denials, routed to the security operator. Medium: persistent statistical anomaly, routed to the greenhouse operator for confirmation; informational: isolated anomaly or routine service event, shown on the dashboard. Set escalation, quiet periods and contact channels with the team after observing real alert volume. None has been implemented or timed yet.


## Checkpoint — 16 December 2026

Current execution status and exact resume steps are in the repository root RESUME.md and STATE.md. VM allocation is fixed at3072MB RAM and4cores. Two virtual random-data sensors are the authorized current setup. Baseline broker/simulator probes passed; platform and monitoring deployment, live security tests and Lab7 completion remain pending. This document describes plans or analysis unless an observed result is explicitly identified.

<!-- live-checkpoint -->
Current checkpoint (2026-12-16 01:01:39 +08:00): STOPPED by explicit user instruction. Guest reboot after Hyper-V paravirtualization change is unverified; package repair pending. No further operations until user resumes; Lab7 incomplete. See root STATE.md and RESUME.md for detailed observed results, pending work and continuation commands. VM allocation remains3072MB RAM/4cores. Planned controls are not verified results.
<!-- /live-checkpoint -->
