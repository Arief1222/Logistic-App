/** Tombol ekspor Excel/PDF untuk baris terpilih (Master Data, BPJS, PKWT, PKHL). */
import { useState } from "react";
import { api } from "@/shared/api/client";
import { useProcesses } from "@/features/jobs/ProcessProvider";
import { useAuth } from "@/shared/auth/AuthProvider";
import { Field, Modal, Segmented } from "@/shared/ui/components";
import { Icon } from "@/shared/ui/Icon";

type Scope = "employees" | "bpjs" | "pkwt" | "pkhl";
const SCOPE_TITLE: Record<Scope, string> = { employees: "Master Data", bpjs: "BPJS", pkwt: "PKWT", pkhl: "PKHL" };

export function ExportButton({ scope, ids, label = "Ekspor" }: { scope: Scope; ids: string[]; label?: string }) {
  const { canEdit } = useAuth();
  const { run } = useProcesses();
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<"xlsx" | "pdf">("xlsx");
  const [full, setFull] = useState(false);

  const start = () => {
    run({
      title: `Ekspor ${SCOPE_TITLE[scope]} (${ids.length} baris, ${format.toUpperCase()})`,
      kind: "export_rows",
      request: () => api.post("/api/v1/export", { scope, ids, format, full, as_job: true }, { silent: true }),
      autoDownload: true,
    });
    setOpen(false);
  };

  return (
    <>
      <button type="button" className="secondary" disabled={!ids.length} onClick={() => setOpen(true)} title={ids.length ? undefined : "Tidak ada baris untuk diekspor"}>
        <Icon name="download" /> {label}
      </button>
      {open && (
        <Modal
          title="Ekspor data"
          onClose={() => setOpen(false)}
          footer={
            <>
              <button type="button" className="secondary" onClick={() => setOpen(false)}>
                Batal
              </button>
              <button type="button" onClick={start}>
                Ekspor {ids.length} baris
              </button>
            </>
          }
        >
          <Field label="Format">
            <Segmented label="Format" value={format} onChange={setFormat} options={[{ value: "xlsx", label: "Excel (.xlsx)" }, { value: "pdf", label: "PDF" }]} />
          </Field>
          {canEdit("sensitive") && (
            <label className="check-line">
              <input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} /> Data penting tanpa disamarkan (butuh persetujuan orang kedua)
            </label>
          )}
          <p className="muted">Data penting (NIK, rekening, HP, BPJS, alamat, tanggal lahir) disamarkan kecuali opsi di atas dipilih.</p>
          <p className="bg-note">Berkas disusun di latar belakang dan otomatis terunduh saat siap. Pantau di panel <b>Proses</b>.</p>
        </Modal>
      )}
    </>
  );
}
