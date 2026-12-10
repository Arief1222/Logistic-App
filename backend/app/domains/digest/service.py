"""Ringkasan harian via email & WhatsApp Cloud API."""
from __future__ import annotations

import json
import logging
import re
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime
from typing import Any

from app.core.database import db, utc_now
from app.domains.auth.service import PUBLIC_BASE_URL, _json_dict, _json_list, _wib_tz, write_audit
from app.domains.backup.service import (
    WA_API_VERSION,
    WA_CLOUD_TOKEN,
    WA_PHONE_NUMBER_ID,
    WA_TEMPLATE_LANG,
    WA_TEMPLATE_NAME,
    _meta_set,
)
from app.domains.notifications.service import send_email


# ---------- Ringkasan harian ----------
def _wa_number(v: Any) -> str:
    d = re.sub(r"\D", "", str(v or ""))
    if d.startswith("0"):
        d = "62" + d[1:]
    return d if re.fullmatch(r"62\d{8,13}", d) else ""


def wa_enabled() -> bool:
    return bool(WA_CLOUD_TOKEN and WA_PHONE_NUMBER_ID and WA_TEMPLATE_NAME)


def send_wa_template(to: str, params: list[str]) -> tuple[bool, str]:
    """Kirim pesan templat WhatsApp Cloud API (Meta). Templat harus sudah disetujui dengan jumlah variabel {{1}}..{{n}} yang sama."""
    if not wa_enabled():
        return False, "WhatsApp Cloud API belum dikonfigurasi"
    body = {"messaging_product": "whatsapp", "to": to, "type": "template",
            "template": {"name": WA_TEMPLATE_NAME, "language": {"code": WA_TEMPLATE_LANG},
                         "components": [{"type": "body", "parameters": [{"type": "text", "text": str(p)[:200]} for p in params]}]}}
    req = urllib.request.Request(f"https://graph.facebook.com/{WA_API_VERSION}/{WA_PHONE_NUMBER_ID}/messages", method="POST",
                                 data=json.dumps(body).encode(), headers={"Authorization": f"Bearer {WA_CLOUD_TOKEN}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return 200 <= r.status < 300, ""
    except urllib.error.HTTPError as exc:
        try:
            msg = json.loads(exc.read() or b"{}").get("error", {}).get("message", "")
        except Exception:
            msg = ""
        return False, f"HTTP {exc.code} {msg}"[:200]
    except Exception as exc:
        return False, str(exc)[:200]


def _actor_from_user(row: Any) -> dict[str, Any]:
    return {"kind": "user", "id": row["id"], "username": row["username"], "display_name": row["display_name"], "role": row["role"],
            "is_owner": bool(row["is_owner"]), "override": _json_dict(row["access_override"]), "sites": _json_list(row["site_scope"])}


DIGEST_TOPICS = {"kontrak": "Kontrak PKWT & PKHL", "bpjs": "BPJS", "proyek": "Proyek Gateway & SCM", "invoice": "Invoice telat bayar",
                 "data": "Kelengkapan data karyawan", "persetujuan": "Persetujuan & Blacklist", "sistem": "Sistem (cadangan, akses ditolak)",
                 "merah": "Hanya yang mendesak (merah)"}
_TOPIC_OF_MENU = {"pkwt": "kontrak", "pkhl": "kontrak", "bpjs": "bpjs", "gw": "proyek", "scm": "proyek", "inv": "invoice"}


def _digest_topics(row: Any) -> set[str]:
    try:
        raw = row["digest_topics"]
    except (IndexError, KeyError):
        raw = ""
    return {t for t in str(raw or "").split(",") if t in DIGEST_TOPICS}


def _attention_topic(a: dict[str, Any]) -> str:
    key, go = str(a.get("key") or ""), a.get("go")
    if key.startswith(("pkwt", "pkhl")) and not key.endswith(("orphans", "missing", "flagged", "no_dates", "mismatch")):
        return "kontrak"
    if key.startswith("bpjs_") and key != "bpjs_orphans" and key != "bpjs_flagged":
        return "bpjs"
    if key in ("approvals", "blacklist_reviews"):
        return "persetujuan"
    if key in ("backup_old", "access_denied"):
        return "sistem"
    if key in ("module_stale",) or go in ("salaryModule", "jntModule"):
        return "proyek"
    if key.startswith("invoice"):
        return "invoice"
    return "data"


def build_digest(row: Any) -> dict[str, Any]:
    from app.domains.overview.alerts_builder import build_alerts  # impor tertunda (hindari impor melingkar)
    actor = _actor_from_user(row)
    a = build_alerts(actor)
    topics = _digest_topics(row)
    only_red = "merah" in topics
    pick = topics - {"merah"}
    if pick or only_red:
        a = dict(a)
        a["items"] = [x for x in a["items"] if (not pick or _TOPIC_OF_MENU.get(x["menu"], "data") in pick) and (not only_red or x["level"] == "red")]
        a["attention"] = [x for x in a["attention"] if (not pick or _attention_topic(x) in pick) and (not only_red or x["level"] == "red")]
        a["counts"] = {lvl: sum(1 for x in a["items"] if x["level"] == lvl) for lvl in ("red", "amber", "violet", "blue")}
    c = a["counts"]
    soon = [x for x in a["items"] if x["days_left"] is not None and 0 <= x["days_left"] <= 7][:15]
    urgent = [x for x in a["items"] if x["level"] == "red"][:15]
    base = PUBLIC_BASE_URL or ""
    link = (base + "/alerts") if base else "(buka dashboard → menu Peringatan)"
    lines = [f"Ringkasan Monitoring Center — {datetime.now(_wib_tz()).strftime('%d/%m/%Y')}", "",
             f"Mendesak: {c.get('red', 0)} · Perlu tindakan: {c.get('amber', 0)} · Lengkapi data: {c.get('violet', 0)}", ""]
    if urgent:
        lines.append("MENDESAK:")
        lines += [f"- {x['employee_name']} ({x['site_name'] or '-'}) · {x['menu'].upper()}: {', '.join(i['label'] for i in x['issues'])}" for x in urgent]
        lines.append("")
    if soon:
        lines.append("BERAKHIR ≤ 7 HARI:")
        lines += [f"- {x['employee_name']} · {x['menu'].upper()} {x['doc'] or ''} · {x['end']} ({x['days_left']} hari lagi)" for x in soon]
        lines.append("")
    if topics:
        lines.append("Topik: " + ", ".join(DIGEST_TOPICS[t] for t in DIGEST_TOPICS if t in topics))
    lines += [f"Kategori lain: {len(a['attention'])} — lihat menu Peringatan.", f"Buka: {link}", "",
              "Pesan otomatis. Atur di Profil & Akun → Ringkasan harian."]
    return {"counts": c, "text": "\n".join(lines), "link": link, "has_items": bool(a["items"] or a["attention"]),
            "wa_params": [row["display_name"] or row["username"], str(c.get("red", 0)), str(c.get("amber", 0)), str(c.get("violet", 0)), link]}


def send_digest_for(row: Any, force: bool = False) -> dict[str, Any]:
    d = build_digest(row)
    out = {"email": None, "wa": None}
    if not d["has_items"] and not force:
        return {**out, "skipped": "tidak ada peringatan"}
    if row["digest_email"] or force:
        out["email"] = send_email(row["email"], "Ringkasan harian Monitoring Center", d["text"]) if row["email"] else False
    if row["digest_wa"] or (force and row["wa_number"]):
        to = _wa_number(row["wa_number"])
        ok, err = send_wa_template(to, d["wa_params"]) if to else (False, "Nomor WhatsApp belum diisi")
        out["wa"] = ok
        if err:
            out["wa_error"] = err
    return out


def run_digest(actor: dict[str, Any] | None = None) -> dict[str, Any]:
    sent = failed = 0
    with db() as conn:
        rows = conn.execute("SELECT * FROM users WHERE is_active=1 AND (digest_email=1 OR digest_wa=1)").fetchall()
    for r in rows:
        try:
            res = send_digest_for(r)
        except Exception:
            logging.getLogger("shelter").exception("Ringkasan harian gagal untuk %s", r["username"])
            res = {"email": False}
        if res.get("email") or res.get("wa"):
            sent += 1
        elif res.get("email") is False or res.get("wa") is False:
            failed += 1
    with db() as conn:
        _meta_set(conn, "last_digest", {"at": utc_now(), "sent": sent, "failed": failed, "users": len(rows)})
        write_audit(conn, actor or {"username": "sistem"}, "daily_digest_sent", {"users": len(rows), "sent": sent, "failed": failed})
    return {"users": len(rows), "sent": sent, "failed": failed}
