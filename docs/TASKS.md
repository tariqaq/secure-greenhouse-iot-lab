# Mission Task Tracker — Smart Greenhouse IoT (Labs 1–7)

Updated: 16 December 2026 (09:55 +08:00) — **ALL WORKSTREAMS & FINAL POLISH COMPLETE**

| Workstream | Owner | Scope & Deliverables | Status |
|---|---|---|---|
| **A — Reproducible Fresh Setup** | `broker-sec` | `scripts/setup-all.ps1` (phased `-Phase`, `-DryRun`, `-SkipExisting`), `docs/REPRODUCIBLE_SETUP.md`, AST/syntax/dry-run & 10/10 unit test verification | `done` |
| **B — Full Labs 1–7 & Rubric Audit** | `vm-platform` | Audit Labs 1–7, Lab 5A, M1–M12, SR-01–SR-13, Week 13 demo readiness; author `docs/LAB_AUDIT_REPORT.md` & verify live VM health (`3072 MB / 4 cores`) | `done` |
| **C — Updated Greenhouse Proposal** | `monitoring` | Rewrite submission-ready `docs/PROPOSAL_SMART_GREENHOUSE.md` (preserving UniKL MIIT / IIB20804 / lecturer & member metadata) | `done` |
| **D — M3 Control Panel Overhaul** | `ops-dashboard` | Upgrade `src/control_panel/server.py` & `index.html` (1s non-blocking polling, VM/Host stats, individual live log streams, layered M3 palette, Material motion, Customize Dialog) | `done` |
| **E — Repo Hygiene, README & Git Sync** | `verifier-docs` | `docs/TASKS.md`, continuous secret-free Git commits/pushes per workstream, lecturer-ready `README.md`, final `STATE.md`/`RESUME.md`/`AGENTS.md` sync | `done` |

## Completed Milestones (Prior)
- [x] Labs 1–7 live rebuild & verification (Mosquitto mTLS 8883 `7/7`, updater `5/5`, VM hardened Lynis `59 → 61`, nginx 8443 + Mobius ACPs `7/7`, monitoring stack + Grafana RBAC, A1–A7 TTDs `1.080 s`/`2.279 s`/`3.545 s` + A7 `fail2ban`, layered `sensor02`→`sensor02b` revocation/recovery).
- [x] `tariqaq/netbug`-styled Control Panel + realistic twilight Three.js 3D Greenhouse World (`InstancedMesh` + off-tab pause, clamped callouts, unobstructed `Zone A`/`Zone B`/`Inside` views, 4s idle slow-orbit, equal-weight Temp+Humidity hero readouts), Grafana `:3000` + Node-RED `:1880` tunnels, and hardened `scripts/setup-all.ps1`.
