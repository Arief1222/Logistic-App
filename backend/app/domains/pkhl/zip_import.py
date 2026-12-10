"""Impor PKHL harian dari ZIP (folder = NIK) + Master Data otomatis + lampiran."""
from __future__ import annotations

import contextvars
import json
import os
import re
import shutil
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable

from fastapi import HTTPException

from app.core import dbcompat as dbapi
from app.core.config import DATA_DIR, MAX_FILE_BYTES, PKHL_DIR
from app.core.database import db, utc_now
from app.core.files import normalize_identity
from app.domains.approvals.service import CHANGE_HANDLERS, IMPORT_SCOPE_MENU
from app.domains.auth.service import _json_dict, site_allowed, write_audit
from app.domains.documents import contract_reader
from app.domains.documents.reader import CONTRACT_READER_WORKERS
from app.domains.employees.profile import EMPLOYEE_PROFILE_FIELDS
from app.domains.employees.records import _find_same_doc, record_history
from app.domains.jobs.service import V59_PERIODIC
from app.domains.pkhl import zip_reader as _pz
from app.domains.pkhl.service import _add_pkhl_document
from app.domains.projects.module_store import _valid_date_text, canonical_site, find_blacklisted, normalize_site

PKHL_ZIP_MAX_MB = max(1, int(os.getenv("PKHL_ZIP_MAX_MB", "200")))
PKHL_ZIP_MAX_FILES = max(10, int(os.getenv("PKHL_ZIP_MAX_FILES", "2000")))
PKHL_STAGING_DIR = (DATA_DIR / "pkhl_staging").resolve()
PKHL_ATTACH_DIR = (PKHL_DIR / "lampiran").resolve()
PKHL_STAGING_HOURS = 24          # pratinjau yang tidak diajukan dihapus setelah sekian jam
ZIP_SOURCE = "Impor ZIP PKHL"
ATTACH_KIND_LABEL = {"ktp": "KTP", "foto_masuk": "Foto Masuk", "surat_pernyataan": "Surat Pernyataan",
                     "perjanjian_bersama": "Perjanjian Bersama", "lain": "Lampiran lain"}
STATUS_LABEL = {"new_employee": "Karyawan baru", "new_pkhl": "PKHL baru", "completed": "Dilengkapi", "duplicate": "Duplikat",
                "conflict": "Konflik", "error": "Error"}
# progres job yang sedang menjalankan apply (dipakai _run_change saat dipanggil dari job)
_PKHL_PROGRESS: contextvars.ContextVar[Any] = contextvars.ContextVar("pkhl_zip_progress", default=None)
IMPORT_SCOPE_MENU["pkhl_zip"] = "pkhl"


def _mask_nik(v: Any) -> str:
    s = re.sub(r"\D", "", str(v or ""))
    return (s[:4] + "•" * (len(s) - 8) + s[-4:]) if len(s) > 8 else ("•" * len(s) if s else "")


def _mask_tail(v: Any, keep: int = 3) -> str:
    s = str(v or "")
    return ("•" * max(0, len(s) - keep) + s[-keep:]) if s else ""


def _registered_site(conn: dbapi.Connection, name: str) -> str:
    """Nama site terdaftar (ejaan tersimpan) atau "" — TIDAK membuat site baru."""
    n = normalize_site(name)
    if not n:
        return ""
    r = conn.execute("SELECT name FROM employee_sites WHERE normalized_name=?", (n.casefold(),)).fetchone()
    return r["name"] if r else ""


def _staging(token: str) -> Path:
    if not re.fullmatch(r"[0-9a-f]{32}", token or ""):
        raise HTTPException(status_code=400, detail="Token pratinjau tidak valid.")
    p = (PKHL_STAGING_DIR / token).resolve()
    if PKHL_STAGING_DIR not in p.parents:
        raise HTTPException(status_code=400, detail="Token pratinjau tidak valid.")
    return p


def _load_manifest(token: str) -> dict[str, Any]:
    p = _staging(token) / "manifest.json"
    if not p.is_file():
        raise HTTPException(status_code=410, detail="Pratinjau sudah kedaluwarsa atau dihapus. Unggah ulang ZIP.")
    return json.loads(p.read_text(encoding="utf-8"))


def discard_pkhl_staging(token: str) -> None:
    try:
        shutil.rmtree(_staging(token), ignore_errors=True)
    except HTTPException:
        pass


# ---------------------------------------------------------------------------------------------
# Rencana: cocokkan baris hasil baca dengan Master Data (dipakai pratinjau, ajukan, dan terapkan)
# ---------------------------------------------------------------------------------------------
EMP_FILL_FIELDS = {"phone": "phone_number", "address": "address", "date_of_birth": "date_of_birth", "gender": "gender",
                   "place_of_birth": "place_of_birth", "bank_name": "bank_name", "bank_account_number": "bank_account_number",
                   "bank_account_holder": "bank_account_holder"}
DIFF_LABEL = {"phone_number": "No. HP", "bank_account_number": "No. rekening", "bank_name": "Bank",
              "bank_account_holder": "Nama pemilik rekening", "address": "Alamat", "date_of_birth": "Tanggal lahir"}


def plan_pkhl_zip(conn: dbapi.Connection, rows: list[dict[str, Any]], actor: dict[str, Any] | None,
                  sites: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    sites = sites or {}
    out: list[dict[str, Any]] = []
    for r in rows:
        p = {k: r.get(k) for k in ("key", "folder", "nik", "status", "reason", "warnings", "issues", "data", "files")}
        p["warnings"] = list(r.get("warnings") or [])
        p["fill"], p["diffs"] = [], []
        d = r.get("data") or {}
        if p["status"] in ("error", "conflict"):
            out.append(p)
            continue
        emp = conn.execute("SELECT * FROM employees WHERE nik=? AND nik<>''", (p["nik"],)).fetchone()
        pdf_site = d.get("site") or ""
        chosen = sites.get(r["key"])
        if emp is None:
            black = find_blacklisted(conn, d.get("name", ""), p["nik"])
            if black:
                p["status"], p["reason"] = "conflict", f"Berstatus BLACKLIST ({black['status_note'] or 'tanpa keterangan'}) — tidak diproses"
                out.append(p)
                continue
            if not d.get("name"):
                p["status"], p["reason"] = "error", "Nama tidak terbaca dari kontrak"
                out.append(p)
                continue
            reg = _registered_site(conn, pdf_site)
            if isinstance(chosen, dict) and chosen.get("name"):
                site_name = normalize_site(chosen["name"])
                p["site_choice"] = {"name": site_name, "create": bool(chosen.get("create")) and not _registered_site(conn, site_name)}
                reg = _registered_site(conn, site_name) or (site_name if p["site_choice"]["create"] else "")
            p["site"] = reg
            p["site_registered"] = bool(reg)
            if not reg:
                p["warnings"].append(f"Site belum terdaftar: “{pdf_site or '-'}”. Pilih site sebelum diterapkan.")
            elif actor is not None and not site_allowed(actor, reg):
                p["status"], p["reason"] = "conflict", "Site di luar akses akun Anda"
                out.append(p)
                continue
            p["status"] = "new_employee"
            out.append(p)
            continue
        p["employee_id"], p["employee_name"], p["site"], p["site_registered"] = emp["id"], emp["employee_name"], emp["site_name"], True
        if actor is not None and not site_allowed(actor, emp["site_name"]):
            p["status"], p["reason"] = "conflict", "Karyawan di luar site akun Anda"
            out.append(p)
            continue
        if emp["employment_type"] != "PHL":
            p["status"], p["reason"] = "conflict", f"NIK terdaftar sebagai {emp['employment_type']}, bukan PHL — PKHL tidak ditambahkan"
            out.append(p)
            continue
        if "employment_status" in emp.keys() and (emp["employment_status"] or "") == "blacklist":
            p["status"], p["reason"] = "conflict", "Karyawan berstatus BLACKLIST — tidak diproses"
            out.append(p)
            continue
        if pdf_site and normalize_site(pdf_site).casefold() != (emp["site_name"] or "").casefold():
            p["warnings"].append(f"Site di PDF “{pdf_site}” berbeda dengan Master Data “{emp['site_name'] or '-'}” (Master Data tidak diubah)")
        kontrak = (r.get("files") or {}).get("kontrak") or {}
        same = _find_same_doc(conn, "pkhl", emp["id"], sha=kontrak.get("sha256", ""), number=d.get("number", ""))
        if same:
            p["status"], p["reason"], p["existing_id"] = "duplicate", "PKHL ini sudah tersimpan (file atau nomor sama) — dilewati", same["id"]
            out.append(p)
            continue
        for src, col in EMP_FILL_FIELDS.items():
            new = str(d.get(src) or "").strip()
            old = str(emp[col] or "").strip() if col in emp.keys() else ""
            if not new:
                continue
            if not old:
                p["fill"].append(col)
            elif re.sub(r"\W", "", new).casefold() != re.sub(r"\W", "", old).casefold() and col in DIFF_LABEL:
                p["diffs"].append(col)
        if p["diffs"]:
            p["warnings"].append("Berbeda dengan Master Data (tidak ditimpa): " + ", ".join(DIFF_LABEL[c] for c in p["diffs"]))
        p["status"] = "completed" if p["fill"] else "new_pkhl"
        out.append(p)
    return out


def _summary(plan: list[dict[str, Any]]) -> dict[str, int]:
    s = {k: 0 for k in STATUS_LABEL}
    for p in plan:
        s[p["status"]] = s.get(p["status"], 0) + 1
    s["site_unregistered"] = sum(1 for p in plan if p["status"] == "new_employee" and not p.get("site_registered"))
    s["attachments"] = sum(len([k for k in (p.get("files") or {}) if k != "kontrak"]) for p in plan
                           if p["status"] in ("new_employee", "new_pkhl", "completed"))
    return s


def public_plan_row(p: dict[str, Any]) -> dict[str, Any]:
    """Baris pratinjau untuk UI — NIK, HP & rekening disamarkan."""
    d = p.get("data") or {}
    return {"key": p["key"], "nik": _mask_nik(p.get("nik") or p.get("folder")), "folder_ok": bool(p.get("nik")),
            "name": d.get("name") or p.get("employee_name") or "", "employee_name": p.get("employee_name") or "",
            "site_pdf": d.get("site") or "", "site": p.get("site") or "", "site_registered": bool(p.get("site_registered")),
            "site_choice": p.get("site_choice"), "work_date": d.get("work_date") or "", "number": d.get("number") or "",
            "daily_wage": d.get("daily_wage"), "hours": d.get("hours") or "",
            "status": p["status"], "status_label": STATUS_LABEL.get(p["status"], p["status"]), "reason": p.get("reason") or "",
            "warnings": p.get("warnings") or [], "issues": p.get("issues") or [],
            "fill": [DIFF_LABEL.get(c, c.replace("_", " ")) for c in p.get("fill") or []],
            "phone": _mask_tail(d.get("phone"), 3), "bank_name": d.get("bank_name") or "",
            "bank_account_number": _mask_tail(d.get("bank_account_number"), 4),
            "attachments": [{"kind": (k if ":" not in k else "lain"), "label": ATTACH_KIND_LABEL.get(k, "Kontrak" if k == "kontrak" else k),
                             "name": v.get("name"), "size": v.get("size")} for k, v in (p.get("files") or {}).items()]}


# ---------------------------------------------------------------------------------------------
# Pratinjau (job 5 tahap)
# ---------------------------------------------------------------------------------------------
def _preview_job(raw: bytes, filename: str, actor: dict[str, Any], upload_size: int) -> Callable[[Any], dict[str, Any]]:
    def work(p: Any) -> dict[str, Any]:
        p.stage(1, 5, "Mengunggah ZIP", items=1, unit="file")
        p.tick()
        p.stage(2, 5, "Memeriksa isi ZIP", items=0, unit="file")
        try:
            scan = _pz.scan_zip(raw, max_zip_bytes=PKHL_ZIP_MAX_MB * 1024 * 1024, max_files=PKHL_ZIP_MAX_FILES,
                                max_file_bytes=MAX_FILE_BYTES, on_entry=lambda i, n: (p.set_total(n, "file") if i == 1 else None, p.set_done(i)))
        except _pz.ZipRejected as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        if not scan.folders:
            raise HTTPException(status_code=400, detail="Tidak ada folder NIK berisi PDF/JPG di dalam ZIP.")
        token = uuid.uuid4().hex
        stage_dir = PKHL_STAGING_DIR / token
        folders = sorted(scan.folders.values(), key=lambda f: f.folder)
        p.stage(3, 5, "Membaca kontrak & surat pernyataan", items=len(folders), unit="karyawan")
        read_rows: list[dict[str, Any]] = [None] * len(folders)  # type: ignore[list-item]

        def one(i: int) -> None:
            f = folders[i]
            row = _pz.read_folder(f, contract_reader.extract_text)
            row["key"] = f"f{i + 1:04d}"
            row["files"] = _pz.stage_files(f, stage_dir / row["key"])
            read_rows[i] = row

        with ThreadPoolExecutor(max_workers=max(1, CONTRACT_READER_WORKERS)) as ex:
            for _ in ex.map(one, range(len(folders))):
                p.tick()
        p.stage(4, 5, "Mencocokkan dengan Master Data", items=len(read_rows), unit="karyawan")
        with db() as conn:
            plan = []
            for r in read_rows:
                plan.extend(plan_pkhl_zip(conn, [r], actor))
                p.tick()
        p.stage(5, 5, "Menyusun pratinjau")
        manifest = {"token": token, "owner_id": actor.get("id", ""), "owner": actor.get("username", ""), "filename": filename,
                    "created_at": utc_now(), "rows": read_rows, "skipped": scan.skipped}
        (stage_dir).mkdir(parents=True, exist_ok=True)
        (stage_dir / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, default=str), encoding="utf-8")
        s = _summary(plan)
        for sk in scan.skipped:
            p.error(sk["reason"], row=re.sub(r"\d{16}", lambda m: _mask_nik(m.group(0)), sk["file"]))
        with db() as conn:
            write_audit(conn, actor, "pkhl_zip_previewed", {"filename": filename, "folders": len(plan), **s})
        return {"token": token, "filename": filename, "summary": (
                    f"Pratinjau siap {len(plan)}/{len(plan)} — {s['new_employee']} karyawan baru, {s['new_pkhl'] + s['completed']} PKHL baru, "
                    f"{s['duplicate']} duplikat, {s['conflict']} konflik, {s['error']} error"),
                "counts": s, "rows": [public_plan_row(x) for x in plan],
                "skipped": [{"file": re.sub(r"\d{16}", lambda m: _mask_nik(m.group(0)), x["file"]), "reason": x["reason"]} for x in scan.skipped],
                "upload_bytes": upload_size}
    return work


# ---------------------------------------------------------------------------------------------
# Terapkan (setelah disetujui / langsung) — 3 tahap
# ---------------------------------------------------------------------------------------------
def _new_employee(conn: dbapi.Connection, actor: dict[str, Any] | None, p: dict[str, Any]) -> str:
    d = p["data"]
    name = re.sub(r"\s+", " ", d.get("name", "")).strip()[:120]
    site = p["site"]
    if (p.get("site_choice") or {}).get("create"):
        site = canonical_site(conn, site)
    vals = {"nik": p["nik"], "phone_number": re.sub(r"[^\d+]", "", d.get("phone") or "")[:30], "address": (d.get("address") or "")[:500],
            "date_of_birth": d.get("date_of_birth") or "", "bank_name": (d.get("bank_name") or "")[:100],
            "bank_account_number": re.sub(r"\D", "", d.get("bank_account_number") or "")[:40],
            "bank_account_holder": (d.get("bank_account_holder") or "")[:120], "bpjs_number": "", "site_name": site, "join_date": ""}
    if vals["date_of_birth"] and not _valid_date_text(vals["date_of_birth"]):
        vals["date_of_birth"] = ""
    now = utc_now()
    emp_id = str(uuid.uuid4())
    cols = ",".join(EMPLOYEE_PROFILE_FIELDS)
    conn.execute(f"""INSERT INTO employees (id,employee_name,company_name,normalized_name,normalized_company,employment_type,is_active,
        created_at,updated_at,gender,place_of_birth,{cols}) VALUES (?,?,?,?,?,'PHL',1,?,?,?,?,{','.join('?' * len(EMPLOYEE_PROFILE_FIELDS))})""",
                 (emp_id, name, "", normalize_identity(name), "", now, now, (d.get("gender") or "")[:20], (d.get("place_of_birth") or "")[:80],
                  *[vals.get(k, "") for k in EMPLOYEE_PROFILE_FIELDS]))
    changes = {k: ["", v] for k, v in {"employee_name": name, "employment_type": "PHL", "gender": d.get("gender"),
                                       "place_of_birth": d.get("place_of_birth"), **vals}.items() if v}
    record_history(conn, emp_id, actor, "created", changes, ZIP_SOURCE)
    write_audit(conn, actor, "employee_created_from_pkhl_zip", {"employee": name, "site": site, "nik": _mask_nik(p["nik"])}, "employee", emp_id)
    return emp_id


def _fill_employee(conn: dbapi.Connection, actor: dict[str, Any] | None, emp_id: str, p: dict[str, Any]) -> list[str]:
    emp = conn.execute("SELECT * FROM employees WHERE id=?", (emp_id,)).fetchone()
    d, changes = p["data"], {}
    for src, col in EMP_FILL_FIELDS.items():
        new = str(d.get(src) or "").strip()
        if col == "phone_number":
            new = re.sub(r"[^\d+]", "", new)
        if col == "bank_account_number":
            new = re.sub(r"\D", "", new)
        if col == "date_of_birth" and new and not _valid_date_text(new):
            new = ""
        if new and col in emp.keys() and not str(emp[col] or "").strip():  # hanya kolom kosong (data lama tidak ditimpa)
            conn.execute(f"UPDATE employees SET {col}=?, updated_at=? WHERE id=?", (new, utc_now(), emp_id))
            changes[col] = ["", new]
    if changes:
        record_history(conn, emp_id, actor, "updated", changes, ZIP_SOURCE + " (melengkapi kolom kosong)")
    return list(changes)


def apply_pkhl_zip(conn: dbapi.Connection, actor: dict[str, Any] | None, payload: dict[str, Any]) -> dict[str, Any]:
    prog = _PKHL_PROGRESS.get()
    man = _load_manifest(str(payload.get("token") or ""))
    stage = _staging(man["token"])
    plan = [p for p in plan_pkhl_zip(conn, man["rows"], None, payload.get("sites") or {})
            if p["key"] in set(payload.get("records") or [])]
    todo = [p for p in plan if p["status"] in ("new_employee", "new_pkhl", "completed")]
    skipped = [p for p in plan if p not in todo]
    news = [p for p in todo if p["status"] == "new_employee"]
    created = 0
    if prog:
        prog.stage(1, 3, "Membuat karyawan baru", items=len(news), unit="karyawan")
    for p in news:
        if not p.get("site_registered"):
            raise HTTPException(status_code=400, detail="Site belum dipilih untuk karyawan baru. Ajukan ulang dari pratinjau.")
        p["employee_id"] = _new_employee(conn, actor, p)
        created += 1
        if prog:
            prog.tick()
    if prog:
        prog.stage(2, 3, "Menyimpan PKHL", items=len(todo), unit="PKHL")
    saved_docs, filled = 0, 0
    for p in todo:
        emp = conn.execute("SELECT * FROM employees WHERE id=?", (p["employee_id"],)).fetchone()
        k = p["files"]["kontrak"]
        content = (stage / p["key"] / k["stored"]).read_bytes()
        d = p["data"]
        if p["status"] == "completed":
            filled += 1 if _fill_employee(conn, actor, emp["id"], p) else 0
        doc_id = _add_pkhl_document(conn, actor, emp, content=content, filename=f"PKHL-{d.get('work_date') or 'tanpa-tanggal'}.pdf",
                                    contract_number=d.get("number", ""), valid_from=d.get("work_date", ""), valid_until=d.get("work_date", ""),
                                    notes=f"{ZIP_SOURCE} · {man.get('filename', '')}" + (f" · upah Rp{d['daily_wage']:,}".replace(",", ".") if d.get("daily_wage") else ""),
                                    source=ZIP_SOURCE, date_source="auto", read_status="ok",
                                    read_note=f"Dibaca dari kontrak.pdf ({d.get('read_method') or 'text'})")
        p["doc_id"] = doc_id
        if doc_id:
            conn.execute("UPDATE pkhl_documents SET work_date=? WHERE id=?", (d.get("work_date", ""), doc_id))
            saved_docs += 1
        if prog:
            prog.tick()
    att_total = sum(len([x for x in p["files"] if x != "kontrak"]) for p in todo)
    if prog:
        prog.stage(3, 3, "Menyimpan lampiran", items=att_total, unit="file")
    saved_att = 0
    for p in todo:
        for key, f in p["files"].items():
            if key == "kontrak":
                continue
            kind = key if ":" not in key else "lain"
            dup = conn.execute("""SELECT 1 FROM pkhl_attachments WHERE employee_id=? AND kind=? AND sha256=? AND work_date=? AND is_deleted=0""",
                               (p["employee_id"], kind, f["sha256"], p["data"].get("work_date", ""))).fetchone()
            if not dup:
                stored = uuid.uuid4().hex + Path(f["stored"]).suffix
                shutil.copyfile(stage / p["key"] / f["stored"], PKHL_ATTACH_DIR / stored)
                conn.execute("""INSERT INTO pkhl_attachments(id,employee_id,pkhl_document_id,kind,original_name,stored_name,sha256,mime,size,
                    work_date,created_at,created_by,is_deleted) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,0)""",
                             (str(uuid.uuid4()), p["employee_id"], p.get("doc_id") or "", kind, f["name"], stored, f["sha256"], f["mime"],
                              f["size"], p["data"].get("work_date", ""), utc_now(), (actor or {}).get("username", "")))
                saved_att += 1
            if prog:
                prog.tick()
    result = {"employees_created": created, "pkhl_saved": saved_docs, "employees_completed": filled, "attachments_saved": saved_att,
              "skipped": len(skipped), "failed": sum(1 for p in skipped if p["status"] in ("error", "conflict"))}
    result["summary"] = (f"Selesai {len(todo)}/{len(todo)} — {created} karyawan baru, {saved_docs} PKHL, {saved_att} lampiran, "
                         f"{result['failed']} gagal")
    write_audit(conn, actor, "pkhl_zip_imported", {"filename": man.get("filename"), **{k: v for k, v in result.items() if k != "summary"}})
    discard_pkhl_staging(man["token"])
    return result


# --- kaitkan ke alur Persetujuan (bagian 07) ---------------------------------------------------------
def _pkhl_zip_change_handler(conn: dbapi.Connection, actor: dict[str, Any] | None, kind: str, target_id: str,
                             payload: dict[str, Any], note: str = "") -> dict[str, Any] | None:
    """Terapkan permintaan persetujuan impor ZIP PKHL (didaftarkan ke alur Persetujuan)."""
    if kind == "bulk_import" and payload.get("scope") == "pkhl_zip":
        return apply_pkhl_zip(conn, actor, payload)
    return None


CHANGE_HANDLERS.append(_pkhl_zip_change_handler)


def _pkhl_zip_cleanup_tick() -> None:
    """Hapus file sementara: pratinjau tak diajukan > 24 jam, dan permintaan yang ditolak/dibatalkan/kedaluwarsa."""
    cutoff = (datetime.now(timezone.utc) - timedelta(hours=PKHL_STAGING_HOURS)).timestamp()
    with db() as conn:
        live = set()
        for r in conn.execute("SELECT payload_json FROM change_requests WHERE status='pending' AND kind='bulk_import'").fetchall():
            pl = _json_dict(r["payload_json"])
            if pl.get("scope") == "pkhl_zip":
                live.add(pl.get("token"))
    for d in PKHL_STAGING_DIR.iterdir() if PKHL_STAGING_DIR.is_dir() else []:
        if d.is_dir() and d.name not in live and d.stat().st_mtime < cutoff:
            shutil.rmtree(d, ignore_errors=True)


V59_PERIODIC.append(_pkhl_zip_cleanup_tick)


def _discard_for_request(request_id: str) -> None:
    with db() as conn:
        r = conn.execute("SELECT status, payload_json FROM change_requests WHERE id=?", (request_id,)).fetchone()
    if r and r["status"] in ("rejected", "cancelled", "expired"):
        pl = _json_dict(r["payload_json"])
        if pl.get("scope") == "pkhl_zip" and pl.get("token"):
            discard_pkhl_staging(pl["token"])


# ---------------------------------------------------------------------------------------------
# Lampiran PKHL
# ---------------------------------------------------------------------------------------------
def attachments_for(conn: dbapi.Connection, *, employee_id: str | None = None, doc_ids: list[str] | None = None) -> dict[str, list[dict[str, Any]]]:
    """Lampiran aktif, dikelompokkan per pkhl_document_id ("" = tanpa PKHL, mis. KTP yang dipertahankan)."""
    q, args = "SELECT * FROM pkhl_attachments WHERE is_deleted=0", []
    if employee_id:
        q += " AND employee_id=?"
        args.append(employee_id)
    if doc_ids is not None:
        if not doc_ids:
            return {}
        q += f" AND pkhl_document_id IN ({','.join('?' * len(doc_ids))})"
        args += doc_ids
    out: dict[str, list[dict[str, Any]]] = {}
    for r in conn.execute(q + " ORDER BY work_date DESC, kind", args).fetchall():
        out.setdefault(r["pkhl_document_id"] or "", []).append(
            {"id": r["id"], "kind": r["kind"], "label": ATTACH_KIND_LABEL.get(r["kind"], r["kind"]), "name": r["original_name"],
             "mime": r["mime"], "size": r["size"], "work_date": r["work_date"]})
    return out
