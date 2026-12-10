import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/shared/api/client";
import { useAuth } from "@/shared/auth/AuthProvider";
import { useDebounced } from "@/shared/hooks/useDebounced";
import { Badge, EmploymentTypeBadge, KpiCard } from "@/shared/ui/components";
import { DataTable, type Column } from "@/shared/ui/DataTable";
import { Icon } from "@/shared/ui/Icon";
import { useFeedback } from "@/shared/ui/feedback";
import { formatDateTimeShort, formatNumber } from "@/shared/lib/format";
import { ExportButton } from "@/features/exports/ExportButton";
import { ImportDialog } from "@/features/imports/ImportDialog";

interface BpjsRow {
  id: string;
  employee_name: string;
  nik: string;
  company_name: string;
  site_name: string;
  employment_type: string;
  employment_status: string;
  bpjs_number: string;
  bpjs_status: string;
  bpjs_status_at: string;
  has_data: boolean;
  kpj_problem: string;
  kpj_shared: boolean;
}
interface BpjsResponse {
  items: BpjsRow[];
  total: number;
  matched: number;
  missing: number;
  invalid: number;
  shared: number;
  last_updated: string | null;
  reminders: { no_bpjs: number; to_deactivate: number };
  kpj_digits: number;
  sites: { name: string; count: number }[];
}

export default function BpjsPage() {
  const qc = useQueryClient();
  const { canEdit } = useAuth();
  const { toast, prompt, confirm } = useFeedback();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("all");
  const [empStatus, setEmpStatus] = useState("aktif");
  const [site, setSite] = useState("");
  const [importing, setImporting] = useState(false);
  const term = useDebounced(q.trim(), 300);
  const editable = canEdit("bpjs");

  const list = useQuery({
    queryKey: ["bpjs", term, status, empStatus, site],
    queryFn: () => api.get<BpjsResponse>("/api/v1/bpjs", { q: term, status, emp_status: empStatus, site }),
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["bpjs"] });

  const setNumber = useMutation({
    mutationFn: ({ id, kpj }: { id: string; kpj: string }) => api.put(`/api/v1/bpjs/${id}`, { bpjs_number: kpj }),
    onSuccess: () => (toast("Nomor BPJS disimpan.", "ok"), refresh()),
    onError: (e: Error) => toast(e.message, "error", 6000),
  });
  const setStat = useMutation({
    mutationFn: ({ id, s }: { id: string; s: string }) => api.patch(`/api/v1/bpjs/${id}/status`, { status: s }),
    onSuccess: () => (toast("Status kepesertaan diperbarui.", "ok"), refresh()),
    onError: (e: Error) => toast(e.message, "error", 6000),
  });

  const edit = async (r: BpjsRow) => {
    const kpj = await prompt(`Nomor KPJ BPJS Ketenagakerjaan untuk ${r.employee_name}. Kosongkan untuk menghapus.`, {
      title: "Isi nomor BPJS",
      placeholder: `${list.data?.kpj_digits || 11} digit`,
    });
    if (kpj === null) return;
    setNumber.mutate({ id: r.id, kpj: kpj.trim() });
  };
  const toggleStatus = async (r: BpjsRow) => {
    const next = r.bpjs_status === "nonaktif" ? "aktif" : "nonaktif";
    if (await confirm(`Tandai kepesertaan BPJS ${r.employee_name} sebagai ${next}?`, { okText: "Ya, ubah" })) setStat.mutate({ id: r.id, s: next });
  };

  const d = list.data;
  const ids = useMemo(() => (d?.items ?? []).map((r) => r.id), [d]);
  const columns: Column<BpjsRow>[] = [
    { key: "name", header: "Karyawan", render: (r) => <><strong>{r.employee_name}</strong><span className="cell-sub">{r.site_name || "Belum ditempatkan"}</span></> },
    { key: "type", header: "Posisi", render: (r) => <EmploymentTypeBadge type={r.employment_type} /> },
    { key: "nik", header: "NIK", render: (r) => <span className="sens">{r.nik || "—"}</span> },
    { key: "kpj", header: "Nomor KPJ", render: (r) => (r.bpjs_number ? <span className="sens">{r.bpjs_number}</span> : <Badge tone="warn">Belum ada</Badge>) },
    {
      key: "state", header: "Kepesertaan",
      render: (r) => (
        <>
          {r.bpjs_status === "nonaktif" ? <Badge tone="muted">Nonaktif</Badge> : r.has_data ? <Badge tone="ok">Aktif</Badge> : <span className="muted">—</span>}
          {r.kpj_problem && <span className="cell-sub warn-text">{r.kpj_problem}</span>}
          {r.kpj_shared && <span className="cell-sub warn-text">KPJ dipakai karyawan lain</span>}
        </>
      ),
    },
    {
      key: "act", header: "", className: "col-act",
      render: (r) => editable ? (
        <div className="actions">
          <button type="button" className="secondary btn-sm" onClick={() => edit(r)}>{r.bpjs_number ? "Ganti" : "Isi"}</button>
          {r.has_data && <button type="button" className="ghost btn-sm" onClick={() => toggleStatus(r)}>{r.bpjs_status === "nonaktif" ? "Aktifkan" : "Nonaktifkan"}</button>}
        </div>
      ) : null,
    },
  ];

  return (
    <>
      <div className="cards kpi-4">
        <KpiCard label="Karyawan" icon="users" value={formatNumber(d?.total)} loading={!d} foot={d?.last_updated ? `Diperbarui ${formatDateTimeShort(d.last_updated)}` : undefined} />
        <KpiCard label="Sudah punya KPJ" icon="card" tone="green" value={formatNumber(d?.matched)} loading={!d} onClick={() => setStatus("filled")} />
        <KpiCard label="Belum punya KPJ" icon="alert" tone="amber" value={formatNumber(d?.missing)} loading={!d} foot={d ? `${formatNumber(d.reminders.no_bpjs)} aktif > 30 hari` : undefined} onClick={() => setStatus("empty")} />
        <KpiCard label="Perlu dicek" icon="alert" tone="violet" value={formatNumber((d?.invalid ?? 0) + (d?.shared ?? 0))} loading={!d} foot="KPJ tidak valid / dipakai ganda" />
      </div>
      <div className="toolbar-row">
        <div className="filters">
          <input type="search" placeholder="Cari nama, site, atau NIK/KPJ lengkap" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Cari" />
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Kelengkapan">
            <option value="all">Semua kelengkapan</option>
            <option value="filled">Sudah punya KPJ</option>
            <option value="empty">Belum punya KPJ</option>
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
          <ExportButton scope="bpjs" ids={ids} />
          {editable && <button type="button" onClick={() => setImporting(true)}><Icon name="upload" /> Impor KPJ dari Excel</button>}
        </div>
      </div>
      <DataTable rows={d?.items} columns={columns} rowKey={(r) => r.id} loading={list.isLoading} error={list.error} onRetry={() => list.refetch()} unit="karyawan" resetKey={`${term}|${status}|${empStatus}|${site}`} />
      {importing && (
        <ImportDialog
          title="Impor nomor BPJS dari Excel"
          endpoint="/api/v1/shelter/employees/import-bpjs-kpj"
          kind="bpjs_import"
          hint="Ambil nomor dari kolom KPJ pada sheet data_upah, lalu dicocokkan dengan karyawan berdasarkan NIK 16 digit. Nomor lama tetap tersimpan di riwayat karyawan."
          invalidate={["bpjs", "employees"]}
          onClose={() => setImporting(false)}
        />
      )}
    </>
  );
}
