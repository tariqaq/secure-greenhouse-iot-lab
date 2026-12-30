# Secure Smart Greenhouse

An IoT security testbed that monitors greenhouse temperature and humidity. Every device proves its identity with a certificate, every reading is checked, and attacks are detected in under a minute.

Built for IIB20804 (Labs 1 to 7). It runs on one Windows 11 laptop with an Ubuntu Server VM.

**[Presentation (PDF)](docs/presentation/Smart_Greenhouse_Presentation.pdf)** · **[Lab 7 report (PDF)](docs/Lab7_IoT_Security_Monitoring_and_Incident_Response.pdf)** · **[3D enclosure build guide](https://tariqaq.github.io/secure-greenhouse-iot-lab/enclosure/)** · **[Set it up on another laptop](share/SETUP.md)**

![Control Panel with the live 3D greenhouse](docs/img/panel-world.jpg)

## Architecture

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/architecture-dark.svg">
  <img src="docs/img/architecture-light.svg" alt="ESP32-S3 sensor over the laptop hotspot and relay, simulators, Mosquitto, bridge and Control Panel on the Windows laptop, nginx, Mobius, MySQL, Node-RED, InfluxDB and Grafana on the Ubuntu VM, coloured by the four MTSFB SSP layers" width="100%">
</picture>

1. Two sensors publish readings to **Mosquitto** over mutual TLS: `sensor01` is an ESP32-S3 with a DHT22 and a DHT11, and `sensor02b` is a Python simulator. The board connects over the laptop hotspot through a relay that does not decrypt, accepts only the board and gives it the time. A simulator (certificate `sensor01-sim`) is the spare for zone A, selected with the `ESP32` switch. An ACL limits each sensor to its own topic.
2. The **bridge** validates every JSON payload and forwards it over HTTPS with its own certificate.
3. **nginx** checks that the certificate matches the oneM2M origin, then passes the request to **Mobius**, which stores it in MySQL.
4. **Node-RED** reads the security events and raises alerts. **Grafana** and the **Control Panel** show them.

## Security controls

| Layer | Control |
|---|---|
| Identity | X.509 certificate for each device, simulator and service (no two services share one), 90-day CRL, tested revocation |
| ESP32 board | PIN for USB commands, relay limited to the address of the board |
| MQTT | Mutual TLS on 8883 only, one ACL entry per device, plain 1883 closed |
| Old data | The bridge refuses old, future or repeated readings |
| Platform | nginx mutual TLS on 8443, certificate name bound to origin, Mobius ACPs, MySQL account limited to the Mobius database |
| Server | UFW allows only 22 and 8443 from the laptop, SSH keys only, fail2ban |
| Overload | Limits in Mosquitto, the bridge, nginx and the containers |
| Monitoring | Seven alert rules in Node-RED (four exercised by the attacks A1 to A7), 30-day retention, Grafana roles |
| Stored data | Encrypted key files (except the broker key), encrypted daily VM backups, hash-chained log copy on the laptop |
| Updates | Signed updates, verified before they are read |

### Measured results

Run of 30 December 2026 with the ESP32-S3 board; SSH brute force is the repeat of the same day.

| Attack | Time | Detected as |
|---|---|---|
| Injected 99.9 °C reading | 0.06 s | `implausible-value` alert |
| Publishing to another sensor's topic | 0.38 s | `brute-force` alert |
| ACP change on Mobius | 0.49 s | `acp-changed` alert, critical |
| Connection without a client certificate | 0.50 s | `brute-force` alert |
| Spoofed oneM2M origin | 1.70 s | `brute-force` alert |
| SSH brute force | about 1.6 s | `brute-force` alert and fail2ban ban |
| Message flood | 27.85 s | `rate-anomaly` alert, statistical rule |

In the board revocation drill the board was sending again 8 s after the start of the key change. The first run, of 18 December with simulators, and the method and limits are in the [Lab 7 report (PDF)](docs/Lab7_IoT_Security_Monitoring_and_Incident_Response.pdf).

## Control Panel

The web app at `http://127.0.0.1:8788` starts and stops the sensors and bridge and shows the whole system live.

| Tab | Shows |
|---|---|
| Live | Full-page 3D greenhouse with accepted and denied packets, Zone A and Zone B readings, an Events panel with totals, service metrics, summary cards and the Defense Checks at the end |
| Sensors | On and off switches, `ESP32` mode, latest readings |
| Logs | Mosquitto, nginx, SSH, Docker, bridge and sensor logs |
| System | VM and laptop load, services, containers, ports |
| Grafana, Node-RED | The real tools, embedded, with their own logins |
| Docs | Proposal, design, lab answers, threat model, playbook and the Lab 7 report |

**Export** creates a CSV or ZIP of the data, or a PDF report. The **Minimal** view shows the farm as a line drawing, without the cardboard greenhouse model, with the devices, sensors, wires and direct message paths:

![Minimal view of the same system](docs/img/panel-minimal.jpg)

## Demo enclosure

A cardboard greenhouse for the ESP32-S3 node. The board slides into a compartment under the floor, and both sensors reach the greenhouse through one hole.

[![Cardboard greenhouse model](docs/enclosure/finished.jpg)](https://tariqaq.github.io/secure-greenhouse-iot-lab/enclosure/)

**[Open the 3D build guide](https://tariqaq.github.io/secure-greenhouse-iot-lab/enclosure/)** or read the [cut list and steps](docs/enclosure/README.md).

## Run it

**On a laptop that is already set up**

Open `Greenhouse.exe`, accept the administrator prompt and click **Start**. It starts Mosquitto, the VM, the SSH tunnel, the log shipper and the Control Panel. The lab programs run with your normal rights. **Start** also encrypts the private key files. **Start** and **Stop** copy the encrypted VM backups to the laptop. Make a [recovery file](share/SETUP.md#recovery-file) for the keys once. **Stop** shuts all of it down cleanly. **Update** gets new commits from this repository.

The commands behind it are in [RESUME.md](RESUME.md).

**On another laptop, with the shared VM**

Clone this repository, open `Greenhouse.exe` and choose the VM file. It installs Mosquitto and Python, sets the network and starts everything. Steps: [share/SETUP.md](share/SETUP.md). The VM and its keys are shared privately and are not in this repository.

**From nothing, with a fresh Ubuntu VM and new keys**

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup-all.ps1 -Phase all -DryRun
```

This prints the plan without changing anything. See the [setup guide](docs/REPRODUCIBLE_SETUP.md).

**Access:** the Control Panel, Grafana and Node-RED answer on this computer only (`127.0.0.1`).

## Tests

```powershell
.local\Scripts\python.exe tests/run.py          # only what belongs to your changes
.local\Scripts\python.exe tests/run.py --all    # everything, about 15 s
```

`scripts/verify-mqtt.py` and `scripts/verify-platform.py` test the running system, including connections that must be refused.

## Repository

| Folder | Contents |
|---|---|
| `src/` | Sensor simulator, ESP32 relay, bridge, signed updater, log shipper, key encryption, backup tool, Control Panel |
| `deploy/` | Mosquitto, nginx, Mobius, Node-RED and Grafana configuration |
| `scripts/` | Certificates and CRL, setup, ESP32 board setup, live verification |
| `launcher/` | Source of `Greenhouse.exe` and the lab script behind it |
| `share/` | Setup guide for a second laptop |
| `tests/` | Offline tests |
| `threatmodel/` | OWASP Threat Dragon model |
| `docs/` | Lab answers, design, reports, presentation, enclosure; `docs/archive/` holds finished plans and older results |

## Documentation

| Lab | Topic |
|---|---|
| [Lab 1](docs/LAB1_BASELINE.md) | Insecure baseline and first attacks |
| [Lab 2](docs/LAB2_RTM.md) | Assets, controls and requirements |
| [Lab 3](docs/LAB3_ANSWERS.md) | PKI, mutual TLS, ACLs, signed updates |
| [Labs 4 and 5](docs/LAB4_5_ANSWERS.md) | Server hardening, platform access control |
| [Lab 6](docs/LAB6_THREAT_MODEL.md) | Threat model |
| [Lab 7 report (PDF)](docs/Lab7_IoT_Security_Monitoring_and_Incident_Response.pdf) | Monitoring, attacks, incident response, as submitted |

- **Design:** [system design](docs/GREENHOUSE_DESIGN.md), [proposal](docs/PROPOSAL_SMART_GREENHOUSE.md), [incident playbook](docs/INCIDENT_PLAYBOOK.md), [demo enclosure](docs/enclosure/README.md)
- **Reports:** [report appendices](docs/MINI_PROJECT_REPORT_APPENDICES.md), [lab audit](docs/LAB_AUDIT_REPORT.md), [presentation script](docs/presentation/SCRIPT.md)
- **Working notes:** [current state](STATE.md), [runbook](RESUME.md), [tasks](docs/TASKS.md), [older results](docs/archive/STATE_HISTORY.md)

## Status

Labs 1 to 7 are built; some lab sheet items are only partly met ([lab audit](docs/LAB_AUDIT_REPORT.md)). The ESP32-S3 with a DHT22 and a DHT11 sensor runs as `sensor01` since 30 December 2026. Secure Boot and flash encryption stay off for good on this board, because they cannot be undone; a real installation would need both and a locked enclosure. Open: the demo attack commands are still in the board firmware behind the PIN (to be removed after the demo), the cardboard enclosure, the final report and the untested points in [STATE.md](STATE.md).

Private keys, passwords, course material and raw captures are not in this repository.
