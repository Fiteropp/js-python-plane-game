#!/bin/sh
# Runs the Docker-style init scripts (backend/db/*.sql) once, on an empty database.
# Used on Railway, where the MySQL service has no /docker-entrypoint-initdb.d.
set -e
MYSQL="mysql --skip-ssl -h ${DB_HOST} -P ${DB_PORT:-3306} -u ${DB_USER} -p${DB_PASSWORD}"

for i in $(seq 1 30); do
  $MYSQL -e "SELECT 1" >/dev/null 2>&1 && break
  echo "waiting for database ($i/30)"; sleep 2
done

$MYSQL -e "CREATE DATABASE IF NOT EXISTS \`${DB_NAME}\`"
if [ -n "$($MYSQL -N -e "SHOW TABLES LIKE 'airport'" "${DB_NAME}")" ]; then
  echo "database already initialised, skipping"
  exit 0
fi

for f in $(dirname "$0")/../db/*.sql; do
  echo "running $f"
  $MYSQL "${DB_NAME}" < "$f"
done
echo "database initialised"
