/**
 * Pusat proses latar belakang.
 *
 * Semua proses panjang (impor, ekspor, baca dokumen, impor ZIP, proses modul Gateway/SCM) didaftarkan di sini.
 * Dialog langsung tertutup setelah proses dimulai; kemajuan tampil di panel "Proses" yang mengambang,
 * sehingga pengguna bisa berpindah menu dan mengerjakan hal lain. Proses tetap berjalan di server
 * walaupun halaman dimuat ulang (job server), dan ditemukan kembali dari GET /api/v1/jobs.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, downloadFile, uploadWithProgress } from "@/shared/api/client";
import { useAuth } from "@/shared/auth/AuthProvider";
import { useFeedback } from "@/shared/ui/feedback";
import { isFinished, kindLabel, type JobStatus, type Process, type ProcessDetail, type ProcessStatus } from "./types";

type Starter =
  | { upload: { path: string; form: FormData }; request?: never }
  | { request: () => Promise<Record<string, unknown>>; upload?: never };

export type RunOptions = Starter & {
  title: string;
  kind: string;
  detail?: ProcessDetail;
  autoDownload?: boolean;
  invalidate?: string[];
};

interface ProcessApi {
  processes: Process[];
  /** Mulai proses baru; mengembalikan kunci proses. Dialog pemanggil boleh langsung ditutup. */
  run: (opts: RunOptions) => string;
  /** Pantau job server yang sudah dimulai di tempat lain (mis. keputusan persetujuan). */
  track: (jobId: string, opts: { title: string; kind: string; detail?: ProcessDetail; invalidate?: string[]; autoDownload?: boolean }) => void;
  cancel: (key: string) => Promise<void>;
  dismiss: (key: string) => void;
  clearFinished: () => void;
  download: (key: string) => Promise<void>;
  openKey: string | null;
  open: (key: string) => void;
  close: () => void;
  trayOpen: boolean;
  setTrayOpen: (v: boolean) => void;
}

const Ctx = createContext<ProcessApi | null>(null);
const DISMISSED_KEY = "process_dismissed";
const RECENT_MS = 3 * 60 * 60 * 1000;

const readDismissed = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(DISMISSED_KEY) || "[]");
  } catch {
    return [];
  }
};
const writeDismissed = (ids: string[]) => {
  try {
    localStorage.setItem(DISMISSED_KEY, JSON.stringify(ids.slice(-200)));
  } catch {
    /* penyimpanan penuh/dimatikan */
  }
};

const fromJob = (j: JobStatus): Partial<Process> => ({
  jobId: j.id,
  kind: j.kind,
  status: (j.status === "interrupted" ? "failed" : j.status) as ProcessStatus,
  percent: j.percent,
  stageLabel: j.stage_label,
  stageNo: j.stage_no,
  stageTotal: j.stage_total,
  done: j.done,
  total: j.total,
  unit: j.unit,
  message: j.message,
  errors: j.errors ?? [],
  result: j.result ?? {},
  hasFile: j.has_file,
});

let seq = 0;
const blank = (over: Partial<Process>): Process => ({
  key: `proc-${Date.now()}-${++seq}`,
  kind: "",
  title: "",
  status: "starting",
  percent: 0,
  stageLabel: "",
  stageNo: 0,
  stageTotal: 0,
  done: 0,
  total: 0,
  unit: "",
  message: "",
  errors: [],
  result: {},
  hasFile: false,
  createdAt: Date.now(),
  local: true,
  detail: { type: "result" },
  seen: false,
  ...over,
});

export function ProcessProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const { status: authStatus } = useAuth();
  const { toast } = useFeedback();
  const [processes, setProcesses] = useState<Process[]>([]);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [trayOpen, setTrayOpen] = useState(false);
  const ref = useRef(processes);
  ref.current = processes;
  const handled = useRef(new Set<string>());

  const patch = useCallback((key: string, p: Partial<Process>) => setProcesses((list) => list.map((x) => (x.key === key ? { ...x, ...p } : x))), []);

  const download = useCallback(async (key: string) => {
    const p = ref.current.find((x) => x.key === key);
    if (!p?.jobId) return;
    try {
      await downloadFile(`/api/v1/jobs/${p.jobId}/file`, String(p.result.filename || "hasil"));
    } catch (e) {
      toast((e as Error).message, "error", 7000);
    }
  }, [toast]);

  // Efek sekali saat proses selesai: muat ulang data terkait, unduh otomatis, beri tahu pengguna.
  const onFinished = useCallback((p: Process) => {
    if (handled.current.has(p.key)) return;
    handled.current.add(p.key);
    if (p.status === "done") {
      (p.invalidate ?? []).forEach((k) => void qc.invalidateQueries({ queryKey: [k] }));
      const r = p.result as { pending?: boolean; message?: string; summary?: string; dry_run?: boolean; nothing_to_apply?: boolean };
      let msg = `${p.title} selesai.`;
      if (p.detail.type === "import-preview" || p.detail.type === "pkhl-zip-preview") msg = `${p.title}: pratinjau siap — tinjau di panel Proses.`;
      else if (r.pending) msg = `${p.title}: ${r.message || "menunggu persetujuan orang kedua."}`;
      else if (r.nothing_to_apply) msg = `${p.title}: tidak ada perubahan untuk diterapkan.`;
      else if (p.hasFile) msg = `${p.title} selesai — berkas ${p.autoDownload && p.local ? "diunduh" : "siap diunduh"}.`;
      toast(msg, r.pending ? "warn" : "ok", 7000);
      if (p.hasFile && p.autoDownload && p.local) void download(p.key);
    } else if (p.status === "failed") {
      toast(`${p.title} gagal: ${p.message || "lihat detail di panel Proses."}`, "error", 9000);
    }
  }, [qc, toast, download]);

  const run = useCallback((opts: RunOptions) => {
    const proc = blank({
      kind: opts.kind,
      title: opts.title,
      status: opts.upload ? "uploading" : "starting",
      detail: opts.detail ?? { type: "result" },
      autoDownload: opts.autoDownload,
      invalidate: opts.invalidate,
    });
    setProcesses((list) => [proc, ...list]);
    setTrayOpen(true);
    const start = opts.upload
      ? uploadWithProgress<Record<string, unknown>>(opts.upload.path, opts.upload.form, (f) => patch(proc.key, { percent: Math.round(f * 100), stageLabel: "Mengunggah berkas" }))
      : opts.request();
    start.then(
      (res) => {
        if (typeof res?.job_id === "string") patch(proc.key, { jobId: res.job_id, status: "queued", percent: 0, stageLabel: "Menunggu giliran" });
        else {
          // Server langsung menjawab (mis. menunggu persetujuan): proses selesai tanpa job.
          const done = { ...proc, status: "done" as ProcessStatus, percent: 100, result: res ?? {}, message: String(res?.message ?? "") };
          patch(proc.key, done);
          onFinished(done);
        }
      },
      (err: Error) => {
        const failed = { ...proc, status: "failed" as ProcessStatus, message: err.message };
        patch(proc.key, failed);
        onFinished(failed);
      },
    );
    return proc.key;
  }, [patch, onFinished]);

  const track = useCallback<ProcessApi["track"]>((jobId, opts) => {
    setProcesses((list) => {
      const existing = list.find((x) => x.jobId === jobId);
      if (existing) return list.map((x) => (x === existing ? { ...x, title: opts.title || x.title, detail: opts.detail ?? x.detail, invalidate: opts.invalidate ?? x.invalidate } : x));
      return [blank({ jobId, kind: opts.kind, title: opts.title, status: "queued", detail: opts.detail ?? { type: "result" }, invalidate: opts.invalidate, autoDownload: opts.autoDownload }), ...list];
    });
    setTrayOpen(true);
  }, []);

  // Pantau job yang masih berjalan.
  useEffect(() => {
    if (authStatus !== "authenticated") return;
    let busy = false;
    const t = setInterval(async () => {
      if (busy) return;
      const running = ref.current.filter((p) => p.jobId && !isFinished(p.status));
      if (!running.length) return;
      busy = true;
      await Promise.all(
        running.map(async (p) => {
          try {
            const j = await api.get<JobStatus>(`/api/v1/jobs/${p.jobId}`);
            const next = { ...p, ...fromJob(j) } as Process;
            patch(p.key, fromJob(j));
            if (isFinished(next.status)) onFinished(next);
          } catch (e) {
            const failed = { ...p, status: "failed" as ProcessStatus, message: (e as Error).message };
            patch(p.key, failed);
            onFinished(failed);
          }
        }),
      );
      busy = false;
    }, 1000);
    return () => clearInterval(t);
  }, [authStatus, patch, onFinished]);

  // Temukan job yang dimulai dari tempat lain (modul proyek, tab lain, sebelum halaman dimuat ulang).
  useEffect(() => {
    if (authStatus !== "authenticated") return;
    const discover = async () => {
      try {
        const { items } = await api.get<{ items: JobStatus[] }>("/api/v1/jobs", { all: true });
        const dismissed = new Set(readDismissed());
        const known = new Set(ref.current.map((p) => p.jobId).filter(Boolean));
        const fresh = items.filter((j) => {
          if (known.has(j.id) || dismissed.has(j.id)) return false;
          if (j.status === "queued" || j.status === "running") return true;
          // Proses lama yang sudah selesai hanya ditampilkan bila masih ada berkas hasil untuk diunduh.
          const t = Date.parse(j.finished_at || j.created_at || "");
          return j.has_file && Number.isFinite(t) && Date.now() - t < RECENT_MS;
        });
        if (!fresh.length) return;
        const added = fresh.map((j) => {
          const p = blank({ ...fromJob(j), title: kindLabel(j.kind), local: false, createdAt: Date.parse(j.created_at || "") || Date.now() });
          p.seen = isFinished(p.status);
          if (p.seen) handled.current.add(p.key); // hasil lama: tanpa notifikasi ulang
          return p;
        });
        setProcesses((list) => [...added, ...list].sort((a, b) => b.createdAt - a.createdAt));
      } catch {
        /* coba lagi pada putaran berikutnya */
      }
    };
    void discover();
    const t = setInterval(discover, 15_000);
    return () => clearInterval(t);
  }, [authStatus]);

  // Modul Gateway/SCM (skrip lama) memberi tahu job yang dimulainya lewat event "job-tracked".
  useEffect(() => {
    const onTracked = (e: Event) => {
      const d = (e as CustomEvent<{ jobId: string; title?: string; kind?: string; reopen?: () => void }>).detail;
      if (!d?.jobId) return;
      setProcesses((list) => {
        const existing = list.find((x) => x.jobId === d.jobId);
        if (existing) return list.map((x) => (x === existing ? { ...x, title: d.title || x.title, reopen: d.reopen ?? x.reopen } : x));
        return [blank({ jobId: d.jobId, kind: d.kind || "", title: d.title || kindLabel(d.kind || ""), status: "queued", reopen: d.reopen, local: true }), ...list];
      });
    };
    window.addEventListener("job-tracked", onTracked);
    return () => window.removeEventListener("job-tracked", onTracked);
  }, []);

  useEffect(() => {
    if (authStatus === "anonymous") {
      setProcesses([]);
      setOpenKey(null);
    }
  }, [authStatus]);

  const value = useMemo<ProcessApi>(() => ({
    processes,
    run,
    track,
    cancel: async (key) => {
      const p = ref.current.find((x) => x.key === key);
      if (!p?.jobId) return;
      try {
        await api.post(`/api/v1/jobs/${p.jobId}/cancel`, {}, { silent: true });
        toast("Permintaan pembatalan dikirim.", "info");
      } catch (e) {
        toast((e as Error).message, "error");
      }
    },
    dismiss: (key) => {
      const p = ref.current.find((x) => x.key === key);
      if (p?.jobId) writeDismissed([...readDismissed(), p.jobId]);
      setProcesses((list) => list.filter((x) => x.key !== key));
      setOpenKey((k) => (k === key ? null : k));
    },
    clearFinished: () => {
      const done = ref.current.filter((p) => isFinished(p.status));
      writeDismissed([...readDismissed(), ...done.map((p) => p.jobId).filter((x): x is string => !!x)]);
      setProcesses((list) => list.filter((p) => !isFinished(p.status)));
    },
    download,
    openKey,
    open: (key) => {
      const p = ref.current.find((x) => x.key === key);
      if (p?.reopen && p.detail.type === "result") {
        p.reopen();
        patch(key, { seen: true });
        return;
      }
      setOpenKey(key);
      patch(key, { seen: true });
    },
    close: () => setOpenKey(null),
    trayOpen,
    setTrayOpen,
  }), [processes, run, track, download, openKey, trayOpen, patch, toast]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useProcesses(): ProcessApi {
  const c = useContext(Ctx);
  if (!c) throw new Error("useProcesses harus dipakai di dalam <ProcessProvider>");
  return c;
}
