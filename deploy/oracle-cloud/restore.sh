#!/usr/bin/env bash
# Memulihkan / memindahkan data ke server Oracle Cloud dari cadangan.
#   sudo bash deploy/oracle-cloud/restore.sh db-YYYYMMDD-HHMM.sql.gz [files-YYYYMMDD-HHMM.tar.gz]
# Berkas .sql.gz boleh dari backup.sh atau dari pg_dump server lama (format teks, boleh tidak di-gzip: .sql).
# PERHATIAN: isi database di server ini DIGANTI dengan isi cadangan.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"
DB_FILE="${1:-}"
FILES_FILE="${2:-}"
[ -n "$DB_FILE" ] && [ -f "$DB_FILE" ] || { echo "Pakai: sudo bash $0 <db.sql.gz|db.sql> [files.tar.gz]"; exit 1; }

read -r -p "Database di server ini akan DIGANTI dengan $DB_FILE. Ketik YA untuk lanjut: " ans
[ "$ans" = "YA" ] || { echo "Dibatalkan."; exit 1; }

echo "==> Cadangan kondisi sekarang dulu"
bash deploy/oracle-cloud/backup.sh || true

docker compose stop api
echo "==> Memulihkan database"
docker compose exec -T db psql -U shelter -d postgres -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE IF EXISTS shelter WITH (FORCE);" -c "CREATE DATABASE shelter OWNER shelter;"
case "$DB_FILE" in
  *.gz) gunzip -c "$DB_FILE" ;;
  *)    cat "$DB_FILE" ;;
esac | docker compose exec -T db psql -U shelter -d shelter -v ON_ERROR_STOP=0 -q

if [ -n "$FILES_FILE" ]; then
  [ -f "$FILES_FILE" ] || { echo "Berkas $FILES_FILE tidak ada"; exit 1; }
  echo "==> Memulihkan berkas"
  docker compose run --rm --no-deps -T --entrypoint "" api tar xzf - -C /app/data < "$FILES_FILE"
fi

docker compose start api
echo "Selesai. Buka dashboard dan periksa data."
