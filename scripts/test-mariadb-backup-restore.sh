#!/usr/bin/env bash
set -euo pipefail

: "${MARIADB_HOST:?MARIADB_HOST is required}"
: "${MARIADB_PORT:=3306}"
: "${MARIADB_DATABASE:?MARIADB_DATABASE is required}"
: "${MARIADB_USER:?MARIADB_USER is required}"
: "${MARIADB_PASSWORD:?MARIADB_PASSWORD is required}"
: "${MARIADB_ROOT_PASSWORD:?MARIADB_ROOT_PASSWORD is required}"

case "$MARIADB_HOST" in 127.0.0.1|localhost|::1) ;; *) echo "Safety stop: backup/restore test requires loopback." >&2; exit 1 ;; esac
case "$MARIADB_DATABASE" in *_test) ;; *) echo "Safety stop: source database must end in _test." >&2; exit 1 ;; esac
case "$MARIADB_DATABASE" in *[!a-zA-Z0-9_]*) echo "Invalid source database name." >&2; exit 1 ;; esac
if [ "${#MARIADB_DATABASE}" -gt 64 ]; then echo "Source database name is too long." >&2; exit 1; fi
case "$MARIADB_USER" in root) echo "Safety stop: use a dedicated test database user." >&2; exit 1 ;; esac
command -v mariadb >/dev/null
command -v mariadb-dump >/dev/null

RESTORE_DATABASE="${MARIADB_DATABASE}_restore"
case "$RESTORE_DATABASE" in *[!a-zA-Z0-9_]*) echo "Invalid restore database name." >&2; exit 1 ;; esac
if [ "${#RESTORE_DATABASE}" -gt 64 ]; then echo "Restore database name is too long." >&2; exit 1; fi

WORK_DIR="$(mktemp -d)"
FIXTURE_COMPANY_ID=""
cleanup() {
  MYSQL_PWD="$MARIADB_ROOT_PASSWORD" mariadb --protocol=tcp -h "$MARIADB_HOST" -P "$MARIADB_PORT" -u root \
    -e "DROP DATABASE IF EXISTS $RESTORE_DATABASE" >/dev/null 2>&1 || true
  if [ -n "$FIXTURE_COMPANY_ID" ]; then
    MYSQL_PWD="$MARIADB_PASSWORD" mariadb --protocol=tcp -h "$MARIADB_HOST" -P "$MARIADB_PORT" -u "$MARIADB_USER" "$MARIADB_DATABASE" \
      -e "DELETE FROM customers WHERE company_id='$FIXTURE_COMPANY_ID'; DELETE FROM companies WHERE id='$FIXTURE_COMPANY_ID'" >/dev/null 2>&1 || true
  fi
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT

FIXTURE_COMPANY_ID="$(MYSQL_PWD="$MARIADB_PASSWORD" mariadb --protocol=tcp -h "$MARIADB_HOST" -P "$MARIADB_PORT" -u "$MARIADB_USER" "$MARIADB_DATABASE" --batch --skip-column-names -e 'SELECT UUID()')"
MYSQL_PWD="$MARIADB_PASSWORD" mariadb --protocol=tcp -h "$MARIADB_HOST" -P "$MARIADB_PORT" -u "$MARIADB_USER" "$MARIADB_DATABASE" \
  -e "INSERT INTO companies(id,legal_name) VALUES('$FIXTURE_COMPANY_ID','Backup Restore CI Fixture'); INSERT INTO customers(id,company_id,first_name,last_name) VALUES(UUID(),'$FIXTURE_COMPANY_ID','Backup','Restore')"

BACKUP_FILE="$WORK_DIR/funeral-smart.sql"
MYSQL_PWD="$MARIADB_PASSWORD" mariadb-dump --protocol=tcp -h "$MARIADB_HOST" -P "$MARIADB_PORT" -u "$MARIADB_USER" \
  --single-transaction --skip-lock-tables --triggers --hex-blob "$MARIADB_DATABASE" > "$BACKUP_FILE"
test -s "$BACKUP_FILE"

MYSQL_PWD="$MARIADB_ROOT_PASSWORD" mariadb --protocol=tcp -h "$MARIADB_HOST" -P "$MARIADB_PORT" -u root \
  -e "CREATE DATABASE $RESTORE_DATABASE CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
MYSQL_PWD="$MARIADB_ROOT_PASSWORD" mariadb --protocol=tcp -h "$MARIADB_HOST" -P "$MARIADB_PORT" -u root "$RESTORE_DATABASE" < "$BACKUP_FILE"

SOURCE_TABLES="$(MYSQL_PWD="$MARIADB_PASSWORD" mariadb --protocol=tcp -h "$MARIADB_HOST" -P "$MARIADB_PORT" -u "$MARIADB_USER" "$MARIADB_DATABASE" --batch --skip-column-names -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$MARIADB_DATABASE' AND table_type='BASE TABLE'")"
RESTORED_TABLES="$(MYSQL_PWD="$MARIADB_ROOT_PASSWORD" mariadb --protocol=tcp -h "$MARIADB_HOST" -P "$MARIADB_PORT" -u root "$RESTORE_DATABASE" --batch --skip-column-names -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$RESTORE_DATABASE' AND table_type='BASE TABLE'")"
if [ "$SOURCE_TABLES" != "$RESTORED_TABLES" ]; then
  echo "Backup/restore schema mismatch: source=$SOURCE_TABLES restored=$RESTORED_TABLES" >&2
  exit 1
fi

RESTORED_FIXTURES="$(MYSQL_PWD="$MARIADB_ROOT_PASSWORD" mariadb --protocol=tcp -h "$MARIADB_HOST" -P "$MARIADB_PORT" -u root "$RESTORE_DATABASE" --batch --skip-column-names \
  -e "SELECT COUNT(*) FROM customers c JOIN companies co ON co.id=c.company_id WHERE co.id='$FIXTURE_COMPANY_ID' AND co.legal_name='Backup Restore CI Fixture' AND c.first_name='Backup' AND c.last_name='Restore'")"
if [ "$RESTORED_FIXTURES" != "1" ]; then
  echo "Backup/restore data verification failed." >&2
  exit 1
fi

echo "MariaDB disposable backup/restore passed: $SOURCE_TABLES tables and fixture row restored."
