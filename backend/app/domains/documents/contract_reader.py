"""V55 — Membaca masa berlaku PKWT / PKHL langsung dari dokumen (PDF atau tautan Google Drive).

Alur: unduh (tautan) → ambil teks (lapisan teks PDF; OCR PaddleOCR bila PDF hasil scan) → cari
nomor, masa berlaku, NIK, nama, jenis perjanjian. Hasilnya hanya USULAN: pengguna tetap mengonfirmasi
sebelum disimpan. Isi dokumen tidak disimpan dan tidak dikirim ke layanan luar.
"""
from __future__ import annotations

import calendar
import hashlib
import html
import io
import json
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, timedelta
from typing import Any

MAX_BYTES = int(os.getenv("MAX_FILE_MB", "15")) * 1024 * 1024
TIMEOUT = float(os.getenv("CONTRACT_READER_TIMEOUT", "25"))
MAX_PAGES = int(os.getenv("CONTRACT_READER_MAX_PAGES", "15"))
OCR_PAGES = int(os.getenv("CONTRACT_READER_OCR_PAGES", "3"))
CACHE_SECONDS = int(os.getenv("CONTRACT_READER_CACHE_SECONDS", "1800"))
DEFAULT_HOSTS = "drive.google.com,docs.google.com,drive.usercontent.google.com,1drv.ms,onedrive.live.com,api.onedrive.com,.sharepoint.com"
_REDIRECT_EXTRA = (".googleusercontent.com", ".sharepoint.com", ".1drv.com", ".onedrive.com", ".svc.ms", ".live.com")
_LOGIN_HOSTS = ("accounts.google.com", "login.microsoftonline.com", "login.live.com")


class ReadError(Exception):
    """Kesalahan yang aman ditampilkan ke pengguna (bahasa Indonesia)."""

    def __init__(self, message: str, code: str = "read_failed"):
        super().__init__(message)
        self.code = code


# ---------------------------------------------------------------------------
# Unduh dari tautan
# ---------------------------------------------------------------------------
def allowed_hosts() -> set[str]:
    raw = os.getenv("CONTRACT_READER_HOSTS", DEFAULT_HOSTS)
    return {h.strip().lower() for h in raw.split(",") if h.strip()}


def _host_ok(host: str, redirect: bool = False) -> bool:
    host = (host or "").lower()
    hosts = allowed_hosts()
    if host in hosts or any(h.startswith(".") and host.endswith(h) for h in hosts):
        return True
    return redirect and any(host.endswith(s) for s in _REDIRECT_EXTRA)


def drive_file_id(url: str) -> tuple[str, str] | None:
    """('file'|'doc', id) untuk tautan Google Drive / Google Docs, None bila bukan."""
    p = urllib.parse.urlparse(url)
    host = (p.hostname or "").lower()
    if host == "docs.google.com":
        m = re.match(r"/document/(?:u/\d+/)?d/([\w-]{10,})", p.path)
        if m:
            return "doc", m.group(1)
    if host in ("drive.google.com", "docs.google.com", "drive.usercontent.google.com"):
        m = re.search(r"/file/(?:u/\d+/)?d/([\w-]{10,})", p.path)
        if m:
            return "file", m.group(1)
        q = urllib.parse.parse_qs(p.query).get("id")
        if q and re.fullmatch(r"[\w-]{10,}", q[0]):
            return "file", q[0]
    return None


def microsoft_download_url(url: str) -> str | None:
    """Tautan berbagi OneDrive/SharePoint → URL unduhan langsung. None bila bukan tautan Microsoft."""
    import base64
    p = urllib.parse.urlparse(url)
    host = (p.hostname or "").lower()
    if host in ("1drv.ms", "onedrive.live.com"):
        enc = base64.urlsafe_b64encode(url.encode()).decode().rstrip("=")
        return f"https://api.onedrive.com/v1.0/shares/u!{enc}/root/content"
    if host.endswith(".sharepoint.com"):
        q = urllib.parse.parse_qsl(p.query, keep_blank_values=True)
        if not any(k == "download" for k, _ in q):
            q.append(("download", "1"))
        return urllib.parse.urlunparse(p._replace(query=urllib.parse.urlencode(q)))
    return None


class _Redirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: N802 (nama dari urllib)
        p = urllib.parse.urlparse(newurl)
        host = (p.hostname or "").lower()
        if host in _LOGIN_HOSTS:
            raise ReadError("File tidak dibagikan publik, jadi server tidak bisa membukanya. "
                            "Ubah aksesnya menjadi \"Siapa saja yang memiliki link\" atau hubungkan akun layanan Google Drive.",
                            "not_shared")
        if p.scheme != "https" or not _host_ok(host, redirect=True):
            raise ReadError(f"Tautan dialihkan ke alamat yang tidak diizinkan ({host}).", "host_not_allowed")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _http_get(url: str) -> tuple[bytes, str]:
    opener = urllib.request.build_opener(_Redirects())
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (DokumentasiShelter contract reader)"})
    try:
        with opener.open(req, timeout=TIMEOUT) as resp:
            ctype = resp.headers.get("Content-Type", "")
            data = resp.read(MAX_BYTES + 1)
    except ReadError:
        raise
    except urllib.error.HTTPError as exc:
        if exc.code in (401, 403):
            raise ReadError("Akses ke file ditolak. Pastikan file dibagikan atau server punya akses ke folder Drive.", "forbidden")
        if exc.code == 404:
            raise ReadError("File tidak ditemukan (404). Periksa tautannya.", "not_found")
        raise ReadError(f"Server dokumen menjawab HTTP {exc.code}.", "http_error")
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise ReadError(f"Tidak dapat menghubungi server dokumen ({getattr(exc, 'reason', exc)}).", "network")
    if len(data) > MAX_BYTES:
        raise ReadError(f"File lebih besar dari batas {MAX_BYTES // (1024 * 1024)} MB.", "too_large")
    return data, ctype


def _drive_confirm_url(page: str) -> str | None:
    """Halaman 'tidak bisa memindai virus' Google Drive: ambil form unduhan lanjutan."""
    form = re.search(r'<form[^>]+id="download-form"[^>]+action="([^"]+)"(.*?)</form>', page, re.S)
    if form:
        params = dict(re.findall(r'<input[^>]+name="([^"]+)"[^>]+value="([^"]*)"', form.group(2)))
        return html.unescape(form.group(1)) + "?" + urllib.parse.urlencode(params)
    m = re.search(r'href="(/uc\?export=download[^"]+confirm=[^"]+)"', page)
    if m:
        return "https://drive.google.com" + html.unescape(m.group(1))
    return None


def _drive_api_download(kind: str, file_id: str) -> bytes | None:
    """Unduh lewat akun layanan (file tidak perlu dibagikan publik). None bila belum dikonfigurasi."""
    cred = os.getenv("GOOGLE_APPLICATION_CREDENTIALS", "").strip()
    if not cred or not os.path.isfile(cred) or os.getenv("CONTRACT_READER_DRIVE_API", "auto").lower() == "off":
        return None
    try:
        from google.oauth2 import service_account
        from googleapiclient.discovery import build
        from googleapiclient.http import MediaIoBaseDownload
    except ImportError:
        return None
    creds = service_account.Credentials.from_service_account_file(cred, scopes=["https://www.googleapis.com/auth/drive.readonly"])
    svc = build("drive", "v3", credentials=creds, cache_discovery=False)
    try:
        if kind == "doc":
            return svc.files().export(fileId=file_id, mimeType="application/pdf").execute()
        meta = svc.files().get(fileId=file_id, fields="size,mimeType", supportsAllDrives=True).execute()
        if int(meta.get("size") or 0) > MAX_BYTES:
            raise ReadError(f"File lebih besar dari batas {MAX_BYTES // (1024 * 1024)} MB.", "too_large")
        buf = io.BytesIO()
        dl = MediaIoBaseDownload(buf, svc.files().get_media(fileId=file_id, supportsAllDrives=True))
        done = False
        while not done:
            _, done = dl.next_chunk()
        return buf.getvalue()
    except ReadError:
        raise
    except Exception:
        return None  # jatuh ke unduhan publik


_cache: dict[str, tuple[float, dict[str, Any]]] = {}
_cache_lock = threading.Lock()


def fetch_pdf(url: str) -> tuple[bytes, str]:
    """Unduh PDF dari tautan yang diizinkan. Mengembalikan (isi, nama_file_dugaan)."""
    p = urllib.parse.urlparse(url.strip())
    if p.scheme != "https" or not p.hostname:
        raise ReadError("Tautan harus diawali https://", "bad_link")
    if not _host_ok(p.hostname):
        raise ReadError(f"Server tidak diizinkan membuka tautan dari {p.hostname}. Tambahkan host ke CONTRACT_READER_HOSTS bila memang dipercaya.",
                        "host_not_allowed")
    drive = drive_file_id(url)
    data = b""
    ms = microsoft_download_url(url)
    if ms:
        data, ctype = _http_get(ms)
        if not data.startswith(b"%PDF-") and "html" in ctype.lower():
            raise ReadError("File OneDrive/SharePoint tidak dibagikan publik (\"Siapa saja yang memiliki tautan\"), atau tautan bukan ke file PDF.", "not_shared")
    elif drive:
        api = _drive_api_download(*drive)
        if api:
            data = api
        else:
            kind, fid = drive
            target = (f"https://docs.google.com/document/d/{fid}/export?format=pdf" if kind == "doc"
                      else f"https://drive.google.com/uc?export=download&id={fid}")
            data, ctype = _http_get(target)
            if not data.startswith(b"%PDF-") and "html" in ctype.lower():
                page = data.decode("utf-8", "replace")
                nxt = _drive_confirm_url(page)
                if nxt:
                    data, ctype = _http_get(nxt)
                elif re.search(r"ServiceLogin|accounts\.google\.com|Sign in|Masuk", page):
                    raise ReadError("File di Google Drive tidak dibagikan publik, jadi server tidak bisa membukanya. "
                                    "Ubah aksesnya menjadi \"Siapa saja yang memiliki link\" atau hubungkan akun layanan Google Drive.",
                                    "not_shared")
    else:
        data, _ = _http_get(url)
    if not data.startswith(b"%PDF-"):
        raise ReadError("Tautan tidak mengarah ke file PDF (atau file tidak dibagikan publik).", "not_pdf")
    return data, ""


# ---------------------------------------------------------------------------
# Ambil teks
# ---------------------------------------------------------------------------
_ocr_lock = threading.BoundedSemaphore(1)


def _ocr_pdf(content: bytes) -> str:
    from app.core import ocr as core_ocr

    if not core_ocr.installed():
        return ""
    from PIL import Image

    images: list[Any] = []
    try:
        import fitz  # PyMuPDF
        doc = fitz.open(stream=content, filetype="pdf")
        for page in doc[:OCR_PAGES]:
            pix = page.get_pixmap(matrix=fitz.Matrix(2, 2), alpha=False)
            images.append(Image.open(io.BytesIO(pix.tobytes("png"))))
    except ImportError:
        if not shutil.which("pdftoppm"):
            return ""
        with tempfile.TemporaryDirectory() as tmp:
            src = os.path.join(tmp, "in.pdf")
            with open(src, "wb") as fh:
                fh.write(content)
            subprocess.run(["pdftoppm", "-r", "150", "-l", str(OCR_PAGES), "-png", src, os.path.join(tmp, "p")],
                           check=False, timeout=120, capture_output=True)
            for name in sorted(os.listdir(tmp)):
                if name.endswith(".png"):
                    images.append(Image.open(os.path.join(tmp, name)).copy())
    except Exception:
        return ""
    out = []
    with _ocr_lock:
        for img in images:
            try:
                out.append(core_ocr.read_text(img))
            except Exception:  # noqa: BLE001 — satu halaman gagal tidak menghentikan yang lain
                pass
    return "\n".join(out)


def extract_text(content: bytes) -> tuple[str, str]:
    """(teks, metode) — metode 'text' (lapisan teks PDF) atau 'ocr' (hasil scan)."""
    if not content.startswith(b"%PDF-"):
        raise ReadError("File harus berupa PDF.", "not_pdf")
    text = ""
    try:
        from pypdf import PdfReader
        reader = PdfReader(io.BytesIO(content))
        if reader.is_encrypted:
            try:
                reader.decrypt("")
            except Exception:
                raise ReadError("PDF terkunci kata sandi.", "encrypted")
        text = "\n".join((pg.extract_text() or "") for pg in reader.pages[:MAX_PAGES])
    except ReadError:
        raise
    except Exception:
        text = ""
    if len(re.sub(r"\s+", "", text)) >= 200:
        return text, "text"
    ocr = _ocr_pdf(content)
    if len(re.sub(r"\s+", "", ocr)) > len(re.sub(r"\s+", "", text)):
        return ocr, "ocr"
    if not text.strip():
        raise ReadError("Tidak ada teks yang bisa dibaca dari PDF (kemungkinan hasil scan dan OCR belum terpasang).", "no_text")
    return text, "text"


# ---------------------------------------------------------------------------
# Urai isi kontrak
# ---------------------------------------------------------------------------
MONTHS = {
    "januari": 1, "jan": 1, "january": 1,
    "februari": 2, "pebruari": 2, "feb": 2, "peb": 2, "february": 2,
    "maret": 3, "mar": 3, "march": 3,
    "april": 4, "apr": 4,
    "mei": 5, "may": 5,
    "juni": 6, "jun": 6, "june": 6,
    "juli": 7, "jul": 7, "july": 7,
    "agustus": 8, "agu": 8, "agt": 8, "ags": 8, "aug": 8, "august": 8,
    "september": 9, "sep": 9, "sept": 9,
    "oktober": 10, "okt": 10, "oct": 10, "october": 10,
    "november": 11, "nopember": 11, "nov": 11, "nop": 11,
    "desember": 12, "des": 12, "dec": 12, "december": 12,
}
_MON = "|".join(sorted(MONTHS, key=len, reverse=True))
DATE_RE = re.compile(
    rf"(?<!\d)(\d{{1,2}})(?:\s*\([a-z\s]+\))?\s*[-\s]\s*({_MON})\.?\s*[-\s]\s*(\d{{4}})(?!\d)"
    r"|(?<![\d/-])(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(\d{4})(?![\d/-])"
    r"|(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)",
    re.I,
)
CONNECT_RE = re.compile(
    r"^\s*[,)]?\s*(?:s\s*\.?\s*/?\s*d\s*\.?|sampai\s+dengan|sampai|hingga|s\.d|sd|to|until|[-–—])\s*(?:dengan\s+)?(?:tanggal\s+|tgl\.?\s*)?$",
    re.I,
)
PERIOD_HINT = re.compile(r"terhitung|mulai|sejak|berlaku|jangka\s+waktu|masa\s+(?:kerja|kontrak|perjanjian|berlaku)|periode", re.I)
DURATION_RE = re.compile(r"(?:jangka\s+waktu|selama)\s+(\d{1,3})\s*(?:\([a-z\s]+\))?\s*(hari|minggu|bulan|tahun)", re.I)
UNIT = {"hari": "days", "minggu": "weeks", "bulan": "months", "tahun": "years"}


def _clean(text: str) -> str:
    text = text.replace(" ", " ").replace("‐", "-").replace("‑", "-")
    text = re.sub(r"-\n(?=[a-z])", "", text)
    return re.sub(r"\s+", " ", text).strip()


def _to_date(m: re.Match) -> date | None:
    g = m.groups()
    try:
        if g[0]:
            d, mo, y = int(g[0]), MONTHS[g[1].lower().rstrip(".")], int(g[2])
        elif g[3]:
            d, mo, y = int(g[3]), int(g[4]), int(g[5])
        else:
            y, mo, d = int(g[6]), int(g[7]), int(g[8])
        if not 2000 <= y <= 2100:
            return None
        return date(y, mo, d)
    except (ValueError, KeyError):
        return None


def _add(start: date, n: int, unit: str) -> date:
    if unit == "days":
        return start + timedelta(days=n - 1)
    if unit == "weeks":
        return start + timedelta(weeks=n, days=-1)
    months = n * (12 if unit == "years" else 1)
    y, m = divmod(start.month - 1 + months, 12)
    y += start.year; m += 1
    d = min(start.day, calendar.monthrange(y, m)[1])
    return date(y, m, d) - timedelta(days=1)


def _snippet(text: str, a: int, b: int, pad: int = 70) -> str:
    s, e = max(0, a - pad), min(len(text), b + pad)
    return ("…" if s else "") + text[s:e].strip() + ("…" if e < len(text) else "")


def find_period(text: str) -> dict[str, Any]:
    dates = [(m, _to_date(m)) for m in DATE_RE.finditer(text)]
    dates = [(m, d) for m, d in dates if d]
    cands: list[dict[str, Any]] = []
    for (m1, d1), (m2, d2) in zip(dates, dates[1:]):
        gap = text[m1.end():m2.start()]
        if len(gap) > 40 or not CONNECT_RE.match(gap):
            continue
        before = text[max(0, m1.start() - 120):m1.start()]
        score = 2 if PERIOD_HINT.search(before) else 0
        score += 1 if re.search(r"perjanjian|kontrak|pkwt|pkhl", before, re.I) else 0
        if d2 < d1:
            score -= 3
        cands.append({"start": d1, "end": d2, "score": score, "pos": (m1.start(), m2.end()), "how": "rentang"})
    # "jangka waktu 3 (tiga) bulan terhitung mulai tanggal 1 Juli 2026"
    for dm in DURATION_RE.finditer(text):
        window = text[dm.end():dm.end() + 160]
        sm = re.search(r"(?:terhitung|mulai|sejak)[^.;]{0,40}?", window, re.I)
        dd = next(((m, d) for m, d in dates if dm.end() <= m.start() <= dm.end() + 160), None)
        if not dd:
            back = [(m, d) for m, d in dates if dm.start() - 160 <= m.end() <= dm.start()]
            dd = back[-1] if back else None
        if dd and (sm or re.search(r"terhitung|mulai|sejak", text[max(0, dd[0].start() - 60):dd[0].start()], re.I)):
            start = dd[1]
            end = _add(start, int(dm.group(1)), UNIT[dm.group(2).lower()])
            if not any(c["start"] == start for c in cands):
                cands.append({"start": start, "end": end, "score": 2, "pos": (min(dm.start(), dd[0].start()), max(dm.end(), dd[0].end())),
                              "how": f"jangka waktu {dm.group(1)} {dm.group(2).lower()}"})
    if not cands:
        return {}
    cands.sort(key=lambda c: (-c["score"], c["pos"][0]))
    best = cands[0]
    others = {(c["start"], c["end"]) for c in cands if c["score"] >= max(1, best["score"])} - {(best["start"], best["end"])}
    return {"start": best["start"].isoformat(), "end": best["end"].isoformat(), "how": best["how"],
            "evidence": _snippet(text, *best["pos"]), "alternatives": sorted(f"{a.isoformat()} s.d. {b.isoformat()}" for a, b in others),
            "score": best["score"]}


NIK_RE = re.compile(r"(?:no\.?\s*ktp|nomor\s*ktp|nik(?:\s*ktp)?|no\.?\s*identitas|nomor\s*induk\s*kependudukan)\s*[:.]?\s*(\d[\d\s]{15,22})", re.I)
NAME_RE = re.compile(r"\bnama(?:\s+lengkap)?\s*:\s*([A-Za-z][A-Za-z .,'`’-]{1,80}?)\s*(?=jenis\s+kelamin|jabatan|tempat|tgl|tanggal|no\.|nik|alamat|bertindak|instansi|umur|agama|pekerjaan|$)", re.I)
NUMBER_RE = re.compile(r"\bno(?:mor)?\s*\.?\s*:\s*([A-Za-z0-9][\w./-]{3,99})", re.I)


def _nik_digits(s: str) -> str:
    d = re.sub(r"\s", "", s)
    return d[:16] if len(d) >= 16 else ""


def parse_filename(filename: str) -> dict[str, str]:
    base = re.sub(r"\.pdf$", "", os.path.basename(filename or ""), flags=re.I)
    m = re.search(r"(?<!\d)(\d{16})(?!\d)", base)
    if not m:
        return {}
    name = re.sub(r"[_\s]+", " ", base[m.end():]).strip(" -_.")
    name = re.sub(r"\s*\(\d+\)$", "", name)
    return {"nik": m.group(1), "name": name.upper() if re.search(r"[A-Za-z]", name) else ""}


def parse_contract(raw_text: str, filename: str = "") -> dict[str, Any]:
    text = _clean(raw_text)
    head = text[:1500]
    low_head = head.lower()
    if re.search(r"harian\s+lepas|\bpkhl\b|\bphl\b", low_head):
        doc_type = "PKHL"
    elif re.search(r"waktu\s+tertentu|\bpkwt\b", low_head):
        doc_type = "PKWT"
    elif re.search(r"harian\s+lepas|\bpkhl\b", text, re.I):
        doc_type = "PKHL"
    elif re.search(r"waktu\s+tertentu|\bpkwt\b", text, re.I):
        doc_type = "PKWT"
    else:
        doc_type = ""
    number = ""
    for m in NUMBER_RE.finditer(head):
        before = head[max(0, m.start() - 3):m.start() + 12].lower()
        val = m.group(1).rstrip(".,")
        if "ktp" in before or "hp" in before or "telp" in before or re.fullmatch(r"\d{16}", val):
            continue
        if re.search(r"\d", val):
            number = val
            break
    niks = [(m, _nik_digits(m.group(1))) for m in NIK_RE.finditer(text)]
    niks = [(m, n) for m, n in niks if n]
    nik = ""
    if niks:
        counts: dict[str, int] = {}
        for _, n in niks:
            counts[n] = counts.get(n, 0) + 1
        nik = max(counts, key=lambda n: counts[n])
    name = ""
    if nik:
        first_nik = next(m for m, n in niks if n == nik)
        names = [m for m in NAME_RE.finditer(text) if m.end() <= first_nik.start() and first_nik.start() - m.end() < 400]
        if names:
            name = names[-1].group(1).strip(" .,")
    if not name:
        pk = re.search(r"pihak\s+kedua", text, re.I)
        names = list(NAME_RE.finditer(text))
        if len(names) >= 2:
            name = names[1].group(1).strip(" .,")
        elif names and not pk:
            name = names[0].group(1).strip(" .,")
    position = ""
    pm = re.search(r"\b(?:di\s+posisi|posisi\s*:|sebagai\s+tenaga)\s+([A-Za-z][A-Za-z /&-]{1,40}?)(?=\s+(?:yang|dengan|di|pada|dan)\b|[,.;])", text, re.I)
    if pm:
        position = pm.group(1).strip()
    period = find_period(text)
    fn = parse_filename(filename)
    warnings: list[str] = []
    sources: dict[str, str] = {}
    if nik:
        sources["nik"] = "dokumen"
    elif fn.get("nik"):
        nik = fn["nik"]; sources["nik"] = "nama file"
    if name:
        sources["name"] = "dokumen"
    elif fn.get("name"):
        name = fn["name"]; sources["name"] = "nama file"
    if fn.get("nik") and sources.get("nik") == "dokumen" and fn["nik"] != nik:
        warnings.append(f"NIK di nama file ({fn['nik']}) berbeda dengan NIK di isi dokumen ({nik}).")
    if not period:
        warnings.append("Masa berlaku tidak ditemukan di dokumen. Isi tanggal secara manual.")
    else:
        if period["end"] < period["start"]:
            warnings.append("Tanggal berakhir lebih awal dari tanggal mulai — periksa dokumen.")
        if period.get("alternatives"):
            warnings.append("Ada lebih dari satu rentang tanggal di dokumen: " + "; ".join(period["alternatives"][:3]) + ". Pastikan yang dipilih benar.")
        if period.get("score", 0) < 2:
            warnings.append("Rentang tanggal ditemukan tanpa kata kunci masa berlaku (mis. \"terhitung mulai\"). Periksa kembali.")
    if not doc_type:
        warnings.append("Jenis perjanjian (PKWT/PKHL) tidak dikenali dari judul dokumen.")
    return {"doc_type": doc_type, "contract_number": number, "start_date": period.get("start", ""), "end_date": period.get("end", ""),
            "period_method": period.get("how", ""), "evidence": period.get("evidence", ""), "nik": nik, "name": name,
            "position": position, "sources": sources, "warnings": warnings}


def read_document(*, content: bytes | None = None, link_url: str = "", filename: str = "") -> dict[str, Any]:
    """Baca satu dokumen (PDF atau tautan). Hasil tautan di-cache sebentar agar pratinjau + simpan tidak mengunduh dua kali."""
    key = ""
    if link_url and not content:
        key = "link:" + link_url.strip()
        with _cache_lock:
            hit = _cache.get(key)
            if hit and time.time() - hit[0] < CACHE_SECONDS:
                return dict(hit[1])
        content, _ = fetch_pdf(link_url)
    if not content:
        raise ReadError("Unggah PDF atau isi tautan dokumen.", "empty")
    if len(content) > MAX_BYTES:
        raise ReadError(f"File lebih besar dari batas {MAX_BYTES // (1024 * 1024)} MB.", "too_large")
    text, method = extract_text(content)
    result = parse_contract(text, filename)
    result.update({"text_method": method, "sha256": hashlib.sha256(content).hexdigest(), "chars": len(text)})
    if key:
        with _cache_lock:
            if len(_cache) > 2000:
                _cache.clear()
            _cache[key] = (time.time(), dict(result))
    return result


def read_many(links: list[str], workers: int = 4, on_done: Any = None) -> dict[str, dict[str, Any]]:
    """Baca banyak tautan paralel. Nilai: hasil baca atau {'error': pesan, 'code': kode}.
    V59: on_done(selesai, total) dipanggil setiap satu tautan selesai (untuk progres X/N)."""
    from concurrent.futures import ThreadPoolExecutor

    def one(link: str) -> tuple[str, dict[str, Any]]:
        try:
            return link, read_document(link_url=link)
        except ReadError as exc:
            return link, {"error": str(exc), "code": exc.code}
        except Exception as exc:  # pragma: no cover - jaga-jaga
            return link, {"error": f"Gagal membaca dokumen: {type(exc).__name__}", "code": "read_failed"}

    uniq = list(dict.fromkeys(l for l in links if l))
    out: dict[str, dict[str, Any]] = {}
    with ThreadPoolExecutor(max_workers=max(1, min(workers, 8))) as ex:
        for i, (link, res) in enumerate(ex.map(one, uniq), start=1):
            out[link] = res
            if on_done:
                on_done(i, len(uniq))
    return out


if __name__ == "__main__":  # python contract_reader.py file.pdf
    import sys
    for path in sys.argv[1:]:
        with open(path, "rb") as fh:
            print(json.dumps(read_document(content=fh.read(), filename=path), ensure_ascii=False, indent=2))
