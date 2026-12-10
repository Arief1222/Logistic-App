"""V58 — Penyimpanan proyek GW & SCM per baris.

Modul GW dan SCM tetap memakai tampilan & rumus asalnya, tetapi datanya di server tidak lagi disimpan
sebagai satu berkas besar. Dokumen yang berisi data orang & absensi dipecah menjadi baris:

* ``proj_members`` — satu baris per karyawan di proyek/workspace (terhubung ke Master Data lewat ``employee_id``)
* ``proj_days``    — satu baris per catatan absensi per hari
* ``proj_docs``    — sisa pengaturan proyek (tarif, klien, dsb.) dalam JSON kecil
* ``projects``     — katalog proyek (modul, site, periode) untuk Ringkasan, Peringatan, dan batas site

GW  : ``<prefix>master--all[~k]`` → proj_members, ``<prefix>absen_d--YYYY-MM-DD`` → proj_days.
      Dokumen lain (tarif, daftar proyek, kamus, penyesuaian) tetap JSON per dokumen.
SCM : seluruh state (``S``) → projects + proj_members + proj_days + proj_docs; tidak lagi dienkripsi.

``compose`` selalu menghasilkan bentuk dokumen yang sama persis dengan yang dikirim modul
(diuji bolak-balik di tes), sehingga kode modul tidak perlu tahu cara penyimpanannya.
"""
from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from typing import Any, Callable

from app.core import dbcompat as dbapi

MARKER = '{"__rows":1}'
GW_MASTER_RE = re.compile(r"^(?P<pf>[a-z0-9_]*)master--all(?:~(?P<k>\d{1,2}))?$")
GW_DAY_RE = re.compile(r"^(?P<pf>[a-z0-9_]*)absen_d--(?P<day>\d{4}-\d{2}-\d{2})$")
SCM_DAY_KEYS = ("a", "q", "j", "k", "t")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _dumps(v: Any) -> str:
    return json.dumps(v, ensure_ascii=False, separators=(",", ":"))


def norm_name(v: Any) -> str:
    return re.sub(r"\s+", " ", str(v or "").strip()).casefold()


def init(conn: dbapi.Connection) -> None:
    conn.execute("""CREATE TABLE IF NOT EXISTS projects (id TEXT NOT NULL, module TEXT NOT NULL, space TEXT NOT NULL DEFAULT '',
        site TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '', period TEXT NOT NULL DEFAULT '', start TEXT NOT NULL DEFAULT '',
        "end" TEXT NOT NULL DEFAULT '', archived INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL DEFAULT '',
        PRIMARY KEY(module, id))""")
    # V61: urutan masuk proyek (pengganti rowid SQLite) — dipakai agar urutan proyek SCM tetap sama.
    conn.execute("ALTER TABLE projects ADD COLUMN IF NOT EXISTS ord BIGSERIAL")
    conn.execute("""CREATE TABLE IF NOT EXISTS proj_members (module TEXT NOT NULL, space TEXT NOT NULL, chunk INTEGER NOT NULL DEFAULT 0,
        seq INTEGER NOT NULL, member_key TEXT NOT NULL DEFAULT '', employee_id TEXT, nik TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '',
        emp_type TEXT NOT NULL DEFAULT '', data_json TEXT NOT NULL DEFAULT '{}', PRIMARY KEY(module, space, chunk, seq))""")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_proj_members_emp ON proj_members(employee_id)")
    conn.execute("""CREATE TABLE IF NOT EXISTS proj_days (module TEXT NOT NULL, space TEXT NOT NULL, day TEXT NOT NULL, seq INTEGER NOT NULL,
        member_key TEXT NOT NULL DEFAULT '', nik TEXT NOT NULL DEFAULT '', emp_type TEXT NOT NULL DEFAULT '', present INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT '', data_json TEXT NOT NULL DEFAULT '{}', PRIMARY KEY(module, space, day, seq))""")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_proj_days_day ON proj_days(day, module)")
    conn.execute("""CREATE TABLE IF NOT EXISTS proj_docs (module TEXT NOT NULL, doc_id TEXT NOT NULL, data_json TEXT NOT NULL,
        updated_at TEXT NOT NULL, PRIMARY KEY(module, doc_id))""")


# ---------------------------------------------------------------------------
# Tautan ke Master Data (satu identitas karyawan)
# ---------------------------------------------------------------------------
class Linker:
    """Mencocokkan orang di proyek ke Master Data: NIK 16 digit → nama + site → nama unik."""

    def __init__(self, conn: dbapi.Connection):
        self.rows = {r["id"]: dict(r) for r in conn.execute(
            """SELECT id, employee_name, nik, site_name, phone_number, bank_name, bank_account_number, bank_account_holder,
               employment_type, employment_status, status_changed_at FROM employees""")}
        self.by_nik = {r["nik"]: i for i, r in self.rows.items() if r["nik"]}
        self.by_name_site: dict[tuple[str, str], str] = {}
        by_name: dict[str, list[str]] = {}
        for i, r in self.rows.items():
            n = norm_name(r["employee_name"])
            self.by_name_site.setdefault((n, norm_name(r["site_name"])), i)
            by_name.setdefault(n, []).append(i)
        self.by_name = {n: ids[0] for n, ids in by_name.items() if len(ids) == 1}

    def find(self, nik: Any, name: Any, site: str) -> str | None:
        nik = re.sub(r"\D", "", str(nik or ""))
        if len(nik) == 16 and nik in self.by_nik:
            return self.by_nik[nik]
        n = norm_name(name)
        if not n:
            return None
        return self.by_name_site.get((n, norm_name(site))) or self.by_name.get(n)

    def get(self, emp_id: str | None) -> dict[str, Any] | None:
        return self.rows.get(emp_id or "")


def _fill(target: dict[str, Any], emp: dict[str, Any] | None, mapping: tuple[tuple[str, str], ...]) -> dict[str, Any]:
    """Isi kolom identitas dari Master Data bila Master Data punya nilai (Master Data = sumber utama)."""
    if not emp:
        return target
    out = dict(target)
    for mod_key, emp_key in mapping:
        v = emp.get(emp_key)
        if v not in (None, ""):
            out[mod_key] = v
    return out


GW_IDENTITY = (("nama", "employee_name"), ("hp", "phone_number"), ("bank", "bank_name"), ("rek", "bank_account_number"), ("atas", "bank_account_holder"))
SCM_IDENTITY = (("n", "employee_name"), ("nik", "nik"), ("hp", "phone_number"), ("bank", "bank_name"), ("rek", "bank_account_number"),
                ("pemilik", "bank_account_holder"))


def gw_site_for_prefix(prefix: str) -> str:
    prefix = (prefix or "").lower()
    if prefix == "" or prefix.startswith("sea_"):
        return "GW SEA"
    if prefix.startswith("sub_"):
        return "GW SUB"
    m = re.match(r"([a-z0-9]{1,8})_", prefix)
    return f"GW {m.group(1).upper()}" if m else ""


GW_TYPE = {"R": "Reguler", "P": "PHL", "K": "PHL", "REGULER": "Reguler", "PHL": "PHL", "KERNET": "PHL"}


# ---------------------------------------------------------------------------
# V61 — Satu NIK hanya untuk satu site dan satu jenis kerja (Reguler / PHL / Kernet)
# ---------------------------------------------------------------------------
JENIS = {"R": "Reguler", "P": "PHL", "K": "Kernet", "REGULER": "Reguler", "PHL": "PHL", "KERNET": "Kernet"}
# Satu-satunya pasangan dua jenis yang boleh untuk NIK yang sama di satu proyek: naik dari PHL ke Reguler
# (absensi sebelum tanggal naik tetap di baris PHL, sesudahnya di baris Reguler).
JENIS_NAIK = frozenset({"PHL", "Reguler"})


class NikConflict(ValueError):
    """Penyimpanan ditolak karena NIK melanggar aturan 1 NIK = 1 site + 1 jenis kerja."""

    def __init__(self, items: list[dict[str, Any]]):
        self.items = items
        super().__init__(nik_conflict_message(items))


def nik_conflict_message(items: list[dict[str, Any]]) -> str:
    lines = [f"{c['name'] or '(tanpa nama)'} — NIK {c['nik']}: {c['reason']}" for c in items[:5]]
    more = f" (+{len(items) - 5} lainnya)" if len(items) > 5 else ""
    return ("Tidak disimpan. Satu NIK hanya boleh untuk satu site dan satu jenis kerja. " + "; ".join(lines) + more +
            ". Bila karyawan memang pindah site, ubah dulu site-nya di Master Data.")


def clean_nik(v: Any) -> str:
    nik = re.sub(r"\D", "", str(v or ""))
    return nik if len(nik) == 16 else ""


def gw_jenis(tipe: Any) -> str:
    return JENIS.get(str(tipe or "").strip().upper(), "")


def scm_jenis(e: dict[str, Any]) -> str:
    return "PHL" if str(e.get("div") or "").upper() == "PHL" else "Reguler"


def _space_sites(conn: dbapi.Connection) -> Callable[[str, str], str]:
    scm = {r["id"]: r["site"] for r in conn.execute("SELECT id, site FROM projects WHERE module='jnt'")}
    return lambda module, space: gw_site_for_prefix(space) if module == "absensi" else str(scm.get(space, "") or "")


def _row_jenis(module: str, member_key: str, emp_type: str) -> str:
    if module == "absensi":
        return gw_jenis(str(member_key or "").partition("|")[2]) or str(emp_type or "")
    return str(emp_type or "")


def check_nik_rules(conn: dbapi.Connection, module: str, space: str, site: str,
                    members: list[tuple[str, str, str]], chunk: int | None = None, additive: bool = False) -> list[dict[str, Any]]:
    """Periksa anggota proyek yang akan disimpan: [(nik, nama, jenis)].

    Hanya NIK yang BARU masuk proyek ini (atau mendapat jenis kerja baru) yang diperiksa, sehingga data lama
    yang sudah tersimpan tidak menghalangi penyimpanan biasa. Aturan:
      1. Site: bila NIK ada di Master Data dengan site terisi, site proyek harus sama. Bila Master Data belum
         menentukan site, NIK tidak boleh sudah dipakai di proyek site lain.
      2. Jenis kerja: di satu proyek, satu NIK hanya satu jenis (Reguler/PHL/Kernet), kecuali PHL→Reguler (naik status).
    ``chunk``: untuk GW (dokumen master dipotong per 250 orang) — baris potongan lain di proyek yang sama ikut dihitung.
    ``additive``: ``members`` hanya tambahan (impor harian) — semua baris yang sudah tersimpan ikut dihitung.
    """
    incoming: dict[str, dict[str, Any]] = {}
    for nik, name, jenis in members:
        nik = clean_nik(nik)
        if not nik:
            continue
        it = incoming.setdefault(nik, {"name": str(name or "").strip(), "jenis": set()})
        if jenis:
            it["jenis"].add(jenis)
    if not incoming:
        return []
    stored: dict[str, set[str]] = {}
    other_chunks: dict[str, set[str]] = {}
    for r in conn.execute("SELECT chunk, nik, member_key, emp_type FROM proj_members WHERE module=? AND space=?", (module, space)):
        nik = clean_nik(r["nik"])
        if not nik:
            continue
        j = _row_jenis(module, r["member_key"], r["emp_type"])
        stored.setdefault(nik, set()).add(j)
        if chunk is not None and r["chunk"] != chunk:
            other_chunks.setdefault(nik, set()).add(j)
    fresh = {nik: it for nik, it in incoming.items() if nik not in stored or not it["jenis"] <= stored[nik]}
    if not fresh:
        return []
    marks = ",".join("?" * len(fresh))
    master = {r["nik"]: r for r in conn.execute(
        f"SELECT nik, employee_name, site_name, employment_type FROM employees WHERE nik IN ({marks})", list(fresh))}
    elsewhere: dict[str, set[str]] = {}
    site_of = _space_sites(conn)
    for r in conn.execute(f"""SELECT DISTINCT module, space, nik FROM proj_members WHERE nik IN ({marks})
            AND NOT (module=? AND space=?)""", [*fresh, module, space]):
        s = site_of(r["module"], r["space"])
        if s:
            elsewhere.setdefault(r["nik"], set()).add(s)
    here = norm_name(site)
    out: list[dict[str, Any]] = []
    for nik, it in fresh.items():
        name = it["name"] or (master[nik]["employee_name"] if nik in master else "")
        m = master.get(nik)
        master_site = str(m["site_name"] or "").strip() if m else ""
        if here and master_site and norm_name(master_site) != here:
            out.append({"nik": nik, "name": name, "kind": "site", "site": master_site,
                        "reason": f"terdaftar di site {master_site} (Master Data), bukan {site}"})
            continue
        if here and not master_site:
            others = sorted(s for s in elsewhere.get(nik, set()) if norm_name(s) != here)
            if others:
                out.append({"nik": nik, "name": name, "kind": "site", "site": others[0],
                            "reason": f"sudah dipakai di proyek site {', '.join(others)}"})
                continue
        jenis = set(it["jenis"]) | (stored.get(nik, set()) if additive else other_chunks.get(nik, set()))
        jenis.discard("")
        if len(jenis) > 1 and jenis != JENIS_NAIK:
            out.append({"nik": nik, "name": name, "kind": "jenis", "jenis": sorted(jenis),
                        "reason": f"tercatat dengan lebih dari satu jenis kerja ({' dan '.join(sorted(jenis))}); "
                                  "yang diperbolehkan hanya PHL lalu Reguler (naik status)"})
    return out


def nik_rule_report(conn: dbapi.Connection) -> dict[str, list[dict[str, Any]]]:
    """Data yang SUDAH tersimpan dan melanggar aturan (untuk laporan; tidak diubah otomatis)."""
    site_of = _space_sites(conn)
    sites: dict[str, set[str]] = {}
    per_space: dict[tuple[str, str, str], set[str]] = {}
    names: dict[str, str] = {}
    for r in conn.execute("SELECT module, space, nik, name, member_key, emp_type FROM proj_members WHERE nik<>''"):
        nik = clean_nik(r["nik"])
        if not nik:
            continue
        names.setdefault(nik, r["name"] or "")
        s = site_of(r["module"], r["space"])
        if s:
            sites.setdefault(nik, set()).add(s)
        j = _row_jenis(r["module"], r["member_key"], r["emp_type"])
        if j:
            per_space.setdefault((nik, r["module"], r["space"]), set()).add(j)
    multi_site = [{"nik": n, "name": names.get(n, ""), "sites": sorted(s)} for n, s in sorted(sites.items())
                  if len({norm_name(x) for x in s}) > 1]
    multi_type = [{"nik": n, "name": names.get(n, ""), "site": site_of(mod, sp), "jenis": sorted(j)}
                  for (n, mod, sp), j in sorted(per_space.items()) if len(j) > 1 and j != JENIS_NAIK]
    return {"multi_site": multi_site, "multi_type": multi_type}


# ---------------------------------------------------------------------------
# GW
# ---------------------------------------------------------------------------
def gw_kind(doc_id: str) -> str | None:
    if GW_MASTER_RE.match(doc_id):
        return "master"
    if GW_DAY_RE.match(doc_id):
        return "day"
    return None


def _gw_month_ov(conn: dbapi.Connection, pf: str, day: str) -> dict[str, Any]:
    row = conn.execute("SELECT payload_json FROM module_store WHERE module='absensi' AND doc_id=?", (f"{pf}absen--{day[:7]}",)).fetchone()
    try:
        return (json.loads(row["payload_json"]) or {}).get("ov") or {} if row else {}
    except (ValueError, AttributeError):
        return {}


def gw_decompose(conn: dbapi.Connection, doc_id: str, data: Any, linker: Linker | None = None, check: bool = False) -> None:
    data = data if isinstance(data, dict) else {}
    m = GW_MASTER_RE.match(doc_id)
    if m:
        pf, k = m.group("pf"), int(m.group("k") or 0)
        site = gw_site_for_prefix(pf)
        if check:
            members = [(mm.get("nik"), mm.get("nama"), gw_jenis(mm.get("tipe"))) for mm in (data.get("list") or []) if isinstance(mm, dict)]
            conflicts = check_nik_rules(conn, "absensi", pf, site, members, chunk=k)
            if conflicts:
                raise NikConflict(conflicts)
        linker = linker or Linker(conn)
        conn.execute("DELETE FROM proj_members WHERE module='absensi' AND space=? AND chunk=?", (pf, k))
        for i, mm in enumerate(data.get("list") or []):
            mm = dict(mm) if isinstance(mm, dict) else {"__raw": mm}
            if "offBy" in mm:  # turunan dari Master Data, bukan isian modul
                mm.pop("offBy", None)
                mm.pop("off", None)
            emp_id = linker.find(mm.get("nik"), mm.get("nama"), site)
            conn.execute("""INSERT INTO proj_members(module,space,chunk,seq,member_key,employee_id,nik,name,emp_type,data_json)
                VALUES('absensi',?,?,?,?,?,?,?,?,?)""", (pf, k, i, f"{mm.get('nik', '')}|{mm.get('tipe', '')}", emp_id, str(mm.get("nik") or ""),
                                                        str(mm.get("nama") or ""), GW_TYPE.get(str(mm.get("tipe") or "").upper(), ""), _dumps(mm)))
        rest = {k2: v for k2, v in data.items() if k2 != "list"}
        _doc_set(conn, "absensi", doc_id, rest)
        return
    m = GW_DAY_RE.match(doc_id)
    if m:
        pf, day = m.group("pf"), m.group("day")
        ov = _gw_month_ov(conn, pf, day)
        conn.execute("DELETE FROM proj_days WHERE module='absensi' AND space=? AND day=?", (pf, day))
        for i, e in enumerate(data.get("e") or []):
            nik = str(e[0]) if isinstance(e, list) and e else ""
            t = str(e[2]) if isinstance(e, list) and len(e) > 2 else ""
            st = str(ov.get(f"{nik}|{day[8:]}") or "")
            conn.execute("""INSERT INTO proj_days(module,space,day,seq,member_key,nik,emp_type,present,status,data_json)
                VALUES('absensi',?,?,?,?,?,?,?,?,?)""", (pf, day, i, f"{nik}|{t}", nik, GW_TYPE.get(t.upper(), ""), 0 if st else 1, st, _dumps(e)))
        rest = {k2: v for k2, v in data.items() if k2 != "e"}
        _doc_set(conn, "absensi", doc_id, rest)
        return
    raise ValueError("bukan dokumen baris GW")


def gw_compose(conn: dbapi.Connection, doc_id: str, linker: Linker | None = None, fill_identity: bool = True) -> Any:
    rest = _doc_get(conn, "absensi", doc_id)
    m = GW_MASTER_RE.match(doc_id)
    if m:
        pf, k = m.group("pf"), int(m.group("k") or 0)
        rows = conn.execute("SELECT employee_id, data_json FROM proj_members WHERE module='absensi' AND space=? AND chunk=? ORDER BY seq",
                            (pf, k)).fetchall()
        if rest is None and not rows:
            return None
        if fill_identity:
            relink(conn)
            linker = linker or Linker(conn)
        lst = []
        for r in rows:
            mm = json.loads(r["data_json"])
            if "__raw" in mm and len(mm) == 1:
                lst.append(mm["__raw"]); continue
            if fill_identity:
                emp = linker.get(r["employee_id"])
                mm = _fill(mm, emp, GW_IDENTITY)
                if emp and emp.get("employment_status") in ("resign", "blacklist") and not mm.get("off"):
                    # V58 (B6): karyawan Resign/Blacklist di Master Data otomatis tidak ikut periode berikutnya
                    mm["off"] = True
                    mm["offBy"] = emp["employment_status"]
            lst.append(mm)
        return {**(rest or {}), "list": lst}
    m = GW_DAY_RE.match(doc_id)
    if m:
        pf, day = m.group("pf"), m.group("day")
        rows = conn.execute("SELECT data_json FROM proj_days WHERE module='absensi' AND space=? AND day=? ORDER BY seq", (pf, day)).fetchall()
        if rest is None and not rows:
            return None
        return {**(rest or {}), "e": [json.loads(r["data_json"]) for r in rows]}
    raise ValueError("bukan dokumen baris GW")


def gw_refresh_ov(conn: dbapi.Connection, doc_id: str, data: Any) -> None:
    """Dokumen bulanan GW berisi koreksi status (ov) — sinkronkan kolom present/status di baris harian."""
    m = re.match(r"^(?P<pf>[a-z0-9_]*)absen--(?P<mon>\d{4}-\d{2})$", doc_id)
    if not m or not isinstance(data, dict):
        return
    pf, mon, ov = m.group("pf"), m.group("mon"), data.get("ov") or {}
    for r in conn.execute("SELECT day, seq, nik FROM proj_days WHERE module='absensi' AND space=? AND day LIKE ?", (pf, mon + "-%")).fetchall():
        st = str(ov.get(f"{r['nik']}|{r['day'][8:]}") or "")
        conn.execute("UPDATE proj_days SET present=?, status=? WHERE module='absensi' AND space=? AND day=? AND seq=?",
                     (0 if st else 1, st, pf, r["day"], r["seq"]))


def gw_sync_catalog(conn: dbapi.Connection, data: Any) -> None:
    """Daftar proyek GW (config--proyekgw) → katalog projects."""
    keep = set()
    for p in (data or {}).get("list") or [] if isinstance(data, dict) else []:
        if not isinstance(p, dict) or not p.get("id"):
            continue
        gw, site = str(p.get("gw") or ""), str(p.get("site") or "")
        pf = gw_prefix(gw, site)
        bulan = str(p.get("bulan") or "")
        keep.add(str(p["id"]))
        conn.execute("""INSERT INTO projects(id,module,space,site,name,period,start,"end",archived,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(module,id) DO UPDATE SET space=excluded.space, site=excluded.site, name=excluded.name, period=excluded.period,
            start=excluded.start, "end"=excluded."end", updated_at=excluded.updated_at""",
                     (str(p["id"]), "absensi", pf, "GW " + gw, str(p.get("nama") or ""), bulan, bulan + "-01" if bulan else "", "", 0, _now()))
    if keep:
        conn.execute(f"DELETE FROM projects WHERE module='absensi' AND id NOT IN ({','.join('?' * len(keep))})", list(keep))
    else:
        conn.execute("DELETE FROM projects WHERE module='absensi'")


def gw_prefix(gw: str, site: str) -> str:
    site = str(site or "").strip().upper()
    if gw == "SEA" and not site:
        return ""
    if gw == "SUB" and (not site or site == "MALAM"):
        return "sub_"
    return gw.lower() + "_" + re.sub(r"[^a-z0-9]+", "", site.lower()) + "_"


# ---------------------------------------------------------------------------
# SCM
# ---------------------------------------------------------------------------
def scm_site(p: dict[str, Any]) -> str:
    return str(p.get("name") or p.get("key") or "").strip()


def scm_decompose(conn: dbapi.Connection, state: dict[str, Any], allowed: Callable[[str], bool] | None = None,
                  username: str = "", linker: Linker | None = None, check: bool = False) -> dict[str, int]:
    """Tulis state SCM ke baris. Akun yang dibatasi site tidak bisa menulis/menghapus proyek di luar site-nya."""
    allowed = allowed or (lambda s: True)
    linker = linker or Linker(conn)
    ps = state.get("ps") or {}
    stats = {"projects": 0, "members": 0, "days": 0, "skipped": 0, "deleted": 0}
    conflicts: list[dict[str, Any]] = []
    existing = {r["id"]: r["site"] for r in conn.execute("SELECT id, site FROM projects WHERE module='jnt'")}
    for pid, p in ps.items():
        if not isinstance(p, dict):
            continue
        site = scm_site(p)
        if not allowed(site) or (pid in existing and not allowed(existing[pid])):
            stats["skipped"] += 1
            continue
        if check:
            emps = [e for e in (p.get("emps") or []) if isinstance(e, dict)]
            found = check_nik_rules(conn, "jnt", str(pid), site, [(e.get("nik"), e.get("n"), scm_jenis(e)) for e in emps])
            conflicts.extend({**c, "project": str(p.get("name") or pid)} for c in found)
            if found:
                continue
        _scm_write_project(conn, str(pid), p, linker, username, stats)
    if conflicts:
        raise NikConflict(conflicts)
    for pid, site in existing.items():
        if pid not in ps and allowed(site):
            _scm_delete_project(conn, pid)
            stats["deleted"] += 1
    rest = {k: v for k, v in state.items() if k != "ps"}
    old = _doc_get(conn, "jnt", "state") or {}
    if not allowed("\0"):  # akun ber-site: pengaturan umum SCM tetap milik akun tanpa batas site
        rest = {**old, **{k: v for k, v in rest.items() if k in ("cur", "tab")}}
    _doc_set(conn, "jnt", "state", rest)
    return stats


def _scm_delete_project(conn: dbapi.Connection, pid: str) -> None:
    conn.execute("DELETE FROM projects WHERE module='jnt' AND id=?", (pid,))
    conn.execute("DELETE FROM proj_members WHERE module='jnt' AND space=?", (pid,))
    conn.execute("DELETE FROM proj_days WHERE module='jnt' AND space=?", (pid,))
    conn.execute("DELETE FROM proj_docs WHERE module='jnt' AND doc_id=?", ("p:" + pid,))


def _scm_write_project(conn: dbapi.Connection, pid: str, p: dict[str, Any], linker: Linker, username: str, stats: dict[str, int]) -> None:
    site = scm_site(p)
    emps = p.get("emps") if isinstance(p.get("emps"), list) else []
    settings = {k: v for k, v in p.items() if k != "emps"}
    if "emps" not in p:
        settings["__noemps"] = 1
    new_doc = _dumps(settings)
    old_doc = conn.execute("SELECT data_json FROM proj_docs WHERE module='jnt' AND doc_id=?", ("p:" + pid,)).fetchone()
    start, end = str(p.get("start") or ""), str(p.get("end") or "")
    conn.execute("""INSERT INTO projects(id,module,space,site,name,period,start,"end",archived,updated_at,updated_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(module,id) DO UPDATE SET site=excluded.site, name=excluded.name, period=excluded.period, start=excluded.start, "end"=excluded."end",
        archived=excluded.archived, updated_at=CASE WHEN projects.site<>excluded.site OR projects.name<>excluded.name OR projects.start<>excluded.start
        OR projects."end"<>excluded."end" THEN excluded.updated_at ELSE projects.updated_at END, updated_by=excluded.updated_by""",
                 (pid, "jnt", pid, site, str(p.get("name") or ""), start[:7], start, end, 1 if p.get("arc") or p.get("archived") else 0, _now(), username))
    if not old_doc or old_doc["data_json"] != new_doc:
        conn.execute("INSERT INTO proj_docs(module,doc_id,data_json,updated_at) VALUES('jnt',?,?,?) ON CONFLICT(module,doc_id) DO UPDATE SET data_json=excluded.data_json, updated_at=excluded.updated_at",
                     ("p:" + pid, new_doc, _now()))
    # Baris karyawan & absensi: tulis ulang hanya bila berubah (dibandingkan per baris)
    old_m = {r["seq"]: (r["data_json"], r["employee_id"]) for r in conn.execute("SELECT seq, data_json, employee_id FROM proj_members WHERE module='jnt' AND space=?", (pid,))}
    old_d = {(r["day"], r["seq"]): r["data_json"] for r in conn.execute("SELECT day, seq, data_json FROM proj_days WHERE module='jnt' AND space=?", (pid,))}
    new_d: dict[tuple[str, int], tuple[str, str, int, str]] = {}
    for i, e in enumerate(emps):
        if not isinstance(e, dict):
            e = {"__raw": e}
        base = {k: v for k, v in e.items() if k not in SCM_DAY_KEYS and k not in ("ms", "msAt")}
        for k in SCM_DAY_KEYS:
            if k in e and not isinstance(e[k], dict):
                base[k] = e[k]
        present_keys = [k for k in SCM_DAY_KEYS if isinstance(e.get(k), dict)]
        base["__dk"] = present_keys
        data = _dumps(base)
        old = old_m.pop(i, None)
        emp_id = old[1] if old and old[0] == data else linker.find(e.get("nik"), e.get("n"), site)
        if not old or old[0] != data or old[1] != emp_id:
            conn.execute("""INSERT INTO proj_members(module,space,chunk,seq,member_key,employee_id,nik,name,emp_type,data_json) VALUES('jnt',?,0,?,?,?,?,?,?,?)
                ON CONFLICT(module,space,chunk,seq) DO UPDATE SET member_key=excluded.member_key, employee_id=excluded.employee_id, nik=excluded.nik,
                name=excluded.name, emp_type=excluded.emp_type, data_json=excluded.data_json""",
                         (pid, i, str(i), emp_id, str(e.get("nik") or ""), str(e.get("n") or ""), "PHL" if e.get("div") == "PHL" else "Reguler", data))
        stats["members"] += 1
        etype = "PHL" if e.get("div") == "PHL" else "Reguler"
        days: dict[str, dict[str, Any]] = {}
        for k in present_keys:
            for d, v in e[k].items():
                days.setdefault(str(d), {})[k] = v
        for d, vals in days.items():
            a = vals.get("a")
            new_d[(d, i)] = (_dumps(vals), etype, 1 if a == "H" else 0, str(a or "") if not isinstance(a, (dict, list)) else "")
    for seq in old_m:
        conn.execute("DELETE FROM proj_members WHERE module='jnt' AND space=? AND seq=?", (pid, seq))
    for key in set(old_d) - set(new_d):
        conn.execute("DELETE FROM proj_days WHERE module='jnt' AND space=? AND day=? AND seq=?", (pid, key[0], key[1]))
    for (d, i), (data, etype, present, status) in new_d.items():
        if old_d.get((d, i)) != data:
            conn.execute("""INSERT INTO proj_days(module,space,day,seq,member_key,nik,emp_type,present,status,data_json) VALUES('jnt',?,?,?,?,'',?,?,?,?)
                ON CONFLICT(module,space,day,seq) DO UPDATE SET emp_type=excluded.emp_type, present=excluded.present, status=excluded.status,
                data_json=excluded.data_json""", (pid, d, i, str(i), etype, present, status, data))
        stats["days"] += 1
    stats["projects"] += 1


def scm_compose(conn: dbapi.Connection, allowed: Callable[[str], bool] | None = None, fill_identity: bool = True,
                linker: Linker | None = None) -> dict[str, Any] | None:
    allowed = allowed or (lambda s: True)
    if fill_identity:
        relink(conn)
    rest = _doc_get(conn, "jnt", "state")
    projects = conn.execute("SELECT id, site FROM projects WHERE module='jnt' ORDER BY ord").fetchall()
    if rest is None and not projects:
        return None
    if fill_identity:
        linker = linker or Linker(conn)
    ps: dict[str, Any] = {}
    for pr in projects:
        if not allowed(pr["site"]):
            continue
        ps[pr["id"]] = scm_compose_project(conn, pr["id"], linker if fill_identity else None)
    state = dict(rest or {})
    state["ps"] = ps
    return state


def scm_compose_project(conn: dbapi.Connection, pid: str, linker: Linker | None) -> dict[str, Any]:
    p = _doc_get(conn, "jnt", "p:" + pid) or {}
    noemps = p.pop("__noemps", None)
    emps: list[Any] = []
    days: dict[int, dict[str, dict[str, Any]]] = {}
    for r in conn.execute("SELECT day, seq, data_json FROM proj_days WHERE module='jnt' AND space=? ORDER BY day", (pid,)):
        for k, v in json.loads(r["data_json"]).items():
            days.setdefault(r["seq"], {}).setdefault(k, {})[r["day"]] = v
    for r in conn.execute("SELECT seq, employee_id, data_json FROM proj_members WHERE module='jnt' AND space=? AND chunk=0 ORDER BY seq", (pid,)):
        e = json.loads(r["data_json"])
        if "__raw" in e and len(e) == 1:
            emps.append(e["__raw"]); continue
        dk = e.pop("__dk", [])
        for k in dk:
            e[k] = days.get(r["seq"], {}).get(k, {})
        if linker is not None:
            emp = linker.get(r["employee_id"])
            e = _fill(e, emp, SCM_IDENTITY)
            if emp and emp.get("employment_status") in ("resign", "blacklist"):
                e["ms"] = emp["employment_status"]
                e["msAt"] = str(emp.get("status_changed_at") or "")[:10]
        emps.append(e)
    if not noemps:
        p["emps"] = emps
    return p


# ---------------------------------------------------------------------------
# Dokumen kecil
# ---------------------------------------------------------------------------
def _doc_get(conn: dbapi.Connection, module: str, doc_id: str) -> Any:
    r = conn.execute("SELECT data_json FROM proj_docs WHERE module=? AND doc_id=?", (module, doc_id)).fetchone()
    return json.loads(r["data_json"]) if r else None


def _doc_set(conn: dbapi.Connection, module: str, doc_id: str, value: Any) -> None:
    conn.execute("""INSERT INTO proj_docs(module,doc_id,data_json,updated_at) VALUES(?,?,?,?)
        ON CONFLICT(module,doc_id) DO UPDATE SET data_json=excluded.data_json, updated_at=excluded.updated_at""", (module, doc_id, _dumps(value), _now()))


def rows_enabled(conn: dbapi.Connection) -> bool:
    r = conn.execute("SELECT value FROM app_meta WHERE key='projects_rows'").fetchone()
    return bool(r and r["value"] == "1")


# ---------------------------------------------------------------------------
# Baca/tulis dokumen modul (dipakai endpoint module-store dan pembaca server lain)
# ---------------------------------------------------------------------------
def get_payload(conn: dbapi.Connection, module: str, doc_id: str, payload_json: str | None) -> Any:
    if payload_json is None:
        return None
    if payload_json == MARKER and module == "absensi" and gw_kind(doc_id):
        return gw_compose(conn, doc_id)
    return json.loads(payload_json)


def get(conn: dbapi.Connection, module: str, doc_id: str) -> Any:
    r = conn.execute("SELECT payload_json FROM module_store WHERE module=? AND doc_id=?", (module, doc_id)).fetchone()
    try:
        return get_payload(conn, module, doc_id, r["payload_json"] if r else None)
    except (ValueError, TypeError):
        return None


def store_payload(conn: dbapi.Connection, module: str, doc_id: str, data: Any) -> str:
    """Kembalikan isi kolom payload_json: penanda baris untuk dokumen yang disimpan per baris, JSON biasa untuk lainnya."""
    if module == "absensi" and rows_enabled(conn):
        if gw_kind(doc_id):
            gw_decompose(conn, doc_id, data, check=True)
            return MARKER
        if re.match(r"^[a-z0-9_]*absen--\d{4}-\d{2}$", doc_id):
            gw_refresh_ov(conn, doc_id, data)
        if doc_id == "config--proyekgw":
            gw_sync_catalog(conn, data)
    return _dumps(data)


def delete_rows(conn: dbapi.Connection, module: str, doc_id: str) -> None:
    if module != "absensi":
        return
    m = GW_MASTER_RE.match(doc_id)
    if m:
        conn.execute("DELETE FROM proj_members WHERE module='absensi' AND space=? AND chunk=?", (m.group("pf"), int(m.group("k") or 0)))
    m = GW_DAY_RE.match(doc_id)
    if m:
        conn.execute("DELETE FROM proj_days WHERE module='absensi' AND space=? AND day=?", (m.group("pf"), m.group("day")))
    conn.execute("DELETE FROM proj_docs WHERE module='absensi' AND doc_id=?", (doc_id,))


# ---------------------------------------------------------------------------
# Hitungan untuk Ringkasan & Master Data
# ---------------------------------------------------------------------------
def attendance_trend(conn: dbapi.Connection, date_from: str, date_to: str, sites: list[str] | None,
                     modules: tuple[str, ...]) -> list[dict[str, Any]]:
    """Jumlah orang hadir per hari per site per jenis (Reguler/PHL) dari absensi proyek."""
    if not modules:
        return []
    out: dict[tuple[str, str, str], set] = {}
    q = f"""SELECT d.module, d.space, d.day, d.emp_type, d.member_key, d.nik FROM proj_days d
        WHERE d.present=1 AND d.day BETWEEN ? AND ? AND d.module IN ({','.join('?' * len(modules))})"""
    scm_site = {r["id"]: r["site"] for r in conn.execute("SELECT id, site FROM projects WHERE module='jnt'")}
    for r in conn.execute(q, (date_from, date_to, *modules)):
        site = gw_site_for_prefix(r["space"]) if r["module"] == "absensi" else scm_site.get(r["space"], "")
        if sites is not None and site.strip().casefold() not in sites:
            continue
        who = (r["module"], r["space"], r["nik"] or r["member_key"])
        out.setdefault((r["day"], site, r["emp_type"] or "Belum ditentukan"), set()).add(who)
    return [{"day": d, "site": s, "type": t, "count": len(v)} for (d, s, t), v in sorted(out.items())]


def relink(conn: dbapi.Connection) -> int:
    """Hubungkan ulang orang di proyek yang belum/tidak lagi terhubung ke Master Data
    (mis. karyawan baru masuk Master Data lewat sinkron sesudah proyek disimpan, atau data karyawan digabung)."""
    rows = conn.execute("""SELECT m.module, m.space, m.chunk, m.seq, m.nik, m.name FROM proj_members m
        WHERE m.employee_id IS NULL OR m.employee_id NOT IN (SELECT id FROM employees)""").fetchall()
    if not rows:
        return 0
    linker = Linker(conn)
    scm_sites = {r["id"]: r["site"] for r in conn.execute("SELECT id, site FROM projects WHERE module='jnt'")}
    n = 0
    for r in rows:
        site = gw_site_for_prefix(r["space"]) if r["module"] == "absensi" else scm_sites.get(r["space"], "")
        emp = linker.find(r["nik"], r["name"], site)
        conn.execute("UPDATE proj_members SET employee_id=? WHERE module=? AND space=? AND chunk=? AND seq=?",
                     (emp, r["module"], r["space"], r["chunk"], r["seq"]))
        n += 1 if emp else 0
    return n


def attendance_info(conn: dbapi.Connection, month: str | None) -> dict[str, Any]:
    """Keterangan kolom Masuk: bulan terakhir yang punya absensi hadir, dan orang di absensi bulan itu
    yang belum terhubung ke Master Data (nama/NIK tidak cocok) sehingga tidak terhitung."""
    r = conn.execute("SELECT MAX(substr(day,1,7)) AS m FROM proj_days WHERE present=1").fetchone()
    latest = (r["m"] if r else None) or None
    like = (month + "-%") if month and re.fullmatch(r"\d{4}-\d{2}", month) else "%"
    scm_sites = {x["id"]: (x["site"] or x["id"]) for x in conn.execute("SELECT id, site FROM projects WHERE module='jnt'")}
    seen: dict[tuple[str, str], dict[str, Any]] = {}
    for x in conn.execute("""SELECT DISTINCT m.module, m.space, m.name, d.day FROM proj_days d JOIN proj_members m
            ON m.module=d.module AND m.space=d.space AND (
                (d.module='jnt' AND m.seq=d.seq AND m.chunk=0 AND d.member_key=m.member_key) OR (d.module='absensi' AND m.member_key LIKE d.nik || '|%'))
            WHERE d.present=1 AND d.day LIKE ? AND m.employee_id IS NULL""", (like,)):
        site = gw_site_for_prefix(x["space"]) if x["module"] == "absensi" else scm_sites.get(x["space"], "")
        k = (norm_name(x["name"]), site)
        it = seen.setdefault(k, {"name": x["name"] or "", "site": site, "days": 0})
        it["days"] += 1
    unlinked = sorted(seen.values(), key=lambda v: (-v["days"], v["name"]))
    return {"latest_month": latest, "rows_enabled": rows_enabled(conn), "unlinked": unlinked}


def attendance_counts_by_employee(conn: dbapi.Connection, month: str | None) -> dict[str, int]:
    """Hari hadir per employee_id (Master Data) dari absensi proyek. Satu hari dihitung sekali walau di beberapa proyek."""
    relink(conn)
    like = (month + "-%") if month and re.fullmatch(r"\d{4}-\d{2}", month) else "%"
    out: dict[str, set] = {}
    for r in conn.execute("""SELECT m.employee_id, d.day FROM proj_days d JOIN proj_members m
            ON m.module=d.module AND m.space=d.space AND (
                (d.module='jnt' AND m.seq=d.seq AND m.chunk=0 AND d.member_key=m.member_key) OR (d.module='absensi' AND m.member_key LIKE d.nik || '|%'))
            WHERE d.present=1 AND d.day LIKE ? AND m.employee_id IS NOT NULL""", (like,)):
        out.setdefault(r["employee_id"], set()).add(r["day"])
    return {k: len(v) for k, v in out.items()}
