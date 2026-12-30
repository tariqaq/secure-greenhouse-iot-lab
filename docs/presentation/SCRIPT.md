# Presentation Script

Slides: [Smart_Greenhouse_Presentation.pdf](Smart_Greenhouse_Presentation.pdf)

| Speaker | Slides | Time |
|---|---|---|
| [Tariq](#tariq) | 1 and 2 | about 2:30 |
| [Amjad](#amjad) | 3 and 4 | about 3:00 |
| [Dasuki](#dasuki) | 5 and 6 | about 3:00 |
| [Fadhil](#fadhil) | 7 and 8 | about 3:00 |

The full script takes about 11 minutes at a calm speed (130 words per minute).

Say it like this: **oneM2M** is "one M two M", **nginx** is "engine X", **mTLS** is "mutual TLS", **SR-02** is "S R zero two".

---

## Tariq

Abdul Guddus Tariq

### Slide 1: Title

Good day, everyone. We are presenting Smart Greenhouse, our project for IoT Application Security.

The system monitors temperature and humidity in two greenhouse zones. Each sensor publishes its readings over MQTT. A bridge forwards them to Mobius, which is a oneM2M platform, and we watch everything from a web dashboard.

Our main topic is not the greenhouse. It is how to secure an IoT system from the sensor up to the platform. So we worked in this order. First we built the system with no security. Then we attacked it, added controls, and ran the attacks again to measure the result.

I am Tariq, the group leader, and I worked on the threat model. Amjad built the testbed and the integration. Dasuki handled the security controls and traceability. Fadhil did the security testing.

### Slide 2: The baseline trusted every message

This was our starting point in Lab 1. We left the system open on purpose, so that we could see what an attacker can do.

There were three main problems. First, no encryption. MQTT ran in plain text on port 1883, so anyone on the network could subscribe to every topic and read the data.

Second, no authentication. The broker accepted anonymous clients. We published a fake reading of 99.9 degrees, and Mobius stored it as if it came from a real sensor.

Third, no identity check. Sensor 01 could publish on sensor 02's topic. On the platform side, Mobius accepted any origin name that the client claimed.

From these findings I built the threat model. I drew a data flow diagram with five trust boundaries and applied STRIDE to it. That gave us 14 threats, each scored by likelihood times impact, and we added seven more for the ESP32 board. Spoofing a sensor scored 16 out of 25, which is in the high band. In the attack tree, the cheapest path was simply an anonymous connection to port 1883.

After we added the controls and tested again, we rate that risk 8 out of 25, in the low band. The private keys on the laptop are encrypted now, except the broker key, and the setup package for our team still has them without a password.

Amjad will now show you how the system is built.

### If someone asks Tariq

- **Why did you use STRIDE?**
  It gives six threat types to check on each part of the data flow diagram: spoofing, tampering, repudiation, information disclosure, denial of service and elevation of privilege. This makes it harder to miss one.
- **Which risk is still the highest?**
  Two risks stay at 15 out of 25, in the high band. One is a stolen device key: the key on the ESP32 board is stored in flash without encryption. We can revoke a stolen key, and we tested that with the real board, but that does not prevent extraction. The other is new firmware flashed over USB, because Secure Boot stays off: it cannot be undone once enabled.
- **Does the system hold personal data?**
  The sensor readings do not. Account names and login records do, so access to them is limited and the security events are deleted after 30 days.

---

## Amjad

Ahmad Amjad Hakim Bin Roslan

### Slide 3: System components

Thank you, Tariq. I am Amjad, and I built the testbed and connected the components.

The system runs on two machines, on an isolated host-only network. On the left is the Windows 11 host. On the right is an Ubuntu Server virtual machine.

On Windows we have two sensors, one for each zone. Both can be Python simulators, and a real ESP32-S3 can replace sensor 01. Each one publishes a reading every five seconds. Mosquitto is the MQTT broker, and it receives them on port 8883.

Next is the bridge. It subscribes to the sensor topics and checks each message. The JSON must be valid, the device name must match the topic, and humidity must be between 0 and 100 percent. Only then does it send the reading to Mobius over HTTPS. The log shipper sends security events from the broker log to Node-RED.

On the Ubuntu VM, the UFW firewall allows only port 22 for SSH and port 8443 for HTTPS. Fail2ban blocks an address for 30 minutes after repeated failed SSH logins. Nginx receives the HTTPS requests and passes them to Mobius, and Mobius stores the readings in MySQL.

For monitoring we run three Docker containers. Node-RED runs the detection rules, InfluxDB stores the security events, and Grafana shows them on a dashboard.

### Slide 4: Control Panel

To run all of this from one place, I built the Control Panel. It is a web app with a Python server.

The picture at the top is the live page. It shows the current temperature and humidity for zone A and zone B, and whether the sensors and the bridge are running. The Start all and Stop all buttons control the two sensors and the bridge. The Events list counts accepted and denied messages.

The other tabs show the logs, the state of the VM and its services, and the Grafana and Node-RED pages. We can also export the data as CSV, or as a PDF report.

Below are two views of the same live data. On the left is the World view, a 3D model of the greenhouse. On the right is the Minimal view. It shows the farm as a line drawing with the devices and message paths, so you can follow each reading from the sensor to the broker, and then to Mobius.

The panel and the monitoring pages open only on the host laptop, at 127.0.0.1.

Now Dasuki will explain how we secured this data path.

### If someone asks Amjad

- **Why use simulators and not real sensors?**
  The ESP32-S3 now runs as sensor 01. The simulators use the same topics, message format and kind of certificate, so the second zone and most tests use them.
- **Why do you need the bridge?**
  The sensors use MQTT and Mobius stores oneM2M resources over HTTPS. The bridge converts between them and rejects invalid messages before they reach the platform.
- **Can someone reach Mobius directly?**
  No. Mobius uses port 7579, and the firewall blocks it from outside the VM. Requests must go through nginx on port 8443.

---

## Dasuki

Dasuki Bin Luqman

### Slide 5: MQTT and HTTPS now use mutual TLS

Thank you, Amjad. I am Dasuki, and I worked on the security controls and traceability.

This is the path of one reading, from the sensor to Mobius. Both network connections on this path, MQTT and HTTPS, now use mutual TLS. Nginx and Mobius are on the same VM, so the last step never leaves that machine. In normal TLS, only the server proves its identity. In mutual TLS, the client must also present a certificate.

We created our own certificate authority. It signs a separate X.509 certificate for each device and service, with an elliptic curve P-256 key. A client without a valid certificate cannot connect, and the old plain text port 1883 is closed.

A valid certificate is not enough, so we also control access. Mosquitto reads the name in the certificate and applies an ACL. Sensor 01 can publish only to its own topic. On the platform, nginx checks that the certificate name matches the oneM2M origin. If they do not match, it returns error 403. Mobius then applies its access control policies. For example, the bridge can create readings but cannot delete them, and the dashboard can only read.

The last control is revocation. If a device is stolen, we add its certificate to the certificate revocation list, or CRL. Mosquitto and nginx both check that list and reject the device.

### Slide 6: Each requirement maps to a control and a test

This slide shows how we prove that the controls work. We wrote 13 security requirements. In our traceability matrix, each one is linked to a threat, a control and a test. These are seven of them.

SR-02 requires encrypted and authenticated traffic. All nine broker tests passed. They include connecting with no certificate, and with a certificate from the wrong CA. Both were rejected.

SR-03 limits each sensor to its own topic. When sensor 01 tried another topic, Mosquitto denied it. SR-05 is least privilege on Mobius, and all 14 platform tests passed.

SR-08 is server hardening. We used the firewall, SSH keys only, and fail2ban. The Lynis audit score went from 59 to 63.

SR-09 covers software updates. The updater checks an ECDSA signature and the version number, so it rejects a modified file or an older version.

SR-12 is revocation, which Fadhil will show in the drill. SR-13 is verified with one limit. The ESP32 runs, but we have not disturbed a real sensor.

Fadhil will now show what happened when we attacked the secured system.

### If someone asks Dasuki

- **Why certificates and not passwords?**
  The private key is never sent over the network, each device has its own identity, and we can revoke one device without changing the others.
- **What happens if the CA key is stolen?**
  An attacker could issue trusted certificates, so we would have to replace the CA and every certificate. We keep the CA key on the host only, and never copy it to the VM.
- **The Lab 7 report you handed in says SR-12 is partially verified. Why?**
  When we submitted the report, our check still reported the old sensor 02 entry in the live broker ACL, although its certificate was already rejected. We corrected that check and ran it again on 22 December. The live ACL contains only sensor 02b, not sensor 02.
- **How long are the certificates valid?**
  180 days for devices and services, one year for the CA, and 90 days for the CRL.

---

## Fadhil

Fadhil 'Imran bin Abd. Ghani

### Slide 7: Seven attacks, all detected within 60 seconds

Thank you, Dasuki. I am Fadhil, and I did the security testing.

I ran seven attacks against the secured system, inside our isolated network. For each one I recorded the start time and compared it with the time in the detection log. Our target was under 60 seconds.

The fastest was a change to an access control policy. Mobius notified Node-RED, and a critical alert came in 0.24 seconds. For SSH brute force, fail2ban banned the source address after five failed logins.

Next, I connected with no client certificate, and Mosquitto logged the TLS failure. Then I used sensor 01's certificate to publish on another sensor's topic. The ACL denied it, and five attempts raised a brute-force alert.

I also injected a reading of 99.9 degrees. Node-RED raised an alert because it is above our limit of 60. The clocks on the laptop and the VM were slightly different, so for this one we say about one second. A spoofed oneM2M origin was rejected by nginx and detected in about two seconds.

The slowest was the message flood, at 58 seconds. Here the attacker has a valid certificate, so nothing is rejected. Node-RED counts messages in 60-second windows and compares them with the normal rate. It saw 309 messages per minute, when the average is 12.

### Slide 8: Stolen sensor drill

Detection is only the first part, so we also practised the response. In this drill we assumed that sensor 02 was stolen, together with its private key.

Step one, we revoked its certificate by adding it to the CRL. Step two, we confirmed that Mosquitto and nginx both refuse that certificate. Step three, we issued a new identity, sensor 02b, with its own certificate and its own ACL entry. We never reuse the old key. Step four, we checked that sensor 01 was still working and that sensor 02b was publishing.

On the broker, it took 6.35 seconds from the revocation until the replacement sensor was sending data. Our recovery target was 10 minutes.

To conclude, Labs 1 to 7 are built and tested, and some items are only partly met. A physical ESP32-S3 with a DHT22 and a DHT11 sensor runs as sensor 01. With two sensors in the same place, we can compare their readings and detect a faulty sensor or one that was moved.

That is the end of our presentation. Thank you for listening. We are ready for your questions.

### If someone asks Fadhil

- **Are all these times measured in the same way?**
  Not all. The policy change, wrong topic, spoofed origin and flood are measured to the alert. The missing certificate is measured to the security event, and SSH to the fail2ban ban. The 99.9 degree alert was recorded, but the two clocks differed, so that time is not exact.
- **Why does the flood take 58 seconds?**
  The rule checks once every 60 seconds, after each full window. It alerts when the count is above the average plus three standard deviations. A fixed limit over a shorter window would be faster.
- **Which attack could you miss?**
  A stolen sensor that sends false but realistic values at the normal rate. The ESP32 helps here, because its two sensors let us compare two readings.
- **Is 6.35 seconds the full recovery time?**
  No. It covers the broker only. The CRL on nginx and the new Mobius resources were completed about four and a half minutes after the revocation. We did not time one full end-to-end recovery.
