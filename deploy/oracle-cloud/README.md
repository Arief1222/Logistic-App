# Menjalankan Monitoring Center 2.0 di Oracle Cloud

Semua bagian aplikasi berjalan di **satu VM Oracle Cloud**:

- dashboard web (React);
- API (FastAPI);
- database PostgreSQL;
- HTTPS otomatis (Caddy).

Dashboard web dan extension Absen WA sama-sama terhubung ke alamat VM itu, misalnya `https://absen.perusahaan.id`.

```
Browser (dashboard) ─┐
                     ├─ https://DOMAIN ─▶ Caddy ─┬─▶ React (file statis)
Extension Absen WA ──┘   (port 443)               └─▶ /api ─▶ FastAPI ─▶ PostgreSQL
                                                         (semua di dalam satu VM Oracle Cloud)
```

## 1. Buat VM (sekali)

1. Masuk ke [cloud.oracle.com](https://cloud.oracle.com), lalu buka **Compute → Instances → Create instance**.
2. Isi pengaturan VM:
   - **Image**: Canonical **Ubuntu 22.04 atau 24.04**. Oracle Linux 9 juga didukung.
   - **Shape**: **Ampere A1 (VM.Standard.A1.Flex)**, disarankan **2–4 OCPU dan 12–24 GB RAM**. Ukuran ini masih masuk *Always Free*.
     - Shape AMD 1 GB terlalu kecil: PaddleOCR butuh RAM ±1 GB, ditambah impor Excel.
   - **Networking**: VCN baru dengan *public subnet*, dan centang **Assign a public IPv4 address**.
   - **SSH keys**: unduh *private key* lalu simpan baik-baik.
   - **Boot volume**: 100 GB sudah cukup untuk foto absen 120 hari dan cadangan.
3. Supaya IP tidak berubah: buka **Networking → Reserved public IPs**, lalu pasang IP tetap ke VM.
4. **Buka port 80 dan 443** dengan cara ini (wajib, karena tanpa ini HTTPS gagal):
   - Buka **Networking → Virtual Cloud Networks → (VCN) → Security Lists → Default Security List → Add Ingress Rules**.
   - Tambahkan tiga aturan, semuanya dengan Source CIDR `0.0.0.0/0`:

     | Source CIDR | Protokol | Port |
     |---|---|---|
     | `0.0.0.0/0` | TCP | 80 |
     | `0.0.0.0/0` | TCP | 443 |
     | `0.0.0.0/0` | UDP | 443 |

   - Port 22 (SSH) biasanya sudah terbuka.

## 2. Domain

Pilih salah satu:

- **Domain sendiri** (disarankan untuk dipakai sehari-hari): buat **DNS A record** misalnya `absen.perusahaan.id` yang mengarah ke IP publik VM.
- **Belum punya domain**: tidak perlu membuat apa pun. `setup.sh` otomatis memakai `IP-VM.sslip.io`, misalnya `140-238-1-2.sslip.io`. Alamat ini tetap HTTPS dan cocok untuk demo atau uji coba.
  - Nanti bisa pindah ke domain sendiri: jalankan ulang `setup.sh` dengan nama domain. Lalu perbarui alamat server di extension.

## 3. Pasang aplikasi

Dari komputer Anda, kirim paket ke VM:

```bash
scp -i kunci-oracle.key MonitoringCenter-2.0.zip ubuntu@IP-VM:~
ssh -i kunci-oracle.key ubuntu@IP-VM        # Oracle Linux: opc@IP-VM
```

Di dalam VM, jalankan:

```bash
sudo apt-get install -y unzip      # Oracle Linux: sudo dnf install -y unzip
unzip MonitoringCenter-2.0.zip && cd MonitoringCenter-2.0
sudo bash deploy/oracle-cloud/setup.sh                    # domain otomatis (sslip.io)
# atau
sudo bash deploy/oracle-cloud/setup.sh absen.perusahaan.id
```

Skrip ini mengerjakan langkah-langkah berikut, dan aman dijalankan ulang:

- memasang Docker;
- membuka port 80/443 di firewall VM (iptables/firewalld);
- membuat swap bila RAM kecil;
- membuat `.env` dengan kata sandi database acak;
- mengisi `PUBLIC_BASE_URL`;
- menjalankan semua kontainer;
- menunggu HTTPS aktif;
- memasang cadangan harian.

Hasil akhirnya menampilkan alamat dashboard, yang juga menjadi **alamat server untuk extension**.

> **Segera daftar akun** setelah dashboard terbuka. Akun pertama yang mendaftar menjadi **akun kunci** (pemilik).

## 4. Hubungkan extension WA Tools (Absen WA + Rekap Permintaan)

1. Buka dashboard, lalu masuk ke **Proyek** (Gateway atau SCM) → tab **Absen WA** → **Kunci extension & cara pasang**.
2. Klik **Unduh extension (.zip)** dan ekstrak.
3. Di Chrome, buka `chrome://extensions` → aktifkan **Mode pengembang** → **Muat yang belum dibuka**, lalu pilih folder hasil ekstrak.
4. Di dashboard, isi nama kunci (misalnya "HP admin GW SUB"), pilih site, lalu klik **Buat kunci**. Kotak hijau menampilkan tiga hal, masing-masing dengan tombol **Salin**:
   - **Kode sambung**: alamat server dan kunci sekaligus;
   - **Alamat server**: `https://DOMAIN`;
   - **Kunci (token)**: `shwa_…`.
5. Klik ikon extension, lalu tempel **kode sambung** di kotak paling atas. Alamat dan kunci langsung terisi. Klik **Simpan & tes**.
   - Bisa juga mengisi alamat server dan kunci secara manual.
6. Buka WhatsApp Web, lalu buka grup absen. Di extension, klik **Pakai chat yang dibuka** → **Simpan** → **Start Monitoring**.

Kunci hanya tampil sekali. Kalau lupa, buat kunci baru lalu **Cabut** kunci yang lama.

## 5. Pindah data dari server lama

Ambil cadangan dari server lama:

```bash
# Server lama (Docker Compose versi V62/2.0):
docker compose exec -T db pg_dump -U shelter -d shelter --no-owner --clean --if-exists | gzip > db-lama.sql.gz
docker compose exec -T api tar czf - -C /app/data --exclude=./backups . > files-lama.tar.gz
# Server lama tanpa Docker: pg_dump "postgresql://…/shelter" --no-owner --clean --if-exists | gzip > db-lama.sql.gz
```

Kirim kedua berkas itu ke VM dengan `scp`, lalu pulihkan di VM:

```bash
sudo bash deploy/oracle-cloud/restore.sh db-lama.sql.gz files-lama.tar.gz
```

Masih memakai SQLite (sebelum V61)? Jalankan dulu `python -m scripts.pindah_sqlite_ke_postgres` di server lama.

## 6. Perawatan

| Keperluan | Perintah (di folder proyek pada VM) |
|---|---|
| Status kontainer | `docker compose ps` |
| Log API / web | `docker compose logs -f api` · `docker compose logs -f web` |
| Perbarui ke versi baru | Ganti isi folder dengan versi baru (`.env` dan `backend/.env` **jangan** ditimpa), lalu `sudo bash deploy/oracle-cloud/update.sh` |
| Cadangan sekarang | `sudo bash deploy/oracle-cloud/backup.sh` → `/var/backups/monitoring-center` |
| Pulihkan cadangan | `sudo bash deploy/oracle-cloud/restore.sh db-….sql.gz [files-….tar.gz]` |
| Restart | `docker compose restart` |

**Cadangan harian** otomatis berjalan setiap pukul 02.30 WIB dan disimpan 14 hari di `/var/backups/monitoring-center`. Aplikasi juga membuat cadangan sendiri di volume data.

**Simpan salinan di luar VM.** Contohnya:

- unduh berkala dengan `scp`; atau
- kirim ke **Object Storage** Oracle (gratis 20 GB) dengan `oci os object put`.

## 7. Masalah umum

| Gejala | Penyebab & solusi |
|---|---|
| `setup.sh` berhenti di "Menunggu server siap" | Port 80/443 belum dibuka di **Security List VCN** (langkah 1.4), atau DNS belum mengarah ke IP VM. Cek `docker compose logs web`, cari baris tentang sertifikat. |
| Sertifikat gagal setelah beberapa kali coba | Let's Encrypt membatasi percobaan. Perbaiki DNS atau port dulu, tunggu sekitar 1 jam, lalu `docker compose restart web`. |
| Build gagal karena memori | Pakai shape A1 dengan RAM ≥ 6 GB, atau jalankan ulang `setup.sh` (swap dibuat otomatis). |
| Extension: "Izin akses ke server ditolak" | Klik **Simpan & tes** lagi, lalu pilih **Izinkan** pada jendela Chrome. |
| Extension: "Kunci extension tidak valid" | Kunci sudah dicabut atau salah salin. Buat kunci baru di dashboard dan salin kode sambungnya. |
| Extension tidak mengirim, status "offline" | Pastikan alamat server memakai `https://` dan dashboard bisa dibuka dari komputer yang sama. |
