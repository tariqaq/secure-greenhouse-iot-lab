#!/usr/bin/env bash
# Authenticated backup of InfluxDB 2.7 (security bucket) and Mobius MySQL database.
# Never prints passwords, tokens, or secrets; enforces 0700/0600 permissions and 30-day pruning.
set -euo pipefail
umask 077

MONITORING_DIR="${MONITORING_DIR:-/home/labadmin/monitoring}"
BACKUP_ROOT="${BACKUP_ROOT:-/home/labadmin/backups}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"
INFLUX_CONTAINER="${INFLUX_CONTAINER:-monitoring-influxdb-1}"
MOBIUS_SECRET_FILE="${MOBIUS_SECRET_FILE:-/etc/greenhouse/mobius-secret.json}"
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

if [ ! -r "${MOBIUS_SECRET_FILE}" ]; then
  echo "ERROR: ${MOBIUS_SECRET_FILE} not readable" >&2
  exit 1
fi

mkdir -p "${BACKUP_ROOT}"
chmod 0700 "${BACKUP_ROOT}"
# one run at a time; a second run waits
exec 9<"${BACKUP_ROOT}"
flock -w 600 9

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FINAL="${BACKUP_ROOT}/${STAMP}"
DEST="${BACKUP_ROOT}/.partial-${STAMP}"
CONTAINER_TMP="/tmp/influx-backup-${STAMP}"
cleanup() {
  rm -rf "${DEST}"
  docker exec "${INFLUX_CONTAINER}" rm -rf "${CONTAINER_TMP}" >/dev/null 2>&1 || true
}
trap cleanup EXIT
# left over from a run that was cut off by power loss
rm -rf "${BACKUP_ROOT}"/.partial-*
mkdir "${DEST}"

# 1. InfluxDB 2.7 bucket backup (token passed inside container env, never printed)
docker exec "${INFLUX_CONTAINER}" sh -c \
  'rm -rf /tmp/influx-backup-* && INFLUX_TOKEN="$DOCKER_INFLUXDB_INIT_ADMIN_TOKEN" influx backup "$1" --org "$DOCKER_INFLUXDB_INIT_ORG" --bucket "$DOCKER_INFLUXDB_INIT_BUCKET" >/dev/null' \
  _ "${CONTAINER_TMP}"
docker cp "${INFLUX_CONTAINER}:${CONTAINER_TMP}" "${DEST}/influxdb" >/dev/null
docker exec "${INFLUX_CONTAINER}" rm -rf "${CONTAINER_TMP}"
tar -czf "${DEST}/influxdb-${INFLUX_BUCKET:-security}.tar.gz" -C "${DEST}" influxdb
rm -rf "${DEST}/influxdb"
chmod 0600 "${DEST}/influxdb-${INFLUX_BUCKET:-security}.tar.gz"

# 2. Mobius MySQL dump (MYSQL_PWD loaded from secret file, never passed on CLI)
MYSQL_PWD="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["dbpass"])' "${MOBIUS_SECRET_FILE}")"
export MYSQL_PWD
mysqldump --single-transaction --routines --triggers -h 127.0.0.1 -u "${MYSQL_USER}" "${MYSQL_DB}" \
  | gzip -c > "${DEST}/${MYSQL_DB}.sql.gz"
unset MYSQL_PWD
chmod 0600 "${DEST}/${MYSQL_DB}.sql.gz"

mv -T "${DEST}" "${FINAL}"

# 3. Prune snapshots older than RETENTION_DAYS (aligned with SR-06 30-day policy)
find "${BACKUP_ROOT}" -mindepth 1 -maxdepth 1 -type d -mtime "+${RETENTION_DAYS}" -exec rm -rf {} +

echo "BACKUP_OK dir=${FINAL}"
ls -lh "${FINAL}"
