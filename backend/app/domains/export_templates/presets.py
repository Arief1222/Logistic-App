"""V59 — Template preset dari file contoh REKAP ABSENSI Madiun & Malang (Bagian B.3).

Kesalahan di file manual yang diperbaiki:
- judul basi (mis. "AGUSTUS 2024") → judul memakai {BULAN} {tahun} periode ekspor;
- tanggal header bulan lain (Malang memakai tanggal Oktober) → tanggal & hari dihitung dari periode;
- XLOOKUP ke Sheet4 untuk DOJ → DOJ diisi langsung dari Master Data (tanpa rumus Excel 365);
- TOTAL LEMBUR merujuk sheet lain/bulan lain → merujuk sheet lembur di file & periode yang sama;
- sheet "LEMBUR MDN" di file Malang → "LEMBUR MLG";
- rentang rekap terpotong/#REF! → rentang dihitung dari jumlah baris sebenarnya;
- Sheet4/Sheet5 (padanan nama manual) → tabel padanan nama di dashboard.

Pertanyaan terbuka B.9 dijadikan pengaturan template:
1. Malang "H" atau 5 shift (Transisi/A/B/Middle A/Middle B): bawaan "H"; ganti peta kode ke "Shift bernama"
   dan isi jam masuk tiap shift di editor bila ingin 5 kode. Baris rekap per kode sudah tersedia.
2. PHL Malang tanpa NIK: padanan nama aktif (bisa dimatikan setelah NIK dilengkapi di Master Data).
3. Lembur: sheet lembur hanya dibuat bila ada data Jam Out (impor harian); tidak ada data → tidak dibuat.
"""
from __future__ import annotations

import copy
from typing import Any

_GAYA = {"font": "Arial", "ukuran": 10, "warna_header": "176B52", "warna_teks_header": "FFFFFF",
         "warna_akhir_pekan": "C00000", "warna_total": "E7E6E6", "warna_garis": "BFBFBF",
         "warna_kode": {"A": "FFF2CC", "B": "DDEBF7", "A/B": "E2EFDA", "?": "F8CBAD", "H": "E2EFDA", "P": "FCE4D6",
                        "S": "EDE7F6", "M": "D9E1F2"},
         "warna_gabungan": "E2EFDA", "freeze": True, "tinggi_header": 22,
         "cetak": {"orientasi": "landscape", "kertas": 9, "muat_lebar": True, "margin_samping": 0.3, "nomor_halaman": True}}


def _sheet(sid: str, name: str, title: str, tipe: list[str], idents: list[str], mode: str, peta: dict, total_label: str,
           bobot: int = 1, rekap_kode: list[tuple[str, str]] | None = None, lembur_ref: str | None = None) -> dict[str, Any]:
    return {
        "id": sid, "jenis": "matriks", "nama_sheet": name, "ulang": "bulan",
        "filter": {"tipe": tipe, "divisi": [], "proyek": []},
        "judul": [{"teks": title, "gaya": "judul", "gabung": True},
                  {"teks": "Periode: {periode}", "gaya": "catatan", "gabung": False},
                  {"teks": "Dibuat: {dibuat} oleh {oleh}", "gaya": "catatan", "gabung": False}],
        "baris_total_atas": {"aktif": True, "label": "TOTAL"},
        "kolom_identitas": [{"kunci": k} for k in idents],
        "kolom_tanggal": {"mode": mode, "jumlah": "bulan", "lebar": 4.2, "judul": "TANGGAL — {BULAN} {tahun}", "peta_kode": peta},
        "kolom_ringkasan": [{"kunci": "total_hadir", "judul": total_label, "lebar": 12, "rumus": "kode", "bobot_gabungan": bobot}],
        "kolom_nilai": {"aktif": False},
        "kolom_info": [],
        "rekap_bawah": {"total_per_tanggal": {"aktif": True, "label": "TOTAL KEHADIRAN"},
                        "per_kode": [{"label": a, "kode": b} for a, b in (rekap_kode or [])],
                        "total_lembur": ({"aktif": True, "label": "TOTAL LEMBUR", "sheet": lembur_ref} if lembur_ref else {"aktif": False}),
                        "keterangan": ""},
        "lewati_jika_kosong": True,
    }


def _lembur(sid: str, name: str, title: str) -> dict[str, Any]:
    s = _sheet(sid, name, title, ["REGULER"], ["NO", "NIK", "NAMA", "DIVISI"], "lembur_jam", {"jenis": "shift_ab", "kode_tidak_pasti": "?"},
               "TOTAL LEMBUR (JAM)")
    s["kolom_tanggal"]["lembur"] = {"selesai": {"A": "19:00", "B": "07:00"}, "minimal_menit": 60, "pembulatan": "jam_penuh"}
    s["rekap_bawah"]["total_per_tanggal"]["label"] = "TOTAL LEMBUR"
    return s


SHIFT_AB = {"jenis": "shift_ab", "kode_tidak_pasti": "?"}
HADIR_H = {"jenis": "hadir", "kode_hadir": "H", "kode_tidak_pasti": "?"}
MALANG_KODE = [("SHIFT TRANSISI", "P"), ("SHIFT A", "H"), ("SHIFT B", "B"), ("SHIFT MIDDLE A", "S"), ("SHIFT MIDDLE B", "M")]

PRESETS: dict[str, dict[str, Any]] = {
    "gateway_madiun": {
        "name": "Gateway Madiun",
        "definition": {
            "skema": 1,
            "keterangan": "Preset dari REKAP ABSENSI GW MADIUN. Kode A/B; hari A/B dihitung 2 pada TOTAL HADIR (sesuai Excel Madiun).",
            "pencocokan": {"padanan_nama": True, "doj_dari_master_data": True},
            "sheet_periksa": True, "gaya": _GAYA,
            "sheets": [
                _sheet("processing", "PROCESSING MDN", "ABSENSI KARYAWAN REGULER J&T MDN {BULAN} {tahun}", ["REGULER"],
                       ["NO", "NIK", "NAMA", "DOJ", "DIVISI"], "kode_shift", SHIFT_AB, "TOTAL HADIR", bobot=2,
                       rekap_kode=[("SHIFT A", "A"), ("SHIFT B", "B")], lembur_ref="lembur"),
                _sheet("phl", "PHL MDN", "ABSENSI KARYAWAN PHL J&T MDN {BULAN} {tahun}", ["PHL", "KERNET"],
                       ["NO", "NIK", "NAMA", "DIVISI"], "kode_shift", SHIFT_AB, "TOTAL HADIR PHL", bobot=2,
                       rekap_kode=[("SHIFT A", "A"), ("SHIFT B", "B")]),
                _lembur("lembur", "LEMBUR MDN", "ABSENSI KARYAWAN LEMBUR J&T MDN {BULAN} {tahun}"),
                {"id": "periksa", "jenis": "periksa", "nama_sheet": "PERIKSA"},
            ],
        },
    },
    "gateway_malang": {
        "name": "Gateway Malang",
        "definition": {
            "skema": 1,
            "keterangan": "Preset dari REKAP ABSENSI GW MALANG. Isi tanggal \"H\"; untuk 5 shift (P/H/B/S/M) ganti peta kode ke "
                          "shift bernama dan isi jam masuk tiap shift.",
            "pencocokan": {"padanan_nama": True, "doj_dari_master_data": True},
            "sheet_periksa": True, "gaya": _GAYA,
            "sheets": [
                _sheet("processing", "PROCESSING MLG", "ABSENSI KARYAWAN REGULER J&T MLG {BULAN} {tahun}", ["REGULER"],
                       ["NO", "NIK", "NAMA", "DOJ", "DIVISI"], "hadir", HADIR_H, "TOTAL HADIR", lembur_ref="lembur"),
                _sheet("phl", "PHL MLG", "ABSENSI KARYAWAN PHL J&T MLG {BULAN} {tahun}", ["PHL", "KERNET"],
                       ["NO", "NIK", "NAMA", "DIVISI"], "hadir", HADIR_H, "TOTAL HADIR PHL", rekap_kode=MALANG_KODE),
                _lembur("lembur", "LEMBUR MLG", "ABSENSI KARYAWAN LEMBUR J&T MLG {BULAN} {tahun}"),
                {"id": "periksa", "jenis": "periksa", "nama_sheet": "PERIKSA"},
            ],
        },
    },
}

def preset(key: str) -> dict[str, Any]:
    return copy.deepcopy(PRESETS[key])
