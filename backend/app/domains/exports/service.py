"""Ekspor Excel/PDF untuk Master Data, BPJS, PKWT, PKHL (baris terpilih)."""
from __future__ import annotations

from datetime import datetime
from io import BytesIO
from typing import Any

from fastapi import HTTPException
from fastapi.responses import Response

from app.core import dbcompat as dbapi
from app.core.database import db
from app.domains.auth.service import _wib_tz, site_allowed, write_audit
from app.domains.documents.common import pkhl_info_map, pkwt_info_map
from app.domains.employees.profile import mask_field

# ---------------------------------------------------------------------------
# V52 — Ekspor Excel / PDF untuk Master Data, BPJS, PKWT, PKHL (baris dipilih dari dashboard)
# ---------------------------------------------------------------------------
EXPORT_SCOPE_MENU = {"employees": "employees", "bpjs": "bpjs", "pkwt": "pkwt", "pkhl": "pkhl"}
EXPORT_TITLES = {"employees": "Master Data Karyawan", "bpjs": "Data Nomor BPJS", "pkwt": "Data PKWT", "pkhl": "Data PKHL"}
EXPORT_MAX_ROWS = 5000


def _export_dataset(scope: str, ids: list[str], full: bool, actor: dict[str, Any] | None = None) -> tuple[list[str], list[list[str]], list[float]]:
    """Kembalikan (judul kolom, baris, bobot lebar) menurut urutan ids. Data penting disamarkan kecuali full=True."""
    sens = (lambda f, v: str(v or "")) if full else (lambda f, v: mask_field(f, v))
    fmt_time = lambda v: (datetime.fromisoformat(v).astimezone(_wib_tz()).strftime("%d/%m/%Y %H:%M") if v else "")
    with db() as conn:
        by_id: dict[str, dbapi.Row] = {}
        for i in range(0, len(ids), 400):
            chunk = ids[i:i + 400]
            marks = ",".join("?" * len(chunk))
            for r in conn.execute(f"SELECT * FROM employees WHERE id IN ({marks})", chunk):
                if site_allowed(actor, r["site_name"]):
                    by_id[r["id"]] = r
        pkwt = pkwt_info_map(conn) if scope == "pkwt" else {}
        pkhl = pkhl_info_map(conn) if scope == "pkhl" else {}
    rows_src = [by_id[i] for i in ids if i in by_id]
    base_head = ["No", "Nama", "NIK", "No. HP", "Perusahaan", "Site", "Posisi", "Status"]
    def base(n: int, r: dbapi.Row) -> list[str]:
        return [str(n), r["employee_name"] or "", sens("nik", r["nik"]), sens("phone_number", r["phone_number"]), r["company_name"] or "",
                r["site_name"] or "", r["employment_type"] or "", r["employment_status"] or ""]
    out: list[list[str]] = []
    if scope == "employees":
        head = base_head + ["Bank", "No. Rekening", "Pemilik Rekening", "No. BPJS", "Mulai bekerja", "Diperbarui"]
        for n, r in enumerate(rows_src, 1):
            out.append(base(n, r) + [r["bank_name"] or "", sens("bank_account_number", r["bank_account_number"]), r["bank_account_holder"] or "",
                                     sens("bpjs_number", r["bpjs_number"]), r["join_date"] or "", fmt_time(r["updated_at"])])
        weights = [3, 14, 12, 10, 12, 9, 7, 6, 7, 11, 12, 11, 8, 9]
    elif scope == "bpjs":
        head = base_head + ["Nomor BPJS (KPJ)", "Status BPJS", "Diperbarui"]
        for n, r in enumerate(rows_src, 1):
            out.append(base(n, r) + [sens("bpjs_number", r["bpjs_number"]) or "Tidak ada nomor BPJS", r["bpjs_status"] or "", fmt_time(r["updated_at"])])
        weights = [3, 15, 13, 11, 13, 10, 7, 6, 12, 7, 10]
    elif scope == "pkwt":
        head = base_head + ["Nomor PKWT", "Masa berlaku", "Link PKWT", "Jumlah kontrak", "Diperbarui"]
        for n, r in enumerate(rows_src, 1):
            c = (pkwt.get(r["id"]) or {}).get("current")
            period = f"{c['start_date'] or '?'} s.d. {c['end_date'] or '?'}" if c else ""
            out.append(base(n, r) + [(c or {}).get("contract_number", ""), period,
                                     ((c["link_url"] or (c["original_name"] + " (PDF)")) if c else "") or "Tidak ada data PKWT",
                                     str((pkwt.get(r["id"]) or {}).get("count", 0)), fmt_time(c["updated_at"]) if c else ""])
        weights = [3, 13, 12, 10, 11, 9, 7, 6, 9, 11, 20, 5, 9]
    else:
        head = base_head + ["Nomor PKHL", "Masa berlaku", "Link / Dokumen PKHL", "Diperbarui"]
        for n, r in enumerate(rows_src, 1):
            d = (pkhl.get(r["id"]) or {}).get("current")
            label = (d["link_url"] or ((d["contract_number"] or d["original_name"] or "PDF tersimpan") + " (PDF)")) if d else ""
            period = f"{d['valid_from'] or '?'} s.d. {d['valid_until'] or '?'}" if d else ""
            out.append(base(n, r) + [(d or {}).get("contract_number", ""), period, label or "Tidak ada data PKHL", fmt_time(d["created_at"]) if d else ""])
        weights = [3, 13, 12, 10, 11, 9, 7, 6, 9, 11, 20, 9]
    return head, out, weights

def _export_xlsx(title: str, subtitle: str, head: list[str], rows: list[list[str]], weights: list[float]) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter
    wb = Workbook(); ws = wb.active; ws.title = "Data"
    ws["A1"] = title; ws["A1"].font = Font(bold=True, size=14)
    ws["A2"] = subtitle; ws["A2"].font = Font(italic=True, color="666666", size=9)
    thin = Side(style="thin", color="CBD5E1")
    for c, h in enumerate(head, 1):
        cell = ws.cell(row=4, column=c, value=h)
        cell.font = Font(bold=True, color="FFFFFF"); cell.fill = PatternFill("solid", fgColor="1F4E79")
        cell.alignment = Alignment(vertical="center", wrap_text=True); cell.border = Border(top=thin, bottom=thin, left=thin, right=thin)
    for r, row in enumerate(rows, 5):
        for c, v in enumerate(row, 1):
            cell = ws.cell(row=r, column=c, value=v)
            cell.number_format = "@"  # teks: NIK / No. HP / rekening tidak menjadi angka ilmiah
            cell.alignment = Alignment(vertical="top", wrap_text=True); cell.border = Border(top=thin, bottom=thin, left=thin, right=thin)
            if isinstance(v, str) and v.startswith("https://"):
                cell.hyperlink = v; cell.font = Font(color="0563C1", underline="single")
    total = sum(weights)
    for c, w in enumerate(weights, 1):
        ws.column_dimensions[get_column_letter(c)].width = max(5, round(w / total * 150))
    ws.freeze_panes = "A5"
    ws.auto_filter.ref = f"A4:{get_column_letter(len(head))}{max(4, 4 + len(rows))}"
    ws.page_setup.orientation = "landscape"; ws.page_setup.fitToWidth = 1; ws.page_setup.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    buf = BytesIO(); wb.save(buf)
    return buf.getvalue()


def _pdf_text(s: str) -> bytes:
    return str(s).encode("cp1252", "replace").replace(b"\\", b"\\\\").replace(b"(", b"\\(").replace(b")", b"\\)")


def _export_pdf(title: str, subtitle: str, head: list[str], rows: list[list[str]], weights: list[float]) -> bytes:
    """PDF tabel A4 lanskap tanpa pustaka tambahan (font Helvetica bawaan PDF). Kepala tabel diulang di tiap halaman."""
    W, H, M = 842.0, 595.0, 28.0
    fs, lead, pad, max_lines = 7.0, 8.6, 3.0, 4
    cw = 0.54 * fs  # perkiraan lebar rata-rata karakter Helvetica (sedikit berlebih agar teks tidak keluar kolom)
    usable = W - 2 * M; tot = sum(weights); cols = [usable * w / tot for w in weights]
    def wrap(text: str, width: float) -> list[str]:
        per = max(1, int((width - 2 * pad) / cw)); lines: list[str] = []
        for para in str(text).split("\n"):
            cur = ""
            for word in para.split(" "):
                while len(word) > per:  # token panjang (link) dipotong per karakter
                    if cur: lines.append(cur); cur = ""
                    lines.append(word[:per]); word = word[per:]
                if not cur: cur = word
                elif len(cur) + 1 + len(word) <= per: cur += " " + word
                else: lines.append(cur); cur = word
            lines.append(cur)
        if len(lines) > max_lines:
            lines = lines[:max_lines]; lines[-1] = lines[-1][:max(0, per - 3)] + "..."
        return lines
    pages: list[list[bytes]] = []
    cur: list[bytes] = []; y = 0.0
    def new_page(first: bool):
        nonlocal cur, y
        cur = []; pages.append(cur)
        y = H - M
        if first:
            cur.append(b"BT /F2 13 Tf %.1f %.1f Td (" % (M, y - 10) + _pdf_text(title) + b") Tj ET\n")
            cur.append(b"BT /F1 7.5 Tf 0.4 g %.1f %.1f Td (" % (M, y - 23) + _pdf_text(subtitle) + b") Tj ET 0 g\n")
            y -= 34
        draw_row(head, True)
    def draw_row(cells: list[str], header: bool, zebra: bool = False):
        nonlocal y
        wrapped = [wrap(c, cols[i]) for i, c in enumerate(cells)]
        h = max(len(w) for w in wrapped) * lead + 2 * pad
        x = M
        if header: cur.append(b"0.12 0.31 0.47 rg %.1f %.1f %.1f %.1f re f 1 g\n" % (M, y - h, usable, h))
        elif zebra: cur.append(b"0.95 0.96 0.98 rg %.1f %.1f %.1f %.1f re f 0 g\n" % (M, y - h, usable, h))
        font = b"/F2" if header else b"/F1"
        for i, lines in enumerate(wrapped):
            for j, ln in enumerate(lines):
                cur.append(b"BT " + font + b" %.1f Tf %.1f %.1f Td (" % (fs, x + pad, y - pad - fs - j * lead + 1.5) + _pdf_text(ln) + b") Tj ET\n")
            x += cols[i]
        cur.append(b"0 g 0.8 0.84 0.89 RG 0.4 w %.1f %.1f m %.1f %.1f l S\n" % (M, y - h, M + usable, y - h))
        y -= h
    new_page(True)
    for n, row in enumerate(rows):
        est = max(len(wrap(c, cols[i])) for i, c in enumerate(row)) * lead + 2 * pad
        if y - est < M + 14: new_page(False)
        draw_row(row, False, n % 2 == 1)
    if not rows:
        cur.append(b"BT /F1 9 Tf %.1f %.1f Td (Tidak ada data.) Tj ET\n" % (M, y - 16))
    total_pages = len(pages)
    objs: list[bytes] = []
    def add(b: bytes) -> int: objs.append(b); return len(objs)
    add(b"<< /Type /Catalog /Pages 2 0 R >>"); add(b"")  # 1 catalog, 2 pages (diisi belakangan)
    f1 = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
    f2 = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>")
    kids = []
    for i, content in enumerate(pages, 1):
        content.append(b"BT /F1 7 Tf 0.4 g %.1f %.1f Td (" % (W - M - 80, 14) + _pdf_text(f"Halaman {i} dari {total_pages}") + b") Tj ET\n")
        stream = b"".join(content)
        cid = add(b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream")
        kids.append(add(b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 %.0f %.0f] /Resources << /Font << /F1 %d 0 R /F2 %d 0 R >> >> /Contents %d 0 R >>" % (W, H, f1, f2, cid)))
    objs[1] = b"<< /Type /Pages /Kids [" + b" ".join(b"%d 0 R" % k for k in kids) + b"] /Count %d >>" % len(kids)
    out = bytearray(b"%PDF-1.4\n"); offsets = []
    for n, body in enumerate(objs, 1):
        offsets.append(len(out)); out += b"%d 0 obj\n" % n + body + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1) + b"".join(b"%010d 00000 n \n" % o for o in offsets)
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, xref)
    return bytes(out)


def mask_value(value: Any) -> str:
    text = str(value or "")
    if not text:
        return ""
    return "••••" if len(text) <= 4 else "•" * min(8, len(text) - 4) + text[-4:]


def _export_response(actor: dict[str, Any], scope: str, ids: list[str], fmt: str, full: bool, request_id: str = "") -> Response:
    head, rows, weights = _export_dataset(scope, ids, full, actor)
    if not rows:
        raise HTTPException(status_code=404, detail="Data tidak ditemukan.")
    now = datetime.now(_wib_tz())
    title = EXPORT_TITLES[scope]
    subtitle = (f"Diekspor {now.strftime('%d/%m/%Y %H:%M')} WIB oleh {actor.get('username') or '-'} · {len(rows)} baris · "
                + ("data penting lengkap" if full else "data penting disamarkan") + (f" · persetujuan {request_id[:8]}" if request_id else ""))
    with db() as conn:
        write_audit(conn, actor, "data_exported", {"scope": scope, "format": fmt, "rows": len(rows), "full": full,
                    **({"request": request_id} if request_id else {})})
    body = _export_xlsx(title, subtitle, head, rows, weights) if fmt == "xlsx" else _export_pdf(title, subtitle, head, rows, weights)
    name = f"{title.replace(' ', '-')}-{now.strftime('%Y%m%d-%H%M')}.{fmt}"
    media = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" if fmt == "xlsx" else "application/pdf"
    return Response(content=body, media_type=media, headers={"Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "no-store"})
