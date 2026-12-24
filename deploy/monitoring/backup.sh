#!/usr/bin/env bash
# Authenticated backup of InfluxDB 2.7 (security bucket) and Mobius MySQL database.
# One encrypted file per run; the private key is not on this machine. 30-day pruning.
set -euo pipefail
umask 077

MONITORING_DIR="${MONITORING_DIR:-/home/labadmin/monitoring}"
BACKUP_ROOT="${BACKUP_ROOT:-/home/labadmin/backups}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"
INFLUX_CONTAINER="${INFLUX_CONTAINER:-monitoring-influxdb-1}"
MOBIUS_SECRET_FILE="${MOBIUS_SECRET_FILE:-/etc/greenhouse/mobius-secret.json}"
BACKUP_CERT="${BACKUP_CERT:-/etc/greenhouse/backup.crt}"
BACKUP_GROUP="${BACKUP_GROUP:-labadmin}"
MYSQL_USER="${MYSQL_USER:-root}"
MYSQL_DB="${MYSQL_DB:-mobiusdb}"

if [ ! -f "${MONITORING_DIR}/.env" ]; then
  echo "ERROR: ${MONITORING_DIR}/.env not found" >&2
  exit 1
fi

# +u: an unquoted bcrypt hash in .env contains "$2b", which is not a variable
set -a +u
# shellcheck disable=SC1091
. "${MONITORING_DIR}/.env"
set +a -u

for required in "${MOBIUS_SECRET_FILE}" "${BACKUP_CERT}"; do
  if [ ! -r "${required}" ]; then
    echo "ERROR: ${required} not readable" >&2
    exit 1
  fi
done

mkdir -p "${BACKUP_ROOT}"
chgrp "${BACKUP_GROUP}" "${BACKUP_ROOT}"
chmod 0750 "${BACKUP_ROOT}"
# one run at a time; a second run waits
exec 9<"${BACKUP_ROOT}"
flock -w 600 9

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FINAL="${BACKUP_ROOT}/${STAMP}.tar.cms"
PARTIAL="${BACKUP_ROOT}/.partial-${STAMP}"
CONTAINER_TMP="/tmp/influx-backup-${STAMP}"
INFLUX_ARCHIVE="influxdb-${INFLUX_BUCKET:-security}.tar.gz"
# left over from a run that was cut off
rm -rf "${BACKUP_ROOT}"/.partial-* /tmp/greenhouse-backup.*
WORK="$(mktemp -d /tmp/greenhouse-backup.XXXXXX)"
cleanup() {
  rm -rf "${WORK}" "${PARTIAL}"
  docker exec "${INFLUX_CONTAINER}" rm -rf "${CONTAINER_TMP}" >/dev/null 2>&1 || true
}
trap cleanup EXIT

# 1. InfluxDB 2.7 bucket backup (token passed inside container env, never printed)
FROM="$(date -u -d '29 days ago' +%Y-%m-%dT%H:%M:%SZ)"
TO="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
docker exec "${INFLUX_CONTAINER}" sh -c \
  'rm -rf /tmp/influx-backup-* && INFLUX_TOKEN="$DOCKER_INFLUXDB_INIT_ADMIN_TOKEN" influx backup "$1" --org "$DOCKER_INFLUXDB_INIT_ORG" --bucket "$DOCKER_INFLUXDB_INIT_BUCKET" >/dev/null' \
  _ "${CONTAINER_TMP}"
docker cp "${INFLUX_CONTAINER}:${CONTAINER_TMP}" "${WORK}/influxdb" >/dev/null
docker exec "${INFLUX_CONTAINER}" rm -rf "${CONTAINER_TMP}"
# number of stored values, for restore-test.sh
VALUES="$(docker exec "${INFLUX_CONTAINER}" sh -c \
  'INFLUX_TOKEN="$DOCKER_INFLUXDB_INIT_ADMIN_TOKEN" influx query --raw --org "$DOCKER_INFLUXDB_INIT_ORG" "from(bucket: \"$DOCKER_INFLUXDB_INIT_BUCKET\") |> range(start: $1, stop: $2) |> count() |> group() |> sum()"' \
  _ "${FROM}" "${TO}" | tr -d '\r' | awk -F, '!/^#/ && NF>1 && $NF != "_value" {v=$NF} END {print v+0}')"
echo "${FROM} ${TO} ${VALUES}" > "${WORK}/influxdb/points"
tar -czf "${WORK}/${INFLUX_ARCHIVE}" -C "${WORK}" influxdb

# 2. Mobius MySQL dump (MYSQL_PWD loaded from secret file, never passed on CLI)
MYSQL_PWD="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["dbpass"])' "${MOBIUS_SECRET_FILE}")"
export MYSQL_PWD
mysqldump --single-transaction --routines --triggers -h 127.0.0.1 -u "${MYSQL_USER}" "${MYSQL_DB}" \
  | gzip -c > "${WORK}/${MYSQL_DB}.sql.gz"
unset MYSQL_PWD

# 3. Encrypt for the recipient certificate
tar -cf - -C "${WORK}" "${INFLUX_ARCHIVE}" "${MYSQL_DB}.sql.gz" \
  | openssl cms -encrypt -binary -aes-256-gcm -outform DER -out "${PARTIAL}" "${BACKUP_CERT}"
chgrp "${BACKUP_GROUP}" "${PARTIAL}"
chmod 0640 "${PARTIAL}"
mv -T "${PARTIAL}" "${FINAL}"

# 4. Prune backups older than RETENTION_DAYS (aligned with SR-06 30-day policy)
find "${BACKUP_ROOT}" -mindepth 1 -maxdepth 1 \( -type d -o -name '*.tar.cms' \) -mtime "+${RETENTION_DAYS}" -exec rm -rf {} +

echo "BACKUP_OK file=${FINAL}"
ls -lh "${FINAL}"
