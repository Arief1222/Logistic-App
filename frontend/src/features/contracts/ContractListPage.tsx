/** Halaman daftar PKWT / PKHL (struktur sama, beda jenis karyawan & endpoint). */
import { useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/shared/api/client";
import { useAuth } from "@/shared/auth/AuthProvider";
import { useDebounced } from "@/shared/hooks/useDebounced";
import { Badge, KpiCard } from "@/shared/ui/components";
import { DataTable, type Column } from "@/shared/ui/DataTable";
import { Icon } from "@/shared/ui/Icon";
import { daysLeftLabel, formatDate, formatNumber } from "@/shared/lib/format";
import { ExportButton } from "@/features/exports/ExportButton";
import { ImportDialog } from "@/features/imports/ImportDialog";
import type { ContractSummary } from "@/features/employees/api";
import { ContractDocuments, type ContractKind } from "./ContractDocuments";

interface Row {
  id: string;
  employee_name: string;
  nik: string;
  company_name: string;
  site_name: string;
  employment_status: string;
  pkwt?: ContractSummary | null;
  pkhl?: ContractSummary | null;
  has_data: boolean;
}
interface ListResponse {
  items: Row[];
  total: number;
  matched: number;
  missing: number;
  expired: number;
  soon: number;
  no_dates: number;
  duplicate: number;
  limit_exceeded?: number;
  limit_near?: number;
  compensation_due?: number;
  remind_days: number;
  sites: { name: string; count: number }[];
}

const ALERT_LABEL: Record<string, { label: string; tone: "bad" | "warn" | "info" | "muted" }> = {
  expired: { label: "Berakhir", tone: "bad" },
  soon: { label: "Segera berakhir", tone: "warn" },
  limit_exceeded: { label: "Lewat batas 5 tahun", tone: "bad" },
  limit_near: { label: "Dekat batas 5 tahun", tone: "warn" },
  compensation_due: { label: "Kompensasi belum dibayar", tone: "warn" },
  no_dates: { label: "Tanpa tanggal", tone: "info" },
  duplicate: { label: "Dokumen ganda", tone: "info" },
};

export function ContractListPage({ kind, extraActions }: { kind: ContractKind; extraActions?: ReactNode }) {
  const { canEdit } = useAuth();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("all");
  const [empStatus, setEmpStatus] = useState("aktif");
  const [site, setSite] = useState("");
  const [open, setOpen] = useState<Row | null>(null);
  const [importing, setImporting] = useState(false);
  const term = useDebounced(q.trim(), 300);
  const label = kind.toUpperCase();
  const editable = canEdit(kind);

  const list = useQuery({
    queryKey: [kind, "list", term, status, empStatus, site],
    queryFn: () => api.get<ListResponse>(`/api/v1/${kind}`, { q: term, status, emp_status: empStatus, site }),
  });
  const d = list.data;
  const ids = useMemo(() => (d?.items ?? []).map((r) => r.id), [d]);
  const doc = (r: Row) => (kind === "pkwt" ? r.pkwt : r.pkhl);

  const columns: Column<Row>[] = [
    { key: "name", header: "Karyawan", render: (r) => <><strong>{r.employee_name}</strong><span className="cell-sub">{r.site_name || "Belum ditempatkan"}</span></> },
    { key: "nik", header: "NIK", render: (r) => <span className="sens">{r.nik || "—"}</span> },
    { key: "no", header: `Nomor ${label}`, render: (r) => doc(r)?.contract_number || (doc(r) ? <span className="muted">Tanpa nomor</span> : <Badge tone="warn">Belum ada</Badge>) },
    {
      key: "period", header: "Masa berlaku",
      render: (r) => {
        const c = doc(r);
        if (!c) return "—";
        if (!c.end_date) return <span className="muted">Tanpa tanggal</span>;
        return <>{formatDate(c.start_date)} – {formatDate(c.end_date)}<span className="cell-sub">{daysLeftLabel(c.days_left)}</span></>;
      },
    },
    { key: "alerts", header: "Peringatan", render: (r) => <div className="badge-stack">{(doc(r)?.alerts ?? []).map((a) => <Badge key={a} tone={ALERT_LABEL[a]?.tone ?? "info"}>{ALERT_LABEL[a]?.label ?? a}</Badge>)}</div> },
    { key: "count", header: "Dokumen", render: (r) => (doc(r) ? `${doc(r)!.count} dokumen` : "—") },
    { key: "act", header: "", className: "col-act", render: (r) => <button type="button" className="secondary btn-sm" onClick={(e) => (e.stopPropagation(), setOpen(r))}>{editable ? "Kelola" : "Lihat"}</button> },
  ];

  const statusOptions: [string, string][] = [
    ["all", "Semua"], ["matched", `Sudah ada ${label}`], ["missing", `Belum ada ${label}`], ["expired", "Berakhir"], ["soon", "Segera berakhir"], ["no_dates", "Tanpa tanggal"], ["duplicate", "Dokumen ganda"],
    ...(kind === "pkwt" ? ([["limit", "Batas 5 tahun"], ["compensation", "Kompensasi"]] as [string, string][]) : []),
  ];

  return (
    <>
      <div className="cards kpi-4">
        <KpiCard label={kind === "pkwt" ? "Karyawan Reguler" : "Karyawan PHL"} icon="users" value={formatNumber(d?.total)} loading={!d} />
        <KpiCard label={`Sudah ada ${label}`} icon="file" tone="green" value={formatNumber(d?.matched)} loading={!d} onClick={() => setStatus("matched")} />
        <KpiCard label={`Berakhir ≤ ${d?.remind_days ?? 30} hari`} icon="clock" tone="amber" value={formatNumber((d?.soon ?? 0) + (d?.expired ?? 0))} loading={!d} onClick={() => setStatus("soon")} />
        <KpiCard label={`Belum ada ${label}`} icon="alert" tone="violet" value={formatNumber(d?.missing)} loading={!d} onClick={() => setStatus("missing")} />
      </div>
      <div className="toolbar-row">
        <div className="filters">
          <input type="search" placeholder="Cari nama, site, nomor kontrak, atau NIK lengkap" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Cari" />
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status dokumen">
            {statusOptions.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <select value={empStatus} onChange={(e) => setEmpStatus(e.target.value)} aria-label="Status karyawan">
            <option value="aktif">Karyawan aktif</option>
            <option value="resign">Resign</option>
            <option value="all">Semua status</option>
          </select>
          <select value={site} onChange={(e) => setSite(e.target.value)} aria-label="Site">
            <option value="">Semua site</option>
            {(d?.sites ?? []).filter((s) => s.count > 0).map((s) => <option key={s.name} value={s.name}>{s.name} ({s.count})</option>)}
          </select>
        </div>
        <div className="actions">
          <ExportButton scope={kind} ids={ids} />
          {extraActions}
          {editable && <button type="button" onClick={() => setImporting(true)}><Icon name="upload" /> Impor dari Excel</button>}
        </div>
      </div>
      <DataTable rows={d?.items} columns={columns} rowKey={(r) => r.id} loading={list.isLoading} error={list.error} onRetry={() => list.refetch()} onRowClick={setOpen} unit="karyawan" resetKey={`${term}|${status}|${empStatus}|${site}`} />
      {open && <ContractDocuments kind={kind} employeeId={open.id} employeeName={open.employee_name} editable={editable} onClose={() => setOpen(null)} />}
      {importing && (
        <ImportDialog
          title={`Impor tautan ${label} dari Excel`}
          endpoint={`/api/v1/${kind}/import`}
          kind={`${kind}_import`}
          hint={`Sheet LOG_${label}: kolom NIK dan Link PDF ${label} (opsional Nomor ${label}, Tanggal Mulai, Tanggal Berakhir). Dicocokkan dengan karyawan berdasarkan NIK.`}
          invalidate={[kind, "employees"]}
          onClose={() => setImporting(false)}
        />
      )}
    </>
  );
}
