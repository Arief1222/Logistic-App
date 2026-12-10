#!/usr/bin/env bash
# Memperbarui aplikasi setelah folder proyek diganti versi baru (data tetap di volume Docker).
#   sudo bash deploy/oracle-cloud/update.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"
[ -f .env ] || { echo "Belum dipasang. Jalankan dulu: sudo bash deploy/oracle-cloud/setup.sh"; exit 1; }

echo "==> Cadangan sebelum memperbarui"
bash deploy/oracle-cloud/backup.sh

echo "==> Build & jalankan ulang"
docker compose up -d --build
docker image prune -f >/dev/null

DOMAIN="$(grep -E '^DOMAIN=' .env | cut -d= -f2-)"
for _ in $(seq 1 60); do
  if curl -fsS --max-time 5 "https://$DOMAIN/health" >/dev/null 2>&1; then
    echo "Selesai: https://$DOMAIN"
    exit 0
  fi
  sleep 3
done
echo "Server belum menjawab. Cek: docker compose logs --tail=100 api web"
exit 1
