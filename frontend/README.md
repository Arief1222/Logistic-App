# Frontend — React + TypeScript

```bash
npm install
npm run dev          # http://127.0.0.1:5173 — /api & /health diteruskan ke http://127.0.0.1:8000 (VITE_API_PROXY untuk mengganti)
npm run build        # hasil di dist/ (disajikan Caddy di Docker, atau oleh backend di Windows)
npm run typecheck
npm test             # vitest (unit test komponen & utilitas)
npm run test:legacy  # uji perhitungan Gateway vs GW.html & SCM vs SCM.html
```

## Susunan

| Folder | Isi |
|---|---|
| `src/app/` | `App.tsx` (provider: React Query, Router, toast/dialog, sesi), `routes.tsx` (rute + penjaga hak akses, halaman dimuat terpisah), `navigation.ts` (menu & judul halaman), `layout/` (sidebar, header) |
| `src/shared/api/` | `client.ts` — `api.get/post/put/patch/delete/upload`, `downloadFile`, `openFile`, pesan kesalahan ramah, event `session-expired`; `saveState.ts` — status "Menyimpan…/Tersimpan" |
| `src/shared/auth/` | `AuthProvider` (`useAuth()`: `user`, `can(menu)`, `canEdit(menu)`, `login`, `logout`), tipe hak akses |
| `src/shared/ui/` | `Icon`, `DataTable`, `Modal`, `Drawer`, `KpiCard`, `Badge`, `Segmented`, `Pagination`, `useFeedback()` (toast, confirm, prompt) |
| `src/features/<domain>/` | Halaman & komponen per domain. Data diambil dengan React Query; kunci query diawali nama domain (`["employees", …]`) agar mudah di-invalidate |
| `src/styles/` | `design-system.css` (token warna, tipografi, komponen), `legacy-helpers.css`, `app.css` |
| `public/legacy/` | Modul Gateway & SCM + skrip pembantunya (skrip klasik, tidak di-bundle) |

## Aturan

- Hak akses di UI hanya untuk tampilan (menyembunyikan menu/tombol); **backend tetap memeriksa setiap permintaan**.
- Waktu selalu ditampilkan dalam WIB (`shared/lib/format.ts`).
- Data penting (NIK, rekening, HP, BPJS, alamat, tanggal lahir) datang tersamar dari server; tombol "Tampilkan" memanggil
  `/api/v1/employees/reveal` yang tercatat di Log Aktivitas.
- Token sesi disimpan di `sessionStorage` (hilang saat tab ditutup), kunci sama dengan versi sebelumnya.

## Proses latar belakang

`features/jobs/ProcessProvider.tsx` adalah pusat proses: `run({ title, kind, upload | request, detail, autoDownload, invalidate })`
memulai proses (unggah dengan progres → job server) lalu dialog pemanggil boleh langsung ditutup; `track(jobId, …)`
memantau job yang sudah dimulai. `ProcessTray.tsx` menampilkan panel mengambang dan jendela detail (tidak memblokir halaman).
Skrip modul lama memberi tahu job-nya lewat event `job-tracked` (lihat `public/legacy/helpers/v59.js`).

## Modul proyek (Gateway & SCM)

`features/projects/ProjectModulesLayer.tsx` memasang `public/legacy/modules/{gw,scm}` di Shadow DOM lewat
`legacy/moduleHost.ts` (sandbox `document`/`window`/`fetch`) dan `legacy/bridge.ts` (fungsi global yang dipakai modul:
`api`, `esc`, `uiToast`, `currentUser`, `currentPerms`, …). Lapisan ini dirender sekali di `AppShell`, sehingga modul
tetap hidup saat pengguna berpindah menu. Pesan dari modul (`shelter-site-list`, `shelter-employees-synced`) diteruskan
ke React Query agar Master Data ikut diperbarui.
