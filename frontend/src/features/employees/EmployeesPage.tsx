import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/shared/auth/AuthProvider";
import { useDebounced } from "@/shared/hooks/useDebounced";
import { EmploymentStatusBadge, EmploymentTypeBadge, KpiCard } from "@/shared/ui/components";
import { DataTable, type Column } from "@/shared/ui/DataTable";
import { Icon } from "@/shared/ui/Icon";
import { useFeedback } from "@/shared/ui/feedback";
import { formatNumber } from "@/shared/lib/format";
import { ExportButton } from "@/features/exports/ExportButton";
import { employeesApi, UNASSIGNED, type Employee } from "./api";
import { EmployeeDetail } from "./EmployeeDetail";
import { EmployeeForm } from "./EmployeeForm";

export default function EmployeesPage() {
  const qc = useQueryClient();
  const { canEdit, user } = useAuth();
  const { toast, confirm, prompt } = useFeedback();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("aktif");
  const [type, setType] = useState("");
  const site = params.get("site") ?? "";
  const openId = params.get("open");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<Employee | "new" | null>(null);
  const [bulkSite, setBulkSite] = useState("");
  const term = useDebounced(q.trim(), 300);
  const editable = canEdit("employees");
  const scoped = !!user?.site_scope?.length && !user.is_owner;

  const sites = useQuery({ queryKey: ["employees", "sites"], queryFn: employeesApi.sites });
  const list = useQuery({
    queryKey: ["employees", "list", term, status, type, site],
    queryFn: () => employeesApi.list({ q: term || undefined, status, employment_type: type || undefined, site: site || undefined }),
  });
  useEffect(() => setSelected(new Set()), [term, status, type, site]);

  const setSite = (name: string) => {
    const next = new URLSearchParams(params);
    if (name) next.set("site", name);
    else next.delete("site");
    setParams(next, { replace: true });
  };
  const setOpen = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set("open", id);
    else next.delete("open");
    setParams(next, { replace: true });
  };

  const move = useMutation({
    mutationFn: () => employeesApi.bulkMove([...selected], bulkSite),
    onSuccess: (r) => {
      toast(`${formatNumber(r.moved)} karyawan dipindahkan ke ${r.site_name || "Belum ditempatkan"}.`, "ok");
      setSelected(new Set());
      void qc.invalidateQueries({ queryKey: ["employees"] });
    },
    onError: (e: Error) => toast(e.message, "error"),
  });

  const siteAction = async (kind: "add" | "rename" | "delete", name = "") => {
    try {
      if (kind === "add") {
        const n = await prompt("Nama folder site baru (mis. Nabati Surabaya).", { title: "Tambah folder site", okText: "Tambah" });
        if (!n?.trim()) return;
        await employeesApi.createSite(n.trim());
      } else if (kind === "rename") {
        const n = await prompt(`Nama baru untuk folder "${name}". Karyawan di dalamnya ikut dipindahkan.`, { title: "Ganti nama folder", value: name });
        if (!n?.trim() || n.trim() === name) return;
        await employeesApi.renameSite(name, n.trim());
        if (site === name) setSite(n.trim());
      } else {
        if (!(await confirm(`Hapus folder site "${name}"? Folder hanya dapat dihapus jika tidak berisi karyawan.`, { title: "Hapus folder", okText: "Hapus", danger: true }))) return;
        await employeesApi.deleteSite(name);
        if (site === name) setSite("");
      }
      void qc.invalidateQueries({ queryKey: ["employees"] });
    } catch (e) {
      toast((e as Error).message, "error", 6000);
    }
  };

  const overall = sites.data?.overall;
  const rows = list.data?.items;
  const exportIds = useMemo(() => (selected.size ? [...selected] : (rows ?? []).map((r) => r.id)), [selected, rows]);

  const columns: Column<Employee>[] = [
    { key: "name", header: "Nama", render: (e) => <><strong>{e.employee_name}</strong><span className="cell-sub">{e.company_name || "—"}</span></> },
    { key: "type", header: "Posisi", render: (e) => <EmploymentTypeBadge type={e.employment_type} /> },
    { key: "site", header: "Site", render: (e) => e.site_name || <span className="muted">Belum ditempatkan</span> },
    { key: "nik", header: "NIK", render: (e) => <span className="sens">{e.nik || "—"}</span> },
    { key: "bank", header: "Rekening", render: (e) => <>{e.bank_name || "—"}<span className="cell-sub sens">{e.bank_account_number}</span></> },
    { key: "bpjs", header: "BPJS", render: (e) => (e.bpjs_number ? <span className="sens">{e.bpjs_number}</span> : <span className="muted">—</span>) },
    { key: "doc", header: "Dokumen", render: (e) => (e.employment_type === "PHL" ? (e.pkhl ? "PKHL ✓" : <span className="muted">PKHL belum</span>) : e.pkwt ? `PKWT ✓ (${e.pkwt.count})` : <span className="muted">PKWT belum</span>) },
    { key: "status", header: "Status", render: (e) => <EmploymentStatusBadge status={e.employment_status} /> },
  ];

  return (
    <>
      <div className="cards master-kpis">
        <KpiCard label="Karyawan aktif" icon="users" value={formatNumber(overall?.active_count)} loading={!overall} foot={overall ? `${formatNumber(overall.employee_count)} total tercatat` : undefined} />
        <KpiCard label="Reguler aktif" icon="users" tone="blue" value={formatNumber(overall?.reguler_active)} loading={!overall} />
        <KpiCard label="PHL aktif" icon="clock" tone="amber" value={formatNumber(overall?.phl_active)} loading={!overall} />
        <KpiCard label="Belum ditempatkan" icon="folder" tone="violet" value={formatNumber(sites.data?.unassigned.active_count)} loading={!sites.data} onClick={() => setSite(UNASSIGNED)} />
      </div>

      <section className="site-folder-section" aria-label="Folder site karyawan">
        <div className="site-folder-head">
          <div>
            <h3>Folder site / lokasi kerja</h3>
            <p>Pilih folder untuk melihat karyawan pada site tersebut. Setiap karyawan ditempatkan pada satu folder site.</p>
          </div>
          {editable && !scoped && (
            <button type="button" className="secondary" onClick={() => siteAction("add")}>
              <Icon name="plus" /> Folder site
            </button>
          )}
        </div>
        <div className="site-folder-grid">
          <button type="button" className={`site-folder site-folder-all${site === "" ? " active" : ""}`} onClick={() => setSite("")}>
            <span className="folder-icon"><Icon name="layers" /></span>
            <span><strong>Semua site</strong><small>{formatNumber(overall?.employee_count)} karyawan</small></span>
            <span className="folder-count">{formatNumber(overall?.active_count)}</span>
          </button>
          {(sites.data?.items ?? []).map((s) => (
            <div key={s.name} className="site-folder-wrap">
              <button type="button" className={`site-folder${site === s.name ? " active" : ""}`} onClick={() => setSite(s.name)}>
                <span className="folder-icon"><Icon name="folder" /></span>
                <span><strong>{s.name}</strong><small>{formatNumber(s.reguler_active)} Reguler · {formatNumber(s.phl_active)} PHL</small></span>
                <span className="folder-count">{formatNumber(s.active_count)}</span>
              </button>
              {editable && !scoped && (
                <span className="site-folder-tools">
                  <button type="button" aria-label={`Ganti nama ${s.name}`} title="Ganti nama" onClick={() => siteAction("rename", s.name)}><Icon name="edit" size={13} /></button>
                  {s.employee_count === 0 && <button type="button" className="del" aria-label={`Hapus ${s.name}`} title="Hapus folder" onClick={() => siteAction("delete", s.name)}><Icon name="trash" size={13} /></button>}
                </span>
              )}
            </div>
          ))}
          <button type="button" className={`site-folder${site === UNASSIGNED ? " active" : ""}`} onClick={() => setSite(UNASSIGNED)}>
            <span className="folder-icon"><Icon name="folder" /></span>
            <span><strong>Belum ditempatkan</strong><small>Perlu dipindahkan ke folder</small></span>
            <span className="folder-count">{formatNumber(sites.data?.unassigned.employee_count)}</span>
          </button>
        </div>
      </section>

      <div className="toolbar-row">
        <div className="filters">
          <input type="search" placeholder="Cari nama, perusahaan, site, atau NIK/HP/BPJS lengkap" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Cari karyawan" />
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status karyawan">
            <option value="aktif">Status: Aktif</option>
            <option value="resign">Status: Resign</option>
            <option value="blacklist">Status: Blacklist</option>
            <option value="all">Semua status</option>
          </select>
          <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Posisi">
            <option value="">Semua posisi</option>
            <option value="Reguler">Reguler</option>
            <option value="PHL">PHL</option>
            <option value="Belum ditentukan">Belum ditentukan</option>
          </select>
        </div>
        <div className="actions">
          <ExportButton scope="employees" ids={exportIds} label={selected.size ? `Ekspor ${selected.size} terpilih` : "Ekspor"} />
          {editable && (
            <button type="button" onClick={() => setEditing("new")}>
              <Icon name="plus" /> Tambah karyawan
            </button>
          )}
        </div>
      </div>

      {editable && selected.size > 0 && (
        <div className="bulk-bar">
          <strong>{selected.size} dipilih</strong>
          <span>Pindahkan ke folder</span>
          <select value={bulkSite} onChange={(e) => setBulkSite(e.target.value)} aria-label="Folder tujuan">
            <option value="">Belum ditempatkan</option>
            {(sites.data?.items ?? []).map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}
          </select>
          <button type="button" disabled={move.isPending} onClick={() => move.mutate()}>Pindahkan</button>
          <button type="button" className="ghost" onClick={() => setSelected(new Set())}>Batal pilih</button>
        </div>
      )}

      <DataTable
        rows={rows}
        columns={columns}
        rowKey={(e) => e.id}
        loading={list.isLoading}
        error={list.error}
        onRetry={() => list.refetch()}
        selectable={editable}
        selected={selected}
        onSelectedChange={setSelected}
        onRowClick={(e) => setOpen(e.id)}
        className="employee-table"
        unit="karyawan"
        resetKey={`${term}|${status}|${type}|${site}`}
      />

      {openId && <EmployeeDetail id={openId} onClose={() => setOpen(null)} onEdit={(e) => (setOpen(null), setEditing(e))} />}
      {editing && (
        <EmployeeForm
          employee={editing === "new" ? undefined : editing}
          sites={sites.data?.items ?? []}
          defaultSite={site && site !== UNASSIGNED ? site : ""}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}
