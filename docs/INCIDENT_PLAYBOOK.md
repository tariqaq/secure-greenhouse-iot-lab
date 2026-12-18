# Compromised / stolen sensor incident response playbook (NIST SP 800-61 / MTSFB Control 20)

Scope: Smart greenhouse temperature/humidity monitoring (`sensor01`, `sensor02` -> Windows Mosquitto `192.168.56.1:8883` -> Ubuntu bridge -> Mobius `192.168.56.10:8443` -> InfluxDB/Grafana).
Roles: **Incident Lead (`secadmin`)** owns CA/CRL revocation, ACP updates, and containment sign-off; **Operator (`operator`)** restarts `mosquitto`/`nginx`/`bridge` and monitors `sensor01` continuity; **Auditor (`auditor`)** preserves logs and compiles the incident timeline.

## 1. Preparation & Detection
- **Triggers**: Grafana / Node-RED alerts (`brute-force`, `rate-anomaly`, `implausible-value`, `acp-changed`), Mosquitto ACL/TLS denials (`secmon/windows/events`), nginx `onem2m.json` `403`/`4103` denials, or physical tamper report.
- **Triage**: Record UTC incident start, affected device CN (`sensor02`), certificate serial from `.local/pki/inventory.json`, and confirm `sensor01` baseline telemetry is healthy. Preserve Mosquitto, nginx, and InfluxDB logs.

## 2. Containment (Layered)
1. **PKI & Broker**: Revoke `sensor02` via `scripts/manage_crl.py`, regenerate `.local/pki/revoked.crl`, deploy CRL to Windows Mosquitto, reload Mosquitto, and disconnect any active `sensor02` session. Verify `sensor02` reconnect is denied while `sensor01` continues publishing.
2. **Platform & Proxy**: Copy updated `revoked.crl` to `/etc/greenhouse/pki/revoked.crl`, reload `nginx`, and remove `sensor02` from Mobius ACPs. Verify `sensor02` requests fail while `sensor01` succeeds.
3. **Network**: Apply a narrowly scoped firewall block only if the device has a dedicated IP (do not block shared host `192.168.56.1` or `sensor01`).

## 3. Eradication & Recovery
1. Investigate root cause (stolen key, compromised host, or rogue client). Never reuse the revoked private key.
2. Issue a new unique EC P-256 identity (`sensor02b`, SKI/AKI) from the existing CA, add `sensor02b` to `deploy/broker/acl` (own topic only) and Mobius AE/container/ACP, and provision `sensor02b`.
3. Verify old `sensor02` remains denied, `sensor02b` telemetry flows end to end, and `sensor01` was uninterrupted.

## 4. Post-Incident / Lessons Learned
- Measure detection, containment, and recovery times against the 10-minute recovery objective; retain logs under the 30-day retention policy (`720h0m0s` InfluxDB bucket).

## Rehearsal timeline — `sensor02` revocation & `sensor02b` recovery (16 December 2026)

| Phase / Event | UTC Timestamp | Observed Evidence / Result |
|---|---|---|
| Broker CRL revocation & `sensor02` denial verified | `2026-12-15T17:47:14.314Z` | `sensor02` revoked in `.local/pki/revoked.crl`, Mosquitto 8883 reloaded; `old_sensor02_denied: true`, `sensor01_uninterrupted: true` (`.local/evidence/lab7-monitoring/revocation-drill.json`). |
| Replacement `sensor02b` issued, ACL updated & telemetry recovered | `2026-12-15T17:47:20.664Z` | `sensor02b` cert issued (SKI/AKI), added to `deploy/broker/acl`, `sensor02b_telemetry_delivered: true` (2/2 msgs received; broker recovery time **6.35 s** vs 10-min objective). |
| Platform layer: nginx `revoked.crl` reload & Mobius `sensor02b` AE/ACP sync | `2026-12-15T17:51:43.028Z` | Updated `revoked.crl` (`revoked_entries_in_crl: 1`) installed to `/etc/greenhouse/pki/revoked.crl`, `nginx -t` OK & reloaded; provisioned `/Mobius/sensor02b` AE & `/Mobius/sensor02b/telemetry` container (`HTTP 201 / RSC 2001`, `.local/evidence/lab7-monitoring/platform-revocation-recovery.json`). |
| Live re-verification (Wave 3) | `2026-12-18T08:13:57.416Z` | Confirmed `sensor02` (serial `649618064467982915441243449848635375276220946793`) in CRL, rejected by Mosquitto 8883 and nginx 8443 (`HTTP 400`), while `sensor01` and `sensor02b` operate E2E. Shared-host `192.168.56.1` UFW IP block intentionally omitted (would disrupt `sensor01`/`sensor02b`/bridge/SSH); live Windows ProgramData ACL edit requires UAC (CRL already enforces TLS-layer denial). |


<!-- live-checkpoint -->
Current checkpoint (2026-12-18 16:33 +08:00): Layered `sensor02` revocation & `sensor02b` recovery COMPLETE & re-verified live on 18 Dec 2026 across broker (6.35 s recovery, `sensor01` uninterrupted) and platform (nginx CRL HTTP 400, Mobius `sensor02b` `201/2001`).
<!-- /live-checkpoint -->
