/** Kotak masuk persetujuan terpadu: pendaftaran akun, Blacklist muncul kembali, dan perubahan berisiko (maker-checker). */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, downloadFile } from "@/shared/api/client";
import { useAuth } from "@/shared/auth/AuthProvider";
import { useDebounced } from "@/shared/hooks/useDebounced";
import { Badge, Box, EmptyState, ErrorState, Pagination, Segmented, Skeleton } from "@/shared/ui/components";
import { useFeedback } from "@/shared/ui/feedback";
import { useProcesses } from "@/features/jobs/ProcessProvider";
import { formatDateTime } from "@/shared/lib/format";

interface ApprovalItem {
  type: "registration" | "blacklist" | "change";
  id: string;
  kind: string;
  kind_label: string;
  title: string;
  summary: string;
  status: string;
  requested_by: string;
  created_at: string;
  decided_at: string;
  decided_by: string;
  decision_note: string;
  can_decide: boolean;
  mine?: boolean;
  preview?: Record<string, unknown>;
  result?: Record<string, unknown>;
  downloads?: number;
  requested_role?: string;
  approved_role_label?: string;
}
interface ApprovalsResponse {
  items: ApprovalItem[];
  total: number;
  page: number;
  pages: number;
  pending: { registration: number; blacklist: number; change: number };
  settings: Record<string, boolean>;
  kind_labels: Record<string, string>;
  expire_days: { registration: number; change: number };
}

const STATUS_BADGE: Record<string, { tone: "warn" | "ok" | "bad" | "muted"; label: string }> = {
  pending: { tone: "warn", label: "Menunggu" },
  approved: { tone: "ok", label: "Disetujui" },
  rejected: { tone: "bad", label: "Ditolak" },
  expired: { tone: "muted", label: "Kedaluwarsa" },
  cancelled: { tone: "muted", label: "Dibatalkan" },
};

function PreviewDetail({ item }: { item: ApprovalItem }) {
  const p = item.preview ?? {};
  if (item.kind === "employee_change" && p.after) {
    const before = (p.before ?? {}) as Record<string, string>;
    return (
      <ul className="approval-diff">
        {Object.entries(p.after as Record<string, string>).map(([k, v]) => (
          <li key={k}><span className="muted">{k}:</span> {before[k] || "∅"} → <b>{v || "∅"}</b></li>
        ))}
      </ul>
    );
  }
  const entries = Object.entries(p).filter(([, v]) => v !== null && v !== "" && typeof v !== "object");
  if (!entries.length) return null;
  return <p className="muted approval-meta">{entries.map(([k, v]) => `${k}: ${String(v)}`).join(" · ")}</p>;
}

export default function ApprovalsPage() {
  const qc = useQueryClient();
  const { canEdit, user } = useAuth();
  const { toast, prompt, confirm } = useFeedback();
  const { track } = useProcesses();
  const [status, setStatus] = useState<"pending" | "approved" | "rejected" | "all">("pending");
  const [kind, setKind] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const term = useDebounced(q.trim(), 300);
  const data = useQuery({
    queryKey: ["approvals", status, kind, term, page],
    queryFn: () => api.get<ApprovalsResponse>("/api/v1/approvals", { status, kind, q: term, page, limit: 25 }),
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["approvals"] });
    void qc.invalidateQueries({ queryKey: ["employees"] });
  };

  const decide = useMutation({
    mutationFn: async ({ item, approve, note }: { item: ApprovalItem; approve: boolean; note: string }) => {
      if (item.type === "registration")
        return approve ? api.post(`/api/v1/auth/requests/${item.id}/approve`, { note }) : api.post(`/api/v1/auth/requests/${item.id}/reject`, { reason: note });
      if (item.type === "blacklist") return api.post(`/api/v1/shelter/employee-reviews/${item.id}/decide`, { decision: approve ? "approve" : "reject", note });
      return api.post(`/api/v1/approvals/requests/${item.id}/decide`, { decision: approve ? "approve" : "reject", note });
    },
    onSuccess: (r, v) => {
      const jobId = (r as { job_id?: string } | undefined)?.job_id;
      if (jobId) {
        // Penerapan panjang (mis. impor ZIP PKHL) berjalan di latar belakang.
        track(jobId, { title: `Terapkan: ${v.item.title}`, kind: "pkhl_zip_apply", invalidate: ["approvals", "pkhl", "employees"] });
        toast("Disetujui — penerapan berjalan di latar belakang (panel Proses).", "ok");
      } else toast(v.approve ? "Permintaan disetujui." : "Permintaan ditolak.", "ok");
      refresh();
    },
    onError: (e: Error) => toast(e.message, "error", 7000),
  });
  const cancel = useMutation({
    mutationFn: (id: string) => api.post(`/api/v1/approvals/requests/${id}/cancel`),
    onSuccess: () => (toast("Permintaan dibatalkan.", "ok"), refresh()),
    onError: (e: Error) => toast(e.message, "error"),
  });
  const saveSettings = useMutation({
    mutationFn: (settings: Record<string, boolean>) => api.put("/api/v1/approvals/settings", { settings }),
    onSuccess: () => (toast("Pengaturan persetujuan disimpan.", "ok"), refresh()),
    onError: (e: Error) => toast(e.message, "error"),
  });

  const act = async (item: ApprovalItem, approve: boolean) => {
    if (approve) {
      if (!(await confirm(`Setujui “${item.title}”? ${item.summary}`, { okText: "Setujui" }))) return;
      decide.mutate({ item, approve, note: "" });
    } else {
      const note = await prompt("Alasan penolakan (dikirim ke pengaju).", { title: "Tolak permintaan", okText: "Tolak", danger: true });
      if (note === null) return;
      decide.mutate({ item, approve, note });
    }
  };

  const d = data.data;
  return (
    <>
      <div className="toolbar-row">
        <div className="filters">
          <Segmented
            label="Status"
            value={status}
            onChange={(v) => (setStatus(v), setPage(1))}
            options={[
              { value: "pending", label: `Menunggu${d ? ` (${d.pending.registration + d.pending.blacklist + d.pending.change})` : ""}` },
              { value: "approved", label: "Disetujui" },
              { value: "rejected", label: "Ditolak / kedaluwarsa" },
              { value: "all", label: "Semua" },
            ]}
          />
          <select value={kind} onChange={(e) => (setKind(e.target.value), setPage(1))} aria-label="Jenis">
            <option value="">Semua jenis</option>
            {Object.entries(d?.kind_labels ?? {}).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <input type="search" placeholder="Cari nama, pengaju, atau ringkasan" value={q} onChange={(e) => (setQ(e.target.value), setPage(1))} aria-label="Cari" />
        </div>
      </div>

      {data.isLoading ? (
        <Skeleton height={200} />
      ) : data.isError ? (
        <ErrorState error={data.error} onRetry={() => data.refetch()} />
      ) : !d?.items.length ? (
        <EmptyState title="Tidak ada permintaan">Tidak ada permintaan dengan filter ini.</EmptyState>
      ) : (
        <div className="approval-list">
          {d.items.map((item) => {
            const st = STATUS_BADGE[item.status] ?? { tone: "muted" as const, label: item.status };
            return (
              <article key={`${item.type}:${item.id}`} className="approval-card">
                <div className="approval-main">
                  <div className="approval-title">
                    <Badge tone="info">{item.kind_label}</Badge> <Badge tone={st.tone}>{st.label}</Badge>
                    <h4>{item.title}</h4>
                  </div>
                  <p>{item.summary}</p>
                  <PreviewDetail item={item} />
                  <p className="muted approval-meta">
                    Diajukan {item.requested_by || "—"} · {formatDateTime(item.created_at)}
                    {item.decided_at && ` · diputuskan ${item.decided_by || "sistem"} ${formatDateTime(item.decided_at)}`}
                    {item.decision_note && ` · “${item.decision_note}”`}
                  </p>
                </div>
                <div className="actions">
                  {item.can_decide && (
                    <>
                      <button type="button" className="btn-success" disabled={decide.isPending} onClick={() => act(item, true)}>Setujui</button>
                      <button type="button" className="secondary" disabled={decide.isPending} onClick={() => act(item, false)}>Tolak</button>
                    </>
                  )}
                  {item.mine && item.status === "pending" && item.type === "change" && (
                    <button type="button" className="ghost" onClick={() => cancel.mutate(item.id)}>Batalkan</button>
                  )}
                  {item.kind === "export_full" && item.status === "approved" && item.mine && (
                    <button type="button" className="secondary" onClick={() => downloadFile(`/api/v1/export/requests/${item.id}/download`, "ekspor").catch((e: Error) => toast(e.message, "error"))}>Unduh hasil</button>
                  )}
                  {item.status === "pending" && !item.can_decide && !item.mine && <span className="muted">Menunggu penyetuju lain</span>}
                </div>
              </article>
            );
          })}
        </div>
      )}
      {d && <Pagination page={d.page} pages={d.pages} total={d.total} onPage={setPage} unit="permintaan" />}

      {d && user?.is_owner && canEdit("approvals") && (
        <Box title="Persetujuan dua orang" subtitle="Jenis perubahan yang harus disetujui akun lain sebelum diterapkan (khusus akun kunci)" className="mt-24">
          <div className="toggle-list">
            {Object.entries(d.settings).map(([k, on]) => (
              <label key={k} className="check-line">
                <input type="checkbox" checked={on} onChange={(e) => saveSettings.mutate({ ...d.settings, [k]: e.target.checked })} /> {d.kind_labels[k] ?? k}
              </label>
            ))}
          </div>
          <p className="muted">Permintaan pendaftaran kedaluwarsa setelah {d.expire_days.registration} hari, perubahan setelah {d.expire_days.change} hari.</p>
        </Box>
      )}
    </>
  );
}
