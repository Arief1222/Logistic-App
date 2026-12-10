/**
 * Daftar & tambah dokumen kontrak satu karyawan — dipakai halaman PKWT dan PKHL.
 * Dokumen berupa PDF (diunggah) atau tautan https:// (mis. Google Drive). Dokumen lama tetap tersimpan sebagai riwayat.
 */
import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, openFile } from "@/shared/api/client";
import { Badge, Drawer, Field, Segmented, Skeleton } from "@/shared/ui/components";
import { useFeedback } from "@/shared/ui/feedback";
import { daysLeftLabel, formatDate } from "@/shared/lib/format";

export type ContractKind = "pkwt" | "pkhl";

interface Doc {
  id: string;
  contract_number: string;
  link_url: string;
  original_name: string;
  start: string;
  end: string;
  state: string;
  is_current: boolean;
  days_left: number | null;
  is_deleted: boolean;
  notes: string;
  hasFile: boolean;
}

const ENDPOINTS = {
  pkwt: {
    list: (emp: string) => api.get<{ items: any[] }>(`/api/v1/pkwt/${emp}/contracts`, { include_deleted: true }),
    add: (emp: string, f: FormData) => api.upload(`/api/v1/pkwt/${emp}/contracts`, f),
    remove: (id: string) => api.delete(`/api/v1/pkwt/contracts/${id}`),
    restore: (id: string) => api.post(`/api/v1/pkwt/contracts/${id}/restore`),
    file: (id: string) => `/api/v1/pkwt/contracts/${id}/file`,
    fields: { start: "start_date", end: "end_date" },
  },
  pkhl: {
    list: (emp: string) => api.get<{ items: any[] }>("/api/v1/shelter/pkhl-documents", { employee_id: emp, include_deleted: true }),
    add: (emp: string, f: FormData) => (f.append("employee_id", emp), api.upload("/api/v1/shelter/pkhl-documents", f)),
    remove: (id: string) => api.delete(`/api/v1/shelter/pkhl-documents/${id}`),
    restore: (id: string) => api.post(`/api/v1/shelter/pkhl-documents/${id}/restore`),
    file: (id: string) => `/api/v1/shelter/pkhl-documents/${id}/file`,
    fields: { start: "valid_from", end: "valid_until" },
  },
} as const;

const STATE_BADGE: Record<string, { tone: "ok" | "warn" | "bad" | "muted" | "info"; label: string }> = {
  active: { tone: "ok", label: "Berlaku" },
  soon: { tone: "warn", label: "Segera berakhir" },
  expired: { tone: "bad", label: "Berakhir" },
  ended: { tone: "muted", label: "Selesai" },
  future: { tone: "info", label: "Belum mulai" },
};

function normalize(kind: ContractKind, r: any): Doc {
  const f = ENDPOINTS[kind].fields;
  return {
    id: r.id, contract_number: r.contract_number || "", link_url: r.link_url || "", original_name: r.original_name || "",
    start: r[f.start] || "", end: r[f.end] || "", state: r.state || "", is_current: !!r.is_current, days_left: r.days_left ?? null,
    is_deleted: !!r.is_deleted, notes: r.notes || "", hasFile: !r.link_url && !!(r.stored_name || r.size_bytes),
  };
}

export function ContractDocuments({ kind, employeeId, employeeName, editable, onClose }: {
  kind: ContractKind;
  employeeId: string;
  employeeName: string;
  editable: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { toast, confirm } = useFeedback();
  const ep = ENDPOINTS[kind];
  const label = kind.toUpperCase();
  const docs = useQuery({ queryKey: [kind, "docs", employeeId], queryFn: () => ep.list(employeeId) });
  const [mode, setMode] = useState<"link" | "pdf">("link");
  const [form, setForm] = useState({ contract_number: "", start: "", end: "", link_url: "", notes: "" });
  const [file, setFile] = useState<File | null>(null);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: [kind] });
    void qc.invalidateQueries({ queryKey: ["employees"] });
  };

  const add = useMutation({
    mutationFn: () => {
      const f = new FormData();
      f.append("contract_number", form.contract_number);
      f.append(ep.fields.start, form.start);
      f.append(ep.fields.end, form.end);
      f.append("notes", form.notes);
      if (mode === "pdf" && file) f.append("file", file);
      else f.append("link_url", form.link_url);
      return ep.add(employeeId, f);
    },
    onSuccess: () => {
      toast(`Dokumen ${label} ditambahkan.`, "ok");
      setForm({ contract_number: "", start: "", end: "", link_url: "", notes: "" });
      setFile(null);
      refresh();
    },
    onError: (e: Error) => toast(e.message, "error", 7000),
  });
  const remove = useMutation({ mutationFn: (id: string) => ep.remove(id), onSuccess: refresh, onError: (e: Error) => toast(e.message, "error") });
  const restore = useMutation({ mutationFn: (id: string) => ep.restore(id), onSuccess: refresh, onError: (e: Error) => toast(e.message, "error") });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (mode === "link" && !/^https:\/\//.test(form.link_url)) return toast("Tautan harus diawali https://", "warn");
    if (mode === "pdf" && !file) return toast("Pilih file PDF.", "warn");
    add.mutate();
  };

  const rows = (docs.data?.items ?? []).map((r) => normalize(kind, r));
  return (
    <Drawer title={`Dokumen ${label} — ${employeeName}`} subtitle="Dokumen lama tetap tersimpan sebagai riwayat perpanjangan" onClose={onClose}>
      {docs.isLoading ? (
        <Skeleton height={140} />
      ) : rows.length === 0 ? (
        <p className="muted">Belum ada dokumen {label}.</p>
      ) : (
        <ul className="doc-list">
          {rows.map((d) => {
            const st = STATE_BADGE[d.state];
            return (
              <li key={d.id} className={d.is_deleted ? "deleted" : ""}>
                <div>
                  <b>{d.contract_number || "Tanpa nomor"}</b> {d.is_current && !d.is_deleted && <Badge tone="info">Berlaku saat ini</Badge>}{" "}
                  {d.is_deleted ? <Badge tone="muted">Dihapus</Badge> : st && <Badge tone={st.tone}>{st.label}</Badge>}
                  <span className="cell-sub">
                    {d.start || d.end ? `${formatDate(d.start)} – ${formatDate(d.end)}` : "Tanpa tanggal"} {d.days_left !== null && !d.is_deleted ? `· ${daysLeftLabel(d.days_left)}` : ""}
                  </span>
                  {d.notes && <span className="cell-sub">{d.notes}</span>}
                </div>
                <div className="actions">
                  {d.link_url ? (
                    <a className="btn-link" href={d.link_url} target="_blank" rel="noreferrer noopener">Buka tautan</a>
                  ) : (
                    <button type="button" className="secondary btn-sm" onClick={() => openFile(ep.file(d.id)).catch((e: Error) => toast(e.message, "error"))}>Buka PDF</button>
                  )}
                  {editable && !d.is_deleted && (
                    <button type="button" className="ghost btn-sm" onClick={async () => (await confirm(`Hapus dokumen ${d.contract_number || ""}? Dokumen bisa dipulihkan.`, { danger: true, okText: "Hapus" })) && remove.mutate(d.id)}>Hapus</button>
                  )}
                  {editable && d.is_deleted && <button type="button" className="ghost btn-sm" onClick={() => restore.mutate(d.id)}>Pulihkan</button>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {editable && (
        <form className="doc-add" onSubmit={submit}>
          <h4 className="detail-subhead">Tambah dokumen {label}</h4>
          <Segmented label="Jenis dokumen" value={mode} onChange={setMode} options={[{ value: "link", label: "Tautan" }, { value: "pdf", label: "PDF" }]} />
          <div className="profile-grid form-2col">
            <Field label="Nomor kontrak" full><input value={form.contract_number} maxLength={100} onChange={(e) => setForm({ ...form, contract_number: e.target.value })} /></Field>
            <Field label="Mulai berlaku"><input type="date" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} /></Field>
            <Field label="Berakhir"><input type="date" value={form.end} onChange={(e) => setForm({ ...form, end: e.target.value })} /></Field>
            {mode === "link" ? (
              <Field label="Tautan dokumen" full hint="Tautan Google Drive atau penyimpanan lain (https://)"><input type="url" placeholder="https://drive.google.com/…" value={form.link_url} onChange={(e) => setForm({ ...form, link_url: e.target.value })} /></Field>
            ) : (
              <Field label="File PDF" full><input type="file" accept="application/pdf,.pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
            )}
            <Field label="Catatan" full><textarea rows={2} maxLength={1000} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
          </div>
          <div className="form-actions">
            <button type="submit" disabled={add.isPending}>{add.isPending ? "Menyimpan…" : `Simpan dokumen ${label}`}</button>
          </div>
        </form>
      )}
    </Drawer>
  );
}
