"""Mesin OCR server: PaddleOCR (PP-OCRv5) — menggantikan Tesseract sejak 2.0.2.

Satu pintu untuk semua OCR di backend:

* Absen OCR (form absensi harian)      → :func:`read_page` lalu :meth:`OcrPage.text_in` per sel tabel;
* Absen WA (stempel waktu di foto)     → :func:`read_text`;
* Rekap Permintaan (tabel kuota gambar) → :func:`read_words` (kata + posisi, format sama dengan Tesseract.js lama);
* memo Gateway & kontrak PDF hasil scan → :func:`read_text`.

Model dimuat sekali per proses (lazy) dan dipakai bergantian (kunci): predictor Paddle tidak aman dipakai paralel.
Model diunduh saat build Docker (``python -m app.core.ocr --warmup``) supaya server tidak butuh internet saat jalan.

Pengaturan (.env):
  OCR_MODEL=mobile        mobile (cepat, RAM ±0,6 GB) | server (lebih akurat, lebih lambat, RAM ±1,5 GB)
  OCR_THREADS=2           jumlah thread CPU untuk satu proses OCR
  OCR_MIN_SCORE=0.5       teks dengan keyakinan di bawah ini dibuang
  OCR_MKLDNN=true         oneDNN untuk CPU x86 (±4× lebih cepat); otomatis mati di ARM
  PADDLE_PDX_CACHE_HOME   folder model (default ~/.paddlex)
"""
from __future__ import annotations

import importlib.util
import io
import os
import re
import threading
import platform
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any, Iterable

from PIL import Image, ImageOps

os.environ.setdefault("PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK", "True")
os.environ.setdefault("FLAGS_logtostderr", "0")
os.environ.setdefault("GLOG_minloglevel", "2")

ENGINE_NAME = "PaddleOCR"
OCR_MODEL = (os.getenv("OCR_MODEL", "mobile").strip().lower() or "mobile")
if OCR_MODEL not in ("mobile", "server"):
    OCR_MODEL = "mobile"
OCR_THREADS = max(1, int(os.getenv("OCR_THREADS", "2") or 2))
try:
    OCR_MIN_SCORE = max(0.0, min(0.99, float(os.getenv("OCR_MIN_SCORE", "0.5") or 0.5)))
except ValueError:
    OCR_MIN_SCORE = 0.5
# oneDNN (MKLDNN) mempercepat CPU x86 ±4×. Hanya untuk x86_64; ARM (Oracle Ampere) memakai jalur biasa.
# Predictor oneDNN harus dipakai dari thread yang sama dengan pembuatnya → semua OCR lewat satu thread pekerja.
_X86 = platform.machine().lower() in ("x86_64", "amd64")
OCR_MKLDNN = _X86 and os.getenv("OCR_MKLDNN", "true").strip().lower() in ("1", "true", "yes", "ya")
DET_MODEL = f"PP-OCRv5_{OCR_MODEL}_det"
REC_MODEL = f"PP-OCRv5_{OCR_MODEL}_rec"

MAX_PIXELS = 40_000_000  # lindungi server dari gambar raksasa
MIN_WIDTH = 1000         # gambar kecil diperbesar dulu: teks kecil lebih terbaca
MAX_SIDE = 4000

_lock = threading.Lock()
_worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix="paddleocr")
_engine: Any = None
_init_error = ""


class OcrUnavailable(RuntimeError):
    """PaddleOCR belum terpasang / model gagal dimuat (pesan aman ditampilkan ke pengguna)."""


# ---------------------------------------------------------------------------
# Status & mesin
# ---------------------------------------------------------------------------
def installed() -> bool:
    """Paket paddleocr + paddlepaddle terpasang (cek ringan, tanpa memuat model)."""
    return importlib.util.find_spec("paddleocr") is not None and importlib.util.find_spec("paddle") is not None


def status(_lang: str = "") -> dict[str, Any]:
    """Keadaan OCR untuk panel status di UI. Bentuk sama dengan status Tesseract lama (installed/ok/message)."""
    base = {"engine": ENGINE_NAME, "model": OCR_MODEL, "lang": "multi", "langs": ["latin"]}
    if not installed():
        return {**base, "ok": False, "installed": False,
                "message": "PaddleOCR belum terpasang di server. Jalankan: pip install -r requirements.txt "
                           "(Docker: build ulang image) lalu mulai ulang server."}
    if _init_error:
        return {**base, "ok": False, "installed": True, "message": f"Model PaddleOCR gagal dimuat: {_init_error}"}
    return {**base, "ok": True, "installed": True, "message": ""}


def _get_engine() -> Any:
    global _engine, _init_error
    if _engine is not None:
        return _engine
    if not installed():
        raise OcrUnavailable("PaddleOCR belum terpasang di server.")
    try:
        import paddle  # noqa: F401  (memastikan paddlepaddle bisa dimuat)
        from paddleocr import PaddleOCR

        try:
            paddle.set_num_threads(OCR_THREADS)  # type: ignore[attr-defined]
        except Exception:  # noqa: BLE001 — tidak semua versi punya fungsi ini
            pass
        _engine = PaddleOCR(
            text_detection_model_name=DET_MODEL,
            text_recognition_model_name=REC_MODEL,
            use_doc_orientation_classify=False,
            use_doc_unwarping=False,
            use_textline_orientation=False,
            return_word_box=True,
            device="cpu",
            cpu_threads=OCR_THREADS,
            enable_mkldnn=OCR_MKLDNN,
        )
        _init_error = ""
        return _engine
    except Exception as exc:  # noqa: BLE001
        _init_error = str(exc)[:300]
        raise OcrUnavailable(f"Model PaddleOCR gagal dimuat: {_init_error}") from exc


def warmup() -> None:
    """Unduh & muat model (dipakai saat build Docker dan saat server mulai bila OCR_WARMUP=true)."""
    with _lock:
        _worker.submit(_get_engine).result()
    read_text(Image.new("RGB", (320, 80), "white"))


# ---------------------------------------------------------------------------
# Hasil baca
# ---------------------------------------------------------------------------
@dataclass
class Token:
    """Potongan teks (kata/tanda baca) dengan kotak (x0, y0, x1, y1) dalam koordinat gambar asli."""
    text: str
    x0: float
    y0: float
    x1: float
    y1: float
    score: float
    line: int

    @property
    def xc(self) -> float:
        return (self.x0 + self.x1) / 2

    @property
    def yc(self) -> float:
        return (self.y0 + self.y1) / 2


@dataclass
class OcrLine:
    text: str
    box: tuple[float, float, float, float]
    score: float
    tokens: list[Token] = field(default_factory=list)


@dataclass
class OcrPage:
    width: int
    height: int
    lines: list[OcrLine]

    @property
    def tokens(self) -> list[Token]:
        return [t for ln in self.lines for t in ln.tokens]

    def text_in(self, rect: tuple[int, int, int, int], whitelist: str = "") -> str:
        """Teks yang titik tengahnya ada di dalam kotak (mis. satu sel tabel). Baris dipisah spasi."""
        x0, y0, x1, y1 = rect
        by_line: dict[int, list[Token]] = {}
        for t in self.tokens:
            if x0 <= t.xc <= x1 and y0 <= t.yc <= y1:
                by_line.setdefault(t.line, []).append(t)
        parts = []
        for ln in sorted(by_line, key=lambda i: self.lines[i].box[1]):
            toks = sorted(by_line[ln], key=lambda t: t.x0)
            parts.append("".join(t.text for t in toks))
        text = re.sub(r"\s+", " ", " ".join(parts)).strip()
        if whitelist:
            allowed = set(whitelist)
            up = text if any(c.islower() for c in whitelist) else text.upper()
            text = re.sub(r"\s+", " ", "".join(c for c in up if c in allowed)).strip()
        return text

    def text(self) -> str:
        """Seluruh teks halaman: baris diurutkan atas→bawah, kiri→kanan (baris visual digabung)."""
        rows = group_rows([(ln.text, ln.box) for ln in self.lines])
        return "\n".join(" ".join(t for t, _ in row) for row in rows)

    def words(self) -> list[dict[str, Any]]:
        """Kata + posisi, format Tesseract.js ({text, bbox:{x0,y0,x1,y1}}) untuk parser tabel kuota."""
        out: list[dict[str, Any]] = []
        for ln in self.lines:
            cur: list[Token] = []

            def flush() -> None:
                if cur:
                    out.append({"text": "".join(x.text for x in cur), "confidence": round(min(x.score for x in cur) * 100, 1),
                                "bbox": {"x0": round(min(x.x0 for x in cur)), "y0": round(min(x.y0 for x in cur)),
                                         "x1": round(max(x.x1 for x in cur)), "y1": round(max(x.y1 for x in cur))}})
                    cur.clear()

            for t in ln.tokens:
                s = t.text
                if not s.strip():
                    flush()
                    continue
                if s[:1].isspace():
                    flush()
                cur.append(Token(s.strip(), t.x0, t.y0, t.x1, t.y1, t.score, t.line))
                if s[-1:].isspace():
                    flush()
            flush()
        return out


def group_rows(items: Iterable[tuple[str, tuple[float, float, float, float]]]) -> list[list[tuple[str, tuple[float, float, float, float]]]]:
    """Kelompokkan potongan teks per baris visual (pusat vertikal berdekatan), urut kiri→kanan."""
    arr = sorted(items, key=lambda it: (it[1][1] + it[1][3]) / 2)
    if not arr:
        return []
    heights = sorted(max(1.0, b[3] - b[1]) for _, b in arr)
    tol = heights[len(heights) // 2] * 0.6
    rows: list[list[tuple[str, tuple[float, float, float, float]]]] = []
    centers: list[float] = []
    for it in arr:
        yc = (it[1][1] + it[1][3]) / 2
        if rows and abs(yc - centers[-1]) <= tol:
            rows[-1].append(it)
            centers[-1] = sum((b[1] + b[3]) / 2 for _, b in rows[-1]) / len(rows[-1])
        else:
            rows.append([it])
            centers.append(yc)
    return [sorted(r, key=lambda it: it[1][0]) for r in rows]


# ---------------------------------------------------------------------------
# Membaca
# ---------------------------------------------------------------------------
def to_image(src: bytes | Image.Image) -> Image.Image:
    if isinstance(src, Image.Image):
        img = src
    else:
        try:
            img = Image.open(io.BytesIO(src))
            img.load()
        except Exception as exc:  # noqa: BLE001
            raise ValueError("Berkas bukan gambar yang bisa dibaca (PNG/JPEG/WebP).") from exc
    if img.width * img.height > MAX_PIXELS:
        raise ValueError("Gambar terlalu besar untuk dibaca.")
    img = ImageOps.exif_transpose(img) if not isinstance(src, Image.Image) else img
    if img.mode in ("RGBA", "LA", "P"):
        bg = Image.new("RGB", img.size, "white")
        rgba = img.convert("RGBA")
        bg.paste(rgba, mask=rgba.split()[-1])
        return bg
    return img.convert("RGB")


def read_page(src: bytes | Image.Image, *, min_score: float | None = None) -> OcrPage:
    """Deteksi + kenali semua teks di gambar. Koordinat hasil = koordinat gambar asli."""
    import numpy as np

    img = to_image(src)
    w, h = img.size
    scale = 1.0
    if w < MIN_WIDTH:
        scale = min(3.0, MIN_WIDTH / max(1, w))
    if max(w, h) * scale > MAX_SIDE:
        scale = MAX_SIDE / max(w, h)
    work = img if abs(scale - 1.0) < 1e-3 else img.resize((max(1, round(w * scale)), max(1, round(h * scale))), Image.LANCZOS)
    arr = np.ascontiguousarray(np.asarray(work)[:, :, ::-1])  # RGB → BGR (format OpenCV yang dipakai Paddle)
    thr = OCR_MIN_SCORE if min_score is None else min_score
    def run() -> Any:
        return _get_engine().predict(arr)

    with _lock:
        results = _worker.submit(run).result()
    lines: list[OcrLine] = []
    for res in results or []:
        texts = list(res.get("rec_texts") or [])
        scores = list(res.get("rec_scores") or [])
        boxes = res.get("rec_boxes")
        boxes = boxes.tolist() if hasattr(boxes, "tolist") else list(boxes or [])
        words = list(res.get("text_word") or [])
        wboxes = list(res.get("text_word_boxes") or [])
        for i, txt in enumerate(texts):
            sc = float(scores[i]) if i < len(scores) else 0.0
            if not str(txt).strip() or sc < thr or i >= len(boxes):
                continue
            bx = tuple(float(v) / scale for v in boxes[i][:4])
            idx = len(lines)
            toks: list[Token] = []
            wl = words[i] if i < len(words) else []
            wb = wboxes[i] if i < len(wboxes) else []
            wb = wb.tolist() if hasattr(wb, "tolist") else list(wb)
            if wl and len(wl) == len(wb):
                for t, b in zip(wl, wb):
                    toks.append(Token(str(t), b[0] / scale, b[1] / scale, b[2] / scale, b[3] / scale, sc, idx))
            else:
                toks.append(Token(str(txt), *bx, sc, idx))
            lines.append(OcrLine(str(txt), bx, sc, toks))  # type: ignore[arg-type]
    return OcrPage(w, h, lines)


def read_text(src: bytes | Image.Image, *, min_score: float | None = None) -> str:
    """Seluruh teks gambar (pengganti pytesseract.image_to_string)."""
    return read_page(src, min_score=min_score).text()


def read_words(src: bytes | Image.Image) -> dict[str, Any]:
    """Untuk tabel kuota Rekap Permintaan: {words, width, height, text} — sama dengan hasil OCR Tesseract.js lama."""
    page = read_page(src, min_score=0.3)
    return {"words": page.words(), "width": page.width, "height": page.height, "text": page.text(), "engine": ENGINE_NAME}


if __name__ == "__main__":  # pragma: no cover — dipakai Dockerfile
    import sys

    if "--warmup" in sys.argv:
        warmup()
        print(f"{ENGINE_NAME} siap: {DET_MODEL} + {REC_MODEL}")
