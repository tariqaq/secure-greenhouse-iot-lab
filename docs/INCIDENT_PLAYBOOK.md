# Device revocation rehearsal playbook

Status: planned, not executed. Use a controlled lab, obtain the device certificate serial and verify the intended identity is sensor02. Record timestamps from a synchronized clock, commands and redacted results. Keep sensor01 operating and observe its telemetry throughout. Protect CA keys, backups and evidence.

1. Record the incident start, symptom, affected device, baseline sensor01/sensor02 message arrival, certificate serial and current ACL/ACP/network state. Preserve relevant broker, bridge and platform logs.
2. Contain sensor02: revoke its certificate through the issuing CA, regenerate and publish a valid CRL, install it on the broker and reload or restart Mosquitto according to its documented behavior. Disconnect the existing sensor02 session: CRL checks on new connections alone do not necessarily terminate an established session. Verify reconnection is denied while sensor01 still publishes.
3. Revoke the sensor02 platform identity and access in the applicable ACPs; test that sensor02 operations are denied and sensor01 operations still succeed. Remove the sensor02 broker ACL authorization if appropriate. Apply a narrowly scoped network block where an independently identifiable source permits it; do not block the shared host or sensor01. Record each layer and its observed result.
4. Investigate and remediate the suspected compromise. Issue a new unique identity and key for replacement sensor02, authorize only its own topic and required platform resources, and securely provision it. Verify old credentials remain denied, replacement telemetry succeeds and sensor01 remains operational. Never reuse the revoked private key.
5. Record detection time, containment time, replacement and recovery time, evidence references, unsuccessful steps and follow-up owner. Compare observed recovery with the planned 10-minute objective; do not claim it was met without measurement. Preserve relevant logs under the retention policy.

| Event | Timestamp | Evidence / result |
|---|---|---|
| Incident begins / detected | | |
| Broker revocation and disconnect | | |
| ACP and network containment | | |
| Replacement provisioned | | |
| Old denied, replacement and sensor01 verified | | |


## Checkpoint — 16 December 2026

Current execution status and exact resume steps are in the repository root RESUME.md and STATE.md. VM allocation is fixed at3072MB RAM and4cores. Two virtual random-data sensors are the authorized current setup. Baseline broker/simulator probes passed; platform and monitoring deployment, live security tests and Lab7 completion remain pending. This document describes plans or analysis unless an observed result is explicitly identified.

<!-- live-checkpoint -->
Current checkpoint (2026-12-16 01:01:39 +08:00): STOPPED by explicit user instruction. Guest reboot after Hyper-V paravirtualization change is unverified; package repair pending. No further operations until user resumes; Lab7 incomplete. See root STATE.md and RESUME.md for detailed observed results, pending work and continuation commands. VM allocation remains3072MB RAM/4cores. Planned controls are not verified results.
<!-- /live-checkpoint -->
