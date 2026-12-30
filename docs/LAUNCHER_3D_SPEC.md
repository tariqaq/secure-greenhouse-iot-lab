# Launcher and Live 3D Events: Build Specification

Status: **built** (approved by the user and completed on 23 December 2026). Setup uses one chosen file instead of two imports. Results: `docs/archive/STATE_HISTORY.md`. Untested parts: `STATE.md`. Progress for each package: `docs/TASKS.md`, rows R1 to R6.

## 1. Decisions made by the user

| Topic | Decision |
|---|---|
| VM and keys on a friend's laptop | Use the files they already have from Drive. A new person needs the Drive files once. Everything else comes from `git pull` |
| Launcher | Small window with a tray icon. Closing the window keeps it running |
| Mosquitto | One administrator prompt, then the launcher can start and stop the service |
| Administrator rights | `Greenhouse.exe` asks for administrator rights once, when it opens. The Control Panel, bridge, sensors, log shipper and SSH tunnel run with the normal rights of the signed-in user. Pages open in the browser with normal rights |
| Updates | An Update button. Nothing is pulled without a click |
| Rejected packets | Show only what really happens. Host-only Lab 1–7 Defense Checks panel enabled (24 December 2026), no SSH brute-force. A check passes only with proof of blocking; no check uses a method that can change platform data |
| 3D look | Red packets plus 3D External Client node outside the greenhouse in World and Minimal views (24 December 2026). The node is hidden until a denial or a check needs it |
| 3D extras | Live counters, event feed, reason where the packet is blocked, Node-RED alerts |

## 2. Fixed rules

- VM stays at 2048 MB RAM and 3 cores (since 24 December 2026). Start and Update never call `VBoxManage modifyvm`. The VM starts with its normal window (`--type gui`).
- Never publish or print anything from `.local/`. No `git add -A` or `git add .`.
- No `Co-Authored-By` line or other AI attribution in commits.
- Carbon Minimal theme: `#0c0c0c`, `#151515`, `#f5f5f3` and warm greys. No neon pills or blue-slate tints.
- UI text is limited to labels, buttons, section titles, live values and error messages.
- The Control Panel, Grafana and Node-RED answer on `127.0.0.1` only.
- Only observed test results are recorded.
- Tests never brute-force SSH: fail2ban would ban `192.168.56.1` for 30 minutes and cut off the panel.

## 3. Launcher

### 3.1 Form

- `Greenhouse.exe` in the repository root. C# WinForms for .NET Framework 4.8, which is part of Windows 11. No runtime to install.
- Source in `launcher/`. `launcher/build.ps1` builds it with `C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe`. That compiler accepts C# 5 only.
- `.gitignore` keeps `*.exe` and gets the exception `!/Greenhouse.exe`.
- The build embeds a hash of the sources. A test fails if the committed exe does not match them.
- One instance only. Starting it again shows the existing window.

### 3.2 Window

- Buttons: Start, Stop, Open (Control Panel, Grafana, Node-RED), Update, Check. Check also tests that the VM backup timer is active, that the three pages listen on `127.0.0.1` only, that the key files are encrypted, that the newest backup copy is at most 2 days old, and that the log archive is intact. It also shows the days left on the revocation lists of Mosquitto and nginx; fewer than 14 days fails the check. On a laptop with the ESP32 board, Check also shows the relay firewall rule, the two rules that block other services, and the relay.
- Start and Update deploy a revocation list that is newer than the one on Mosquitto or nginx.
- On a laptop with the ESP32 board, Start also runs the relay `src/relay.py`, and Stop ends it.
- Start encrypts the private key files. Start and Stop copy new VM backups to the laptop, kept 30 days.
- Status light for each: Mosquitto, VM, VM services, tunnel, log shipper, Control Panel, sensors and bridge.
- The VM services row counts the services. If a service is not active or a container is not up, it names the first one and how many more, for example `mobius +2 down`.
- The status is read every 2 s, whoever changed the lab. A row without a reading for 15 s shows `unknown`.
- Log at the bottom, always visible, with the time of each line, at most 500 lines: every status change, the lines of Start, Stop, Update and Check, and denied packets, undelivered readings (`Not delivered: ...`) and alerts from the Control Panel (`/api/events`). Repeated events get a count. Warnings and undelivered readings are amber, errors and denials red.
- The window can be resized in width and height.
- `Greenhouse.exe --background` opens the window behind all others without taking the focus.
- Tray menu: Open window, Start, Stop, Control Panel, Exit. Exit asks whether to stop the lab when it is running.

### 3.3 Behaviour

- `share/greenhouse.ps1` moved to `launcher/greenhouse.ps1` and stays the only place with start, stop, setup and check logic. It already works on the other members' laptops. The exe runs it hidden and reads its `[OK]`, `[..]`, `[WARN]` and `[STOP]` lines. It gets a `-Base` parameter, because the script no longer sits in the folder that holds `iotproject` and `iot_ubuntu_server`.
- While the lab is meant to be running, the exe restarts the tunnel, log shipper or panel if one ends, at most three times in ten minutes for each. It stops only processes that belong to this lab.
- `greenhouse.ps1` can also run outside the window. It holds a named mutex while it works and writes its lines to `.local/launcher.log` (new file above 256 KB). The exe shows both and restarts nothing until the script has ended.
- After `Greenhouse.exe` was replaced on disk, the running window shows a Restart button.
- **Status checks must not connect to port 8883.** A bare TCP connection makes Mosquitto log a TLS error, which would appear as a false rejection. Use the Windows listener table.
- Mosquitto permission: the administrator step reads the current service security descriptor and adds one entry for the user's own SID with start, stop and query rights. Existing entries stay. It is a separate action, so the owner's laptop does not need to run Setup.
- Stop order: sensors and bridge, panel, log shipper, tunnel, VM through `systemctl poweroff`, Mosquitto.

### 3.4 First run

- Looks for `.local` in the repository and for the VM in VirtualBox, then next to the repository.
- If keys or the VM are missing, the user picks `iot_ubuntu_server.zip` or an unpacked `iot_ubuntu_server.vbox`. The keys come from `iotproject.zip` or an unpacked `iotproject\.local` in the same place. Only `.local/` is taken, without `Lib` or `Scripts`, and nothing that exists is replaced.
- The size and SHA-256 checks of the VM file stay.
- Members who already have the package run `git pull` once in `iotproject` and open `Greenhouse.exe`. Their folder is already a clone of this repository.

### 3.5 Update

1. `git fetch` at launch and every 30 minutes. The button shows the number of new commits.
2. On click: stop if there are local changes or the branch cannot fast-forward, and show why. Nothing is overwritten.
3. The running exe renames itself first, because Windows locks a running program and the pull would fail. Then `git pull --ff-only`, then restart the exe.
4. Apply only files that changed: Python packages, Mosquitto configuration and ACL (administrator prompt only in this case), and on the VM the Node-RED flow, settings, Compose file, Grafana files, nginx configuration, log shipper, backup and restore scripts, backup timer units, backup certificate, GRUB settings and a newer revocation list. Each old file is kept as a backup, and nginx is tested with `nginx -t` before it reloads.
5. Never touch `.env`, lab certificates, databases or VM settings. Keys are never replaced: Update only encrypts key files that are still plain and creates the backup key if it is missing.

## 4. Live events

### 4.1 Problem before this build

The 3D view sent packets on a timer (every 2.1 s for each sensor and 2.6 s for the uplink). It never showed a rejection, and the panel polled once a second.

### 4.2 Sources

| Stage | Source | Accepted | Rejected |
|---|---|---|---|
| `broker` | New lines of `mosquitto.log`, read every 100 ms | `Received PUBLISH` on `greenhouse/+/telemetry` | ACL denial, TLS failure |
| `bridge` | Bridge output, already read by the panel | `forwarded` | `rejected or failed`, with its reason. `denied` if nginx or Mobius answered `400`, `403` or `429`, otherwise `failed` |
| `platform` | New lines of nginx `onem2m.json`, over the open SSH session | `201` with RSC `2001` | `400` without certificate or with a refused one, `403` origin mismatch, `429` rate limit, RSC `4103` |
| `host` | MQTT topic `secmon/greenhouse/events` | none | SSH failure, UFW block, fail2ban ban |
| `alert` | `docker logs -f` of Node-RED, over the same SSH session | none | `brute-force`, `acp-changed`, `implausible-value`, `rate-anomaly`, `disk-full`, `sensor-mismatch`, `sensor-stale` |

- The panel subscribes to MQTT with the existing `dashboard` certificate and its own client ID. The ACL already allows it.
- The same subscription reads `greenhouse/+/telemetry`, so in ESP32 mode the panel can show real readings. Tested with the board on 30 December 2026.
- One TLS failure writes several log lines. It counts once. The address comes from the matching `disconnected` line.
- The log is read from its end at start, and the reader survives truncation and rotation.
- If a source is down, its stage reports `offline`. Nothing is invented to fill the gap.

### 4.3 Contract (frozen; all agents build against this)

`GET /api/events` is a Server-Sent Events stream. It resumes with `Last-Event-ID` from a buffer of 500 events. It allows 16 clients.

```json
{"id": 1042, "ts": 1798040000.12, "stage": "broker", "verdict": "denied",
 "source": "sensor01", "lane": "sensor01", "reason": "ACL denied",
 "detail": "greenhouse/sensor02b/telemetry", "count": 1}
```

- `stage`: `broker`, `bridge`, `platform`, `host`, `alert`
- `verdict`: `accepted`, `denied`, `failed` (reading not delivered), `alert`
- `lane`: `sensor01`, `sensor02b`, `uplink` or `external`
- `reason`: `ACL denied`, `No certificate`, `Unknown CA`, `Certificate revoked`, `Certificate rejected`, `TLS failed`, `Invalid reading`, `Old reading`, `Rate limit`, `Not delivered`, `Origin mismatch`, `Access denied`, `SSH login failed`, `Firewall blocked`, `Address banned`, or the alert rule
- `/api/state` gains `event_totals`: accepted, denied and failed for each stage, and the rate over the last 10 s.
- `detail` never holds a payload, key or password.
- Under load the server joins equal events within 100 ms into one with `count` above 1. Totals stay exact.
- Scene entry point: `window.Greenhouse3D.event(ev)`.

### 4.4 3D behaviour

- All timers that create packets are removed. A packet appears only for an event.
- An accepted packet keeps the current colours and runs to the next stage.
- A denied packet is red. It travels to the stage that blocked it, breaks into fragments there, and leaves a short label with the reason.
- A denied packet uses the lane of its verified sender. A sender without a valid certificate has no lane, so its packet originates from the 3D External Client node positioned outside the greenhouse (World and Minimal views). The node is hidden in normal state. It shows only while a denial or a check needs it. Putting it on the `sensor01` lane would blame the wrong device.
- A certificate that nginx refused is not verified: the source is the address, the lane is `external`, and the name in the certificate is only in `detail`.
- An alert lights up the VM and shows the rule name for 6 s.
- Limit: 60 packets in flight. Above that, packets join and show a multiplier. The counters show exact numbers.
- Packets, fragments and labels come from fixed pools. During 100 events per second the view must hold the refresh rate of the display. (The first plan said below 1.5 ms per frame. The render call already took 3 to 5 ms before this work by the method used here, and it did not get slower.)
- Works in World and Minimal, in all camera presets, during the transition, and with reduced motion.
- Full-page 3D view: live accepted and denied totals and rates, a not-delivered total when it is above 0, and the newest-first Events feed are in a collapsible Events panel over the view. The host-only Defense Checks panel is at the end of the page, below the metrics and summary cards.
- Defense Checks (fix of 24 December 2026): Each check passes only with proof: a matching denied event or alert from the live event engine (MQTT, bridge and Node-RED checks), the exact HTTP status and oneM2M code (platform checks), or for `ufw-probe` a timeout on `7579` together with a successful control connection to `8443`. No proof means fail. The result has `passed`/`total` and each button shows pass or fail. `acp-denied` sends `GET` as `Cbridge` (CREATE only there, `403` / RSC `4103`), not `DELETE`.

## 5. Work packages

This was the plan for the build; the present rules are in `AGENTS.md`. The main session (Opus 5.6, high effort) plans, reviews, integrates, runs live tests, and is the only one that uses git, the VM, services, administrator rights and the Markdown files in the repository. The executors are Sonnet 5.6 agents at medium effort.

| ID | Package | Files it may change | Needs |
|---|---|---|---|
| W1 | Launcher window, tray, supervision | `launcher/*.cs`, `launcher/build.ps1`, `Greenhouse.exe` | W2 output format |
| W2 | Lab script: base folder, import, permission, update | `launcher/greenhouse.ps1`, `scripts/configure-secure-broker.ps1` | none |
| W3 | Event engine and stream | `src/control_panel/events.py`, `src/control_panel/server.py`, `tests/test_events.py` | contract 4.3 |
| W4 | 3D packets, fragments, labels, alerts | `src/control_panel/scene3d.js`, `src/control_panel/minimal.js` | contract 4.3 |
| W5 | Counters, feed, stream client | `src/control_panel/app.js`, `index.html`, `styles.css` | contract 4.3 |
| W6 | Independent review of W1 to W5 | none, it only reports | W1 to W5 |

- W1 to W5 run in parallel. An agent that needs a change in another agent's file reports it and does not edit the file.
- Each agent keeps its own log in `D:\iot_secure_gh\build\W<n>.md`, outside git: done, in progress, blocked, tests run with their output.
- The main session copies the state into `docs/TASKS.md` after each package, then commits and pushes it once its tests pass.

## 6. Acceptance tests

**Launcher:** starts from everything stopped until readings reach Mobius; stops until the VM is `poweroff` and no lab process or port is left; a killed tunnel comes back; closing the window keeps the lab running; after the prompt when the launcher opens, no administrator prompt after the first; no TLS error in `mosquitto.log` caused by status checks; works in a folder with a space in its name; Update tested in a separate clone, including local changes, no network and replacing the running exe.

**Events:** unit tests with real log lines for every reason in 4.3. Live run of `scripts/verify-mqtt.py` and `scripts/verify-platform.py`: each known denial appears once, at the right stage, with the right reason, within 1 s. During 10 minutes of normal running, zero denials, and the accepted count equals the messages in the broker log.

**3D:** denials checked with screenshots in both views; a limited burst from a test client of at least 100 messages per second for 10 s; no console errors.

**Regression:** all existing Python and Node tests, and the CSV and PDF exports.

**Not testable here:** installing on a laptop that has nothing yet; recorded as untested until a member tries it. The real ESP32 was tested on 30 December 2026 (`STATE.md`).

## 7. Documents to update

`README.md`, `STATE.md` (its Running State said the system was up when this was planned), `RESUME.md`, `docs/TASKS.md`, `docs/REPRODUCIBLE_SETUP.md`, `AGENTS.md` (agent model and roles), `share/SETUP.md` rewritten for the launcher, and `HANDOFF.md` outside git. The four `.bat` files are no longer in the repository. After that, `iotproject.zip` and `SHA256SUMS.txt` are rebuilt for new members.
