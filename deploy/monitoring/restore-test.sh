#!/usr/bin/env bash
# Restores a decrypted backup into a scratch MySQL database and a scratch InfluxDB bucket,
# compares the counts and removes both. Usage: sudo bash restore-test.sh FOLDER
set -euo pipefail
umask 077

SOURCE="${1:?usage: restore-test.sh FOLDER}"
INFLUX_CONTAINER="${INFLUX_CONTAINER:-monitoring-influxdb-1}"
MOBIUS_SECRET_FILE="${MOBIUS_SECRET_FILE:-/etc/greenhouse/mobius-secret.json}"
MYSQL_USER="${MYSQL_USER:-root}"
SCRATCH="restore_test_$(date -u +%Y%m%dT%H%M%S)_$$"
DUMP="${SOURCE}/mobiusdb.sql.gz"
ARCHIVE="${SOURCE}/influxdb-security.tar.gz"

for required in "${DUMP}" "${ARCHIVE}" "${MOBIUS_SECRET_FILE}"; do
  if [ ! -r "${required}" ]; then
    echo "ERROR: ${required} not readable" >&2
    exit 1
  fi
done

MYSQL_PWD="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["dbpass"])' "${MOBIUS_SECRET_FILE}")"
export MYSQL_PWD
sql() { mysql -h 127.0.0.1 -u "${MYSQL_USER}" -N -B "$@"; }
# runs one influx command in the container, token from the container environment
influx_in() {
  docker exec "${INFLUX_CONTAINER}" sh -c \
    'export INFLUX_TOKEN="$DOCKER_INFLUXDB_INIT_ADMIN_TOKEN" INFLUX_ORG="$DOCKER_INFLUXDB_INIT_ORG"; exec influx "$@"' _ "$@"
}

WORK="$(mktemp -d /tmp/restore-test.XXXXXX)"
cleanup() {
  sql -e "DROP DATABASE IF EXISTS \`${SCRATCH}\`" || echo "ERROR: database ${SCRATCH} not removed" >&2
  influx_in bucket delete --name "${SCRATCH}" >/dev/null 2>&1 || true
  if influx_in bucket list --name "${SCRATCH}" >/dev/null 2>&1; then
    echo "ERROR: bucket ${SCRATCH} not removed" >&2
  fi
  docker exec "${INFLUX_CONTAINER}" rm -rf "/tmp/${SCRATCH}" >/dev/null 2>&1 || true
  rm -rf "${WORK}"
}
trap cleanup EXIT

test_mysql() {
  gzip -dc "${DUMP}" > "${WORK}/dump.sql"
  # a dump that names a database could write outside the scratch database
  if grep -v '^INSERT INTO ' "${WORK}/dump.sql" | LC_ALL=C grep -qiE '^(/\*![0-9]* *)?(USE |(CREATE|DROP) DATABASE)|`mobiusdb`'; then
    echo "ERROR: the dump names a database, nothing restored" >&2
    return 1
  fi
  # tables and rows in the dump
  want="$(python3 - "${WORK}/dump.sql" <<'PY'
import re, sys
tables = rows = 0
for line in open(sys.argv[1], encoding="latin-1", newline="\n"):
    if line.startswith("CREATE TABLE "):
        tables += 1
    elif line.startswith("INSERT INTO "):
        rows += re.sub(r"'(?:\\.|[^'\\])*'", "", line.split(" VALUES ", 1)[1]).count("(")
print(f"tables={tables} rows={rows}")
PY
)"
  sql -e "CREATE DATABASE \`${SCRATCH}\`"
  sql "${SCRATCH}" < "${WORK}/dump.sql"
  tables=0
  rows=0
  list="$(sql -e "SELECT table_name FROM information_schema.tables WHERE table_schema='${SCRATCH}' AND table_type='BASE TABLE'")"
  for table in ${list}; do
    count="$(sql "${SCRATCH}" -e "SELECT COUNT(*) FROM \`${table}\`")"
    tables=$((tables + 1))
    rows=$((rows + count))
  done
  got="tables=${tables} rows=${rows}"
  if [ "${got}" = "${want}" ] && [ "${tables}" -gt 0 ]; then
    echo "OK ${got}"
  else
    echo "FAIL restored ${got}, dump ${want}"
  fi
}

test_influx() {
  tar -xzf "${ARCHIVE}" -C "${WORK}"
  read -r from to want < "${WORK}/influxdb/points"
  docker cp "${WORK}/influxdb" "${INFLUX_CONTAINER}:/tmp/${SCRATCH}" >/dev/null
  influx_in restore "/tmp/${SCRATCH}" --bucket security --new-bucket "${SCRATCH}" >/dev/null
  got="$(influx_in query --raw "from(bucket: \"${SCRATCH}\") |> range(start: ${from}, stop: ${to}) |> count() |> group() |> sum()" \
    | tr -d '\r' | awk -F, '!/^#/ && NF>1 && $NF != "_value" {v=$NF} END {print v+0}')"
  if [ "${got}" = "${want}" ]; then
    echo "OK values=${got}"
  else
    echo "FAIL restored values=${got}, backup values=${want}"
  fi
}

status=0
for part in mysql influx; do
  set +e
  line="$(set -e; "test_${part}")"
  code=$?
  set -e
  if [ "${code}" -ne 0 ]; then line="FAIL restore error"; fi
  echo "${part}: ${line}"
  case "${line}" in OK*) ;; *) status=1 ;; esac
done
exit "${status}"
