"""V59 — Pembaca memo peakseason Gateway (pengganti pembaca memo GW.html yang memakai Claude milik claude.ai).

Alur (server):
  1. Ambil teks: PDF berteks dibaca seperti pembaca PKHL (contract_reader.extract_text, OCR otomatis bila PDF hasil scan);
     JPG/PNG dibaca dengan OCR (PaddleOCR); .txt dibaca apa adanya.
  2. Urai: bila CLAUDE_API_KEY tersedia, teks dikirim ke Claude dengan prompt yang sama seperti GW.html (MEMO_PROMPT);
     bila tidak (atau gagal), dipakai pengurai aturan di bawah. Hasil selalu berbentuk JSON memo GW.html dan
     DITAMPILKAN DI FORMULIR untuk dicek pengguna sebelum disimpan (tidak pernah langsung disimpan).
Modul ini murni (tidak membaca database).
"""
from __future__ import annotations

import re
from datetime import date
from typing import Any

# Prompt identik dengan GW.html (memoRead → sample.json)
MEMO_PROMPT = """Anda membaca HR memo harga dari mitra logistik (Indonesia) tentang tarif peak season harian untuk tenaga outsourcing.
Ekstrak datanya dan balas HANYA dengan JSON valid, tanpa teks lain, dengan bentuk:
{"nomor":"nomor memo","perihal":"perihal","tujuan":"tujuan, contoh Peak Season 11.11","periods":[{"label":"nama periode, contoh Peakseason 11.11","mulai":"YYYY-MM-DD","selesai":"YYYY-MM-DD","tarif":[{"status":"PHL Pagi","basic":130000,"tambahan":60000,"total":190000}]}]}
Aturan: satu objek di "periods" untuk setiap periode berbeda dalam memo (misalnya pra peakseason dan peakseason). Setiap baris tabel tarif ("PHL Pagi","PHL Malam/Sore","Reguler Pagi","Reguler Malam") menjadi satu objek di "tarif". Semua angka berupa bilangan bulat rupiah tanpa titik. Jika "total" tidak tertulis, hitung basic + tambahan. Tahun dan bulan diambil dari memo. Jangan menebak angka yang tidak terlihat; bila tidak terbaca isi 0."""

MAX_BYTES = 15 * 1024 * 1024
BULAN = {"januari": 1, "jan": 1, "februari": 2, "feb": 2, "maret": 3, "mar": 3, "april": 4, "apr": 4, "mei": 5, "juni": 6, "jun": 6,
         "juli": 7, "jul": 7, "agustus": 8, "agu": 8, "agt": 8, "aug": 8, "september": 9, "sep": 9, "sept": 9, "oktober": 10, "okt": 10,
         "oct": 10, "november": 11, "nov": 11, "nopember": 11, "desember": 12, "des": 12, "dec": 12}
_BL = "|".join(sorted(BULAN, key=len, reverse=True))


class MemoError(Exception):
    pass


def extract_text(content: bytes, filename: str = "", extract_pdf: Any = None) -> tuple[str, str]:
    """(teks, metode): metode 'text' | 'ocr' | 'txt'."""
    if not content:
        raise MemoError("File kosong.")
    if len(content) > MAX_BYTES:
        raise MemoError("Ukuran file memo melebihi 15 MB.")
    name = (filename or "").lower()
    if content.startswith(b"%PDF-"):
        if extract_pdf is None:
            from app.domains.documents import contract_reader
            extract_pdf = contract_reader.extract_text
        try:
            return extract_pdf(content)
        except Exception as exc:
            raise MemoError(f"PDF memo tidak terbaca: {getattr(exc, 'args', [exc])[0]}")
    if content.startswith(b"\xff\xd8\xff") or content.startswith(b"\x89PNG\r\n\x1a\n"):
        from app.core import ocr as core_ocr

        if not core_ocr.installed():
            raise MemoError("OCR belum terpasang di server (PaddleOCR). Isi memo secara manual.")
        try:
            txt = core_ocr.read_text(content)
        except (core_ocr.OcrUnavailable, ValueError) as exc:
            raise MemoError(f"Foto memo tidak terbaca: {exc}")
        if not txt.strip():
            raise MemoError("Teks pada foto memo tidak terbaca. Coba foto yang lebih jelas, atau isi manual.")
        return txt, "ocr"
    if name.endswith(".txt") or not re.search(rb"[\x00-\x08\x0e-\x1f]", content[:2000]):
        return content.decode("utf-8", "replace"), "txt"
    raise MemoError("Format memo harus PDF, JPG, PNG, atau TXT.")


# ---------------------------------------------------------------------------------------------
# Pengurai aturan (dipakai bila Claude API tidak dikonfigurasi)
# ---------------------------------------------------------------------------------------------
def _num(s: str) -> int:
    s = re.sub(r"[^\d,.]", "", s or "")
    s = re.sub(r"[.,](?=\d{3}(\D|$))", "", s)
    s = re.sub(r"[.,]\d{1,2}$", "", s)
    return int(s) if s.isdigit() else 0


def _d(y: int, m: int, d: int) -> str:
    try:
        return date(y, m, d).isoformat()
    except ValueError:
        return ""


def find_periods(text: str) -> list[dict[str, Any]]:
    """Rentang tanggal: '10-13 November 2026', '10 November 2026 s/d 13 November 2026', '10/11/2026 - 13/11/2026'."""
    out: list[dict[str, Any]] = []
    pats = [
        (rf"(\d{{1,2}})\s*({_BL})\.?\s*(\d{{4}})\s*(?:-|–|—|s\.?\s*/?\s*d\.?|sampai(?:\s+dengan)?|hingga)\s*(\d{{1,2}})\s*({_BL})\.?\s*(\d{{4}})",
         lambda m: (_d(int(m[3]), BULAN[m[2].lower()], int(m[1])), _d(int(m[6]), BULAN[m[5].lower()], int(m[4])))),
        (rf"(\d{{1,2}})\s*({_BL})?\.?\s*(?:-|–|—|s\.?\s*/?\s*d\.?|sampai(?:\s+dengan)?|hingga)\s*(\d{{1,2}})\s*({_BL})\.?\s*(\d{{4}})",
         lambda m: (_d(int(m[5]), BULAN[(m[2] or m[4]).lower()], int(m[1])), _d(int(m[5]), BULAN[m[4].lower()], int(m[3])))),
        (r"(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\s*(?:-|–|—|s\.?\s*/?\s*d\.?|sampai(?:\s+dengan)?|hingga)\s*(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})",
         lambda m: (_d(int(m[3]), int(m[2]), int(m[1])), _d(int(m[6]), int(m[5]), int(m[4])))),
    ]
    taken: list[tuple[int, int]] = []
    for pat, conv in pats:
        for m in re.finditer(pat, text, re.I):
            if any(a <= m.start() < b for a, b in taken):
                continue
            a, b = conv(m)
            if not a or not b or b < a:
                continue
            taken.append((m.start(), m.end()))
            line_start = text.rfind("\n", 0, m.start()) + 1
            before = text[line_start:m.start()]
            label = re.sub(r"(?i)\b(periode|tanggal|tgl|berlaku|mulai|:)\b", " ", before)
            label = re.sub(r"[\s:,(\-–]+", " ", label).strip(" .-:")[:60]
            out.append({"label": label, "mulai": a, "selesai": b, "pos": m.start()})
    out.sort(key=lambda x: x["pos"])
    # buang duplikat rentang yang sama
    uniq: list[dict[str, Any]] = []
    for p in out:
        if not any(q["mulai"] == p["mulai"] and q["selesai"] == p["selesai"] for q in uniq):
            uniq.append(p)
    return uniq


ROW_RE = re.compile(r"(?im)^.*?\b(PHL|REG(?:ULER)?)\b[^\n\d]*?\b(PAGI|MALAM|SORE|NIGHT)\b(?:\s*/\s*(?:SORE|MALAM))?(.*)$")


def find_rates(text: str) -> list[dict[str, Any]]:
    out = []
    for m in ROW_RE.finditer(text):
        kind = "Reguler" if m.group(1).upper().startswith("REG") else "PHL"
        shift = "Pagi" if m.group(2).upper() == "PAGI" else "Malam/Sore"
        nums = [_num(x) for x in re.findall(r"(?:Rp\.?\s*)?\d{1,3}(?:[.,]\d{3})+|\d{5,7}", m.group(3))]
        nums = [n for n in nums if n >= 1000]
        if not nums:
            continue
        basic = tambahan = total = 0
        if len(nums) >= 3:
            basic, tambahan, total = nums[0], nums[1], nums[2]
        elif len(nums) == 2:
            basic, total = (nums[0], nums[1]) if nums[1] > nums[0] else (nums[0], nums[0] + nums[1])
            tambahan = total - basic
        else:
            total = nums[0]
        out.append({"status": f"{kind} {shift}", "basic": basic, "tambahan": tambahan, "total": total or basic + tambahan, "pos": m.start()})
    return out


def parse_memo(text: str) -> dict[str, Any]:
    """Urai memo menjadi JSON bentuk GW.html (lihat MEMO_PROMPT). Hasil harus dicek pengguna."""
    t = (text or "").replace("\r", "")
    g = lambda pat: (re.search(pat, t, re.I | re.M) or [None, ""])[1]
    nomor = g(r"^\s*No(?:mor)?\.?\s*(?:Memo)?\s*:\s*([^\n]+?)\s*$").strip()
    perihal = g(r"^\s*(?:Perihal|Hal)\s*:\s*([^\n]+?)\s*$").strip()
    tujuan = g(r"\b(Peak\s*Season[^\n,.;]*)").strip()
    periods = find_periods(t)
    rates = find_rates(t)
    out_p = []
    for i, p in enumerate(periods[:2]):
        nxt = periods[i + 1]["pos"] if i + 1 < len(periods) else 10 ** 9
        mine = [r for r in rates if p["pos"] <= r["pos"] < nxt] or (rates if len(periods) == 1 else [])
        # baris tarif sebelum periode pertama (tabel di atas tanggal) → milik periode pertama bila hanya satu periode
        if not mine and i == 0:
            mine = [r for r in rates if r["pos"] < p["pos"]]
        out_p.append({"label": p["label"] or tujuan or "Peakseason", "mulai": p["mulai"], "selesai": p["selesai"],
                      "tarif": [{k: r[k] for k in ("status", "basic", "tambahan", "total")} for r in mine]})
    return {"nomor": nomor, "perihal": perihal, "tujuan": tujuan, "periods": out_p}


def parse_claude_json(raw: str) -> dict[str, Any]:
    import json
    s = (raw or "").strip()
    s = re.sub(r"^```(?:json)?|```$", "", s, flags=re.M).strip()
    a, b = s.find("{"), s.rfind("}")
    if a < 0 or b < a:
        raise MemoError("Jawaban Claude bukan JSON.")
    j = json.loads(s[a:b + 1])
    if not isinstance(j, dict):
        raise MemoError("Jawaban Claude bukan objek JSON.")
    j.setdefault("periods", [])
    return j
