import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/shared/api/client";
import { Badge, Box, KpiCard, type BadgeTone } from "@/shared/ui/components";
import { DataTable, type Column } from "@/shared/ui/DataTable";
import { Icon } from "@/shared/ui/Icon";
import { daysLeftLabel, formatDate, formatNumber } from "@/shared/lib/format";
import { linkToRoute } from "@/shared/lib/links";
import type { AttentionItem } from "@/features/overview/api";

type Level = "red" | "amber" | "violet" | "blue";
interface AlertRow {
  menu: string;
  employee_id?: string;
  employee_name?: string;
  project?: string;
  site_name?: string;
  doc?: string;
  end?: string;
  days_left?: number | null;
  issues: { level: Level; label: string; key: string }[];
  level: Level;
}
interface AlertsResponse {
  attention: AttentionItem[];
  items: AlertRow[];
  total: number;
  counts: Record<Level, number>;
  sites: string[];
  urgent: number;
  generated_at: string;
}

const LEVEL_BADGE: Record<Level, BadgeTone> = { red: "bad", amber: "warn", violet: "info", blue: "muted" };
const MENU_LABEL: Record<string, string> = { pkwt: "PKWT", pkhl: "PKHL", bpjs: "BPJS", employees: "Master Data", approvals: "Persetujuan", gw: "Gateway", scm: "SCM", invoice: "Invoice" };

export default function AlertsPage() {
  const navigate = useNavigate();
  const [site, setSite] = useState("");
  const [q, setQ] = useState("");
  const [menu, setMenu] = useState("");
  const [level, setLevel] = useState<"" | Level>("");
  const data = useQuery({ queryKey: ["alerts", site], queryFn: () => api.get<AlertsResponse>("/api/v1/alerts", { site }) });

  const rows = useMemo(() => {
    const ql = q.trim().toLowerCase();
    return (data.data?.items ?? []).filter(
      (r) =>
        (!menu || r.menu === menu) &&
        (!level || r.level === level) &&
        (!ql || `${r.employee_name ?? ""} ${r.project ?? ""} ${r.site_name ?? ""} ${r.doc ?? ""}`.toLowerCase().includes(ql)),
    );
  }, [data.data, q, menu, level]);

  const columns: Column<AlertRow>[] = [
    { key: "who", header: "Karyawan / proyek", render: (r) => <><strong>{r.employee_name || r.project || "—"}</strong><span className="cell-sub">{r.site_name || "Belum ditempatkan"}</span></> },
    { key: "menu", header: "Jenis", render: (r) => MENU_LABEL[r.menu] ?? r.menu },
    { key: "issues", header: "Masalah", render: (r) => <div className="badge-stack">{r.issues.map((i) => <Badge key={i.key} tone={LEVEL_BADGE[i.level]}>{i.label}</Badge>)}</div> },
    { key: "doc", header: "Dokumen / periode", render: (r) => r.doc || "—" },
    { key: "end", header: "Berakhir", render: (r) => (r.end ? <>{formatDate(r.end)}<span className="cell-sub">{daysLeftLabel(r.days_left)}</span></> : "—") },
    {
      key: "act", header: "", className: "col-act",
      render: (r) => {
        const to = linkToRoute(r.menu);
        return to ? <button type="button" className="secondary btn-sm" onClick={() => navigate(r.employee_id && r.menu === "employees" ? `/employees?open=${r.employee_id}` : to)}>Buka</button> : null;
      },
    },
  ];

  const c = data.data?.counts;
  return (
    <>
      <div className="toolbar-row">
        <p className="subline">Kontrak, dokumen, BPJS, data karyawan, dan persetujuan yang perlu ditindaklanjuti — sesuai hak akses dan site akun Anda.</p>
        <div className="actions">
          <select value={site} onChange={(e) => setSite(e.target.value)} aria-label="Pilih site">
            <option value="">Semua site</option>
            {(data.data?.sites ?? []).map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <button type="button" className="secondary" onClick={() => data.refetch()}>
            <Icon name="refresh" /> Muat ulang
          </button>
        </div>
      </div>
      <div className="cards kpi-3">
        <KpiCard label="Mendesak" value={formatNumber(c?.red)} tone="red" icon="alert" loading={!c} foot="Sudah lewat / harus segera" onClick={() => setLevel(level === "red" ? "" : "red")} />
        <KpiCard label="Segera" value={formatNumber(c?.amber)} tone="amber" icon="clock" loading={!c} foot="Berakhir ≤ 30 hari / tertunda" onClick={() => setLevel(level === "amber" ? "" : "amber")} />
        <KpiCard label="Perlu dilengkapi" value={formatNumber(c?.violet)} tone="violet" icon="file" loading={!c} foot="Data atau dokumen belum lengkap" onClick={() => setLevel(level === "violet" ? "" : "violet")} />
      </div>
      <Box title="Ringkasan per kategori" subtitle="Klik untuk membuka daftar yang sudah tersaring" className="mb-16">
        <ul className="attn-list">
          {(data.data?.attention ?? []).map((a) => {
            const to = linkToRoute(a.go, a.panel);
            return (
              <li key={a.key}>
                <span className={`metric-icon ${a.level === "blue" ? "" : a.level === "red" ? "red" : a.level}`}><Icon name="alert" /></span>
                <span className="attn-text"><b>{a.title}</b><small>{a.hint}</small></span>
                {to && <button type="button" className="secondary" onClick={() => navigate(to)}>Buka</button>}
              </li>
            );
          })}
          {data.data && data.data.attention.length === 0 && <li className="muted">Tidak ada peringatan. 🎉</li>}
        </ul>
      </Box>
      <Box
        title="Rincian per karyawan"
        subtitle="Diurutkan dari yang paling mendesak"
        actions={
          <>
            <input type="search" placeholder="Cari nama atau site" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Cari peringatan" />
            <select value={menu} onChange={(e) => setMenu(e.target.value)} aria-label="Jenis">
              <option value="">Semua jenis</option>
              {Object.entries(MENU_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </>
        }
      >
        <DataTable
          rows={rows}
          columns={columns}
          rowKey={(r) => `${r.menu}:${r.employee_id ?? r.project ?? ""}:${r.doc ?? ""}`}
          loading={data.isLoading}
          error={data.error}
          onRetry={() => data.refetch()}
          className="al-table"
          unit="peringatan"
          resetKey={`${q}|${menu}|${level}|${site}`}
        />
      </Box>
    </>
  );
}
