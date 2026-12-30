#!/usr/bin/env bash
set -euo pipefail
# Run as root on the isolated Ubuntu guest. Explicit phases prevent accidental hardening before baseline evidence.
phase=${1:?usage: bootstrap.sh install|mysql-account|baseline|secure}
repo=/opt/greenhouse/Mobius

# Mobius logs in to MySQL as "mobius", which can read and change rows of mobiusdb and nothing else.
# The password of MySQL root moves to a file that only root of the VM can read (used by the backup).
limit_mysql_account() {
  local app admin
  test ! -e /etc/greenhouse/mysql-admin.json || { echo 'MySQL account exists; nothing changed'; return 0; }
  app=$(python3 -c 'import json;print(json.load(open("/etc/greenhouse/mobius-secret.json"))["dbpass"])')
  (umask 077; python3 -c 'import json,secrets; print(json.dumps({"dbpass":secrets.token_hex(32)}))' > /etc/greenhouse/mysql-admin.json.new)
  admin=$(python3 -c 'import json;print(json.load(open("/etc/greenhouse/mysql-admin.json.new"))["dbpass"])')
  MYSQL_PWD="$app" mysql -h 127.0.0.1 -uroot <<SQL
CREATE USER IF NOT EXISTS 'mobius'@'localhost' IDENTIFIED WITH caching_sha2_password BY '$app';
ALTER USER 'mobius'@'localhost' IDENTIFIED WITH caching_sha2_password BY '$app';
GRANT SELECT, INSERT, UPDATE, DELETE ON mobiusdb.* TO 'mobius'@'localhost';
ALTER USER 'root'@'localhost' IDENTIFIED WITH caching_sha2_password BY '$admin';
SQL
  mv /etc/greenhouse/mysql-admin.json.new /etc/greenhouse/mysql-admin.json
  # The pinned Mobius version has the account name in its code and no setting for it
  sed -i "s/^var USER = 'root';/var USER = 'mobius';/" "$repo/mobius/db/mysql.js"
  grep -q "^var USER = 'mobius';" "$repo/mobius/db/mysql.js"
}

warm_mysql_cache() {
  install -m 0755 /dev/stdin /usr/local/bin/warm-mysql-cache <<'WARM'
#!/bin/sh
# Wait for MySQL, then log in once so its caching_sha2_password cache is warm for Mobius.
MYSQL_PWD=$(python3 -c 'import json;print(json.load(open("/etc/greenhouse/mobius-secret.json"))["dbpass"])') || exit 1
export MYSQL_PWD
i=0
while [ "$i" -lt 60 ]; do
  mysql -h 127.0.0.1 -umobius -e 'SELECT 1' >/dev/null 2>&1 && exit 0
  i=$((i+1))
  sleep 1
done
echo 'MySQL did not accept a login within 60 tries' >&2
exit 1
WARM
  install -d -m 0755 /etc/systemd/system/mobius.service.d
  install -m 0644 /dev/stdin /etc/systemd/system/mobius.service.d/warm-mysql-cache.conf <<'DROPIN'
[Unit]
PartOf=mysql.service
[Service]
ExecStartPre=/usr/local/bin/warm-mysql-cache
TimeoutStartSec=120
DROPIN
  systemctl daemon-reload
}

case "$phase" in
install)
  export DEBIAN_FRONTEND=noninteractive
  apt-get update
  apt-get install -y mysql-server nodejs npm nginx python3-venv python3-requests docker.io docker-compose-v2 git ufw build-essential tcpdump nmap lynis fail2ban
  id mobius >/dev/null 2>&1 || useradd --system --home /opt/greenhouse --shell /usr/sbin/nologin mobius
  install -d -m 0750 -o mobius -g mobius /opt/greenhouse
  # Other service accounts read their own files below; each secret has its own mode
  install -d -m 0755 /etc/greenhouse
  test ! -e "$repo" || { echo 'Mobius checkout exists; inspect before retry' >&2; exit 1; }
  git clone https://github.com/IoTKETI/Mobius.git "$repo"
  git -C "$repo" checkout --detach cd6aa2ac8f4e1bea0b42e1251bc06285fa995d62
  chown -R mobius:mobius "$repo"
  (cd "$repo" && sudo -u mobius bash -c 'if [ -f package-lock.json ]; then npm ci; else npm install; fi')
  install -m 0644 /dev/stdin /etc/mysql/mysql.conf.d/greenhouse-bind.cnf <<'CONF'
[mysqld]
bind-address=127.0.0.1
# Mobius would raise this by itself, but its account may not change the server
max_connections=200
CONF
  systemctl restart mysql
  test ! -e /etc/greenhouse/mobius-secret.json || { echo 'Secret exists; refusing reset' >&2; exit 1; }
  umask 077
  python3 -c 'import json,secrets; print(json.dumps({"dbpass":secrets.token_hex(32),"superUser":"Cadmin"+secrets.token_hex(16)}))' > /etc/greenhouse/mobius-secret.json
  password=$(python3 -c 'import json;print(json.load(open("/etc/greenhouse/mobius-secret.json"))["dbpass"])')
  mysql --protocol=socket -uroot <<SQL
ALTER USER 'root'@'localhost' IDENTIFIED WITH caching_sha2_password BY '$password';
CREATE DATABASE IF NOT EXISTS mobiusdb CHARACTER SET utf8mb4;
SQL
  MYSQL_PWD="$password" mysql -h 127.0.0.1 -uroot mobiusdb < "$repo/mobius/db/mobiusdb.sql"
  unset password
  chown root:mobius /etc/greenhouse/mobius-secret.json
  chmod 0640 /etc/greenhouse/mobius-secret.json
  install -m 0644 "$(dirname "$0")/initialize-mobius.cjs" "$repo/initialize-greenhouse.cjs"
  (cd "$repo" && sudo -u mobius node initialize-greenhouse.cjs)
  cat > /etc/systemd/system/mobius.service <<'UNIT'
[Unit]
Description=Greenhouse Mobius
After=network.target mysql.service
Requires=mysql.service
[Service]
User=mobius
Group=mobius
WorkingDirectory=/opt/greenhouse/Mobius
ExecStart=/usr/bin/node mobius.js mysql
Restart=on-failure
UMask=0077
[Install]
WantedBy=multi-user.target
UNIT
  limit_mysql_account
  warm_mysql_cache
  systemctl enable --now mobius
  ;;
mysql-account)
  # For a VM that was installed when Mobius still used the MySQL root account
  limit_mysql_account
  warm_mysql_cache
  systemctl restart mobius
  ;;
baseline)
  ufw allow from 192.168.56.1 to any port 22 proto tcp
  ufw allow from 192.168.56.1 to any port 7579 proto tcp
  ufw --force enable
  echo 'Baseline HTTP enabled for host; collect evidence before secure phase.'
  ;;
secure)
  test -f /etc/greenhouse/pki/platform.key
  # Lab 4 Part B: SSH hardening (only these groups may log in)
  id -u secadmin >/dev/null 2>&1 || useradd -m -s /bin/bash -G sudo secadmin
  # Ubuntu already has a group named operator, so useradd cannot create one
  id -u operator >/dev/null 2>&1 || useradd -m -s /bin/bash -g operator operator
  id -u auditor >/dev/null 2>&1 || useradd -m -s /bin/bash auditor
  usermod -aG sudo secadmin
  usermod -aG adm,systemd-journal auditor
  install -m 0440 /dev/stdin /etc/sudoers.d/90-greenhouse-rbac <<'SUDOERS'
secadmin ALL=(ALL) ALL
operator ALL=(root) NOPASSWD: /usr/bin/systemctl status mobius, /usr/bin/systemctl status nginx, /usr/bin/systemctl restart mobius
SUDOERS
  visudo -cf /etc/sudoers.d/90-greenhouse-rbac
  install -m 0644 /dev/stdin /etc/ssh/sshd_config.d/99-greenhouse-hardening.conf <<'SSHD'
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
MaxAuthTries 3
LoginGraceTime 30
AllowGroups sudo operator auditor
X11Forwarding no
# These two may open a tunnel to Grafana, nothing else
Match Group operator,auditor
  AllowTcpForwarding local
  PermitOpen 127.0.0.1:3000 localhost:3000
  AllowStreamLocalForwarding no
  AllowAgentForwarding no
SSHD
  sshd -t
  systemctl reload ssh
  # Lab 4 Part C: fail2ban sshd jail + UFW default-deny host firewall
  install -m 0644 /dev/stdin /etc/fail2ban/jail.d/sshd.local <<'F2B'
[sshd]
enabled = true
backend = systemd
maxretry = 5
findtime = 10m
bantime = 30m
F2B
  systemctl enable --now fail2ban
  systemctl reload-or-restart fail2ban
  ufw default deny incoming
  ufw default allow outgoing
  ufw logging on
  ufw --force delete allow from 192.168.56.1 to any port 7579 proto tcp || true
  ufw allow from 192.168.56.1 to any port 22 proto tcp
  ufw deny in to any port 7579 proto tcp
  ufw allow from 192.168.56.1 to any port 8443 proto tcp
  ufw --force enable
  # Lab 4 Part D & Lab 5 Part E: disable unused default nginx :80 site and enable mTLS :8443 proxy
  rm -f /etc/nginx/sites-enabled/default
  install -m 0644 "$(dirname "$0")/nginx.conf" /etc/nginx/conf.d/greenhouse.conf
  nginx -t
  systemctl reload nginx
  echo 'Secure firewall, SSH, fail2ban, RBAC, and nginx mTLS proxy configured; verify access and run provisioning tests.'
  ;;
*) echo 'Unknown phase' >&2; exit 2;;
esac
