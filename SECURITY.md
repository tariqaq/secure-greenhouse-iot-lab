# Security policy

This is a course project (IIB20804, UniKL MIIT) and a local lab. It is not a product and has no service on the internet.

## Report a weakness

1. Open a GitHub issue with the title `Security report`. Write only which part is affected. Do not put exploit steps, keys, passwords or logs in the issue.
2. A member of the group answers and agrees on a private way to send the details.
3. Send the version (commit), the steps, and what an attacker can do.

## What happens next

| Step | Target |
|---|---|
| First answer | 7 days |
| Assessment with the likelihood and impact scale of the threat model (`docs/LAB6_THREAT_MODEL.md`) | 14 days |
| Fix or written risk acceptance for High and Very High | 30 days |
| Fix or written risk acceptance for the rest | 90 days |
| Publication of the weakness, with credit if wanted | After the fix, at the latest 90 days after the report |

Only the current `main` branch gets fixes. These targets hold while the course project runs.

## Scope

- In scope: the code, configuration and documents in this repository.
- Out of scope: Mobius, Mosquitto, MySQL, nginx, Node-RED, InfluxDB and Grafana themselves. Report those to their projects. We raise our version when a fix is out.
- Test only on your own copy of the lab.

## Updates

| Part | How it is patched |
|---|---|
| Ubuntu VM | `apt` security updates |
| Containers | Pinned versions in `deploy/monitoring/compose.yaml`, raised by a commit |
| Python packages | Version ranges in `requirements.txt`, installed again by the setup |
| ESP32 board | Signed update over USB with `scripts/update_esp32.py` |

Accepted risks are listed in `docs/LAB6_THREAT_MODEL.md`.
