"""Endpoint HTTP domain invoices. Logika ada di modul service domain ini."""
from __future__ import annotations

import math
import re
import uuid
from datetime import date as date_cls
from datetime import timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request

from app.core.database import db, utc_now
from app.domains.auth.service import ENDPOINT_ACCESS, _wib_today, actor_sites, auth, has_access, principal_of, write_audit
from app.domains.backup.service import _meta_set
from app.domains.contracts import templates as contract_templates
from app.domains.employees.records import _diff
from app.domains.invoices.service import _inv_access, _inv_public, _inv_settings
from app.domains.projects.alerts import MODULE_TAB
from app.domains.projects.module_store import _valid_date_text

router = APIRouter()

@router.get("/api/v1/invoices", dependencies=[Depends(auth)])
def list_invoices(module: str = "", project_key: str = "", period: str = "", state: str = "", client: str = "", request: Request = None):
    """Daftar invoice terdaftar + ringkasan piutang per klien, sesuai akses modul & site akun."""
    actor = principal_of(request) or {}
    mods = [m for m in MODULE_TAB if has_access(actor, MODULE_TAB[m]) and (not module or m == module)]
    if not mods:
        raise HTTPException(status_code=403, detail="Akun Anda tidak memiliki akses modul GW/SCM.")
    q = f"SELECT * FROM invoices WHERE module IN ({','.join('?' * len(mods))})"
    params: list[Any] = list(mods)
    for col, val in (("project_key", project_key), ("period", period), ("client", client)):
        if val:
            q += f" AND {col}=?"; params.append(val)
    today = _wib_today()
    sites = actor_sites(actor)
    with db() as conn:
        rows = [_inv_public(r, today) for r in conn.execute(q + " ORDER BY issued_at DESC, created_at DESC", params).fetchall()]
        st = _inv_settings(conn)
    if sites is not None:
        rows = [r for r in rows if str(r["site"]).strip().casefold() in sites]
    if state:
        rows = [r for r in rows if r["state"] == state]
    by_client: dict[str, dict[str, Any]] = {}
    for r in rows:
        if r["state"] == "void":
            continue
        c = by_client.setdefault(r["client"] or "(tanpa klien)", {"client": r["client"] or "(tanpa klien)", "invoices": 0, "billed": 0.0, "paid": 0.0,
                                                                  "outstanding": 0.0, "overdue": 0.0, "overdue_count": 0})
        c["invoices"] += 1; c["billed"] += r["amount"] or 0; c["paid"] += r["paid_amount"] or 0; c["outstanding"] += r["outstanding"]
        if r["state"] == "overdue":
            c["overdue"] += r["outstanding"]; c["overdue_count"] += 1
    return {"items": rows[:2000], "clients": sorted(by_client.values(), key=lambda c: -c["outstanding"]), "settings": st,
            "totals": {k: round(sum(c[k] for c in by_client.values()), 2) for k in ("billed", "paid", "outstanding", "overdue")}}


@router.post("/api/v1/invoices", dependencies=[Depends(auth)])
def issue_invoice(payload: dict[str, Any], request: Request = None):
    """Daftarkan invoice proyek & ambil nomor urut. Proyek+periode+bagian yang sama → invoice yang sama (jumlah diperbarui bila belum dibayar)."""
    actor = principal_of(request) or {}
    module = str(payload.get("module") or "")
    _inv_access(actor, module, "edit")
    key = str(payload.get("project_key") or "")[:80]
    period = str(payload.get("period") or "")[:7]
    part = str(payload.get("part") or "")[:20]
    if not key or not re.fullmatch(r"\d{4}-\d{2}", period):
        raise HTTPException(status_code=400, detail="Proyek dan periode (YYYY-MM) wajib diisi.")
    try:
        amount = round(float(payload.get("amount") or 0), 2)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="Jumlah invoice harus angka.")
    if not math.isfinite(amount) or amount < 0 or amount > 1e13:
        raise HTTPException(status_code=400, detail="Jumlah invoice tidak wajar.")
    site = str(payload.get("site") or "")[:120]
    sites = actor_sites(actor)
    if sites is not None and site.strip().casefold() not in sites:
        raise HTTPException(status_code=403, detail="Proyek ini di luar site akun Anda.")
    now = utc_now(); today = _wib_today()
    with db() as conn:
        st = _inv_settings(conn)
        row = conn.execute("SELECT * FROM invoices WHERE module=? AND project_key=? AND period=? AND part=? AND is_void=0", (module, key, period, part)).fetchone()
        if row:
            if row["status"] != "paid" and abs((row["amount"] or 0) - amount) > 0.5:
                conn.execute("UPDATE invoices SET amount=?, client=?, project_name=?, updated_at=? WHERE id=?",
                             (amount, str(payload.get("client") or row["client"])[:300], str(payload.get("project_name") or row["project_name"])[:120], now, row["id"]))
                write_audit(conn, actor, "invoice_amount_updated", {"number": row["number"], "from": row["amount"], "to": amount}, "invoice", row["id"])
            row = conn.execute("SELECT * FROM invoices WHERE id=?", (row["id"],)).fetchone()
            return {"ok": True, "created": False, "invoice": _inv_public(row, today)}
        seq = int(st["next_seq"])
        manual = str(payload.get("number") or "").strip()[:60]
        when = date_cls.fromisoformat(str(payload.get("issued_at") or today)[:10])
        number = manual
        if not number:
            for _ in range(1000):
                number = contract_templates.format_number(st["pattern"], seq, "INV", when, part)
                if not conn.execute("SELECT 1 FROM invoices WHERE number=? AND is_void=0", (number,)).fetchone():
                    break
                seq += 1
            st["next_seq"] = seq + 1
            _meta_set(conn, "invoice_settings", st)
        elif conn.execute("SELECT 1 FROM invoices WHERE number=? AND is_void=0", (number,)).fetchone():
            raise HTTPException(status_code=409, detail=f"Nomor invoice {number} sudah dipakai.")
        iid = str(uuid.uuid4())
        due = (when + timedelta(days=int(payload.get("due_days") or st["due_days"]))).isoformat()
        conn.execute("""INSERT INTO invoices(id,module,project_key,project_name,site,period,part,number,seq,client,amount,issued_at,due_date,status,
            created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'draft',?,?,?)""",
                     (iid, module, key, str(payload.get("project_name") or "")[:120], site, period, part, number, 0 if manual else seq,
                      str(payload.get("client") or "")[:300], amount, when.isoformat(), due, actor.get("username", ""), now, now))
        write_audit(conn, actor, "invoice_issued", {"number": number, "module": module, "project": payload.get("project_name"), "period": period,
                    "amount": amount}, "invoice", iid)
        row = conn.execute("SELECT * FROM invoices WHERE id=?", (iid,)).fetchone()
    return {"ok": True, "created": True, "invoice": _inv_public(row, today)}


@router.patch("/api/v1/invoices/{invoice_id}", dependencies=[Depends(auth)])
def update_invoice(invoice_id: str, payload: dict[str, Any], request: Request = None):
    """Ubah status (draft/sent/paid), tanggal kirim/bayar, jumlah dibayar, jatuh tempo, klien, catatan; atau batalkan (void)."""
    actor = principal_of(request) or {}
    allowed = {"status", "sent_at", "paid_at", "paid_amount", "due_date", "client", "note", "void"}
    if not payload or set(payload) - allowed:
        raise HTTPException(status_code=400, detail="Field tidak valid.")
    with db() as conn:
        row = conn.execute("SELECT * FROM invoices WHERE id=?", (invoice_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Invoice tidak ditemukan.")
        _inv_access(actor, row["module"], "edit")
        sites = actor_sites(actor)
        if sites is not None and str(row["site"]).strip().casefold() not in sites:
            raise HTTPException(status_code=404, detail="Invoice tidak ditemukan.")
        new: dict[str, Any] = {}
        if payload.get("void"):
            if not str(payload.get("note") or "").strip():
                raise HTTPException(status_code=400, detail="Tulis alasan pembatalan invoice.")
            new["is_void"] = 1
        if "status" in payload:
            if payload["status"] not in ("draft", "sent", "paid"):
                raise HTTPException(status_code=400, detail="Status harus draft, sent, atau paid.")
            new["status"] = payload["status"]
            today = _wib_today()
            if payload["status"] == "sent" and not (payload.get("sent_at") or row["sent_at"]):
                new["sent_at"] = today
            if payload["status"] == "paid":
                new["paid_at"] = str(payload.get("paid_at") or row["paid_at"] or today)[:10]
                if "paid_amount" not in payload and not row["paid_amount"]:
                    new["paid_amount"] = row["amount"]
        for k in ("sent_at", "paid_at", "due_date"):
            if k in payload:
                v = str(payload[k] or "")[:10]
                if v and not _valid_date_text(v):
                    raise HTTPException(status_code=400, detail=f"{k} harus YYYY-MM-DD.")
                new[k] = v
        if "paid_amount" in payload:
            try:
                new["paid_amount"] = max(0.0, round(float(payload["paid_amount"] or 0), 2))
            except (TypeError, ValueError):
                raise HTTPException(status_code=400, detail="Jumlah dibayar harus angka.")
        for k in ("client", "note"):
            if k in payload:
                new[k] = str(payload[k] or "")[:500]
        changes = _diff(row, new, new.keys())
        if changes:
            conn.execute(f"UPDATE invoices SET {', '.join(f'{k}=?' for k in new)}, updated_at=? WHERE id=?", [*new.values(), utc_now(), invoice_id])
            write_audit(conn, actor, "invoice_voided" if new.get("is_void") else "invoice_updated", {"number": row["number"], "fields": sorted(changes),
                        "note": str(payload.get("note") or "")[:200]}, "invoice", invoice_id)
        row = conn.execute("SELECT * FROM invoices WHERE id=?", (invoice_id,)).fetchone()
    return {"ok": True, "invoice": _inv_public(row, _wib_today())}


@router.put("/api/v1/invoices/settings", dependencies=[Depends(auth)])
def update_invoice_settings(payload: dict[str, Any], request: Request = None):
    actor = principal_of(request) or {}
    if not (has_access(actor, "salaryModule", "edit") or has_access(actor, "jntModule", "edit")):
        raise HTTPException(status_code=403, detail="Butuh akses Edit modul GW atau SCM.")
    with db() as conn:
        st = _inv_settings(conn)
        if "pattern" in payload:
            pat = str(payload["pattern"] or "").strip()[:80]
            if "{SEQ" not in pat:
                raise HTTPException(status_code=400, detail="Pola nomor wajib berisi {SEQ} atau {SEQ4}.")
            st["pattern"] = pat
        for k, lo, hi in (("next_seq", 1, 10**7), ("due_days", 0, 365)):
            if k in payload:
                try:
                    v = int(payload[k])
                except (TypeError, ValueError):
                    raise HTTPException(status_code=400, detail=f"{k} harus angka.")
                if not lo <= v <= hi:
                    raise HTTPException(status_code=400, detail=f"{k} di luar batas.")
                st[k] = v
        _meta_set(conn, "invoice_settings", st)
        write_audit(conn, actor, "invoice_settings_updated", st)
    return {"ok": True, "settings": st}


ENDPOINT_ACCESS.update({"list_invoices": (("salaryModule", "jntModule"), "view"), "issue_invoice": (("salaryModule", "jntModule"), "edit"),
                        "update_invoice": (("salaryModule", "jntModule"), "edit"), "update_invoice_settings": (("salaryModule", "jntModule"), "edit")})
