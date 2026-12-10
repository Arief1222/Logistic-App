# Backend — FastAPI

```bash
pip install -r requirements-dev.txt
cp .env.example .env            # isi DATABASE_URL (PostgreSQL 16)
uvicorn app.main:app --reload   # http://127.0.0.1:8000  · ENABLE_API_DOCS=true untuk /docs
python -m pytest -q             # butuh PostgreSQL; TEST_DATABASE_URL (bawaan postgresql://postgres@localhost:5432/shelter_test)
ruff check app
```

## Susunan

| Lapisan | Isi |
|---|---|
| `app/main.py` | `create_app()`: kunci start (beberapa proses), `bootstrap.run_startup()`, CORS, router, penjadwal (lifespan), menyajikan `frontend/dist` bila ada |
| `app/bootstrap.py` | Urutan persiapan: folder data → skema dasar → skema tambahan per domain → migrasi bernomor → pembersihan awal → template bawaan |
| `app/api/router.py` | Daftar router domain. **Urutan penting**: path spesifik (`/api/v1/pkwt/check`) didaftarkan sebelum path berparameter (`/api/v1/pkwt/{employee_id}`) |
| `app/core/` | `config` (env), `database` (`db()`, `utc_now()`, skema dasar), `dbcompat` (pool PostgreSQL, kompatibel API sqlite3), `migrations`, `jobs` (job X/N), `xlsx`, `files` |
| `app/domains/<domain>/` | `service.py` & modul pendukung = logika; `router.py` = endpoint HTTP + aturan hak aksesnya |
| `app/tasks/scheduler.py` | Cadangan & ringkasan harian, tugas berkala (`V59_PERIODIC`) |
| `scripts/` | `python -m scripts.jadikan_akun_kunci <username>`, `reset_owner_password`, `pindah_sqlite_ke_postgres --cek` |

## Hak akses endpoint

Semua endpoint terlindungi memakai `dependencies=[Depends(auth)]`. Dependency `auth` (di `app/domains/auth/service.py`)
mencocokkan **nama fungsi endpoint** dengan:

- `ENDPOINT_ACCESS["nama_fungsi"] = (menu, "view" | "edit")` — menu bisa satu atau beberapa (`("salaryModule", "jntModule")`),
- `OWNER_ONLY_ENDPOINTS` — khusus akun kunci,
- `ANY_USER_ENDPOINTS` — semua akun yang login.

Endpoint yang tidak terdaftar **hanya bisa dipakai akun kunci** (aman secara bawaan). Daftarkan aturannya di `router.py`
domain yang sama, tepat setelah endpoint-nya.

## Menambah endpoint / domain

1. Logika di `app/domains/<domain>/service.py` (atau modul baru di folder domain). Impor dari domain lain dengan
   `from app.domains.x.service import fungsi`. Bila terjadi impor melingkar, impor di dalam fungsi.
2. Endpoint di `app/domains/<domain>/router.py` dengan `router = APIRouter()` + aturan `ENDPOINT_ACCESS`.
3. Domain baru: tambahkan router-nya ke `DOMAIN_ROUTERS` di `app/api/router.py`.
4. Perubahan struktur tabel: tambahkan migrasi bernomor di `app/core/migrations.py` (jangan ubah migrasi lama).
5. Tambahkan uji di `tests/` (fixture `api` di `tests/conftest.py` membuat schema PostgreSQL sementara per uji).
