# Code Review, 25 December 2026

Status: **all 33 findings are fixed in the code** (25 December, 15:04 to 15:47, commits after `a65d676`). Sections 1 to 9 describe the state before the fixes. Results of the live tests: section 10. A second review of the whole project on 30 December: section 11. Progress: `docs/TASKS.md`.

## How it was done

- 15 read-only agents: 11 (Sonnet 5.6) for one area each, 4 (Opus 5.6) for faults between components, for motion, and for trying to disprove the findings.
- The main session started the lab at 13:07 and tested the most important findings on the running system.
- Automated tests on a clean copy of `61e0cb8`: 150 of 150 Python tests pass (86 s), the Node-RED function tests pass.
- Live: start in 72 s, 10 of 10 Defense Checks pass.

Proof: **Live** = seen on the running lab. **Run** = the code was run on its own. **Read** = traced in the code only.
Effort: S = up to about 20 lines, M = more than that or several files.

## 1. Worth doing: wrong results

| # | Fault | Proof | Fix | Effort |
|---|---|---|---|---|
| 1 | `src/logshipper.py`: after the weekly rotation of `fail2ban.log` it sends the old file again and again and misses new lines. On 25 December at 00:00, 2 real bans became 1,233 ban events in 7 minutes. | Live | Open the file again when it was replaced | S |
| 2 | `rate-anomaly` alerts on normal traffic. 62 of 132 alerts in 7 days were for 10 to 14 messages per minute (normal: 12). The baseline also learns from idle minutes and from floods, so a second flood can stay unnoticed. | Live | Minimum deviation of 1; learn only from normal minutes | S |
| 3 | Mobius off for 40 s: the page still shows "Telemetry streaming.", Mobius stays green, and undelivered readings are counted as "denied". | Live | Use the time of the last delivery; count failures and denials separately | S |
| 4 | When the Control Panel stops, an open page keeps the last readings, "live" labels and green tiles. | Run | Mark all values as offline; add a request timeout | M |
| 5 | After a broker outage of 77 s, readings needed 50 to 60 s to come back, then old messages arrived in a burst and 4 were refused by the rate limit. | Live | Reconnect after 1 to 15 s; keep at most a few waiting messages in the sensor | S |
| 6 | Start and Update do not deploy a new `revoked.crl` to Mosquitto or nginx. The current list ends on **22 March 2027**; after that both refuse every client. Nothing warns. | Read | Deploy it with Start; show the days left in Check | M |
| 7 | nginx: a revoked certificate raises no event in Node-RED, and neither does a request refused with `429`. | Run | Log `ssl_client_verify`; add both cases to the function | S |
| 8 | Security tile says "All checks pass", but it only looks at open ports. It stays green after a failed Defense Check. | Run | Text "Endpoints OK" | S |
| 9 | A stopped VM service is shown as "unknown" instead of "inactive". | Run | Read the output also when the exit code is not 0 | S |
| 10 | Report: "all 5 alert rules <60s" lists only 4 rules, and the compliance table prints "Pass" also when the lab is off. | Run | Correct the text; column title "Recorded result" | S |
| 11 | "0.5ms" for Mosquitto is the time to read the Windows port table, not a network delay. | Read | Show "UP" | S |
| 12 | SSH attempts with a wrong key are recorded with the source "unknown". | Run | One more pattern | S |
| 13 | `deploy/platform/bootstrap.sh:89`: `useradd operator` stops with exit code 9, because Ubuntu already has this group. A new VM cannot be built. | Live | `-g operator` | S |

## 2. Worth doing: visible on the page

| # | Fault | Proof | Fix | Effort |
|---|---|---|---|---|
| 14 | Minimal view: the Export window has white text on white. | Live | Set the dark colours on the window | S |
| 15 | Docs: wide tables are cut off. In the RTM the evidence and status columns cannot be seen (1,446 of 762 pixels). | Live | Scroll inside the table | S |
| 16 | Docs: `<!-- live-checkpoint -->` is shown as text, numbered lists start again at 1, links to other documents do nothing, no buttons for Labs 1, 3, 4 and 5. | Live, Run | Small changes in the renderer | S |
| 17 | three.js and the fonts come from the internet. With both servers blocked, the 3D area is black, with no message. | Live | Keep local copies (needs a download of about 1.5 MB) | M |
| 18 | Log and endpoint buttons are built again every second: a click can get lost, the keyboard focus always does. | Run | Write only when the content changed | S |
| 19 | Grafana: a device "unknown" from an internal timer, normal readings counted as security events, addresses shown as `192_168_56_1`. | Live | Three small changes in `flows.json` and the dashboard | S |
| 20 | Small ones: Pause then Clear keeps old lines; a failed Start shows no message; a click on a 3D label leaves "Overview" selected; "Grafana Menu" becomes "Menu"; raw Unix times in the Mosquitto log; switches without a name for screen readers; first CSV cell broken in Excel. | Live, Run, Read | One small change each | S |

## 3. Worth doing: launcher and scripts

| # | Fault | Proof | Fix | Effort |
|---|---|---|---|---|
| 21 | Stop with a VM that does not answer SSH waits 4 minutes, fails, and leaves Mosquitto running. It also says "VM is off" for states such as "starting". | Read | Send the ACPI power button; show the real state; always stop Mosquitto | S |
| 22 | The launcher shows "6 of 7" services, but not which one is down. | Live | Name it | S |
| 23 | Start pressed while the lab runs says "Readings reach Mobius" from an old total. | Read | Wait for two new readings | S |
| 24 | After an update with a failed later step, "New version installed" never appears. | Read | One condition in `MainForm.cs`, new exe | S |
| 25 | `scripts/checkpoint-docs.ps1` is used by nothing and would overwrite the footers of all documents. | Read | Delete it | S |
| 26 | `scripts/verify-mqtt.py` ends with exit code 0 also after a failed check. The bridge writes nothing when it loses the broker. | Read | One line; a few lines | S |
| 27 | The rules `implausible-value` and `acp-changed` have no automated test. | Read | Two test cases | S |
| 28 | The log archive holds only events from MQTT. Refusals by nginx and Node-RED alerts are not in it, but `STATE.md` says "every security event". | Read | Correct the sentence, or archive them too | S |

## 4. Worth doing: motion

| # | Fault | Proof | Fix | Effort |
|---|---|---|---|---|
| 29 | A click from the "Broker & Bridge" label to the "Mobius" label moves the camera in a straight line through the cardboard wall. The flight starts at full speed. | Run | Fly around the greenhouse, about 900 ms, slow start and end | M |
| 30 | 3D labels jump 76 to 138 pixels in one frame at a camera change and at World/Minimal, or appear at once. | Run | Move and fade the labels | M |
| 31 | With reduced motion, World to Minimal shows a light scene under dark-mode text for about half a second. | Run | No delay for the colours | S |
| 32 | Defense Checks: "Run all" is red and still for the 35 s of the run, like an error. The green border of a passed check never shows. | Run | Neutral colour with the existing spinner; one selector | S |
| 33 | Export: CSV to PDF makes the window jump by 48 pixels. Docs: the page collapses to "Loading…" before the new text. | Run | Same height for both; keep the old text until the new one is there | S |

## 5. Maybe

Open, except the points marked "done".

- **Alert evasion:** Node-RED counts ACL denials for each client ID, and the client chooses it. A new ID after 4 attempts avoids the `brute-force` alert. Real, but the fix touches the log shipper, the rule and one Defense Check (M).
- PowerShell and git run every 10 s in the panel for two values that only the export uses. **Half done:** git runs only at the start and for an export. PowerShell stays, because the launcher reads its value.
- The 3D view draws at full rate also when its window is visible but not in use. **Done:** about 30 frames per second.
- Alert when a sensor sends nothing for 2 minutes. Useful for the stolen sensor case (`G14`). **Done:** `sensor-stale`, 30 December.
- A script to issue a new device certificate, only if a replacement is shown live. **Done:** `scripts/generate_pki.py --issue`.
- `/events` in Node-RED has no login. It can only be reached from the VM and through the tunnel.
- Interrupted Ubuntu download is used again by `setup-all.ps1`. **Done.**
- Fade for switching the 3D view off, for the event labels in 3D and for "Jump to latest". **Done.**

## 6. Not worth it now

- Splitting the long functions of `scene3d.js`, merging the two setup scripts, removing the few unused CSS rules and variables. Works today, risk before the demo.
- Rotation of `mosquitto.log` (50 MB) and `onem2m.json` (12 MB in 10 days). The disk has 12 GB free. (Both were added later on 30 December 2026.)
- A queue with retries in the bridge. Too large a change for a demo system.
- Marking the events of Defense Checks as tests.
- Animated numbers: they would show values that were never measured. Animations in the launcher: it behaves like a normal Windows program.

## 7. Motion, measured

Chrome, RTX 4060 laptop, 165 Hz screen, live data. All these actions are animated, Export and Customize also when they close. A second measurement in headless Edge at 1920×1080 gave the same picture: 6.1 to 7.1 ms per frame.

| Action | Average | Worst frame |
|---|---|---|
| Live page, World and Minimal | 164 fps | 13 and 27 ms |
| Camera Overview and Zone A | 164 fps | 13 ms |
| World to Minimal | 142 fps | 26 ms |
| Minimal to World, first time | 128 fps | **266 ms** |
| Minimal to World, again | 142 fps | 16 ms |
| Tabs | 135 to 163 fps | 47 ms |
| Metrics, Export, Customize | 164 fps | 11 ms |

The 266 ms pause was seen once and not in the second measurement.

## 8. Looks wrong, but is right

- The bridge has no temperature limit: Node-RED reads MQTT itself and raises the alert.
- `log_type all` in Mosquitto: ACL denials are logged only at debug level.
- The launcher reads the port table and does not connect to 8883: a bare connection would be logged as a failed TLS handshake.
- The baseline files are insecure on purpose.

## 9. Not checked

- The Grafana and Node-RED pages after login (Grafana role status codes were checked on 30 December, `.local/evidence/report-2026-12-30/web-login-checks.txt`). Launcher actions Update and Setup.
- A new VM build, slower graphics cards, 60 Hz screens, screen readers.
- The effect of an expired revocation list (known TLS behaviour, not tested).

## 10. Result of the fixes

Not tested on the lab: 13 (a new VM), 24 (a real failed update), and the deployment of a renewed revocation list (6). These have tests with stand-ins only. The buttons of the new launcher were not clicked; their actions were run from the script.

Tested on the running lab on 25 December, from 15:22.

| Finding | Test | Before | After |
|---|---|---|---|
| 1 | Forced rotation of `fail2ban.log`, then one ban of the documentation address `203.0.113.9` | 1,233 events for 2 bans | 1 ban event, 1 unban event |
| 2 | 230 messages of `sensor02b` in 42 s (attack A3) after 10 learned minutes | 62 false alerts in 7 days | `rate-anomaly` 48 s after the start (234/min, mean 11.8), no false alert from 15:22 to 19:13, `sensor01` not affected |
| 3, 9, 22 | Mobius off for 42 s | "Telemetry streaming.", undelivered readings counted as denied | "Readings not delivered.", 18 not delivered, denied unchanged; launcher: "mobius down" |
| 5 | Mosquitto off for 30 s | 50 to 60 s until readings came back, 4 refused (outage of 77 s) | 12.6 s, no burst, none refused |
| 6 | Check | no information | "Revocation list on Mosquitto: 87 days left", the same for nginx |
| 7, 28 | Defense Checks | no event in Node-RED for the revoked certificate, nothing in the archive | `tls_cert_rejected` with the address, refusals and alerts in the archive, chain intact |
| 4 | Panel stopped while a page was open | old readings, "live", green tiles | "offline" everywhere, no green light |
| 12 | One SSH attempt with an unknown key | source "unknown" | source `192.168.56.1`, user `labadmin` |
| 17 | Page in a browser without access to the internet | 3D area black | page complete, no request to another host |
| 21 | Stop while SSH on the VM was off | 4 minutes, then an error; Mosquitto kept running | 12 s, power button, all off |
| 23 | Start while the lab ran | old total | "2 new" |
| 26 | `scripts/verify-mqtt.py` on the lab | exit code always 0 | T1 to T7 pass, exit code 0; exit code 1 for a failed check only tested with fake clients |
| 29, 30 | Frames of the flight from "Broker & Bridge" to "Mobius" | through the cardboard wall | around the front, 6.1 ms per frame, longest 6.5 ms |
| all | Defense Checks | 10 of 10 | 10 of 10 at 15:24 and 15:58 |

Also fixed, not in the list above:

- CSV export: log text that starts with `=`, `+`, `-` or `@` is marked as text. An attacker chooses parts of this text, for example the client name in Mosquitto, and a spreadsheet would run it as a formula.
- From "Maybe": see the marks in section 5.

### Second check of the fixes

Four agents (Opus 5.6) tried to break the fixes, four (Sonnet 5.6) checked exports, pages, documents and leftovers. Found and corrected:

- Two Defense Check runs within a minute still gave a false `rate-anomaly` in about 30 % of the simulated cases. The minimum deviation is now 1.5: 0 of 500.
- Page: a second click in Customize was lost while the 3D view faded; "Readings not delivered." appeared for 10 s when the ESP32 stopped and the other sensor was off; a started check showed its old error for a moment.
- Log shipper: a log without read access ended in silence, now it ends the program. A client could write a false address into one SSH message.
- Archive: requests without a certificate could fill the daily limit. Events of the panel now stop at half of it, with a marker.
- Launcher: a failed administrator step could replace a newer revocation list with the older one; one slow answer of the panel made Start fail.
- Page: a long error message was cut off, or pushed the status line together on narrow windows. The status of the running checks repeated the button text "Run all".

## 11. Review of 30 December 2026

Six agents (Sonnet 5.6) read one area each, the main session checked every change. The page was also looked at on the running lab with the ESP32, at 1536 and 390 pixels.

Fixed:

| Area | Fault | Fix |
|---|---|---|
| Panel, exports | After a switch between ESP32 and simulator, old readings got the name of the new source in CSV and report | Each reading keeps its source |
| Panel | Last lines of a stopping simulator could appear as board readings | Ignored in ESP32 mode |
| 3D view | Panel offline in ESP32 mode: the label of zone A changed to "Virtual sim" | The last mode stays |
| 3D view | 390 pixels wide: the label of the DHT11 covered the sensor | It goes under the sensor |
| Minimal view | Shader warning X4000 on Windows | One result variable; same picture |
| Report | The lab table showed "Pass" without a word about open points | Dates of 30 December, a note that points to `LAB_AUDIT_REPORT.md` |
| `scripts/setup-all.ps1` | `-VmName` was ignored by the automatic Ubuntu setup; no checksum for the ISO by default | Name passed on; published SHA-256 as default |
| `scripts/configure-secure-broker.ps1` | A missing firewall rule left Mosquitto stopped | The rule is looked up before the stop |
| `scripts/configure-baseline-broker.ps1` | An existing firewall rule stayed on port 8883 | Moved to 1883 |
| Code | Unused CSS rules and variables, page attributes, one pattern in `logshipper.py` | Removed |
| Documents, slides | 13 wrong or old statements, for example the advice to change a frozen VM to `hyperv`, which did not help in the tests | Corrected |

The two broker scripts were changed without a run on the lab, because they stop the broker.

Fixed in a second round, 04:50 to 05:10:

| Area | Fault | Fix |
|---|---|---|
| `scripts/setup-all.ps1` | `-VmIp` and `-HostIp` only worked with the default values, because the certificates and `deploy/` hold the addresses | Parameters removed |
| Launcher, Check | The two rules that block other services were not looked at | Two new rows, only with the board |
| Panel | In ESP32 mode the reading of the Defense Check "99.9°C Spike" showed as a reading of the board | Left out while the check runs; the alert still comes |
| Panel, 390 pixels | The buttons of Docs and Logs wrapped to two or three rows | One row that scrolls to the active button |
| Slides | The PDF was older than `deck.html` | Exported again |
| Threat model | Threat Dragon showed "Process" and "Data Flow" instead of the names | Labels, line routes and threat numbers added |
| VM | `platform.key` and `logshipper.key` had mode 640 | 600, also in the setup script |
| Mobius | No `config` containers (Lab 5 Part C) | Created with one ACP for each sensor |
