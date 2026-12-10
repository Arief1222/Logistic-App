#!/usr/bin/env bash
# =============================================================================
# Monitoring Center 2.0 — pemasangan di VM Oracle Cloud (Ubuntu atau Oracle Linux)
#
#   sudo bash deploy/oracle-cloud/setup.sh                 # domain otomatis: <IP>.sslip.io
#   sudo bash deploy/oracle-cloud/setup.sh absen.pt.co.id  # domain sendiri (DNS A sudah ke IP VM)
#
# Aman dijalankan ulang: .env yang sudah ada tidak ditimpa (kecuali DOMAIN bila diberikan),
# data database & berkas tetap di volume Docker.
# =============================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

log()  { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m[!] %s\033[0m\n' "$*"; }
die()  { printf '\033[1;31m[x] %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "Jalankan dengan sudo: sudo bash deploy/oracle-cloud/setup.sh"
[ -f docker-compose.yml ] || die "docker-compose.yml tidak ditemukan di $ROOT"

DOMAIN_ARG="${1:-}"
# shellcheck disable=SC1091
. /etc/os-release
OS_ID="${ID:-unknown}"

# ----------------------------------------------------------------------------- 1. Docker
log "1/7 Docker"
if ! command -v docker >/dev/null 2>&1; then
  case "$OS_ID" in
    ubuntu|debian)
      apt-get update -y
      apt-get install -y ca-certificates curl
      curl -fsSL https://get.docker.com | sh
      ;;
    ol|rhel|centos|rocky|almalinux)
      dnf install -y dnf-plugins-core curl
      dnf config-manager --add-repo https://download.docker.com/linux/centos/docker-ce.repo
      dnf install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
      ;;
    *) die "OS $OS_ID belum didukung skrip ini. Pasang Docker + Docker Compose manual, lalu jalankan ulang." ;;
  esac
fi
systemctl enable --now docker
docker compose version >/dev/null 2>&1 || die "Plugin 'docker compose' belum terpasang."
if [ -n "${SUDO_USER:-}" ] && [ "$SUDO_USER" != "root" ]; then
  usermod -aG docker "$SUDO_USER" || true
fi

# ----------------------------------------------------------------------------- 2. Firewall di dalam VM
# Image Ubuntu Oracle Cloud memblokir semua port selain 22 lewat iptables; Oracle Linux memakai firewalld.
# (Port 80/443 juga WAJIB dibuka di Security List / NSG VCN dari konsol Oracle — lihat README.)
log "2/7 Membuka port 80 & 443 di firewall VM"
if command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then
  firewall-cmd --permanent --add-service=http --add-service=https
  firewall-cmd --permanent --add-port=443/udp
  firewall-cmd --reload
elif command -v iptables >/dev/null 2>&1; then
  for p in 80 443; do
    iptables -C INPUT -p tcp --dport "$p" -m state --state NEW -j ACCEPT 2>/dev/null \
      || iptables -I INPUT 1 -p tcp --dport "$p" -m state --state NEW -j ACCEPT
  done
  iptables -C INPUT -p udp --dport 443 -j ACCEPT 2>/dev/null || iptables -I INPUT 1 -p udp --dport 443 -j ACCEPT
  if command -v netfilter-persistent >/dev/null 2>&1; then
    netfilter-persistent save
  elif [ "$OS_ID" = "ubuntu" ] || [ "$OS_ID" = "debian" ]; then
    DEBIAN_FRONTEND=noninteractive apt-get install -y iptables-persistent
    netfilter-persistent save
  else
    warn "Aturan iptables belum disimpan permanen; simpan manual agar tetap ada setelah reboot."
  fi
fi

# ----------------------------------------------------------------------------- 3. Memori & swap
MEM_MB=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
CPUS=$(nproc)
log "3/7 Sumber daya VM: ${CPUS} CPU, ${MEM_MB} MB RAM"
if [ "$MEM_MB" -lt 1800 ]; then
  warn "RAM < 2 GB. Pakai shape Ampere A1 (Always Free sampai 4 OCPU / 24 GB): PaddleOCR butuh RAM ±1 GB."
fi
if [ "$MEM_MB" -lt 4096 ] && ! swapon --show | grep -q .; then
  log "Membuat swap 2 GB (RAM kecil)"
  fallocate -l 2G /swapfile 2>/dev/null || dd if=/dev/zero of=/swapfile bs=1M count=2048
  chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
# Batas kontainer mengikuti ukuran VM
if [ "$CPUS" -ge 2 ]; then API_CPUS="2.0"; else API_CPUS="1.0"; fi
if   [ "$MEM_MB" -ge 8000 ]; then API_MEM="4g"; DB_MEM="2g"
elif [ "$MEM_MB" -ge 3500 ]; then API_MEM="2g"; DB_MEM="1g"
else API_MEM="1500m"; DB_MEM="512m"; fi

# ----------------------------------------------------------------------------- 4. Domain
log "4/7 Domain"
PUBLIC_IP="$(curl -fsS --max-time 8 https://ifconfig.me 2>/dev/null || curl -fsS --max-time 8 https://api.ipify.org 2>/dev/null || true)"
[ -n "$PUBLIC_IP" ] && echo "IP publik VM: $PUBLIC_IP"
set_env() {  # set_env FILE KEY VALUE  (ganti baris KEY=… atau tambahkan)
  local f="$1" k="$2" v="$3"
  if grep -q "^${k}=" "$f"; then
    sed -i "s|^${k}=.*|${k}=${v}|" "$f"
  else
    printf '%s=%s\n' "$k" "$v" >> "$f"
  fi
}
if [ ! -f .env ]; then
  cp .env.example .env
  set_env .env POSTGRES_PASSWORD "$(openssl rand -hex 24)"
  NEW_ENV=1
else
  NEW_ENV=0
fi
CUR_DOMAIN="$(grep -E '^DOMAIN=' .env | cut -d= -f2- || true)"
if [ -n "$DOMAIN_ARG" ]; then
  DOMAIN="$DOMAIN_ARG"
elif [ "$NEW_ENV" = 1 ] || [ -z "$CUR_DOMAIN" ] || [ "$CUR_DOMAIN" = "absen.perusahaan.id" ]; then
  [ -n "$PUBLIC_IP" ] || die "IP publik tidak terbaca. Jalankan ulang dengan domain: sudo bash $0 absen.perusahaan.id"
  DOMAIN="${PUBLIC_IP//./-}.sslip.io"
else
  DOMAIN="$CUR_DOMAIN"
fi
DOMAIN="${DOMAIN#https://}"; DOMAIN="${DOMAIN#http://}"; DOMAIN="${DOMAIN%%/*}"
set_env .env DOMAIN "$DOMAIN"
set_env .env API_CPUS "$API_CPUS"
set_env .env API_MEM "$API_MEM"
set_env .env DB_MEM "$DB_MEM"
grep -q '^POSTGRES_PASSWORD=GANTI' .env && set_env .env POSTGRES_PASSWORD "$(openssl rand -hex 24)"
chmod 600 .env
echo "Domain: $DOMAIN"
if [ -n "$PUBLIC_IP" ] && command -v getent >/dev/null 2>&1; then
  RESOLVED="$(getent ahostsv4 "$DOMAIN" | awk 'NR==1{print $1}' || true)"
  if [ -n "$RESOLVED" ] && [ "$RESOLVED" != "$PUBLIC_IP" ]; then
    warn "DNS $DOMAIN → $RESOLVED, bukan IP VM ($PUBLIC_IP). Perbaiki DNS A record; sertifikat HTTPS gagal sebelum DNS benar."
  elif [ -z "$RESOLVED" ]; then
    warn "DNS $DOMAIN belum terbaca. Buat DNS A record ke $PUBLIC_IP lalu tunggu beberapa menit."
  fi
fi

# ----------------------------------------------------------------------------- 5. Pengaturan backend
log "5/7 Pengaturan backend (backend/.env)"
if [ ! -f backend/.env ]; then
  cp backend/.env.example backend/.env
  set_env backend/.env OPENAI_API_KEY ""
fi
set_env backend/.env TRUST_PROXY "true"
set_env backend/.env ENABLE_API_DOCS "false"
set_env backend/.env PUBLIC_BASE_URL "https://$DOMAIN"
chmod 600 backend/.env

# ----------------------------------------------------------------------------- 6. Jalankan
log "6/7 Build & jalankan kontainer (pertama kali bisa 5–15 menit)"
docker compose up -d --build
echo -n "Menunggu server siap"
OK=0
for _ in $(seq 1 90); do
  if curl -fsS --max-time 5 "https://$DOMAIN/health" >/dev/null 2>&1; then OK=1; break; fi
  echo -n "."; sleep 4
done
echo
if [ "$OK" = 1 ]; then
  echo "Server siap: https://$DOMAIN"
else
  warn "https://$DOMAIN belum menjawab. Cek: (1) port 80/443 dibuka di Security List VCN, (2) DNS, (3) 'docker compose logs web api'."
fi

# ----------------------------------------------------------------------------- 7. Cadangan harian
log "7/7 Cadangan harian (02.30 WIB) ke /var/backups/monitoring-center"
chmod +x deploy/oracle-cloud/*.sh
CRON_LINE="30 19 * * * root bash $ROOT/deploy/oracle-cloud/backup.sh >> /var/log/monitoring-center-backup.log 2>&1"
echo "$CRON_LINE" > /etc/cron.d/monitoring-center-backup   # 19.30 UTC = 02.30 WIB
chmod 644 /etc/cron.d/monitoring-center-backup

cat <<EOF

=============================================================================
 Monitoring Center 2.0 terpasang di Oracle Cloud
-----------------------------------------------------------------------------
 Dashboard (web)        : https://$DOMAIN
 Alamat server extension: https://$DOMAIN
-----------------------------------------------------------------------------
 Langkah berikutnya:
  1. SEGERA buka dashboard dan daftar — akun PERTAMA menjadi akun kunci.
  2. Absen WA: Proyek → tab Absen WA → "Kunci extension & cara pasang"
     → Buat kunci → Salin kode sambung → tempel di extension → Simpan & tes.
  3. Pindah data dari server lama: lihat deploy/oracle-cloud/README.md (bagian Pindah data).
 Perintah berguna:
  - Log          : docker compose logs -f api
  - Perbarui     : sudo bash deploy/oracle-cloud/update.sh
  - Cadangan kini: sudo bash deploy/oracle-cloud/backup.sh
=============================================================================
EOF
