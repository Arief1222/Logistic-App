#!/usr/bin/env bash
# Cadangan database + berkas Monitoring Center (dijalankan harian oleh cron dari setup.sh).
#   sudo bash deploy/oracle-cloud/backup.sh
# Hasil: /var/backups/monitoring-center/db-YYYYMMDD-HHMM.sql.gz dan files-YYYYMMDD-HHMM.tar.gz
# Simpan juga salinan di luar VM (Object Storage / komputer kantor) — lihat README.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"
DEST="${BACKUP_DEST:-/var/backups/monitoring-center}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
STAMP="$(date +%Y%m%d-%H%M)"
mkdir -p "$DEST"
chmod 700 "$DEST"

echo "[$(date -Is)] cadangan database"
docker compose exec -T db pg_dump -U shelter -d shelter --no-owner --clean --if-exists | gzip > "$DEST/db-$STAMP.sql.gz.part"
mv "$DEST/db-$STAMP.sql.gz.part" "$DEST/db-$STAMP.sql.gz"

echo "[$(date -Is)] cadangan berkas (unggahan, foto absen WA)"
docker compose exec -T api tar czf - -C /app/data --exclude=./backups --exclude=./audit-archive . > "$DEST/files-$STAMP.tar.gz.part"
mv "$DEST/files-$STAMP.tar.gz.part" "$DEST/files-$STAMP.tar.gz"

# Hapus cadangan lebih tua dari KEEP_DAYS hari (hanya berkas buatan skrip ini)
find "$DEST" -maxdepth 1 -type f \( -name 'db-*.sql.gz' -o -name 'files-*.tar.gz' \) -mtime +"$KEEP_DAYS" -print -delete
echo "[$(date -Is)] selesai: $DEST"
ls -lh "$DEST" | tail -n 4
