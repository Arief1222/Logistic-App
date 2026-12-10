"""V62 — Absen WA: logika murni (tanpa database) untuk foto absen dari grup WhatsApp.

Dipindahkan dari proyek wa-attendance (Go: internal/warekap, internal/ocr/tesseract) ke Python:

* ``caption_name`` / ``find_nik`` / ``match`` — caption foto ("Absen Abdul Rochim shift malam") → karyawan proyek.
  Hanya nama persis (satu orang) yang dianggap cocok; NIK di caption & alias yang pernah dicocokkan diutamakan;
  selebihnya kandidat "mirip" yang diputuskan admin.
* ``extract_dates`` / ``pick_date`` — tanggal & jam dari teks (OCR stempel foto), memilih tafsiran yang ada di periode.
* ``read_stamp`` — membaca stempel waktu kamera (mis. "26 Nov 2026 07.58.25") di pojok kanan bawah foto dengan
  Tesseract. Hasil baru dipercaya bila dua percobaan berbeda membaca waktu yang sama persis.
"""
from __future__ import annotations

import io
import re
import unicodedata
from dataclasses import asdict, dataclass, field
from datetime import date, datetime
from typing import Any, Callable

# ---------------------------------------------------------------------------
# Nama & NIK di caption
# ---------------------------------------------------------------------------
STATUS_MATCHED = "cocok"         # pasti: NIK / alias / nama persis satu orang
STATUS_SIMILAR = "mirip"         # ada kandidat, admin perlu cek
STATUS_TWIN = "kembar"           # nama persis tapi lebih dari satu orang
STATUS_NOT_FOUND = "tidak_ketemu"
STATUS_EMPTY = "kosong"          # caption kosong

STOPWORDS = {
    "ABSEN", "ABSENSI", "HADIR", "MASUK", "PULANG", "SHIFT", "MALAM", "PAGI", "SORE", "SIANG", "NAMA", "SAYA",
    "IZIN", "IJIN", "OK", "OKE", "SDH", "SUDAH", "HARI", "INI", "TGL", "TANGGAL", "JAM", "REG", "REGULER", "PHL",
    "KERNET", "BACKUP", "MITRA", "GW", "SUB", "SEA", "DAN", "YANG", "KAK", "PAK", "BU", "MAS", "MBAK", "BANG",
}
_NIK_RE = re.compile(r"(?:^|\D)(\d{16})(?:\D|$)")


def normalize_name(raw: Any) -> str:
    """Huruf besar, hanya huruf, spasi dirapikan."""
    out = []
    for ch in str(raw or "").upper():
        out.append(ch if unicodedata.category(ch).startswith("L") else " ")
    return " ".join("".join(out).split())


def caption_name(caption: Any) -> str:
    """Bagian nama dari caption (kata umum seperti ABSEN/SHIFT/MALAM dibuang)."""
    return " ".join(w for w in normalize_name(caption).split() if w not in STOPWORDS)


def find_nik(text: Any) -> str:
    m = _NIK_RE.search(str(text or ""))
    return m.group(1) if m else ""


@dataclass
class Person:
    id: str
    nama: str
    nik: str = ""
    tipe: str = ""


@dataclass
class Candidate:
    id: str
    nama: str
    nik: str
    tipe: str
    score: float
    reason: str


@dataclass
class MatchResult:
    status: str
    method: str = ""
    karyawan_id: str = ""
    candidates: list[Candidate] = field(default_factory=list)

    def as_dict(self) -> dict[str, Any]:
        return {"status": self.status, "method": self.method, "karyawan_id": self.karyawan_id,
                "candidates": [asdict(c) for c in self.candidates]}


def _cand(p: Person, score: float, reason: str) -> Candidate:
    return Candidate(p.id, p.nama, p.nik, p.tipe, round(score + 1e-9, 2), reason)


def levenshtein(a: str, b: str) -> int:
    if a == b:
        return 0
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i] + [0] * len(b)
        for j, cb in enumerate(b, 1):
            cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb))
        prev = cur
    return prev[-1]


def _similarity(a: str, b: str) -> float:
    longest = max(len(a), len(b))
    return 0.0 if not longest else 1 - levenshtein(a, b) / longest


def _word_score(a: str, b: str) -> float:
    if a == b:
        return 1.0
    if len(a) >= 3 and len(b) >= 3 and (a.startswith(b) or b.startswith(a)):
        return 0.85
    if len(a) >= 4 and len(b) >= 4 and levenshtein(a, b) == 1:
        return 0.8
    return 0.0


def _tokens_score(caption: list[str], name: list[str]) -> float:
    """70% seberapa lengkap caption terjelaskan, 30% seberapa lengkap nama tertutup."""
    if not caption or not name:
        return 0.0
    used = [False] * len(name)
    total = 0.0
    for word in caption:
        best, best_i = 0.0, -1
        for i, other in enumerate(name):
            if used[i]:
                continue
            s = _word_score(word, other)
            if s > best:
                best, best_i = s, i
        if best_i >= 0:
            used[best_i] = True
            total += best
    return 0.7 * (total / len(caption)) + 0.3 * (total / len(name))


def name_score(caption: str, name: str) -> float:
    token = _tokens_score(caption.split(), name.split())
    whole = _similarity(caption.replace(" ", ""), name.replace(" ", ""))
    return max(token, whole)


def match(cap_name: str, people: list[Person]) -> MatchResult:
    """Cocokkan caption (sudah lewat caption_name) ke karyawan proyek."""
    if not cap_name:
        return MatchResult(STATUS_EMPTY)
    exact: list[Candidate] = []
    scored: list[Candidate] = []
    for p in people:
        n = normalize_name(p.nama)
        if n == cap_name:
            exact.append(_cand(p, 1, "nama persis"))
            continue
        s = name_score(cap_name, n)
        if s >= 0.6:
            scored.append(_cand(p, s, "nama mirip"))
    if len(exact) == 1:
        return MatchResult(STATUS_MATCHED, "nama_persis", exact[0].id, exact)
    if len(exact) > 1:
        return MatchResult(STATUS_TWIN, "nama_persis", "", exact)
    if not scored:
        return MatchResult(STATUS_NOT_FOUND)
    scored.sort(key=lambda c: (-c.score, c.nama))
    scored = scored[:5]
    res = MatchResult(STATUS_SIMILAR, "nama_mirip", "", scored)
    # pilihan awal hanya bila kandidat teratas jelas unggul; tetap berstatus "mirip" untuk dicek
    if scored[0].score >= 0.9 and (len(scored) == 1 or scored[1].score <= scored[0].score - 0.1):
        res.karyawan_id = scored[0].id
    return res


def resolve_person(caption: str, people: list[Person], aliases: dict[str, str] | None = None,
                   participant_nik: str = "") -> MatchResult:
    """Urutan: NIK di caption → (NIK pengirim yang dikenal) → alias yang pernah dicocokkan → nama.
    ``aliases``: {nama_caption_normal: nama_karyawan_normal}."""
    nik = find_nik(caption)
    method = "nik_caption" if nik else ""
    if not nik and participant_nik:
        nik, method = participant_nik, "peserta"
    if nik:
        same = [p for p in people if p.nik == nik]
        if same:
            cands = [_cand(p, 1, "NIK sama") for p in same]
            if len(same) == 1:
                return MatchResult(STATUS_MATCHED, method, same[0].id, cands)
            return MatchResult(STATUS_TWIN, method, "", cands)
    cap = caption_name(caption)
    target = (aliases or {}).get(cap) if cap else None
    if target:
        same = [p for p in people if normalize_name(p.nama) == target]
        if len(same) == 1:
            return MatchResult(STATUS_MATCHED, "alias", same[0].id, [_cand(same[0], 1, "pernah dicocokkan")])
    return match(cap, sorted(people, key=lambda p: (p.nama, p.id)))


# ---------------------------------------------------------------------------
# Tanggal & jam di teks (stempel foto, caption)
# ---------------------------------------------------------------------------
MONTHS = {
    "JAN": 1, "JANUARI": 1, "JANUARY": 1, "FEB": 2, "FEBRUARI": 2, "FEBRUARY": 2, "PEB": 2, "PEBRUARI": 2,
    "MAR": 3, "MARET": 3, "MARCH": 3, "APR": 4, "APRIL": 4, "MEI": 5, "MAY": 5, "JUN": 6, "JUNI": 6, "JUNE": 6,
    "JUL": 7, "JULI": 7, "JULY": 7, "AGU": 8, "AGT": 8, "AGS": 8, "AGUSTUS": 8, "AUG": 8, "AUGUST": 8,
    "SEP": 9, "SEPT": 9, "SEPTEMBER": 9, "OKT": 10, "OKTOBER": 10, "OCT": 10, "OCTOBER": 10,
    "NOV": 11, "NOPEMBER": 11, "NOVEMBER": 11, "DES": 12, "DESEMBER": 12, "DEC": 12, "DECEMBER": 12,
}
_NUM_DMY = re.compile(r"(^|[^\d])(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4}|\d{2})([^\d]|$)")
_NUM_YMD = re.compile(r"(^|[^\d])(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})([^\d]|$)")
_TEXT_DMY = re.compile(r"(^|[^\d])(\d{1,2})\s*([A-Za-z]{3,9})\.?,?\s*(\d{4})", re.I)
_TEXT_MDY = re.compile(r"([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})", re.I)
_CLOCK = re.compile(r"(^|[^\d])([01]?\d|2[0-3])[:.]([0-5]\d)(?:[:.][0-5]\d)?\s*(AM|PM)?", re.I)


@dataclass
class DateHit:
    date: str
    time: str = ""
    ambiguous: bool = False
    alternate: str = ""


def make_date(y: int, m: int, d: int) -> str:
    if not (2000 <= y <= 2100 and 1 <= m <= 12 and 1 <= d <= 31):
        return ""
    try:
        return date(y, m, d).isoformat()
    except ValueError:
        return ""


def _full_year(v: str) -> int:
    y = int(v)
    return y + 2000 if len(v) == 2 else y


def extract_dates(text: Any) -> list[DateHit]:
    """Semua tanggal di teks, urut kemunculan per baris; jam di baris yang sama ikut dibaca."""
    hits: list[DateHit] = []
    seen: set[str] = set()

    def add(h: DateHit) -> None:
        if h.date and h.date not in seen:
            seen.add(h.date)
            hits.append(h)

    for line in str(text or "").split("\n"):
        rest = line
        before = len(hits)
        for m in _NUM_YMD.finditer(line):
            add(DateHit(make_date(int(m.group(2)), int(m.group(3)), int(m.group(4)))))
            rest = rest.replace(m.group(0).strip(" "), " ", 1)
        for m in _NUM_DMY.finditer(rest):
            a, b, y = int(m.group(2)), int(m.group(3)), _full_year(m.group(4))
            if a > 12 >= b:
                h = DateHit(make_date(y, b, a))
            elif b > 12 >= a:
                h = DateHit(make_date(y, a, b))  # bulan/tanggal
            else:
                h = DateHit(make_date(y, b, a))  # bawaan Indonesia: tanggal/bulan
                if a != b:
                    h.ambiguous, h.alternate = True, make_date(y, a, b)
            add(h)
            rest = rest.replace(m.group(0).strip(" "), " ", 1)
        for m in list(_TEXT_DMY.finditer(rest)):
            month = MONTHS.get(m.group(3).upper())
            if month:
                add(DateHit(make_date(int(m.group(4)), month, int(m.group(2)))))
                rest = rest.replace(m.group(0).strip(" "), " ", 1)
        for m in list(_TEXT_MDY.finditer(rest)):
            month = MONTHS.get(m.group(1).upper())
            if month:
                add(DateHit(make_date(int(m.group(3)), month, int(m.group(2)))))
                rest = rest.replace(m.group(0), " ", 1)
        if len(hits) > before and not hits[-1].time:
            m = _CLOCK.search(rest)
            if m:
                hour = int(m.group(2))
                ap = (m.group(4) or "").upper()
                if ap == "PM" and hour < 12:
                    hour += 12
                elif ap == "AM" and hour == 12:
                    hour = 0
                hits[-1].time = f"{hour:02d}:{m.group(3)}"
    return hits


def pick_date(hits: list[DateHit], start: str, end: str) -> tuple[DateHit | None, bool]:
    """Pilih tanggal foto: utamakan yang ada di rentang [start, end] dan tidak ambigu. (hit, di_periode)"""
    inside = lambda d: bool(d) and start <= d <= end  # noqa: E731
    for h in hits:
        if inside(h.date) and (not h.ambiguous or not inside(h.alternate)):
            return h, True
    for h in hits:
        if h.ambiguous and inside(h.alternate) and not inside(h.date):
            return DateHit(h.alternate, h.time, True, h.date), True
    for h in hits:
        if inside(h.date):
            return h, True  # ambigu, keduanya di periode: pakai tanggal/bulan
    return (hits[0], False) if hits else (None, False)


# ---------------------------------------------------------------------------
# Stempel waktu kamera di foto (OCR Tesseract)
# ---------------------------------------------------------------------------
# "26 Nov 2026 07.58.25", juga salah baca "26 NoWz026 07.58.25". Grup: hari, bulan, sampah+tahun, jam, menit, detik.
_STAMP = re.compile(r"\b(\d{1,2})[ \t]*([A-Za-z]{3})([^\n:]{0,7}?)[ \t]+(\d{1,2})[ \t]*[.:][ \t]*(\d{2})(?:[ \t]*[.:][ \t]*(\d{2}))?\b")
_STAMP_MONTHS = {"jan": 1, "feb": 2, "mar": 3, "apr": 4, "mei": 5, "may": 5, "jun": 6, "jul": 7, "agu": 8, "aug": 8,
                 "sep": 9, "okt": 10, "oct": 10, "nov": 11, "des": 12, "dec": 12}


def _stamp_month(raw: str) -> int:
    w = raw.lower()
    if w in _STAMP_MONTHS:
        return _STAMP_MONTHS[w]
    found = 0
    for name, month in _STAMP_MONTHS.items():  # boleh 1 huruf salah, asal hanya satu bulan yang mungkin
        if sum(1 for i in range(3) if w[i] == name[i]) == 2:
            if found and found != month:
                return 0
            found = month
    return found


def _stamp_year(raw: str, current: int) -> int:
    digits = (re.search(r"\d+$", raw) or [""])[0]
    if len(digits) == 4:
        y = int(digits)
        return y if 2000 <= y <= current + 1 else 0
    if len(digits) != 3:
        return 0
    for y in (current, current - 1):
        if str(y).endswith(digits):
            return y
    return 0


def parse_stamp(text: str, now: datetime | None = None) -> datetime | None:
    now = now or datetime.now()
    for m in _STAMP.finditer(text or ""):
        month = _stamp_month(m.group(2))
        year = _stamp_year(m.group(3).strip(), now.year)
        if not month or not year:
            continue
        d, hh, mm, ss = int(m.group(1)), int(m.group(4)), int(m.group(5)), int(m.group(6) or 0)
        if hh > 23 or mm > 59 or ss > 59:
            continue
        try:
            return datetime(year, month, d, hh, mm, ss)
        except ValueError:
            continue
    return None


# (kiri, atas) dalam pecahan lebar/tinggi; potongan selalu sampai pojok kanan bawah tempat stempel berada.
STAMP_ATTEMPTS = [((0.50, 0.60), 180, 6), ((0.40, 0.65), 180, 6), ((0.50, 0.60), 190, 6), ((0.40, 0.65), 225, 6),
                  ((0.40, 0.65), 190, 6), ((0.50, 0.60), 170, 6), ((0.35, 0.50), 180, 6), ((0.35, 0.50), 200, 11),
                  ((0.0, 0.50), 200, 11)]
MAX_PIXELS = 40_000_000


def prepare_stamp(img: Any, area: tuple[float, float], threshold: int) -> bytes:
    """Potong area, sisakan piksel putih (warna teks stempel) → teks hitam di latar putih, diperbesar 2x, PNG."""
    from PIL import Image

    w, h = img.size
    x0, y0 = int(w * area[0]), int(h * area[1])
    crop = img.crop((x0, y0, w, h)).convert("RGB")
    r, g, b = crop.split()
    from PIL import ImageChops

    low = ImageChops.darker(ImageChops.darker(r, g), b)  # min(r, g, b)
    bw = low.point(lambda v: 0 if v >= threshold else 255, mode="L")
    bw = bw.resize((bw.width * 2, bw.height * 2), Image.NEAREST)
    buf = io.BytesIO()
    bw.save(buf, format="PNG", compress_level=1)
    return buf.getvalue()


def read_stamp(raw: bytes, run_ocr: Callable[[bytes, int], str], now: datetime | None = None,
               *, trust_single: bool = False) -> datetime | None:
    """Baca stempel waktu foto. ``run_ocr(png, psm) -> teks``.

    PaddleOCR (``trust_single=True``): separuh bawah foto berwarna dibaca sekali — bila stempel terbaca langsung dipakai.
    Bila tidak terbaca (atau mesin lain), dicoba beberapa potongan hitam-putih dan dua percobaan harus sepakat."""
    from PIL import Image, ImageOps

    img = Image.open(io.BytesIO(raw))
    img.load()
    if img.width * img.height > MAX_PIXELS:
        raise ValueError("Resolusi foto terlalu besar.")
    img = ImageOps.exif_transpose(img)
    if trust_single:
        w, h = img.size
        crop = img.convert("RGB").crop((0, int(h * 0.45), w, h))
        buf = io.BytesIO()
        crop.save(buf, format="PNG", compress_level=1)
        stamp = parse_stamp(run_ocr(buf.getvalue(), 0), now)
        if stamp is not None:
            return stamp
    seen: set[datetime] = set()
    for area, threshold, psm in STAMP_ATTEMPTS:
        stamp = parse_stamp(run_ocr(prepare_stamp(img, area, threshold), psm), now)
        if stamp is None:
            continue
        if stamp in seen:
            return stamp
        seen.add(stamp)
    return None


# ---------------------------------------------------------------------------
# Satu foto → usulan (tanggal, jam masuk, karyawan)
# ---------------------------------------------------------------------------
def propose(msg: dict[str, Any], start: str, end: str, people: list[Person], aliases: dict[str, str]) -> dict[str, Any]:
    """msg: {caption, sent_date, sent_time, ocr_text}. Tanggal: stempel foto di periode → tanggal kirim → apa adanya."""
    notes: list[str] = []
    sent_date, sent_time = msg.get("sent_date") or "", msg.get("sent_time") or ""
    hit, photo_in = pick_date(extract_dates(msg.get("ocr_text") or ""), start, end)
    photo_date = hit.date if hit else ""
    sent_in = bool(sent_date) and start <= sent_date <= end
    tanggal, sumber = "", ""
    if photo_in:
        tanggal, sumber = photo_date, "foto"
        if hit and hit.ambiguous:
            notes.append(f"Tanggal di foto bisa dibaca dua cara ({hit.date} atau {hit.alternate}); periksa lagi.")
    elif sent_in:
        tanggal, sumber = sent_date, "kirim"
        if photo_date:
            notes.append(f"Tanggal di foto ({photo_date}) di luar periode; dipakai tanggal kirim.")
    elif photo_date:
        tanggal, sumber = photo_date, "foto"
    elif sent_date:
        tanggal, sumber = sent_date, "kirim"
    if sumber == "foto" and sent_date and sent_date != tanggal:
        notes.append(f"Tanggal di foto berbeda dengan tanggal kirim ({sent_date}).")
    jam = hit.time if (sumber == "foto" and hit and hit.time) else sent_time
    res = resolve_person(msg.get("caption") or "", people, aliases)
    return {"photo_date": photo_date, "tanggal": tanggal, "sumber_tanggal": sumber, "jam": jam, "notes": notes,
            "caption_name": caption_name(msg.get("caption") or ""), **res.as_dict()}
