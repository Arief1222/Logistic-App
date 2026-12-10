"""V60 — Absensi OCR: baca screenshot form absensi harian (tabel 9 kolom). Sejak 2.0.2 memakai PaddleOCR.

Port dari proyek SCM-WA-Attendance (``absensi-ocr/backend/ocr`` — Go) ke Python. Gambar dibaca SEKALI dengan PaddleOCR
(``app/core/ocr.py``), lalu teks tiap sel diambil dari posisi kata hasil baca.

Cara kerja:
* garis tabel dicari lewat proyeksi piksel gelap (garis horizontal dulu, lalu vertikal);
* baris data = rangkaian garis horizontal berjarak seragam terpanjang (judul/tanggal di atasnya boleh beda antar site);
* centang (Clock-in/out, Sakit, Izin, Alpha) dibaca dari JUMLAH piksel tinta di dalam sel, bukan dari OCR;
* nama, Keterlambatan, Keterangan, dan tanggal di header dibaca dengan PaddleOCR;
* nama dicocokkan ke daftar karyawan (jarak Levenshtein) dan baris yang janggal ditandai ``perlu_review``.

Modul ini murni (tidak mengimpor FastAPI/database) supaya bisa diuji sendiri.
"""
from __future__ import annotations

import io
import os
import re
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Callable, Iterable

from PIL import Image

# Piksel dengan nilai abu-abu di bawah ini dianggap "tinta".
DARK_THRESHOLD = 150

# Indeks kolom form absensi harian (urutan harus sama dengan form).
COL_NO, COL_NAMA, COL_IN, COL_OUT, COL_SAKIT, COL_IZIN, COL_ALPHA, COL_TELAT, COL_KET = range(9)
NUM_COLS = 9

NAME_WHITELIST = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz.' -"
TELAT_WHITELIST = "0123456789:.MENITJAM "

MAX_IMAGE_PIXELS = 40_000_000  # lindungi server dari gambar raksasa (decompression bomb)
MAX_ROWS = 400


class OcrError(Exception):
    """Gambar tidak bisa dibaca sebagai form absensi (pesan aman ditampilkan ke pengguna)."""


# ---------------------------------------------------------------------------
# OCR (PaddleOCR, lihat app/core/ocr.py) — sejak 2.0.2 menggantikan Tesseract
# ---------------------------------------------------------------------------
from app.core import ocr as core_ocr  # noqa: E402


def ocr_available() -> bool:
    """PaddleOCR terpasang (dipakai tes & UI; pengganti find_tesseract)."""
    return core_ocr.installed()


def status(lang: str = "") -> dict[str, Any]:
    """Keadaan mesin OCR untuk panel status di UI."""
    return core_ocr.status(lang)


def resolve_lang(lang: str) -> str:
    """PaddleOCR PP-OCRv5 sudah multibahasa (huruf Latin); parameter bahasa lama diabaikan."""
    return lang or "multi"


def read_page(img: Image.Image) -> "core_ocr.OcrPage":
    try:
        return core_ocr.read_page(img)
    except core_ocr.OcrUnavailable as exc:
        raise OcrError(str(exc)) from exc


# ---------------------------------------------------------------------------
# Gambar: abu-abu, garis, sel
# ---------------------------------------------------------------------------
def load_gray(raw: bytes) -> Image.Image:
    """Decode PNG/JPEG → gambar abu-abu (latar transparan dianggap putih)."""
    try:
        img = Image.open(io.BytesIO(raw))
        img.load()
    except Exception as exc:  # noqa: BLE001 — Pillow melempar banyak jenis error
        raise OcrError("Gambar tidak bisa dibaca (rusak atau bukan PNG/JPEG).") from exc
    if img.width * img.height > MAX_IMAGE_PIXELS:
        raise OcrError("Resolusi gambar terlalu besar.")
    if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
        rgba = img.convert("RGBA")
        bg = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
        img = Image.alpha_composite(bg, rgba)
    return img.convert("L")


def _binary(g: Image.Image) -> Image.Image:
    return g.point([255 if v < DARK_THRESHOLD else 0 for v in range(256)])


def merge_adjacent(v: list[int]) -> list[int]:
    """Gabungkan garis tebal (beberapa piksel berurutan) jadi satu titik tengah."""
    out: list[int] = []
    i = 0
    while i < len(v):
        j = i
        while j + 1 < len(v) and v[j + 1] - v[j] <= 2:
            j += 1
        out.append((v[i] + v[j]) // 2)
        i = j + 1
    return out


def h_lines(g: Image.Image, min_ratio: float) -> list[int]:
    """Garis horizontal: baris dengan > min_ratio piksel gelap."""
    w, h = g.size
    col = _binary(g).resize((1, h), Image.BOX)  # tiap piksel = rata-rata baris (0..255)
    vals = list(col.getdata())
    hits = [y for y, v in enumerate(vals) if v / 255.0 > min_ratio]
    return merge_adjacent(hits)


def v_lines(g: Image.Image, y_top: int, y_bot: int, min_ratio: float) -> list[int]:
    """Garis vertikal pada rentang y [y_top, y_bot)."""
    if y_bot <= y_top:
        return []
    w, _ = g.size
    strip = _binary(g.crop((0, y_top, w, y_bot))).resize((w, 1), Image.BOX)
    vals = list(strip.getdata())
    hits = [x for x, v in enumerate(vals) if v / 255.0 > min_ratio]
    return merge_adjacent(hits)


Rect = tuple[int, int, int, int]  # x0, y0, x1, y1


def _clip(r: Rect, size: tuple[int, int]) -> Rect | None:
    x0, y0, x1, y1 = max(r[0], 0), max(r[1], 0), min(r[2], size[0]), min(r[3], size[1])
    return (x0, y0, x1, y1) if x1 > x0 and y1 > y0 else None


def ink_count(g: Image.Image, r: Rect) -> int:
    """Jumlah piksel tinta di dalam sel (margin 3 px supaya sisa garis tabel tidak ikut dihitung).
    Jumlah absolut dipakai, bukan rasio, karena ukuran centang tidak bergantung pada lebar kolom."""
    c = _clip((r[0] + 3, r[1] + 3, r[2] - 3, r[3] - 3), g.size)
    if not c:
        return 0
    hist = g.crop(c).histogram()
    return sum(hist[:DARK_THRESHOLD])


def _png(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def ocr_text(page: "core_ocr.OcrPage", r: Rect, lang: str = "", whitelist: str = "") -> str:
    """Teks di dalam satu sel tabel (dari hasil baca seluruh halaman). Garis sel tidak ikut terbaca."""
    return page.text_in((r[0] + 1, r[1] + 1, r[2] - 1, r[3] - 1), whitelist)


def ocr_region(page: "core_ocr.OcrPage", r: Rect, lang: str = "", psm: int = 6) -> str:
    """Blok teks multi-baris (dipakai untuk header): baris visual dipisah baris baru."""
    x0, y0, x1, y1 = r
    items = [(ln.text, ln.box) for ln in page.lines
             if x0 <= (ln.box[0] + ln.box[2]) / 2 <= x1 and y0 <= (ln.box[1] + ln.box[3]) / 2 <= y1]
    return "\n".join(" ".join(t for t, _ in row) for row in core_ocr.group_rows(items))


# ---------------------------------------------------------------------------
# Parsing teks
# ---------------------------------------------------------------------------
RE_PHL_HARI = re.compile(r"PHL\s*1\s*HARI")
RE_PHL_JAM = re.compile(r"PHL\s*(\d{1,2})\s*[.:,]\s*(\d{2})\s*-\s*(\d{1,2})\s*[.:,]\s*(\d{2})")
RE_LEMBUR = re.compile(r"LEMBUR\s*(\d+)\s*JAM")
RE_TANGGAL = re.compile(r"(\d{1,2})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{4})")
RE_NONLETTER = re.compile(r"[^A-Z ]+")
RE_MENIT = re.compile(r"(\d+)\s*(?:MENIT|MNT|M\b)", re.I)
RE_JAM_MENIT = re.compile(r"(\d+)\s*[:.]\s*(\d{2})")


def _pad2(s: str) -> str:
    return "0" + s if len(s) == 1 else s


def parse_keterangan(s: str, row: dict[str, Any]) -> None:
    u = (s or "").strip().upper()
    row["keterangan"] = u
    if not u:
        return
    m = RE_LEMBUR.search(u)
    if m:
        row["lembur_jam"] = int(m.group(1))
    if RE_PHL_HARI.search(u):
        row["jenis"] = "PHL_1_HARI"
    elif RE_PHL_JAM.search(u):
        m = RE_PHL_JAM.search(u)
        row["jenis"] = "PHL_JAM"
        row["jam_mulai"] = _pad2(m.group(1)) + ":" + m.group(2)
        row["jam_selesai"] = _pad2(m.group(3)) + ":" + m.group(4)
    elif "IZIN" in u:
        row["jenis"] = "IZIN"
    elif "SAKIT" in u:
        row["jenis"] = "SAKIT"
    elif "ALPHA" in u or "ALPA" in u:
        row["jenis"] = "ALPHA"


def parse_tanggal(s: str) -> str:
    """'12-11-2026' (DD-MM-YYYY) → '2026-11-12'; kosong bila tidak valid."""
    m = RE_TANGGAL.search(s or "")
    if not m:
        return ""
    d, mo = int(m.group(1)), int(m.group(2))
    if d < 1 or d > 31 or mo < 1 or mo > 12:
        return ""
    return f"{m.group(3)}-{mo:02d}-{d:02d}"


def telat_menit(text: str) -> int:
    """Kolom Keterlambatan → menit (0 bila kosong/tak terbaca). Bentuk yang dikenal: '15', '15 MENIT', '1:20' (jam:menit)."""
    t = (text or "").strip().upper()
    if not t:
        return 0
    m = RE_JAM_MENIT.fullmatch(t.replace(" ", ""))
    if m:
        return min(600, int(m.group(1)) * 60 + int(m.group(2)))
    m = RE_MENIT.search(t)
    if m:
        return min(600, int(m.group(1)))
    digits = re.fullmatch(r"\d{1,3}", t.replace(" ", ""))
    return min(600, int(digits.group(0))) if digits else 0


def derive_status(r: dict[str, Any]) -> None:
    """Tentukan status H/I/S/A dan tandai baris yang janggal."""
    hadir = r["clock_in"] or r["clock_out"]
    absen = r["sakit"] or r["izin"] or r["alpha"]

    def flag(why: str) -> None:
        r["perlu_review"] = True
        r["alasan"].append(why)

    if hadir and absen:
        flag("hadir dan tidak masuk tercentang bersamaan")
        r["status"] = "H"
    elif hadir:
        r["status"] = "H"
        if r["clock_in"] != r["clock_out"]:
            flag("hanya salah satu clock-in/clock-out tercentang")
    elif r["sakit"]:
        r["status"] = "S"
    elif r["izin"]:
        r["status"] = "I"
    elif r["alpha"]:
        r["status"] = "A"
    else:
        r["status"] = ""
        flag("tidak ada status tercentang")
    if r["keterangan"] and not r["jenis"]:
        flag("keterangan tidak dikenali")
    if (r["jenis"] == "IZIN" and r["status"] != "I") or (r["jenis"] == "SAKIT" and r["status"] != "S"):
        flag("keterangan tidak sesuai kolom yang tercentang")


def new_row(no: int = 0) -> dict[str, Any]:
    return {"no": no, "nama": "", "karyawan_id": "", "nama_match": "", "nama_skor": 0.0,
            "clock_in": False, "clock_out": False, "sakit": False, "izin": False, "alpha": False,
            "telat": "", "keterangan": "", "jenis": "", "jam_mulai": "", "jam_selesai": "", "lembur_jam": 0,
            "status": "", "perlu_review": False, "alasan": [],
            # 2.0: hasil pencocokan nama → label di tabel: exact (Cocok, hijau), similar (Mirip, kuning),
            # new (Karyawan baru, kuning), unread (nama tidak terbaca, kuning). NIK & jenis untuk karyawan baru.
            "match_kind": "", "nik_baru": "", "tipe_baru": ""}


MATCH_KINDS = ("exact", "similar", "new", "unread", "manual")
NEW_EMPLOYEE = "__new"
# Batas "mirip": di atas ini kandidat terdekat dipilih otomatis tetapi ditandai kuning; di bawahnya → karyawan baru.
SIMILAR_THRESHOLD = max(0.5, min(0.99, float(os.getenv("ABSENSI_OCR_MIRIP", "0.70") or 0.70)))


# ---------------------------------------------------------------------------
# Pencocokan nama
# ---------------------------------------------------------------------------
def normalize_name(s: str) -> str:
    """Huruf besar, tanpa tanda baca/angka, spasi tunggal — untuk perbandingan nama."""
    s = RE_NONLETTER.sub("", str(s or "").upper())
    return " ".join(s.split())


def levenshtein(a: str, b: str) -> int:
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def similarity(a: str, b: str) -> float:
    if a == b:
        return 1.0
    mx = max(len(a), len(b))
    return 1.0 if mx == 0 else 1.0 - levenshtein(a, b) / mx


class Matcher:
    """Mencocokkan nama hasil OCR ke daftar karyawan [{id, nama, aliases:[…]}]."""

    def __init__(self, roster: Iterable[dict[str, Any]] | None):
        self.entries: list[tuple[dict[str, Any], str]] = []
        for k in roster or []:
            names = [k.get("nama", "")] + list(k.get("aliases") or [])
            for n in names:
                nn = normalize_name(n)
                if nn:
                    self.entries.append((k, nn))

    def match(self, raw: str) -> tuple[dict[str, Any] | None, float]:
        n = normalize_name(raw)
        if not n or not self.entries:
            return None, 0.0
        best, best_score = None, -1.0
        for k, nn in self.entries:
            if nn == n:
                return k, 1.0
            # batas atas kemiripan dari selisih panjang: lewati bila tak mungkin mengalahkan yang terbaik
            mx = max(len(n), len(nn))
            if 1.0 - abs(len(n) - len(nn)) / mx <= best_score:
                continue
            s = similarity(n, nn)
            if s > best_score:
                best, best_score = k, s
        return best, max(best_score, 0.0)


# ---------------------------------------------------------------------------
# Pemindaian
# ---------------------------------------------------------------------------
def pick_data_lines(hl: list[int]) -> tuple[list[int], list[int], int]:
    """Rangkaian garis dengan jarak (hampir) sama yang paling panjang → (garis sebelum, rangkaian, jumlah sesudah)."""
    best_start, best_len = 0, 0
    i = 0
    while i + 1 < len(hl):
        pitch = hl[i + 1] - hl[i]
        j = i + 1
        while j + 1 < len(hl) and abs((hl[j + 1] - hl[j]) - pitch) <= 2:
            j += 1
        n = j - i + 1
        if n > best_len:
            best_start, best_len = i, n
        i = j
    if best_len == 0:
        return hl, [], 0
    end = best_start + best_len
    return hl[:best_start], hl[best_start:end], len(hl) - end


def _read_row(g: Image.Image, page: "core_ocr.OcrPage", idx: int, y0: int, y1: int, vl: list[int], lang: str,
              matcher: Matcher, name_threshold: float, check_min_ink: int) -> dict[str, Any]:
    def cell(col: int) -> Rect:
        return (vl[col], y0, vl[col + 1], y1)

    r = new_row(idx + 1)
    r["nama"] = re.sub(r"\s+", " ", ocr_text(page, cell(COL_NAMA), lang, NAME_WHITELIST).upper()).strip(" .-'")
    min_ink = check_min_ink
    if not min_ink:
        h = y1 - y0
        min_ink = max(4, h * h // 60)  # baris 21 px → 7 piksel; centang asli ±17, sel kosong ~0

    def check(col: int) -> bool:
        return ink_count(g, cell(col)) > min_ink

    r["clock_in"], r["clock_out"] = check(COL_IN), check(COL_OUT)
    r["sakit"], r["izin"], r["alpha"] = check(COL_SAKIT), check(COL_IZIN), check(COL_ALPHA)
    if ink_count(g, cell(COL_TELAT)) > min_ink:
        r["telat"] = ocr_text(page, cell(COL_TELAT), lang, TELAT_WHITELIST)
    if ink_count(g, cell(COL_KET)) > min_ink:
        parse_keterangan(ocr_text(page, cell(COL_KET), lang), r)

    classify_name(r, matcher, name_threshold)
    derive_status(r)
    return r


def classify_name(r: dict[str, Any], matcher: "Matcher", similar_threshold: float = SIMILAR_THRESHOLD) -> None:
    """Pilihan karyawan otomatis untuk satu baris — pilihan TIDAK PERNAH dibiarkan kosong ("lewati"):

    * nama sama persis (atau ejaan yang pernah dikoreksi/alias) → karyawan itu, label Cocok;
    * mirip (≥ ``similar_threshold``)                         → kandidat terdekat, label Mirip (perlu dicek);
    * tidak ada di daftar                                     → "+ Karyawan baru" dengan nama hasil baca (perlu dicek);
    * nama tidak terbaca                                      → "+ Karyawan baru", nama wajib diketik (perlu dicek).
    """
    has_mark = r["clock_in"] or r["clock_out"] or r["sakit"] or r["izin"] or r["alpha"]
    if not r["nama"]:
        if has_mark:
            r["karyawan_id"], r["match_kind"] = NEW_EMPLOYEE, "unread"
            r["perlu_review"] = True
            r["alasan"].append("nama tidak terbaca — ketik nama karyawan")
        return
    k, score = matcher.match(r["nama"])
    r["nama_skor"] = round(score, 4)
    if k is not None and score >= 0.9999:
        r["karyawan_id"], r["nama_match"], r["match_kind"] = str(k.get("id", "")), str(k.get("nama", "")), "exact"
    elif k is not None and score >= similar_threshold:
        r["karyawan_id"], r["nama_match"], r["match_kind"] = str(k.get("id", "")), str(k.get("nama", "")), "similar"
        r["perlu_review"] = True
        r["alasan"].append(f"nama mirip {k.get('nama', '')} ({round(score * 100)}%) — pastikan orangnya sama")
    else:
        r["karyawan_id"], r["match_kind"] = NEW_EMPLOYEE, "new"
        r["perlu_review"] = True
        r["alasan"].append("tidak ada di daftar karyawan proyek — dimasukkan sebagai karyawan baru")


def scan(raw_or_gray: bytes | Image.Image, *, lang: str = "eng", roster: Iterable[dict[str, Any]] | None = None,
         name_threshold: float = SIMILAR_THRESHOLD, check_min_ink: int = 0, workers: int = 6,
         progress: Callable[[int, int], None] | None = None) -> dict[str, Any]:
    """Baca satu gambar form absensi harian → {tanggal, header, rows, warnings}."""
    g = raw_or_gray if isinstance(raw_or_gray, Image.Image) else load_gray(raw_or_gray)
    lang = resolve_lang(lang)
    matcher = Matcher(roster)
    w, h = g.size
    res: dict[str, Any] = {"tanggal": "", "header": "", "rows": [], "warnings": []}

    hl = h_lines(g, 0.7)
    if len(hl) < 3:
        raise OcrError("Tabel tidak terdeteksi: garis horizontal kurang dari 3. Pastikan gambar berupa screenshot/export tabel yang jelas.")
    before, data_lines, after = pick_data_lines(hl)
    if len(data_lines) < 3:
        raise OcrError("Baris data tidak terdeteksi: tidak ada rangkaian garis baris yang seragam.")
    header_top = before[-1] if before else data_lines[0]
    if after > 0:
        res["warnings"].append(f"{after} garis di bawah baris data tidak terbaca, periksa apakah semua baris ikut terbaca")
    # Screenshot sering terpotong tepat di bawah baris terakhir sehingga garis bawahnya hilang.
    n = len(data_lines)
    if n >= 2 and after == 0:
        pitch = data_lines[-1] - data_lines[-2]
        if h - data_lines[-1] >= pitch - 2:
            data_lines.append(min(data_lines[-1] + pitch, h))
    if len(data_lines) - 1 > MAX_ROWS:
        raise OcrError(f"Terlalu banyak baris ({len(data_lines) - 1}); maksimal {MAX_ROWS} per gambar.")
    y_top, y_bot = data_lines[0], data_lines[-1]

    vl = v_lines(g, y_top + 2, y_bot - 2, 0.9)
    if len(vl) == NUM_COLS:
        # Border kiri/kanan bisa menempel di tepi gambar (hasil crop) dan tidak terdeteksi.
        if vl[0] >= (w - 1) - vl[-1]:
            vl = [0] + vl
        else:
            vl = vl + [w - 1]
    if len(vl) < NUM_COLS + 1:
        raise OcrError(f"Kolom tidak lengkap: terdeteksi {len(vl)} garis vertikal, butuh {NUM_COLS + 1}. "
                       "Form harus punya 9 kolom (No, Nama, Clock-in, Clock-out, Sakit, Izin, Alpha, Keterlambatan, Keterangan).")
    if len(vl) != NUM_COLS + 1:
        res["warnings"].append(f"jumlah garis vertikal {len(vl)} (diharapkan {NUM_COLS + 1})")
        vl = vl[:NUM_COLS + 1]

    # Satu kali baca seluruh gambar dengan PaddleOCR; teks tiap sel diambil dari posisi hasil baca.
    page = read_page(g)

    # header: tanggal & judul
    hdr: Rect = (w * 8 // 100, 0, w, header_top)
    if hdr[3] - hdr[1] > 8:
        res["header"] = ocr_region(page, hdr, lang, 6)
        res["tanggal"] = parse_tanggal(res["header"])
    if not res["tanggal"]:
        res["warnings"].append("tanggal di header tidak terbaca, isi manual")

    n_rows = len(data_lines) - 1
    rows: list[dict[str, Any] | None] = [None] * n_rows
    done = 0

    def work(i: int) -> tuple[int, dict[str, Any]]:
        return i, _read_row(g, page, i, data_lines[i], data_lines[i + 1], vl, lang, matcher, name_threshold, check_min_ink)

    with ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
        for i, row in pool.map(work, range(n_rows)):
            rows[i] = row
            done += 1
            if progress:
                progress(done, n_rows)

    kept = [r for r in rows if r and (r["nama"] or r["status"])]
    for i, r in enumerate(kept, 1):
        r["no"] = i
    res["rows"] = kept
    return res


def clean_rows(rows: Any, limit: int = MAX_ROWS) -> list[dict[str, Any]]:
    """Bersihkan baris kiriman klien (hasil koreksi) ke bentuk baku. Status diturunkan ulang dari centang."""
    out: list[dict[str, Any]] = []
    for i, src in enumerate(rows if isinstance(rows, list) else []):
        if not isinstance(src, dict) or i >= limit:
            continue
        r = new_row(i + 1)
        r["nama"] = re.sub(r"[\x00-\x1f\x7f]", " ", str(src.get("nama") or "")).strip().upper()[:80]
        r["karyawan_id"] = re.sub(r"[^\w:.\-| ]", "", str(src.get("karyawan_id") or ""))[:120]
        r["nama_match"] = str(src.get("nama_match") or "")[:80]
        try:
            r["nama_skor"] = max(0.0, min(1.0, float(src.get("nama_skor") or 0)))
        except (TypeError, ValueError):
            r["nama_skor"] = 0.0
        for k in ("clock_in", "clock_out", "sakit", "izin", "alpha"):
            r[k] = bool(src.get(k))
        r["telat"] = str(src.get("telat") or "")[:20]
        parse_keterangan(str(src.get("keterangan") or "")[:120], r)
        derive_status(r)
        # tanda "perlu dicek" dan alasannya dikendalikan klien (dihapus saat baris dikoreksi), bukan diturunkan ulang
        r["perlu_review"] = bool(src.get("perlu_review"))
        mk = str(src.get("match_kind") or "")
        r["match_kind"] = mk if mk in MATCH_KINDS else ""
        r["nik_baru"] = re.sub(r"\D", "", str(src.get("nik_baru") or ""))[:16]
        tb = str(src.get("tipe_baru") or "").upper()
        r["tipe_baru"] = tb if tb in ("REGULER", "PHL", "KERNET") else ""
        al = src.get("alasan")
        r["alasan"] = [str(a)[:120] for a in al][:6] if isinstance(al, list) and r["perlu_review"] else []
        out.append(r)
    return out
