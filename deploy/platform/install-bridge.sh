#!/usr/bin/env bash
set -euo pipefail
# Run as root after deploying source and provisioning keys.
test -f /etc/greenhouse/bridge.env
test -f /opt/greenhouse/project/src/bridge.py
id greenhouse-bridge >/dev/null 2>&1 || useradd --system --home /opt/greenhouse/project --shell /usr/sbin/nologin greenhouse-bridge
python3 -m venv /opt/greenhouse/bridge-venv
/opt/greenhouse/bridge-venv/bin/pip install -r /opt/greenhouse/project/requirements.txt
cat > /etc/systemd/system/greenhouse-bridge.service <<'UNIT'
[Unit]
Description=Greenhouse MQTT bridge
After=network-online.target
Wants=network-online.target
[Service]
User=greenhouse-bridge
Group=greenhouse-bridge
WorkingDirectory=/opt/greenhouse/project
EnvironmentFile=/etc/greenhouse/bridge.env
ExecStart=/opt/greenhouse/bridge-venv/bin/python /opt/greenhouse/project/src/bridge.py
Restart=on-failure
UMask=0077
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable greenhouse-bridge
printf '%s\n' 'Service installed. Set MQTT_CA, MQTT_CERT, MQTT_KEY, CSE_CA, CSE_CERT, CSE_KEY and ALLOWED_DEVICES in the protected environment file; verify key access before starting.'
