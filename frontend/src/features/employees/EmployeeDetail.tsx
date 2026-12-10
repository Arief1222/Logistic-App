/** Laci detail karyawan: data (tersamar, bisa dibuka), dokumen kontrak, dan riwayat perubahan. */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/shared/auth/AuthProvider";
import { Drawer, EmploymentStatusBadge, EmploymentTypeBadge, Segmented, Skeleton } from "@/shared/ui/components";
import { useFeedback } from "@/shared/ui/feedback";
import { formatDate, formatDateTime } from "@/shared/lib/format";
import { employeesApi, type Employee } from "./api";

const LABELS: Record<string, string> = {
  employee_name: "Nama", company_name: "Perusahaan", employment_type: "Posisi", nik: "NIK", phone_number: "No HP", address: "Alamat",
  date_of_birth: "Tanggal lahir", bank_name: "Bank", bank_account_number: "Rekening", bank_account_holder: "Pemilik rekening",
  bpjs_number: "BPJS", site_name: "Site", join_date: "Mulai bekerja", employment_status: "Status", status_note: "Catatan status",
};

export function EmployeeDetail({ id, onEdit, onClose }: { id: string; onEdit: (e: Employee) => void; onClose: () => void }) {
  const { can, canEdit } = useAuth();
  const { toast } = useFeedback();
  const [tab, setTab] = useState<"data" | "history">("data");
  const [revealed, setRevealed] = useState<Partial<Employee> | null>(null);
  const emp = useQuery({ queryKey: ["employees", "detail", id], queryFn: () => employeesApi.get(id) });
  const history = useQuery({ queryKey: ["employees", "history", id], queryFn: () => employeesApi.history(id), enabled: tab === "history" });
  const e = emp.data;

  const reveal = async () => {
    try {
      const r = await employeesApi.reveal([id], "employees");
      setRevealed(r.employees[id] ?? {});
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };
  const val = (k: keyof Employee) => String((revealed && k in revealed ? revealed[k] : e?.[k]) ?? "") || "—";

  return (
    <Drawer
      title={e?.employee_name ?? "Detail karyawan"}
      subtitle={e ? `${e.company_name || "—"} · ${e.site_name || "Belum ditempatkan"}` : undefined}
      onClose={onClose}
      footer={
        e && canEdit("employees") ? (
          <button type="button" onClick={() => onEdit(e)}>
            Ubah data
          </button>
        ) : undefined
      }
    >
      {!e ? (
        <Skeleton height={240} />
      ) : (
        <>
          <div className="detail-badges">
            <EmploymentTypeBadge type={e.employment_type} />
            <EmploymentStatusBadge status={e.employment_status} />
          </div>
          <Segmented label="Bagian" value={tab} onChange={setTab} options={[{ value: "data", label: "Data" }, { value: "history", label: "Riwayat perubahan" }]} />
          {tab === "data" ? (
            <>
              <dl className="detail-list">
                <div><dt>NIK</dt><dd className="mono">{val("nik")}</dd></div>
                <div><dt>Tanggal lahir</dt><dd>{revealed ? formatDate(val("date_of_birth")) : val("date_of_birth")}</dd></div>
                <div><dt>Alamat</dt><dd>{val("address")}</dd></div>
                <div><dt>No HP</dt><dd className="mono">{val("phone_number")}</dd></div>
                <div><dt>Mulai bekerja</dt><dd>{formatDate(e.join_date)}</dd></div>
                <div><dt>Bank</dt><dd>{e.bank_name || "—"}</dd></div>
                <div><dt>Rekening</dt><dd className="mono">{val("bank_account_number")}</dd></div>
                <div><dt>Pemilik rekening</dt><dd>{e.bank_account_holder || "—"}</dd></div>
                <div><dt>Nomor BPJS</dt><dd className="mono">{val("bpjs_number")}</dd></div>
                {e.status_note && <div><dt>Catatan status</dt><dd>{e.status_note}</dd></div>}
              </dl>
              {can("sensitive") && !revealed && (
                <button type="button" className="secondary btn-sm" onClick={reveal}>
                  Tampilkan data penting
                </button>
              )}
              {revealed && <p className="muted privacy-note">Data penting ditampilkan — tercatat di Log Aktivitas.</p>}
              <h4 className="detail-subhead">Dokumen kontrak</h4>
              <dl className="detail-list">
                <div><dt>PKWT</dt><dd>{e.pkwt ? `${e.pkwt.contract_number || "tanpa nomor"} · ${e.pkwt.end_date ? "s/d " + formatDate(e.pkwt.end_date) : "tanpa tanggal"} (${e.pkwt.count} kontrak)` : "—"}</dd></div>
                <div><dt>PKHL</dt><dd>{e.pkhl ? `${e.pkhl.contract_number || "tanpa nomor"} · ${e.pkhl.end_date ? "s/d " + formatDate(e.pkhl.end_date) : "tanpa tanggal"}` : "—"}</dd></div>
              </dl>
            </>
          ) : history.isLoading ? (
            <Skeleton height={160} />
          ) : (
            <ol className="history-list">
              {(history.data?.items ?? []).map((h) => (
                <li key={h.id}>
                  <div className="history-head">
                    <b>{h.username || "sistem"}</b> · {formatDateTime(h.at)}
                    {h.note && <span className="muted"> — {h.note}</span>}
                  </div>
                  <ul>
                    {Object.entries(h.changes || {}).map(([k, [before, after]]) => (
                      <li key={k}>
                        <span className="muted">{LABELS[k] ?? k}:</span> {String(before || "∅")} → <b>{String(after || "∅")}</b>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
              {history.data && history.data.items.length === 0 && <li className="muted">Belum ada riwayat.</li>}
            </ol>
          )}
        </>
      )}
    </Drawer>
  );
}
