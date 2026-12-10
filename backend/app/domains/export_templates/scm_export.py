"""V59 — Sumber data ekspor absensi SCM untuk renderer generik (Bagian B.6).

Hanya membaca proyek SCM (status harian e.a[tanggal] = H/I/S/A). Rumus gaji/payroll SCM tidak disentuh —
template ekspor hanya menyusun tabel absensi.
"""
from __future__ import annotations

import re
from datetime import date, timedelta
from typing import Any

STATUS_NAME = {"H": "HADIR", "I": "IZIN", "S": "SAKIT", "A": "ALPA"}

BUILTIN_SCM: dict[str, Any] = {
    "skema": 1,
    "keterangan": "Bawaan SCM: status harian H/I/S/A per proyek, total hadir = jumlah H.",
    "pencocokan": {"padanan_nama": False, "doj_dari_master_data": True},
    "sheet_periksa": True,
    "gaya": {"warna_kode": {"H": "E2EFDA", "I": "FFF2CC", "S": "DDEBF7", "A": "F8CBAD", "?": "F8CBAD"}},
    "sheets": [
        {"id": "absensi", "jenis": "matriks", "nama_sheet": "{proyek} {ym}", "ulang": "bulan",
         "judul": [{"teks": "ABSENSI KARYAWAN {proyek} — {BULAN} {tahun}", "gaya": "judul", "gabung": True},
                   {"teks": "Periode: {periode}   |   H = Hadir, I = Izin, S = Sakit, A = Alpa", "gaya": "catatan"},
                   {"teks": "Dibuat: {dibuat} oleh {oleh}", "gaya": "catatan"}],
         "baris_total_atas": {"aktif": True, "label": "TOTAL"},
         "kolom_identitas": [{"kunci": "NO"}, {"kunci": "NIK"}, {"kunci": "NAMA"}, {"kunci": "DIVISI"}],
         "kolom_tanggal": {"mode": "kode_shift", "jumlah": "bulan", "judul": "TANGGAL — {BULAN} {tahun}",
                           "peta_kode": {"jenis": "status", "kode_tidak_pasti": "?"}},
         "kolom_ringkasan": [{"kunci": "total_hadir", "judul": "TOTAL HADIR", "rumus": "kode"},
                             {"kunci": "hitung_kode", "kode": "I", "judul": "IZIN", "lebar": 8},
                             {"kunci": "hitung_kode", "kode": "S", "judul": "SAKIT", "lebar": 8},
                             {"kunci": "hitung_kode", "kode": "A", "judul": "ALPA", "lebar": 8}],
         "rekap_bawah": {"total_per_tanggal": {"aktif": False},
                         "per_kode": [{"label": "HADIR PER TANGGAL", "kode": "H"}]}},
        {"id": "rincian", "jenis": "rincian", "nama_sheet": "RINCIAN"},
        {"id": "periksa", "jenis": "periksa", "nama_sheet": "PERIKSA"},
    ],
}


def _dates(start: str, end: str) -> list[str]:
    try:
        a, b = date.fromisoformat(start[:10]), date.fromisoformat(end[:10])
    except ValueError:
        return []
    if a > b:
        a, b = b, a
    out, d = [], a
    while d <= b and len(out) < 400:
        out.append(d.isoformat())
        d += timedelta(days=1)
    return out


def collect_scm(projects: dict[str, dict], date_from: str, date_to: str) -> tuple[list[dict], dict, list[dict], dict]:
    """Kembalikan (records, stats, projects_meta, masters) dari proyek SCM pada rentang tanggal."""
    records: list[dict] = []
    stats = {"excluded_override": 0, "raw_entries": 0, "duplicates_merged": 0}
    metas: list[dict] = []
    masters: dict[str, list[dict]] = {}
    for pid, p in projects.items():
        if not isinstance(p, dict):
            continue
        name = str(p.get("name") or p.get("key") or pid)
        mem = []
        for e in p.get("emps") or []:
            if not isinstance(e, dict):
                continue
            nik = re.sub(r"\D", "", str(e.get("nik") or ""))
            nama = re.sub(r"\s+", " ", str(e.get("n") or "")).strip()
            tipe = "P" if str(e.get("div") or "").upper() == "PHL" else "R"
            if nik:
                mem.append({"nik": nik, "nama": nama, "catatan": str(e.get("div") or "").upper(), "tipe": tipe})
            a = e.get("a") if isinstance(e.get("a"), dict) else {}
            q = e.get("q") if isinstance(e.get("q"), dict) else {}
            for d, st in a.items():
                ds = str(d)[:10]
                if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", ds) or ds < date_from or ds > date_to:
                    continue
                st = str(st or "").upper()
                if st not in STATUS_NAME:
                    continue
                stats["raw_entries"] += 1
                flags = ["Hasil baca absensi perlu diperiksa (tanda ragu di SCM)"] if q.get(d) == 1 else []
                rec = {"nik": nik, "date": ds, "jam": "", "code": st, "shift_name": STATUS_NAME[st], "basis": "Status SCM",
                       "tipe": tipe, "projects": [name], "flags": flags, "status": st}
                if not nik:
                    rec["nama_absen"] = nama
                records.append(rec)
        months = sorted({r["date"][:7] for r in records if name in r["projects"]})
        for m in months or [date_from[:7]]:
            metas.append({"id": pid, "nama": name, "site": name, "bulan": m, "prefix": pid})
        masters[pid] = mem
    return records, stats, metas, masters


def months_between(date_from: str, date_to: str) -> list[str]:
    return sorted({d[:7] for d in _dates(date_from, date_to)})


def build_scm_workbook(*, projects: dict[str, dict], central: dict, date_from: str, date_to: str, definition: dict | None,
                       generated_at, generated_by: str, aliases: dict[str, str] | None = None, mask=None,
                       title: str = "SCM", progress=None) -> tuple[bytes, dict]:
    from app.domains.export_templates import render as R
    records, stats, metas, masters = collect_scm(projects, date_from, date_to)
    if not records:
        raise R.NoAttendanceData()
    defn = definition or BUILTIN_SCM
    pc = defn.get("pencocokan") or {}
    months = months_between(date_from, date_to)
    data = R.prepare(records, stats, projects=metas, masters=masters, central=central, months=months,
                     date_from=date_from, date_to=date_to, gw_code="SCM", gw_name=title, generated_at=generated_at,
                     generated_by=generated_by, aliases=aliases, doj_from_master=bool(pc.get("doj_dari_master_data", True)),
                     use_aliases=bool(pc.get("padanan_nama")), progress=progress)
    return R.render(defn, data, mask=mask, progress=progress)
