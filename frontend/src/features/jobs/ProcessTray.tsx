/**
 * Panel "Proses" mengambang (pojok kanan bawah) + jendela detail proses.
 * Keduanya tidak memblokir halaman: pengguna tetap bisa bekerja sambil proses berjalan.
 */
import { useEffect } from "react";
import { Icon } from "@/shared/ui/Icon";
import { formatTime } from "@/shared/lib/format";
import { ProcessDetailBody, ProgressBlock } from "./ProcessDetails";
import { useProcesses } from "./ProcessProvider";
import { isFinished, type Process } from "./types";

const STATUS_TEXT: Record<Process["status"], string> = {
  uploading: "Mengunggah",
  starting: "Memulai",
  queued: "Antre",
  running: "Berjalan",
  done: "Selesai",
  failed: "Gagal",
  cancelled: "Dibatalkan",
};

function needsReview(p: Process) {
  return p.status === "done" && !p.seen && (p.detail.type === "import-preview" || p.detail.type === "pkhl-zip-preview" || !!p.reopen);
}

function ProcessItem({ p }: { p: Process }) {
  const { open, cancel, dismiss, download } = useProcesses();
  const finished = isFinished(p.status);
  const review = needsReview(p);
  return (
    <li className={`proc-item ${p.status}${!p.seen && finished ? " unseen" : ""}`}>
      <button type="button" className="proc-main" onClick={() => open(p.key)} title="Buka detail proses">
        <span className={`proc-dot ${p.status}`} aria-hidden="true" />
        <span className="proc-text">
          <b>{p.title}</b>
          <small>
            {review ? "Siap ditinjau" : STATUS_TEXT[p.status]}
            {!finished && p.stageLabel ? ` · ${p.stageLabel}` : ""}
            {finished && p.message && p.status !== "done" ? ` · ${p.message}` : ""}
            {" · "}
            {formatTime(p.createdAt)}
          </small>
          {!finished && (
            <span className="job-bar mini">
              <span style={{ width: `${p.percent}%` }} />
            </span>
          )}
        </span>
      </button>
      <span className="proc-actions">
        {review && (
          <button type="button" className="btn-sm" onClick={() => open(p.key)}>
            Tinjau
          </button>
        )}
        {p.status === "done" && p.hasFile && (
          <button type="button" className="secondary btn-sm" onClick={() => download(p.key)} aria-label={`Unduh hasil ${p.title}`}>
            <Icon name="download" size={14} />
          </button>
        )}
        {!finished && p.jobId && (
          <button type="button" className="ghost btn-sm" onClick={() => cancel(p.key)} aria-label={`Batalkan ${p.title}`} title="Batalkan">
            <Icon name="x" size={14} />
          </button>
        )}
        {finished && (
          <button type="button" className="ghost btn-sm" onClick={() => dismiss(p.key)} aria-label={`Hapus ${p.title} dari daftar`} title="Hapus dari daftar">
            <Icon name="trash" size={14} />
          </button>
        )}
      </span>
    </li>
  );
}

function ProcessWindow() {
  const { processes, openKey, close } = useProcesses();
  const p = processes.find((x) => x.key === openKey);
  useEffect(() => {
    if (!p) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !document.querySelector(".ui-dialog") && close();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [p, close]);
  if (!p) return null;
  return (
    <section className="proc-window" role="dialog" aria-modal="false" aria-label={p.title}>
      <header className="proc-window-head">
        <div>
          <h3>{p.title}</h3>
          <p className="muted">{STATUS_TEXT[p.status]} · dimulai {formatTime(p.createdAt)}</p>
        </div>
        <div className="actions">
          {p.reopen && (
            <button type="button" className="secondary btn-sm" onClick={() => (p.reopen?.(), close())}>
              Buka di modul
            </button>
          )}
          <button type="button" className="ghost icon-btn" aria-label="Perkecil" title="Perkecil (proses tetap berjalan)" onClick={close}>
            <Icon name="x" />
          </button>
        </div>
      </header>
      <div className="proc-window-body">
        <ProcessDetailBody p={p} />
      </div>
    </section>
  );
}

export function ProcessTray() {
  const { processes, trayOpen, setTrayOpen, clearFinished } = useProcesses();
  const running = processes.filter((p) => !isFinished(p.status));
  const unseen = processes.filter((p) => isFinished(p.status) && !p.seen).length;
  const avg = running.length ? Math.round(running.reduce((s, p) => s + p.percent, 0) / running.length) : 100;
  const visible = processes.length > 0;

  useEffect(() => {
    document.body.classList.toggle("has-proc-tray", visible);
    return () => document.body.classList.remove("has-proc-tray");
  }, [visible]);

  if (!visible) return null;
  return (
    <>
      <ProcessWindow />
      <aside className={`proc-tray${trayOpen ? " open" : ""}${!running.length && !unseen && !trayOpen ? " idle" : ""}`} aria-label="Proses latar belakang">
        <button type="button" className="proc-tray-head" aria-expanded={trayOpen} onClick={() => setTrayOpen(!trayOpen)}>
          {running.length ? <span className="proc-spinner" aria-hidden="true" /> : <Icon name="check" size={16} />}
          <span className="proc-tray-title">
            {running.length ? `${running.length} proses berjalan · ${avg}%` : `Proses selesai${unseen ? ` · ${unseen} baru` : ""}`}
          </span>
          <Icon name={trayOpen ? "chevronDown" : "chevronUp"} size={16} />
        </button>
        {trayOpen && (
          <div className="proc-tray-body">
            {running.length === 1 && <ProgressBlock p={running[0]} />}
            <ul className="proc-list">
              {processes.map((p) => (
                <ProcessItem key={p.key} p={p} />
              ))}
            </ul>
            {processes.some((p) => isFinished(p.status)) && (
              <div className="proc-tray-foot">
                <button type="button" className="linklike" onClick={clearFinished}>
                  Bersihkan yang selesai
                </button>
              </div>
            )}
          </div>
        )}
      </aside>
    </>
  );
}
