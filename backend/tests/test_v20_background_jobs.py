"""2.0 — proses panjang berjalan sebagai job latar belakang (panel Proses di frontend)."""
from __future__ import annotations

from test_v59_pkhl_zip import wait_job  # noqa: E402


def test_export_rows_as_job_produces_downloadable_file(api):
    owner = api.owner()
    emp = api.employee(owner, employee_name="Budi Latar", nik="3519070806930011")
    r = api.c.post("/api/v1/export", headers=api.h(owner), json={"scope": "employees", "ids": [emp], "format": "xlsx", "as_job": True})
    assert r.status_code == 200, r.text
    st = wait_job(api, owner, r.json()["job_id"])
    assert st["status"] == "done" and st["has_file"], st
    assert st["result"]["filename"].endswith(".xlsx")
    f = api.c.get(f"/api/v1/jobs/{st['id']}/file", headers=api.h(owner))
    assert f.status_code == 200 and f.content[:2] == b"PK"           # berkas xlsx (zip)
    # tanpa as_job tetap membalas berkas langsung (kompatibel)
    d = api.c.post("/api/v1/export", headers=api.h(owner), json={"scope": "employees", "ids": [emp], "format": "xlsx"})
    assert d.status_code == 200 and d.content[:2] == b"PK"


def test_audit_export_as_job_and_job_is_private(api):
    owner = api.owner()
    r = api.c.get("/api/v1/auth/audit/export", headers=api.h(owner), params={"format": "csv", "as_job": "true"})
    assert r.status_code == 200, r.text
    st = wait_job(api, owner, r.json()["job_id"])
    assert st["status"] == "done" and st["has_file"] and st["result"]["filename"].endswith(".csv")
    # job hanya terlihat oleh pemiliknya
    _, other = api.user(owner, "ani.hr", "personalia")
    assert api.c.get(f"/api/v1/jobs/{st['id']}", headers=api.h(other)).status_code == 404
    items = api.c.get("/api/v1/jobs", headers=api.h(owner), params={"all": "true"}).json()["items"]
    assert any(i["id"] == st["id"] and i["kind"] == "audit_export" for i in items)
