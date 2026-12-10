/**
 * Mulai impor Excel (Karyawan, KPJ BPJS, tautan PKWT/PKHL) di latar belakang.
 * Dialog langsung tertutup; pratinjau muncul di panel Proses, lalu "Terapkan impor" dari sana.
 */
import { useState } from "react";
import { Field, Modal } from "@/shared/ui/components";
import { useProcesses } from "@/features/jobs/ProcessProvider";

export function ImportDialog({ title, endpoint, kind, hint, accept = ".xlsx", extraForm, invalidate, onClose }: {
  title: string;
  endpoint: string;
  /** Jenis job di server (untuk label & penerapan). */
  kind: string;
  hint: string;
  accept?: string;
  extraForm?: Record<string, string>;
  invalidate: string[];
  onClose: () => void;
}) {
  const { run } = useProcesses();
  const [file, setFile] = useState<File | null>(null);

  const start = () => {
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    form.append("dry_run", "true");
    form.append("as_job", "true");
    Object.entries(extraForm ?? {}).forEach(([k, v]) => form.append(k, v));
    run({
      title: `${title} — ${file.name}`,
      kind,
      upload: { path: endpoint, form },
      detail: { type: "import-preview", endpoint, file, extraForm, invalidate, title },
    });
    onClose();
  };

  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="secondary" onClick={onClose}>Batal</button>
          <button type="button" disabled={!file} onClick={start}>Mulai pratinjau</button>
        </>
      }
    >
      <p className="muted">{hint}</p>
      <Field label="File Excel">
        <input type="file" accept={accept} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </Field>
      <p className="bg-note">
        Pratinjau berjalan di latar belakang — Anda bisa langsung mengerjakan hal lain. Hasilnya muncul di panel <b>Proses</b> (pojok kanan bawah) untuk ditinjau lalu diterapkan.
      </p>
    </Modal>
  );
}
