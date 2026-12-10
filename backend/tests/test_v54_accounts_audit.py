"""V54 — Profil & Akun, Persetujuan, Pengguna & Akses, Log Aktivitas, Ringkasan."""
import re
from datetime import datetime, timedelta, timezone

from conftest import PASSWORD


def ok(r, code=200):
    assert r.status_code == code, r.text
    return r.json()


def test_activation_link_instead_of_temporary_password(api):
    owner = api.owner(); h = api.h(owner)
    r = ok(api.c.post("/api/v1/auth/users", headers=h, json={"username": "rina", "display_name": "Rina", "role": "personalia"}))
    assert "temporary_password" not in r and "#activate=" in r["activation_url"]
    token = r["activation_url"].split("#activate=")[1]
    assert api.c.post("/api/v1/auth/login", json={"username": "rina", "password": "apa-saja1"}).status_code == 401
    info = ok(api.c.get(f"/api/v1/auth/activation/{token}"))
    assert info["username"] == "rina" and info["purpose"] == "activate"
    ok(api.c.post("/api/v1/auth/activate", json={"token": token, "new_password": PASSWORD}))
    assert api.c.post("/api/v1/auth/activate", json={"token": token, "new_password": PASSWORD}).status_code == 404  # sekali pakai
    api.login("rina")
    uid = r["user"]["id"]
    rr = ok(api.c.post(f"/api/v1/auth/users/{uid}/reset-password", headers=h, json={}))
    assert "temporary_password" not in rr
    assert api.c.post("/api/v1/auth/login", json={"username": "rina", "password": PASSWORD}).status_code == 401  # password lama mati


def test_profile_sessions_and_logins(api):
    owner = api.owner()
    t1, t2 = owner, api.login("boss")
    sess = ok(api.c.get("/api/v1/auth/sessions", headers=api.h(t1)))["items"]
    assert len(sess) == 2 and sum(s["current"] for s in sess) == 1
    other = next(s for s in sess if not s["current"])
    ok(api.c.delete(f"/api/v1/auth/sessions/{other['id']}", headers=api.h(t1)))
    assert api.c.get("/api/v1/auth/me", headers=api.h(t2)).status_code == 401
    t3 = api.login("boss")
    assert ok(api.c.post("/api/v1/auth/sessions/revoke-others", headers=api.h(t1)))["revoked"] == 1
    assert api.c.get("/api/v1/auth/me", headers=api.h(t3)).status_code == 401
    api.c.post("/api/v1/auth/login", json={"username": "boss", "password": "salah-123"})
    logins = ok(api.c.get("/api/v1/auth/my-logins", headers=api.h(t1)))["items"]
    assert {"login", "login_failed"} <= {x["action"] for x in logins}
    me = ok(api.c.patch("/api/v1/auth/me", headers=api.h(t1), json={"display_name": "Bos Besar", "email": "bos@contoh.id"}))["user"]
    assert me["display_name"] == "Bos Besar" and me["email"] == "bos@contoh.id" and me["password_changed_at"]
    assert api.c.patch("/api/v1/auth/me", headers=api.h(t1), json={"role": "personalia"}).status_code == 400


def test_two_factor_and_recovery_codes(api):
    owner = api.owner(); h = api.h(owner)
    secret = ok(api.c.post("/api/v1/auth/2fa/setup", headers=h))["secret"]
    step = int(datetime.now(timezone.utc).timestamp() // 30)
    code = api.main._totp_code(secret, step)
    codes = ok(api.c.post("/api/v1/auth/2fa/enable", headers=h, json={"code": code}))["recovery_codes"]
    assert len(codes) == 10
    r = api.c.post("/api/v1/auth/login", json={"username": "boss", "password": PASSWORD})
    assert r.status_code == 401 and r.json()["otp_required"]
    # kode yang sama tidak bisa dipakai ulang
    assert api.c.post("/api/v1/auth/login", json={"username": "boss", "password": PASSWORD, "otp": code}).status_code == 401
    nxt = api.main._totp_code(secret, step + 1)
    assert api.c.post("/api/v1/auth/login", json={"username": "boss", "password": PASSWORD, "otp": nxt}).status_code == 200
    assert api.c.post("/api/v1/auth/login", json={"username": "boss", "password": PASSWORD, "otp": codes[0]}).status_code == 200
    assert api.c.post("/api/v1/auth/login", json={"username": "boss", "password": PASSWORD, "otp": codes[0]}).status_code == 401
    # Reset password mandiri dengan kode pemulihan
    ok(api.c.post("/api/v1/auth/recover", json={"username": "boss", "recovery_code": codes[1], "new_password": "BaruSekali9"}))
    assert api.c.post("/api/v1/auth/recover", json={"username": "boss", "recovery_code": codes[1], "new_password": "BaruSekali9"}).status_code == 400
    assert api.c.post("/api/v1/auth/login", json={"username": "boss", "password": "BaruSekali9", "otp": codes[2]}).status_code == 200
    f = ok(api.c.post("/api/v1/auth/forgot", json={"username": "boss"}))
    assert f["smtp_enabled"] is False


def test_idle_timeout_and_ip_rate_limit(api):
    owner = api.owner()
    with api.main.db() as conn:
        conn.execute("UPDATE user_sessions SET last_seen_at=?", ((datetime.now(timezone.utc) - timedelta(hours=3)).isoformat(),))
    r = api.c.get("/api/v1/auth/me", headers=api.h(owner))
    assert r.status_code == 401 and "aktivitas" in r.json()["detail"]
    for i in range(api.main.LOGIN_IP_MAX_FAILURES):
        api.c.post("/api/v1/auth/login", json={"username": f"tidakada{i}", "password": "salah-123"})
    assert api.c.post("/api/v1/auth/login", json={"username": "boss", "password": PASSWORD}).status_code == 429


def test_custom_roles_override_and_split_menus(api):
    owner = api.owner(); h = api.h(owner)
    role = ok(api.c.post("/api/v1/auth/roles", headers=h, json={"label": "Auditor", "copy_from": "personalia"}))["key"]
    api.set_matrix(owner, role, employees="view", audit="view", users="none")
    uid, aud = api.user(owner, "audit1", role)
    assert api.c.get("/api/v1/auth/audit", headers=api.h(aud)).status_code == 200      # log tanpa akses Pengguna
    assert api.c.get("/api/v1/auth/users", headers=api.h(aud)).status_code == 403
    assert api.c.post("/api/v1/shelter/employees", headers=api.h(aud), json={"employee_name": "X"}).status_code == 403
    ok(api.c.patch(f"/api/v1/auth/users/{uid}", headers=h, json={"access_override": {"employees": "edit"}}))
    aud = api.login("audit1")
    assert api.c.post("/api/v1/shelter/employees", headers=api.h(aud), json={"employee_name": "X"}).status_code == 200
    assert api.c.delete(f"/api/v1/auth/roles/{role}", headers=h).status_code == 409
    assert api.c.delete("/api/v1/auth/roles/personalia", headers=h).status_code == 400
    acc = ok(api.c.get("/api/v1/auth/role-access", headers=h))
    assert {"bpjs", "audit", "sensitive", "blacklist"} <= set(acc["menus"]) and any(r["value"] == role for r in acc["roles"])


def test_role_access_change_needs_second_relation_officer(api):
    owner = api.owner(); h = api.h(owner)
    r = api.set_matrix(owner, "personalia", pkwt="view")
    assert r.status_code == 200  # tidak ada RO lain → langsung
    _, ro = api.user(owner, "andi", "relation_officer")
    r = api.set_matrix(owner, "personalia", pkhl="view")
    assert r.status_code == 202
    assert ok(api.c.get("/api/v1/auth/role-access", headers=h))["matrix"]["personalia"]["pkhl"] == "none"
    rid = r.json()["request_id"]
    ok(api.c.post(f"/api/v1/approvals/requests/{rid}/decide", headers=api.h(ro), json={"decision": "approve"}))
    assert ok(api.c.get("/api/v1/auth/role-access", headers=h))["matrix"]["personalia"]["pkhl"] == "view"


def test_unified_approvals_registration_and_expiry(api):
    owner = api.owner(); h = api.h(owner)
    ok(api.c.post("/api/v1/auth/register", json={"username": "baru1", "display_name": "Baru", "requested_role": "recruitment",
                                                  "password": PASSWORD, "email": "baru@contoh.id"}))
    r = api.c.post("/api/v1/auth/login", json={"username": "baru1", "password": PASSWORD})
    assert r.status_code == 403 and "admin" in r.json()["detail"]
    # RO non-akun-kunci dengan Persetujuan: Edit boleh memutuskan, tetapi tidak memberi peran Relation Officer
    _, ro = api.user(owner, "andi", "relation_officer")
    inbox = ok(api.c.get("/api/v1/approvals", headers=api.h(ro)))
    reg = next(i for i in inbox["items"] if i["type"] == "registration")
    assert reg["can_decide"]
    assert api.c.post(f"/api/v1/auth/requests/{reg['id']}/approve", headers=api.h(ro), json={"role": "relation_officer"}).status_code == 403
    ok(api.c.post(f"/api/v1/auth/requests/{reg['id']}/approve", headers=api.h(ro), json={}))
    api.login("baru1")
    notes = ok(api.c.get("/api/v1/notifications", headers=h))
    assert notes["unread"] >= 1
    ok(api.c.post("/api/v1/notifications/read", headers=h, json={}))
    assert ok(api.c.get("/api/v1/notifications", headers=h))["unread"] == 0
    # Kedaluwarsa otomatis
    ok(api.c.post("/api/v1/auth/register", json={"username": "lama1", "display_name": "Lama", "requested_role": "bpjs", "password": PASSWORD}))
    with api.main.db() as conn:
        conn.execute("UPDATE account_requests SET created_at='2020-01-01T00:00:00+00:00' WHERE username='lama1'")
    hist = ok(api.c.get("/api/v1/approvals", headers=h, params={"status": "rejected", "q": "lama"}))["items"]
    assert hist and "Kedaluwarsa" in hist[0]["decision_note"]
    # filter jenis & tanggal
    assert ok(api.c.get("/api/v1/approvals", headers=h, params={"status": "all", "kind": "registration", "date_from": "2030-01-01"}))["items"] == []


def test_cancel_and_settings(api):
    owner = api.owner(); h = api.h(owner)
    _, ro = api.user(owner, "andi", "relation_officer")
    emp = api.employee(owner, nik="3578000000000001")
    r = ok(api.c.patch(f"/api/v1/shelter/employees/{emp}", headers=h, json={"nik": "3578000000000002"}))
    rid = r["pending_approval"][0]["id"]
    ok(api.c.post(f"/api/v1/approvals/requests/{rid}/cancel", headers=h))
    assert ok(api.c.get("/api/v1/approvals", headers=h, params={"status": "rejected"}))["items"][0]["status"] == "cancelled"
    assert api.c.put("/api/v1/approvals/settings", headers=api.h(ro), json={"settings": {"employee_change": False}}).status_code == 403
    ok(api.c.put("/api/v1/approvals/settings", headers=h, json={"settings": {"employee_change": False}}))
    r = ok(api.c.patch(f"/api/v1/shelter/employees/{emp}", headers=h, json={"nik": "3578000000000002"}))
    assert "pending_approval" not in r


def test_backup_owner_recovery(api):
    owner = api.owner(); h = api.h(owner)
    uid, ro = api.user(owner, "andi", "relation_officer")
    assert api.c.post("/api/v1/auth/owner/recovery-link", headers=api.h(ro)).status_code == 403
    ok(api.c.post(f"/api/v1/auth/users/{uid}/backup-owner", headers=h, json={"enabled": True}))
    ro = api.login("andi")
    link = ok(api.c.post("/api/v1/auth/owner/recovery-link", headers=api.h(ro)))["activation_url"]
    token = link.split("#activate=")[1]
    ok(api.c.post("/api/v1/auth/activate", json={"token": token, "new_password": "PemilikBaru8"}))
    api.login("boss", "PemilikBaru8")


def test_audit_log_filters_export_chain_and_protection(api):
    owner = api.owner(); h = api.h(owner)
    for i in range(5):
        api.employee(owner, employee_name=f"Pegawai {i}", nik=f"357800000000001{i}")
    d = ok(api.c.get("/api/v1/auth/audit", headers=h, params={"action": "employee_created", "limit": 2, "page": 2}))
    assert d["total"] == 5 and len(d["items"]) == 2 and d["pages"] == 3
    item = d["items"][0]
    assert item["ip"] and item["entity_type"] == "employee" and item["row_hash"]
    today = datetime.now(timezone(timedelta(hours=7))).strftime("%Y-%m-%d")
    assert ok(api.c.get("/api/v1/auth/audit", headers=h, params={"date_from": today, "date_to": today}))["total"] >= 6
    assert ok(api.c.get("/api/v1/auth/audit", headers=h, params={"date_to": "2000-01-01"}))["total"] == 0
    x = api.c.get("/api/v1/auth/audit/export", headers=h, params={"format": "xlsx", "action": "employee_created"})
    assert x.status_code == 200 and x.content[:2] == b"PK"
    c = api.c.get("/api/v1/auth/audit/export", headers=h, params={"format": "csv"})
    assert c.status_code == 200 and "Aktivitas" in c.content.decode("utf-8-sig")
    assert ok(api.c.get("/api/v1/auth/audit/verify", headers=h))["ok"]
    with api.main.db() as conn:
        for sql in ("UPDATE audit_log SET detail='x' WHERE id=1", "DELETE FROM audit_log WHERE id=1"):
            try:
                conn.execute(sql); raise AssertionError("log bisa diubah: " + sql)
            except api.main.dbapi.IntegrityError:
                pass
        conn.execute("DROP TRIGGER audit_log_no_update ON audit_log")
        conn.execute("UPDATE audit_log SET detail='dipalsukan' WHERE id=2")
    v = ok(api.c.get("/api/v1/auth/audit/verify", headers=h))
    assert not v["ok"] and v["problems"][0]["id"] == 2


def test_audit_covers_module_store_and_denials(api):
    owner = api.owner(); h = api.h(owner)
    for _ in range(3):
        ok(api.c.put("/api/v1/shelter/module-store/absensi/x_master--all", headers=h, json={"data": {"list": []}}))
    saved = api.audit(owner, action="module_doc_saved")
    assert len(saved) == 1  # simpan berulang dalam 10 menit digabung
    ok(api.c.delete("/api/v1/shelter/module-store/absensi/x_master--all", headers=h))
    assert api.audit(owner, action="module_doc_deleted")
    _, pers = api.user(owner, "rina", "personalia")
    api.c.get("/api/v1/auth/users", headers=api.h(pers))
    denied = api.audit(owner, action="access_denied")
    assert denied and denied[0]["username"] == "rina" and "list_users" in denied[0]["detail"]


def test_audit_archive(api):
    owner = api.owner(); h = api.h(owner)
    with api.main.db() as conn:
        conn.execute("DROP TRIGGER audit_log_no_update ON audit_log")
        conn.execute("UPDATE audit_log SET at='2020-01-01T00:00:00+00:00' WHERE id<=2")
    # rantai dihitung ulang tidak perlu: arsip hanya memindahkan, verifikasi memakai jangkar terakhir
    res = ok(api.c.post("/api/v1/auth/audit/archive", headers=h, json={"days": 365}))
    assert res["archived"] == 2
    arch = ok(api.c.get("/api/v1/auth/audit/archives", headers=h))["items"]
    assert arch and api.c.get(f"/api/v1/auth/audit/archives/{arch[0]['name']}", headers=h).status_code == 200
    assert ok(api.c.get("/api/v1/auth/audit/verify", headers=h))["ok"]


def test_summary_sections_coverage_attention_and_export(api):
    owner = api.owner(); h = api.h(owner)
    reg = api.employee(owner, nik="3578000000000001")
    api.employee(owner, employee_name="P", nik="3578000000000002", employment_type="PHL")
    api.employee(owner, employee_name="U", employment_type="Belum ditentukan")
    ok(api.c.post(f"/api/v1/pkwt/{reg}/contracts", headers=h, data={"link_url": "https://d/1", "start_date": "2025-01-01", "end_date": "2025-06-30"}))
    ok(api.c.post("/api/v1/shelter/module-summary", headers=h, json={"module": "absensi", "items": [{"key": "a", "name": "Proyek", "period": "2026-12", "upah": 1000}]}))
    s = ok(api.c.get("/api/v1/shelter/dashboard/summary", headers=h))
    cov = s["employees_coverage"]
    assert (cov["reg"], cov["pkwt"], cov["phl"], cov["pkhl"]) == (1, 1, 1, 0)
    keys = {a["key"] for a in s["attention"]}
    assert {"undetermined", "pkwt_expired", "pkhl_missing", "no_nik"} <= keys
    assert s["module_summary"]["absensi"]
    # Peran tanpa akses modul tidak menerima angka uang; tanpa akses Dokumentasi Shelter tidak menerima absensi
    api.set_matrix(owner, "personalia", overview="view")
    _, pers = api.user(owner, "rina", "personalia")
    sp = ok(api.c.get("/api/v1/shelter/dashboard/summary", headers=api.h(pers)))
    assert sp["module_summary"] == {} and "attendance_month" not in sp and "attendance" not in sp["sections"]
    x = api.c.get("/api/v1/shelter/dashboard/summary.xlsx", headers=h, params={"month": "2026-11"})
    assert x.status_code == 200 and x.content[:2] == b"PK"
    assert ok(api.c.get("/api/v1/shelter/dashboard/summary", headers=h, params={"site": "GW SEA"}))["employees_coverage"]["total"] == 0
