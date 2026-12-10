import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/shared/api/client";
import { useProcesses } from "@/features/jobs/ProcessProvider";
import { useDebounced } from "@/shared/hooks/useDebounced";
import { Badge, Modal } from "@/shared/ui/components";
import { DataTable, type Column } from "@/shared/ui/DataTable";
import { Icon } from "@/shared/ui/Icon";
import { useFeedback } from "@/shared/ui/feedback";
import { formatDateTime, formatNumber } from "@/shared/lib/format";
import { actionLabel, actionTone, auditDetail } from "./actions";

interface AuditItem {
  id: number;
  at: string;
  username: string;
  role_label?: string;
  action: string;
  detail: string;
  ip: string;
  user_agent: string;
  entity_type: string;
  entity_id: string;
  row_hash: string;
}
interface AuditResponse {
  items: AuditItem[];
  total: number;
  page: number;
  pages: number;
  actions: string[];
  oldest: string;
  retention_days: number;
}

export default function AuditPage() {
  const { toast } = useFeedback();
  const { run } = useProcesses();
  const [filters, setFilters] = useState({ username: "", action: "", q: "", date_from: "", date_to: "" });
  const [page, setPage] = useState(1);
  const [detail, setDetail] = useState<AuditItem | null>(null);
  const q = useDebounced(filters.q.trim(), 300);
  const username = useDebounced(filters.username.trim(), 300);
  const params = { ...filters, q, username, page, limit: 100 };
  const data = useQuery({ queryKey: ["audit", params], queryFn: () => api.get<AuditResponse>("/api/v1/auth/audit", params), placeholderData: (prev) => prev });
  const set = (k: keyof typeof filters) => (e: { target: { value: string } }) => (setFilters({ ...filters, [k]: e.target.value }), setPage(1));

  const verify = async () => {
    try {
      const r = await api.get<{ ok: boolean; checked: number; problems: unknown[] }>("/api/v1/auth/audit/verify");
      toast(r.ok ? `Rantai log utuh (${formatNumber(r.checked)} catatan diperiksa).` : `Ditemukan ${r.problems.length} masalah pada rantai log!`, r.ok ? "ok" : "error", 8000);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  const exportLog = (format: "xlsx" | "csv") =>
    run({
      title: `Ekspor Log Aktivitas (${format.toUpperCase()})`,
      kind: "audit_export",
      request: () => api.get("/api/v1/auth/audit/export", { format, ...filters, as_job: true }),
      autoDownload: true,
    });

  const columns: Column<AuditItem>[] = [
    { key: "at", header: "Waktu", className: "nowrap", render: (x) => formatDateTime(x.at) },
    { key: "user", header: "Pengguna", render: (x) => <>{x.username || "sistem"}{x.role_label && <span className="cell-sub">{x.role_label}</span>}{x.ip && <span className="cell-sub">{x.ip}</span>}</> },
    { key: "action", header: "Aktivitas", render: (x) => <Badge tone={actionTone(x.action)}>{actionLabel(x.action)}</Badge> },
    { key: "detail", header: "Keterangan", render: (x) => <span className="clamp-2">{auditDetail(x.detail)}</span> },
    { key: "act", header: "", className: "col-act", render: (x) => <button type="button" className="secondary btn-sm" onClick={() => setDetail(x)}>Detail</button> },
  ];

  const d = data.data;
  return (
    <>
      <div className="toolbar-row">
        <div className="filters">
          <input type="search" placeholder="Cari isi log" value={filters.q} onChange={set("q")} aria-label="Cari" />
          <input placeholder="Username" value={filters.username} onChange={set("username")} aria-label="Username" />
          <select value={filters.action} onChange={set("action")} aria-label="Jenis aktivitas">
            <option value="">Semua aktivitas</option>
            {[...(d?.actions ?? [])].sort((a, b) => actionLabel(a).localeCompare(actionLabel(b), "id")).map((a) => <option key={a} value={a}>{actionLabel(a)}</option>)}
          </select>
          <label className="inline-field">Dari <input type="date" value={filters.date_from} onChange={set("date_from")} /></label>
          <label className="inline-field">Sampai <input type="date" value={filters.date_to} onChange={set("date_to")} /></label>
        </div>
        <div className="actions">
          <button type="button" className="secondary" onClick={verify}><Icon name="shield" /> Verifikasi rantai</button>
          <button type="button" className="secondary" onClick={() => exportLog("xlsx")}><Icon name="download" /> Excel</button>
          <button type="button" className="secondary" onClick={() => exportLog("csv")}>CSV</button>
        </div>
      </div>
      {d && <p className="muted mb-8">{formatNumber(d.total)} catatan · disimpan {d.retention_days ? `${d.retention_days} hari (lebih lama diarsipkan)` : "selamanya"}</p>}
      <DataTable rows={d?.items} columns={columns} rowKey={(x) => String(x.id)} loading={data.isLoading} error={data.error} onRetry={() => data.refetch()} pageSize={100} />
      {d && d.pages > 1 && (
        <div className="pager">
          <span>Halaman {d.page} dari {d.pages}</span>
          <div className="pager-btns">
            <button type="button" className="secondary btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Sebelumnya</button>
            <button type="button" className="secondary btn-sm" disabled={page >= d.pages} onClick={() => setPage(page + 1)}>Berikutnya</button>
          </div>
        </div>
      )}
      {detail && (
        <Modal title={actionLabel(detail.action)} onClose={() => setDetail(null)} wide>
          <dl className="detail-list">
            <div><dt>Waktu</dt><dd>{formatDateTime(detail.at)}</dd></div>
            <div><dt>Pengguna</dt><dd>{detail.username || "sistem"} {detail.role_label && `(${detail.role_label})`}</dd></div>
            <div><dt>IP / perangkat</dt><dd>{detail.ip || "—"} · {detail.user_agent || "—"}</dd></div>
            {detail.entity_type && <div><dt>Objek</dt><dd>{detail.entity_type} {detail.entity_id}</dd></div>}
            <div><dt>Hash</dt><dd className="mono small">{detail.row_hash}</dd></div>
          </dl>
          <pre className="code-block">{(() => { try { return JSON.stringify(JSON.parse(detail.detail), null, 2); } catch { return detail.detail; } })()}</pre>
        </Modal>
      )}
    </>
  );
}
