/**
 * Impor PKHL harian dari ZIP (satu folder per karyawan, nama folder = NIK).
 * Unggah & pratinjau berjalan di latar belakang; pilih site karyawan baru dan ajukan dari panel Proses.
 */
import { useState } from "react";
import { Field, Modal } from "@/shared/ui/components";
import { useProcesses } from "@/features/jobs/ProcessProvider";

export function PkhlZipImport({ onClose }: { onClose: () => void }) {
  const { run } = useProcesses();
  const [file, setFile] = useState<File | null>(null);

  const start = () => {
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    form.append("dry_run", "true");
    run({
      title: `Impor ZIP PKHL — ${file.name}`,
      kind: "pkhl_zip_preview",
      upload: { path: "/api/v1/pkhl/import-zip", form },
      detail: { type: "pkhl-zip-preview" },
    });
    onClose();
  };

  return (
    <Modal
      title="Impor PKHL harian dari ZIP"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="secondary" onClick={onClose}>Batal</button>
          <button type="button" disabled={!file} onClick={start}>Unggah & pratinjau</button>
        </>
      }
    >
      <p className="muted">
        Satu folder per karyawan dengan nama folder = NIK, berisi PDF kontrak PKHL dan lampiran (KTP, dll.). Karyawan yang belum ada otomatis
        ditambahkan ke Master Data. Data PKHL disimpan 6 bulan.
      </p>
      <Field label="File ZIP">
        <input type="file" accept=".zip,application/zip" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </Field>
      <p className="bg-note">
        Unggah dan pembacaan PDF berjalan di latar belakang. Setelah pratinjau siap, pilih site untuk karyawan baru dan ajukan dari panel <b>Proses</b>.
      </p>
    </Modal>
  );
}
