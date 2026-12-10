/** Isi jendela proses: kemajuan, hasil, dan langkah lanjutan (terapkan impor, ajukan ZIP PKHL). */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/shared/api/client";
import { Badge } from "@/shared/ui/components";
import { formatRupiah } from "@/shared/lib/format";
import { useProcesses } from "./ProcessProvider";
import { isFinished, type Process } from "./types";

const SUMMARY_LABELS: Record<string, string> = {
  new: "Baru", replace: "Diganti", same: "Sama", unchanged: "Tidak berubah", unmatched: "NIK tidak terdaftar", conflict: "Konflik",
  invalid: "Tidak valid", created: "Dibuat", updated: "Diperbarui", skipped: "Dilewati", blacklist_held: "Ditahan (Blacklist)",
  total: "Total baris", new_employee: "Karyawan baru", new_pkhl: "PKHL baru", completed: "Dilengkapi", duplicate: "Duplikat",
  error: "Error", site_unregistered: "Site belum terdaftar", attachments: "Lampiran", errors: "Error per baris", documents: "Dokumen",
  rows: "Baris", sheets: "Sheet", employees: "Karyawan",
};
const HIDDEN_COLS = new Set(["records", "employee_id", "id", "raw", "key", "attachments", "warnings", "issues", "fill"]);

export function ProgressBlock({ p }: { p: Process }) {
  const label = p.status === "uploading" ? "Mengunggah berkas" : p.status === "queued" || p.status === "starting" ? "Menunggu giliran" : p.stageLabel || "Memproses";
  return (
    <div className="job-progress" role="status" aria-live="polite">
      <div className="job-progress-head">
        <span>
          {p.stageTotal && p.status === "running" ? `Tahap ${p.stageNo}/${p.stageTotal} · ` : ""}
          {label}
          {p.total > 0 && p.status === "running" ? ` · ${p.done}/${p.total} ${p.unit}` : ""}
        </span>
        <b>{p.percent}%</b>
      </div>
      <div className="job-bar">
        <span style={{ width: `${p.percent}%` }} />
      </div>
    </div>
  );
}

function SummaryPills({ data }: { data: Record<string, unknown> | undefined }) {
  const entries = Object.entries(data ?? {}).filter(([, v]) => typeof v === "number" && v !== 0);
  if (!entries.length) return null;
  return (
    <div className="import-summary">
      {entries.map(([k, v]) => (
        <span key={k} className="pill">
          {SUMMARY_LABELS[k] ?? k.replace(/_/g, " ")}: <b>{String(v)}</b>
        </span>
      ))}
    </div>
  );
}

function ErrorList({ p }: { p: Process }) {
  if (!p.errors.length) return null;
  return (
    <details className="v59-errs">
      <summary>{p.errors.length} catatan / error per baris</summary>
      <ul>
        {p.errors.slice(0, 100).map((e, i) => (
          <li key={i}>
            {e.row != null && <b>{String(e.row)}: </b>}
            {e.message}
          </li>
        ))}
      </ul>
    </details>
  );
}

function ResultDetail({ p }: { p: Process }) {
  const { download } = useProcesses();
  const r = p.result as { message?: string; summary?: string; pending?: boolean; nothing_to_apply?: boolean; counts?: Record<string, unknown> };
  return (
    <>
      {p.status === "done" && (
        <p className={r.pending ? "status warn-text" : "login-success"}>
          {r.pending ? r.message || "Menunggu persetujuan orang kedua di menu Persetujuan." : r.nothing_to_apply ? "Tidak ada perubahan untuk diterapkan." : r.summary || p.message || "Proses selesai."}
        </p>
      )}
      {p.status === "failed" && <p className="status warn-text">{p.message || "Proses gagal."}</p>}
      {p.status === "cancelled" && <p className="status">Proses dibatalkan.</p>}
      <SummaryPills data={r.counts ?? (p.result as Record<string, unknown>)} />
      {p.hasFile && (
        <button type="button" onClick={() => download(p.key)}>
          Unduh {String(p.result.filename || "berkas hasil")}
        </button>
      )}
    </>
  );
}

function ImportPreviewDetail({ p }: { p: Process }) {
  const { run, close } = useProcesses();
  const d = p.detail.type === "import-preview" ? p.detail : null;
  const r = p.result as { rows?: Record<string, unknown>[]; summary?: Record<string, unknown>; total_rows?: number; nothing_to_apply?: boolean };
  const rows = r.rows ?? [];
  const cols = rows.length ? Object.keys(rows[0]).filter((k) => !HIDDEN_COLS.has(k) && typeof rows[0][k] !== "object").slice(0, 7) : [];
  if (!d) return null;

  const apply = () => {
    if (!d.file) return;
    const form = new FormData();
    form.append("file", d.file);
    form.append("dry_run", "false");
    form.append("as_job", "true");
    Object.entries(d.extraForm ?? {}).forEach(([k, v]) => form.append(k, v));
    run({ title: `Terapkan ${d.title.toLowerCase()}`, kind: p.kind, upload: { path: d.endpoint, form }, invalidate: d.invalidate });
    close();
  };

  return (
    <>
      <SummaryPills data={r.summary} />
      {rows.length > 0 && (
        <div className="tablewrap compact">
          <table>
            <thead>
              <tr>{cols.map((c) => <th key={c}>{c}</th>)}</tr>
            </thead>
            <tbody>
              {rows.slice(0, 200).map((row, i) => (
                <tr key={i}>{cols.map((c) => <td key={c}>{String(row[c] ?? "")}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {(r.total_rows ?? 0) > 200 && <p className="muted">Menampilkan 200 dari {r.total_rows} baris.</p>}
      <div className="form-actions">
        {d.file ? (
          <button type="button" onClick={apply} disabled={r.nothing_to_apply}>
            Terapkan impor
          </button>
        ) : (
          <span className="muted">Berkas asli tidak tersedia lagi (halaman dimuat ulang). Unggah ulang dari halaman asalnya untuk menerapkan.</span>
        )}
        <span className="muted">Penerapan juga berjalan di latar belakang; bila persetujuan dua orang aktif, impor menunggu keputusan penyetuju.</span>
      </div>
    </>
  );
}

interface ZipRow {
  key: string;
  nik: string;
  name: string;
  employee_name: string;
  site_pdf: string;
  site: string;
  site_registered: boolean;
  work_date: string;
  number: string;
  daily_wage: number | null;
  status: string;
  status_label: string;
  reason: string;
}
const ZIP_TONE: Record<string, "ok" | "info" | "warn" | "bad" | "muted"> = { new_employee: "info", new_pkhl: "ok", completed: "ok", duplicate: "muted", conflict: "warn", error: "bad" };

function PkhlZipDetail({ p }: { p: Process }) {
  const { run, close } = useProcesses();
  const r = p.result as { token?: string; counts?: Record<string, number>; rows?: ZipRow[] };
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const sites = useQuery({ queryKey: ["employees", "sites"], queryFn: () => api.get<{ items: { name: string }[] }>("/api/v1/shelter/employee-sites") });
  const need = useMemo(() => (r.rows ?? []).filter((x) => x.status === "new_employee" && !x.site_registered), [r.rows]);

  const submit = () => {
    const missing = need.filter((x) => !choice[x.key]);
    if (missing.length) return setError(`Pilih site untuk ${missing.length} karyawan baru.`);
    const sitesPayload = Object.fromEntries(need.map((x) => [x.key, { name: choice[x.key], create: false }]));
    run({
      title: "Ajukan impor ZIP PKHL",
      kind: "pkhl_zip_submit",
      request: () => api.post("/api/v1/pkhl/import-zip/submit", { token: r.token, sites: sitesPayload }, { silent: true }),
      invalidate: ["pkhl", "employees", "approvals"],
    });
    close();
  };

  return (
    <>
      <SummaryPills data={r.counts} />
      <div className="tablewrap compact">
        <table>
          <thead>
            <tr><th>NIK</th><th>Nama</th><th>Tanggal kerja</th><th>Nomor</th><th>Upah</th><th>Site</th><th>Status</th></tr>
          </thead>
          <tbody>
            {(r.rows ?? []).map((x) => (
              <tr key={x.key}>
                <td className="sens">{x.nik}</td>
                <td>{x.name || x.employee_name}{x.reason && <span className="cell-sub">{x.reason}</span>}</td>
                <td>{x.work_date || "—"}</td>
                <td>{x.number || "—"}</td>
                <td>{x.daily_wage ? formatRupiah(x.daily_wage) : "—"}</td>
                <td>
                  {x.status === "new_employee" && !x.site_registered ? (
                    <select value={choice[x.key] ?? ""} onChange={(e) => setChoice({ ...choice, [x.key]: e.target.value })} aria-label={`Site untuk ${x.name}`}>
                      <option value="">Pilih site ({x.site_pdf || "tidak terbaca"})</option>
                      {(sites.data?.items ?? []).map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}
                    </select>
                  ) : (
                    x.site || x.site_pdf || "—"
                  )}
                </td>
                <td><Badge tone={ZIP_TONE[x.status] ?? "muted"}>{x.status_label}</Badge></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {error && <p className="status warn-text" role="alert">{error}</p>}
      <div className="form-actions">
        <button type="button" onClick={submit} disabled={!r.token}>Ajukan impor</button>
        <span className="muted">Karyawan baru masuk Master Data; data PKHL disimpan 6 bulan.</span>
      </div>
    </>
  );
}

export function ProcessDetailBody({ p }: { p: Process }) {
  const { cancel } = useProcesses();
  if (!isFinished(p.status)) {
    return (
      <>
        <ProgressBlock p={p} />
        <ErrorList p={p} />
        <p className="muted">Anda bisa menutup jendela ini dan berpindah menu — proses tetap berjalan di server.</p>
        {p.jobId && (
          <div className="form-actions">
            <button type="button" className="secondary" onClick={() => cancel(p.key)}>Batalkan proses</button>
          </div>
        )}
      </>
    );
  }
  return (
    <>
      {p.status === "done" && p.detail.type === "import-preview" && !(p.result as { pending?: boolean }).pending ? (
        <ImportPreviewDetail p={p} />
      ) : p.status === "done" && p.detail.type === "pkhl-zip-preview" ? (
        <PkhlZipDetail p={p} />
      ) : (
        <ResultDetail p={p} />
      )}
      <ErrorList p={p} />
    </>
  );
}
