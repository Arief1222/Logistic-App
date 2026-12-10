"""V59 — Import PKHL harian dari ZIP: ekstraksi aman + pembacaan kontrak.pdf & surat_pernyataan.pdf.

Modul murni (tidak membaca database). Struktur ZIP (satu folder per karyawan, boleh di bawah satu folder induk):

    <NIK 16 digit>/kontrak.pdf, surat_pernyataan.pdf, perjanjian_bersama.pdf, ktp.jpg, foto_masuk.jpg

Keamanan (A.6): batas ukuran ZIP & jumlah file, batas per file, rasio kompresi (zip bomb), tolak path absolut / ".." /
symlink / file terenkripsi (zip slip), hanya .pdf/.jpg/.jpeg/.png dengan magic bytes yang cocok, abaikan sampah OS.
Isi file tidak pernah ditulis memakai path dari ZIP — penyimpanan memakai nama acak (lihat ``stage_files``).
"""
from __future__ import annotations

import hashlib
import io
import re
import secrets
import stat
import unicodedata
import zipfile
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path, PurePosixPath
from typing import Any, Callable

ALLOWED_EXT = {".pdf": "application/pdf", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png"}
IGNORED_NAMES = {".ds_store", "thumbs.db", "desktop.ini"}
KNOWN_KIND = {"kontrak": "kontrak", "surat_pernyataan": "surat_pernyataan", "perjanjian_bersama": "perjanjian_bersama",
              "ktp": "ktp", "foto_masuk": "foto_masuk"}
MAX_RATIO = 100            # rasio kompresi per file yang dianggap zip bomb (untuk file > 1 MB)
RATIO_MIN_BYTES = 1024 * 1024


class ZipRejected(Exception):
    """ZIP ditolak seluruhnya (pesan dalam Bahasa Indonesia)."""


def _magic_ok(ext: str, head: bytes) -> bool:
    if ext == ".pdf":
        return head.startswith(b"%PDF-")
    if ext in (".jpg", ".jpeg"):
        return head.startswith(b"\xff\xd8\xff")
    if ext == ".png":
        return head.startswith(b"\x89PNG\r\n\x1a\n")
    return False


@dataclass
class ZipFolder:
    folder: str                                  # nama folder asli (seharusnya NIK)
    files: dict[str, bytes] = field(default_factory=dict)   # kind/nama bersih → isi
    names: dict[str, str] = field(default_factory=dict)     # kind → nama file asli (untuk tampilan)
    issues: list[str] = field(default_factory=list)


@dataclass
class ZipScan:
    folders: dict[str, ZipFolder] = field(default_factory=dict)
    skipped: list[dict[str, str]] = field(default_factory=list)  # file dilaporkan (bukan pdf/jpg/png, magic salah, dll.)
    total_files: int = 0
    total_bytes: int = 0


def _clean_part(s: str) -> str:
    return unicodedata.normalize("NFC", s).strip()


def scan_zip(raw: bytes, *, max_zip_bytes: int, max_files: int = 2000, max_file_bytes: int,
             on_entry: Callable[[int, int], None] | None = None) -> ZipScan:
    """Periksa & baca ZIP ke memori dengan semua pemeriksaan keamanan. ``on_entry(i, n)`` untuk progres."""
    if len(raw) > max_zip_bytes:
        raise ZipRejected(f"Ukuran ZIP melebihi batas {max_zip_bytes // (1024 * 1024)} MB.")
    if not raw.startswith(b"PK"):
        raise ZipRejected("File bukan ZIP yang valid.")
    try:
        zf = zipfile.ZipFile(io.BytesIO(raw))
    except zipfile.BadZipFile:
        raise ZipRejected("File ZIP rusak atau tidak bisa dibuka.")
    infos = [i for i in zf.infolist() if not i.is_dir()]
    if len(infos) > max_files:
        raise ZipRejected(f"ZIP berisi {len(infos)} file, melebihi batas {max_files} file.")
    declared = sum(i.file_size for i in infos)
    if declared > max(max_zip_bytes * 4, max_zip_bytes + 1):
        raise ZipRejected("Isi ZIP setelah diekstrak terlalu besar (kemungkinan zip bomb). Proses dihentikan.")

    scan = ZipScan()
    entries: list[tuple[list[str], zipfile.ZipInfo]] = []
    for info in zf.infolist():
        name = info.filename.replace("\\", "/")
        if name.startswith("/") or re.match(r"^[A-Za-z]:", name):
            raise ZipRejected(f"ZIP ditolak: path absolut tidak diizinkan ({name[:80]}).")
        parts = [p for p in PurePosixPath(name).parts if p not in ("", ".")]
        if any(p == ".." for p in parts):
            raise ZipRejected(f"ZIP ditolak: path berisi '..' tidak diizinkan ({name[:80]}).")
        mode = (info.external_attr >> 16) & 0xFFFF
        if stat.S_ISLNK(mode):
            raise ZipRejected(f"ZIP ditolak: symlink tidak diizinkan ({name[:80]}).")
        if info.flag_bits & 0x1:
            raise ZipRejected("ZIP terenkripsi/berkata sandi tidak didukung.")
        if info.is_dir():
            continue
        if parts and (parts[0] == "__MACOSX" or parts[-1].lower() in IGNORED_NAMES or parts[-1].startswith("._")):
            continue
        entries.append((parts, info))

    # Satu folder induk di atas folder NIK → dilepas.
    tops = {p[0] for p, _ in entries if len(p) > 1}
    if len(tops) == 1 and all(len(p) >= 3 for p, _ in entries) and not re.fullmatch(r"\d{16}", next(iter(tops))):
        entries = [(p[1:], i) for p, i in entries]

    n = len(entries)
    for idx, (parts, info) in enumerate(entries, start=1):
        if on_entry:
            on_entry(idx, n)
        shown = "/".join(parts)[:160]
        if len(parts) != 2:
            scan.skipped.append({"file": shown, "reason": "Tidak berada di dalam folder NIK (diabaikan)"})
            continue
        folder, fname = _clean_part(parts[0]), _clean_part(parts[1])
        ext = PurePosixPath(fname).suffix.lower()
        if ext not in ALLOWED_EXT:
            scan.skipped.append({"file": shown, "reason": "Jenis file tidak didukung (hanya PDF/JPG/PNG)"})
            continue
        if info.file_size > max_file_bytes:
            scan.skipped.append({"file": shown, "reason": f"Ukuran file melebihi batas {max_file_bytes // (1024 * 1024)} MB"})
            continue
        if info.compress_size and info.file_size > RATIO_MIN_BYTES and info.file_size / max(info.compress_size, 1) > MAX_RATIO:
            raise ZipRejected(f"ZIP ditolak: rasio kompresi tidak wajar pada {shown} (kemungkinan zip bomb).")
        with zf.open(info) as fh:
            data = fh.read(max_file_bytes + 1)
        if len(data) > max_file_bytes:
            scan.skipped.append({"file": shown, "reason": "Ukuran file sebenarnya melebihi batas"})
            continue
        scan.total_bytes += len(data)
        if scan.total_bytes > max_zip_bytes * 4:
            raise ZipRejected("Isi ZIP setelah diekstrak terlalu besar (kemungkinan zip bomb). Proses dihentikan.")
        if not _magic_ok(ext, data[:16]):
            scan.skipped.append({"file": shown, "reason": "Isi file tidak sesuai ekstensinya (ekstensi palsu)"})
            continue
        stem = PurePosixPath(fname).stem.lower()
        kind = KNOWN_KIND.get(stem, "")
        f = scan.folders.setdefault(folder, ZipFolder(folder))
        key = kind or f"lain:{fname}"
        if key in f.files:
            f.issues.append(f"File ganda untuk {kind or fname}; yang pertama dipakai")
            continue
        f.files[key] = data
        f.names[key] = fname
        scan.total_files += 1
    return scan


# ---------------------------------------------------------------------------------------------
# Pembacaan isi PDF
# ---------------------------------------------------------------------------------------------
def _norm(text: str) -> str:
    text = (text or "").replace(" ", " ").replace("\r", "")
    return re.sub(r"[ \t]+", " ", text)


def _grab(text: str, label: str, stop: str = r"\n") -> str:
    m = re.search(rf"{label}\s*:\s*(.+?)(?:{stop})", text, re.I | re.S)
    return re.sub(r"\s+", " ", m.group(1)).strip(" ,.:") if m else ""


def _digits(s: str) -> str:
    return re.sub(r"\D", "", s or "")


def _dmy(s: str) -> str:
    m = re.search(r"(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(\d{4})", s or "")
    if not m:
        return ""
    try:
        return date(int(m.group(3)), int(m.group(2)), int(m.group(1))).isoformat()
    except ValueError:
        return ""


_BULAN = {"januari": 1, "februari": 2, "maret": 3, "april": 4, "mei": 5, "juni": 6, "juli": 7, "agustus": 8,
          "september": 9, "oktober": 10, "november": 11, "desember": 12}


def _long_date(s: str) -> str:
    m = re.search(r"(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})", s or "")
    if not m or m.group(2).lower() not in _BULAN:
        return ""
    try:
        return date(int(m.group(3)), _BULAN[m.group(2).lower()], int(m.group(1))).isoformat()
    except ValueError:
        return ""


def _gender(s: str) -> str:
    s = (s or "").lower()
    return "Laki-laki" if s.startswith("laki") else "Perempuan" if s.startswith("perempuan") or s.startswith("wanita") else ""


def _amount(s: str) -> int | None:
    d = re.sub(r"[^\d]", "", s or "")
    return int(d) if d else None


def parse_kontrak(raw: str) -> dict[str, Any]:
    """Urai kontrak PKHL harian (PERJANJIAN KERJA HARIAN LEPAS)."""
    t = _norm(raw)
    out: dict[str, Any] = {"is_pkhl": bool(re.search(r"PERJANJIAN\s+KERJA\s+HARIAN\s+LEPAS", t, re.I))}
    m = re.search(r"Nomor\s*:\s*(\S+)", t)
    out["number"] = m.group(1).strip() if m else ""
    # Data PIHAK KEDUA: setelah "PIHAK PERTAMA, dan:"
    m = re.search(r"PIHAK\s+PERTAMA\s*,?\s*dan\s*:(.*?)(?:Bertindak\s+untuk\s+dan\s+atas\s+nama\s+diri)", t, re.I | re.S)
    blk = m.group(1) if m else t
    out["name"] = _grab(blk, r"Nama\s+lengkap")
    out["nik"] = _digits(_grab(blk, r"No\.?\s*KTP"))
    out["gender"] = _gender(_grab(blk, r"Jenis\s+Kelamin"))
    out["address"] = _grab(blk, r"Alamat", r"\n\s*No\.?\s*Telepon|\n")
    out["phone"] = _digits(_grab(blk, r"No\.?\s*Telepon"))
    m = re.search(r"dari\s+(.+?)\s+dengan\s+PIHAK\s+PERTAMA", t, re.I | re.S)
    site = re.sub(r"\s+", " ", m.group(1)).strip() if m else ""
    if not site:
        m = re.search(r"ditugaskan\s+di\s+(.+?)\s+khusus", t, re.I | re.S)
        site = re.sub(r"\s+", " ", m.group(1)).strip() if m else ""
    out["site"] = site
    m = re.search(r"khusus\s+untuk\s+tanggal\s+(\d{1,2}\s*/\s*\d{1,2}\s*/\s*\d{4})", t, re.I)
    out["work_date"] = _dmy(m.group(1)) if m else ""
    m = re.search(r"sebesar\s+Rp\.?\s*([\d.,]+)\s*per\s+hari", t, re.I)
    out["daily_wage"] = _amount(m.group(1)) if m else None
    m = re.search(r"durasi\s+(\d{1,2}[.:]\d{2})\s*s\s*/\s*d\s*(\d{1,2}[.:]\d{2})", t, re.I)
    out["hours"] = f"{m.group(1)}-{m.group(2)}".replace(".", ":") if m else ""
    return out


def parse_surat(raw: str) -> dict[str, Any]:
    """Urai surat pernyataan PKHL."""
    t = _norm(raw)
    out: dict[str, Any] = {"is_surat": bool(re.search(r"SURAT\s+PERNYATAAN", t, re.I))}
    out["name"] = _grab(t, r"Nama\s+Lengkap")
    out["gender"] = _gender(_grab(t, r"Jenis\s+Kelamin"))
    ttl = _grab(t, r"Tempat\s*/\s*Tanggal\s+Lahir")
    place, _, dob = ttl.rpartition(",")
    out["place_of_birth"] = place.strip().title() if place else ""
    out["date_of_birth"] = _dmy(dob or ttl)
    out["nik"] = _digits(_grab(t, r"No\.?\s*KTP"))
    out["address"] = _grab(t, r"Alamat(?:\s+Sesuai\s+KTP)?")
    out["bank_account_number"] = _digits(_grab(t, r"Nomor\s+Rekening"))
    out["bank_account_holder"] = _grab(t, r"Atas\s+Nama")
    out["bank_name"] = _grab(t, r"\bBank")
    hari = _grab(t, r"Hari\s*/\s*Tanggal")
    out["work_date"] = _long_date(hari) or _dmy(hari)
    jam = _grab(t, r"Jam\s+Kerja")
    m = re.search(r"(\d{1,2}[.:]\d{2})\s*s\s*/\s*d\s*(\d{1,2}[.:]\d{2})", jam)
    out["hours"] = f"{m.group(1)}-{m.group(2)}".replace(".", ":") if m else ""
    out["site"] = _grab(t, r"Site\s*/\s*Lokasi\s+Kerja")
    return out


def read_folder(folder: ZipFolder, extract_text: Callable[[bytes], tuple[str, str]]) -> dict[str, Any]:
    """Baca satu folder: validasi NIK folder, baca PDF, validasi silang NIK. Hasil = baris rencana (belum dicocokkan DB)."""
    row: dict[str, Any] = {"folder": folder.folder, "nik": folder.folder if re.fullmatch(r"\d{16}", folder.folder) else "",
                           "issues": list(folder.issues), "warnings": [], "attachments": [], "status": "", "data": {}}
    row["attachments"] = [{"kind": k if ":" not in k else "lain", "name": folder.names[k], "size": len(v),
                           "sha256": hashlib.sha256(v).hexdigest()} for k, v in folder.files.items()]
    if not row["nik"]:
        row["status"], row["reason"] = "error", "Format NIK salah: nama folder harus 16 digit angka"
        return row
    if "kontrak" not in folder.files:
        row["status"], row["reason"] = "error", "Kontrak tidak ada (kontrak.pdf)"
        return row
    if not folder.files["kontrak"].startswith(b"%PDF-"):
        row["status"], row["reason"] = "error", "kontrak harus PDF"
        return row
    try:
        ktxt, kmethod = extract_text(folder.files["kontrak"])
    except Exception as exc:
        row["status"], row["reason"] = "error", f"Kontrak tidak terbaca: {getattr(exc, 'args', [exc])[0]}"
        return row
    k = parse_kontrak(ktxt)
    k["method"] = kmethod
    s: dict[str, Any] = {}
    if "surat_pernyataan" in folder.files and folder.files["surat_pernyataan"].startswith(b"%PDF-"):
        try:
            stxt, smethod = extract_text(folder.files["surat_pernyataan"])
            s = parse_surat(stxt)
            s["method"] = smethod
        except Exception as exc:
            row["warnings"].append(f"Surat pernyataan tidak terbaca: {getattr(exc, 'args', [exc])[0]}")
    else:
        row["warnings"].append("Surat pernyataan tidak ada")
    if not k.get("is_pkhl"):
        row["warnings"].append("Judul 'PERJANJIAN KERJA HARIAN LEPAS' tidak ditemukan di kontrak")
    # Validasi silang NIK (A.3.2): kontrak & surat harus = nama folder
    bad = []
    if k.get("nik") != row["nik"]:
        bad.append(f"NIK di kontrak ({_mask(k.get('nik'))}) ≠ folder")
    if s and s.get("nik") and s.get("nik") != row["nik"]:
        bad.append(f"NIK di surat pernyataan ({_mask(s.get('nik'))}) ≠ folder")
    if s and not s.get("nik"):
        row["warnings"].append("NIK di surat pernyataan tidak terbaca")
    if bad:
        row["status"], row["reason"] = "conflict", "Konflik: " + "; ".join(bad)
    if not k.get("number"):
        row["issues"].append("Nomor PKHL tidak terbaca")
    work_date = k.get("work_date") or s.get("work_date") or ""
    if k.get("work_date") and s.get("work_date") and k["work_date"] != s["work_date"]:
        row["warnings"].append(f"Tanggal kerja kontrak {k['work_date']} ≠ surat pernyataan {s['work_date']}; dipakai tanggal kontrak")
    if not work_date:
        row["issues"].append("Tanggal kerja tidak terbaca")
    row["data"] = {
        "number": k.get("number", ""), "name": (k.get("name") or s.get("name") or "").strip(),
        "gender": k.get("gender") or s.get("gender") or "", "address": k.get("address") or s.get("address") or "",
        "phone": k.get("phone", ""), "place_of_birth": s.get("place_of_birth", ""), "date_of_birth": s.get("date_of_birth", ""),
        "site": (k.get("site") or s.get("site") or "").strip(), "work_date": work_date, "daily_wage": k.get("daily_wage"),
        "hours": k.get("hours") or s.get("hours") or "", "bank_name": s.get("bank_name", ""),
        "bank_account_number": s.get("bank_account_number", ""), "bank_account_holder": s.get("bank_account_holder", ""),
        "read_method": k.get("method", ""),
    }
    if not row["status"] and (not row["data"]["number"] or not work_date):
        row["status"], row["reason"] = "error", "; ".join(row["issues"])
    return row


def _mask(v: Any) -> str:
    s = str(v or "")
    return (s[:4] + "•" * max(0, len(s) - 8) + s[-4:]) if len(s) > 8 else ("•" * len(s) if s else "-")


def stage_files(folder: ZipFolder, dest: Path) -> dict[str, dict[str, Any]]:
    """Simpan isi folder ke ``dest`` dengan nama acak (tidak memakai path dari ZIP). Kembalikan manifest per kind."""
    dest.mkdir(parents=True, exist_ok=True)
    out: dict[str, dict[str, Any]] = {}
    for key, data in folder.files.items():
        orig = folder.names[key]
        ext = PurePosixPath(orig).suffix.lower()
        stored = secrets.token_hex(16) + ext
        (dest / stored).write_bytes(data)
        out[key] = {"stored": stored, "name": orig[:180], "sha256": hashlib.sha256(data).hexdigest(), "size": len(data),
                    "mime": ALLOWED_EXT.get(ext, "application/octet-stream")}
    return out
