"""V59 — Sistem job latar belakang dengan progres X/N.

Satu sistem dipakai bersama oleh: Import ZIP PKHL (pratinjau & terapkan), retensi 6 bulan, ekspor absensi
dengan template, impor Excel PKHL/PKWT/BPJS, dan "baca dokumen" (autofill tanggal).

Modul ini murni (tidak bergantung pada FastAPI): menerima fungsi ``connect()`` SQLite dan folder file hasil.
Progres disimpan di tabel ``jobs`` (migrasi 005), sehingga tetap terbaca setelah halaman di-refresh dan dari
worker mana pun. Job yang masih berjalan saat server dimulai ulang ditandai gagal.

Bentuk status (GET /api/v1/jobs/{id}):
    {id, kind, status, stage_no, stage_total, stage_label, done, total, unit, percent, message, errors[], result, has_file}
"""
from __future__ import annotations

import json
import logging
import threading
import time
import traceback
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable

log = logging.getLogger("shelter.jobs")

MAX_ERRORS = 500           # error per baris yang disimpan (sisanya dihitung saja)
WRITE_INTERVAL = 0.4       # detik: progres tidak ditulis ke database lebih sering dari ini
KEEP_HOURS = 24            # job selesai/gagal dihapus setelah sekian jam
STATUS_DONE = ("done", "failed", "cancelled")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


class JobCancelled(Exception):
    pass


class Progress:
    """Dipakai fungsi kerja untuk melaporkan tahap & hitungan X/N."""

    def __init__(self, manager: "JobManager", job_id: str):
        self._m, self.job_id = manager, job_id
        self._state: dict[str, Any] = {"stage_no": 0, "stage_total": 0, "stage_label": "", "done": 0, "total": 0, "unit": "", "message": ""}
        self._errors: list[Any] = []
        self._error_count = 0
        self._last_write = 0.0
        self.result: dict[str, Any] = {}

    # --- tahap -------------------------------------------------------------------------------------
    def stage(self, no: int, total: int, label: str, items: int = 0, unit: str = "") -> None:
        """Mulai tahap ``no`` dari ``total``; ``items`` = N untuk hitungan X/N pada tahap ini (0 = tanpa hitungan)."""
        self._state.update(stage_no=int(no), stage_total=int(total), stage_label=str(label)[:200], done=0,
                           total=max(0, int(items or 0)), unit=str(unit or "")[:30])
        self._flush(force=True)

    def set_total(self, items: int, unit: str | None = None) -> None:
        self._state["total"] = max(0, int(items or 0))
        if unit is not None:
            self._state["unit"] = str(unit)[:30]
        self._flush(force=True)

    def tick(self, n: int = 1) -> None:
        self._state["done"] = min(self._state["done"] + n, self._state["total"] or (self._state["done"] + n))
        self._flush()

    def set_done(self, done: int) -> None:
        self._state["done"] = max(0, int(done))
        self._flush()

    def message(self, text: str) -> None:
        self._state["message"] = str(text)[:500]
        self._flush(force=True)

    def error(self, text: str, row: Any = None) -> None:
        """Catat error per baris/berkas (job tetap berjalan)."""
        self._error_count += 1
        if len(self._errors) < MAX_ERRORS:
            self._errors.append({"row": row, "message": str(text)[:300]} if row is not None else {"message": str(text)[:300]})
        self._flush()

    @property
    def error_count(self) -> int:
        return self._error_count

    def check_cancel(self) -> None:
        if self._m.is_cancel_requested(self.job_id):
            raise JobCancelled()

    # --- tulis -------------------------------------------------------------------------------------
    def _flush(self, force: bool = False) -> None:
        # Tidak pernah menulis database dari thread kerja (bisa sedang memegang transaksi tulis SQLite):
        # status disimpan di memori, lalu thread penulis menyalinnya ke tabel jobs.
        self._m._set_live(self.job_id, status="running", errors_json=json.dumps(self._errors, ensure_ascii=False, default=str),
                          **self._state)


def public_view(row: dict[str, Any]) -> dict[str, Any]:
    total, done = int(row.get("total") or 0), int(row.get("done") or 0)
    st_no, st_total = int(row.get("stage_no") or 0), int(row.get("stage_total") or 0)
    if row.get("status") == "done":
        percent = 100
    elif total:
        # persen keseluruhan: tahap selesai + bagian tahap berjalan
        base = (st_no - 1) / st_total if st_total else 0
        percent = int(round(100 * (base + (done / total) / (st_total or 1))))
    elif st_total:
        percent = int(round(100 * max(0, st_no - 1) / st_total))
    else:
        percent = 0
    try:
        errors = json.loads(row.get("errors_json") or "[]")
    except ValueError:
        errors = []
    try:
        result = json.loads(row.get("result_json") or "{}")
    except ValueError:
        result = {}
    return {"id": row["id"], "kind": row["kind"], "status": row["status"], "stage_no": st_no, "stage_total": st_total,
            "stage_label": row.get("stage_label") or "", "done": done, "total": total, "unit": row.get("unit") or "",
            "percent": max(0, min(100, percent)), "message": row.get("message") or "", "errors": errors, "result": result,
            "has_file": bool(row.get("result_file")), "created_at": row.get("created_at"), "finished_at": row.get("finished_at") or ""}


class JobManager:
    def __init__(self, connect: Callable[[], Any], files_dir: Path, keep_hours: int = KEEP_HOURS):
        self.connect = connect
        self.files_dir = Path(files_dir)
        self.files_dir.mkdir(parents=True, exist_ok=True)
        self.keep_hours = keep_hours
        self._cancel: set[str] = set()
        self._lock = threading.Lock()
        self._live: dict[str, dict[str, Any]] = {}      # status terkini job yang berjalan di proses ini
        self._dirty: set[str] = set()
        self._live_lock = threading.Lock()
        self._wake = threading.Event()
        self._writer: threading.Thread | None = None

    # --- status hidup (memori) + thread penulis ------------------------------------------------------
    def _set_live(self, job_id: str, **fields: Any) -> None:
        with self._live_lock:
            row = self._live.setdefault(job_id, {})
            row.update(fields)
            self._dirty.add(job_id)
        self._ensure_writer()
        self._wake.set()

    def _ensure_writer(self) -> None:
        if self._writer is None or not self._writer.is_alive():
            self._writer = threading.Thread(target=self._writer_loop, name="jobs-writer", daemon=True)
            self._writer.start()

    def _writer_loop(self) -> None:
        while True:
            self._wake.wait(timeout=5)
            self._wake.clear()
            time.sleep(WRITE_INTERVAL)
            self.flush_live()

    def flush_live(self) -> None:
        with self._live_lock:
            pending = {j: dict(self._live.get(j, {})) for j in self._dirty}
            self._dirty.clear()
        for j, fields in pending.items():
            if not fields:
                continue
            try:
                self._update(j, _only_running=True, **fields)
            except Exception:  # database sibuk: dicoba lagi pada putaran berikutnya
                with self._live_lock:
                    self._dirty.add(j)

    # --- penyimpanan -------------------------------------------------------------------------------
    def _update(self, job_id: str, _only_running: bool = False, **fields: Any) -> None:
        fields["updated_at"] = _now()
        cols = ", ".join(f"{k}=?" for k in fields)
        guard = " AND status NOT IN ('done','failed','cancelled')" if _only_running else ""
        with self._lock, self.connect() as conn:
            conn.execute(f"UPDATE jobs SET {cols} WHERE id=?{guard}", (*fields.values(), job_id))

    def _row(self, job_id: str) -> dict[str, Any] | None:
        with self.connect() as conn:
            cur = conn.execute("SELECT * FROM jobs WHERE id=?", (job_id,))
            r = cur.fetchone()
            if r is None:
                return None
            row = dict(zip([d[0] for d in cur.description], r))
        with self._live_lock:
            live = self._live.get(job_id)
            if live and row.get("status") not in STATUS_DONE:
                row.update(live)
        return row

    # --- API ---------------------------------------------------------------------------------------
    def create(self, kind: str, actor: dict[str, Any] | None) -> str:
        actor = actor or {}
        job_id = uuid.uuid4().hex
        now = _now()
        with self._lock, self.connect() as conn:
            conn.execute("""INSERT INTO jobs(id,kind,owner_id,owner_username,status,created_at,updated_at)
                VALUES(?,?,?,?, 'queued', ?, ?)""", (job_id, kind, str(actor.get("id") or ""), str(actor.get("username") or ""), now, now))
        return job_id

    def start(self, kind: str, actor: dict[str, Any] | None, work: Callable[[Progress], Any], *, sync: bool = False) -> str:
        """Buat job lalu jalankan ``work(progress)`` di thread. ``work`` mengembalikan dict hasil,
        atau (dict, bytes, nama_file) bila menghasilkan file unduhan. ``sync=True`` menjalankan di thread pemanggil (tes)."""
        job_id = self.create(kind, actor)
        if sync:
            self._run(job_id, work)
        else:
            threading.Thread(target=self._run, args=(job_id, work), name=f"job-{kind}-{job_id[:6]}", daemon=True).start()
        return job_id

    def _run(self, job_id: str, work: Callable[[Progress], Any]) -> None:
        p = Progress(self, job_id)
        self._set_live(job_id, status="running")
        try:
            out = work(p)
            file_name = ""
            if isinstance(out, tuple):
                result, content, name = out
                file_name = f"{job_id}__{Path(str(name)).name}"
                (self.files_dir / file_name).write_bytes(content)
            else:
                result = out or {}
            result = dict(result or {})
            if p.error_count:
                result.setdefault("errors", p.error_count)
            st = p._state
            self._update(job_id, status="done", stage_no=st["stage_total"] or st["stage_no"], stage_total=st["stage_total"],
                         stage_label=st["stage_label"], done=st["total"] or st["done"], total=st["total"], unit=st["unit"],
                         message=str(result.get("summary") or st["message"] or "Selesai")[:500],
                         errors_json=json.dumps(p._errors, ensure_ascii=False, default=str),
                         result_json=json.dumps(result, ensure_ascii=False, default=str), result_file=file_name, finished_at=_now())
        except JobCancelled:
            self._update(job_id, status="cancelled", message="Dibatalkan.", finished_at=_now())
        except Exception as exc:  # error tak terduga: job gagal, detail di log server
            log.error("Job %s gagal: %s\n%s", job_id, exc, traceback.format_exc())
            detail = getattr(exc, "detail", None) or str(exc) or exc.__class__.__name__
            self._update(job_id, status="failed", message=f"Gagal: {str(detail)[:400]}",
                         errors_json=json.dumps(p._errors, ensure_ascii=False, default=str), finished_at=_now())
        finally:
            self._cancel.discard(job_id)
            with self._live_lock:
                self._live.pop(job_id, None)
                self._dirty.discard(job_id)

    def can_see(self, row: dict[str, Any], actor: dict[str, Any] | None) -> bool:
        actor = actor or {}
        return bool(actor.get("is_owner")) or (bool(row.get("owner_id")) and row.get("owner_id") == str(actor.get("id") or ""))

    def get(self, job_id: str, actor: dict[str, Any] | None) -> dict[str, Any] | None:
        """Status job untuk ``actor``; None bila tidak ada atau bukan miliknya (Pemilik boleh melihat semua)."""
        row = self._row(job_id)
        if row is None or not self.can_see(row, actor):
            return None
        return public_view(row)

    def file(self, job_id: str, actor: dict[str, Any] | None) -> tuple[Path, str] | None:
        row = self._row(job_id)
        if row is None or not self.can_see(row, actor) or not row.get("result_file"):
            return None
        path = (self.files_dir / row["result_file"]).resolve()
        if self.files_dir.resolve() not in path.parents or not path.is_file():
            return None
        return path, row["result_file"].split("__", 1)[-1]

    def list_for(self, actor: dict[str, Any] | None, active_only: bool = True) -> list[dict[str, Any]]:
        actor = actor or {}
        with self.connect() as conn:
            cur = conn.execute("SELECT * FROM jobs WHERE owner_id=? ORDER BY created_at DESC LIMIT 50", (str(actor.get("id") or ""),))
            names = [d[0] for d in cur.description]
            rows = [dict(zip(names, r)) for r in cur.fetchall()]
        with self._live_lock:
            for r in rows:
                if r["id"] in self._live and r["status"] not in STATUS_DONE:
                    r.update(self._live[r["id"]])
        if active_only:
            rows = [r for r in rows if r["status"] not in STATUS_DONE]
        return [public_view(r) for r in rows]

    def request_cancel(self, job_id: str, actor: dict[str, Any] | None) -> bool:
        row = self._row(job_id)
        if row is None or not self.can_see(row, actor) or row["status"] in STATUS_DONE:
            return False
        self._cancel.add(job_id)
        return True

    def is_cancel_requested(self, job_id: str) -> bool:
        return job_id in self._cancel

    def mark_interrupted(self) -> int:
        """Saat server mulai: job yang tercatat berjalan dari proses sebelumnya tidak akan selesai."""
        with self._lock, self.connect() as conn:
            return conn.execute("""UPDATE jobs SET status='failed', message='Gagal: server dimulai ulang saat proses berjalan. Jalankan lagi.',
                finished_at=?, updated_at=? WHERE status IN ('queued','running')""", (_now(), _now())).rowcount

    def cleanup(self, keep_hours: int | None = None) -> int:
        """Hapus job selesai/gagal yang lebih tua dari ``keep_hours`` beserta file hasilnya."""
        cutoff = (datetime.now(timezone.utc) - timedelta(hours=self.keep_hours if keep_hours is None else keep_hours)).isoformat()
        with self._lock, self.connect() as conn:
            rows = conn.execute("SELECT id, result_file FROM jobs WHERE status IN ('done','failed','cancelled') AND updated_at<?",
                                (cutoff,)).fetchall()
            for jid, fname in rows:
                if fname:
                    (self.files_dir / fname).unlink(missing_ok=True)
            conn.executemany("DELETE FROM jobs WHERE id=?", [(r[0],) for r in rows])
        return len(rows)
