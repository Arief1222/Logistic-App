/** Model proses latar belakang (job server + tahap unggah di browser). */

export type ProcessStatus = "uploading" | "starting" | "queued" | "running" | "done" | "failed" | "cancelled";

export const FINISHED: ProcessStatus[] = ["done", "failed", "cancelled"];
export const isFinished = (s: ProcessStatus) => FINISHED.includes(s);

/** Tampilan & langkah lanjutan setelah proses selesai. */
export type ProcessDetail =
  | { type: "import-preview"; endpoint: string; file?: File; extraForm?: Record<string, string>; invalidate: string[]; title: string }
  | { type: "pkhl-zip-preview" }
  | { type: "result" };

export interface JobStatus {
  id: string;
  kind: string;
  status: "queued" | "running" | "done" | "failed" | "cancelled" | "interrupted";
  stage_no: number;
  stage_total: number;
  stage_label: string;
  done: number;
  total: number;
  unit: string;
  percent: number;
  message: string;
  errors: { row?: unknown; message: string }[];
  result: Record<string, unknown>;
  has_file: boolean;
  created_at?: string;
  finished_at?: string;
}

export interface Process {
  key: string;
  jobId?: string;
  kind: string;
  title: string;
  status: ProcessStatus;
  percent: number;
  stageLabel: string;
  stageNo: number;
  stageTotal: number;
  done: number;
  total: number;
  unit: string;
  message: string;
  errors: { row?: unknown; message: string }[];
  result: Record<string, unknown>;
  hasFile: boolean;
  createdAt: number;
  /** Dimulai dari tab ini (bukan ditemukan dari daftar server). */
  local: boolean;
  detail: ProcessDetail;
  autoDownload?: boolean;
  invalidate?: string[];
  /** Buka kembali dialog modul proyek lama (Gateway/SCM) yang diperkecil. */
  reopen?: () => void;
  /** Hasil sudah dilihat pengguna. */
  seen: boolean;
}

/** Nama proses untuk job yang ditemukan tanpa keterangan (mis. dimulai dari modul Gateway/SCM). */
export const KIND_LABELS: Record<string, string> = {
  export_rows: "Ekspor data",
  audit_export: "Ekspor Log Aktivitas",
  employees_import: "Impor karyawan",
  bpjs_import: "Impor nomor BPJS",
  pkwt_import: "Impor tautan PKWT",
  pkhl_import: "Impor tautan PKHL",
  pkwt_autofill: "Baca tanggal PKWT dari dokumen",
  pkhl_autofill: "Baca tanggal PKHL dari dokumen",
  pkhl_zip_preview: "Pratinjau impor ZIP PKHL",
  pkhl_zip_submit: "Ajukan impor ZIP PKHL",
  pkhl_zip_apply: "Terapkan impor ZIP PKHL",
  pkhl_retention: "Retensi PKHL 6 bulan",
  gw_daily_preview: "Pratinjau impor absensi harian Gateway",
  gw_daily_apply: "Terapkan impor absensi harian Gateway",
  attendance_template_export: "Ekspor absensi dengan template",
  absen_ocr_read: "Baca absensi dari gambar (OCR)",
  absen_wa_ocr: "Baca stempel foto Absen WA",
};

export const kindLabel = (kind: string) => KIND_LABELS[kind] ?? kind.replace(/_/g, " ");
