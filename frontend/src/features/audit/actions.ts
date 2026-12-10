/** Label aktivitas Log Aktivitas (kunci "action" dari server → teks Indonesia). */
export const ACTION_LABELS: Record<string, string> = {
  attendance_saved: "Absensi disimpan ke rekap",
  attendance_corrected: "Absensi dikoreksi",
  attendance_deleted: "Absensi dihapus dari rekap",
  import_status_changed: "Status pesan WhatsApp diubah",
  import_deleted: "Pesan WhatsApp dihapus",
  owner_revoked: "Status akun kunci dicabut (bukan Relation Officer aktif)",
  owner_set_from_server: "Akun kunci ditetapkan dari server",
  owner_registered: "Akun kunci dibuat (pendaftar pertama)",
  owner_transferred: "Status akun kunci diserahkan",
  owner_assigned: "Akun kunci ditetapkan",
  owner_password_recovered: "Password akun kunci dipulihkan (server)",
  registration_submitted: "Pendaftaran akun",
  registration_approved: "Pendaftaran disetujui",
  registration_rejected: "Pendaftaran ditolak",
  login: "Login",
  login_failed: "Login gagal",
  logout: "Logout",
  password_changed: "Ganti password",
  password_reset: "Reset password",
  user_created: "Akun dibuat",
  user_updated: "Akun diubah",
  system_setup: "Pemasangan awal",
  employee_created: "Karyawan ditambah",
  employee_updated: "Karyawan diubah",
  employees_moved: "Pindah folder massal",
  site_created: "Folder dibuat",
  site_renamed: "Folder diganti nama",
  site_deleted: "Folder dihapus",
  pkhl_uploaded: "PKHL diunggah",
  pkhl_deleted: "PKHL dihapus",
  attendance_batch_saved: "Absensi disimpan massal",
  document_ocr_extracted: "OCR dokumen dijalankan",
  document_uploaded_for_ocr: "Dokumen diunggah untuk OCR",
  module_pull_applied: "Data Dokumentasi Shelter diterapkan ke modul",
  module_pull_undone: "Penerapan data Dokumentasi Shelter dibatalkan",
  archive_opened: "Periode arsip dibuka untuk diubah",
  module_project_edited: "Proyek modul diubah",
  gw_definition_saved: "Definisi Gateway disimpan",
  user_hidden: "Akun disembunyikan",
  user_deleted: "Akun dihapus permanen",
  user_restored: "Akun dipulihkan",
  role_access_changed: "Hak akses peran diubah",
  employee_blacklist_held: "Data karyawan Blacklist ditahan",
  employee_blacklist_approved: "Blacklist dicabut (disetujui)",
  employee_blacklist_rejected: "Pencabutan Blacklist ditolak",
  access_denied: "Akses ditolak",
  login_blocked_ip: "Login diblokir (IP)",
  session_expired_idle: "Sesi berakhir (tidak aktif)",
  session_revoked: "Sesi diakhiri",
  sessions_revoked_others: "Keluar dari perangkat lain",
  profile_updated: "Profil diperbarui",
  totp_enabled: "Verifikasi dua langkah aktif",
  totp_disabled: "Verifikasi dua langkah dimatikan",
  recovery_codes_generated: "Kode pemulihan dibuat",
  recovery_used: "Password direset (kode pemulihan)",
  recovery_failed: "Pemulihan gagal",
  password_reset_email: "Email reset password",
  account_activated: "Akun diaktifkan",
  password_reset_completed: "Password baru dibuat",
  backup_owner_set: "Akun kunci cadangan ditetapkan",
  backup_owner_cleared: "Akun kunci cadangan dicabut",
  owner_recovery_link: "Tautan pemulihan akun kunci",
  role_created: "Peran dibuat",
  role_updated: "Peran diubah",
  role_deleted: "Peran dihapus",
  registration_expired: "Pendaftaran kedaluwarsa",
  change_requested: "Persetujuan diajukan",
  change_approved: "Persetujuan disetujui",
  change_rejected: "Persetujuan ditolak",
  change_cancelled: "Pengajuan dibatalkan",
  change_expired: "Pengajuan kedaluwarsa",
  change_applied_direct: "Diterapkan tanpa penyetuju kedua",
  approval_settings_changed: "Pengaturan persetujuan diubah",
  audit_exported: "Log diunduh",
  audit_archived: "Log diarsipkan",
  audit_archive_downloaded: "Arsip log diunduh",
  sensitive_revealed: "Data penting dibuka",
  data_exported: "Data diekspor",
  module_doc_saved: "Data modul disimpan",
  module_doc_deleted: "Data modul dihapus",
  module_key_accessed: "Kunci modul SCM diambil",
  employees_synced: "Sinkron karyawan",
  employees_imported: "Impor karyawan",
  employees_merged: "Data ganda digabung",
  sync_conflict_dismissed: "Konflik sinkron diabaikan",
  sync_conflict_resolved: "Konflik sinkron selesai",
  sync_conflict_open: "Konflik sinkron dibuka lagi",
  whatsapp_imported: "Pesan WhatsApp masuk",
  attachment_viewed: "Lampiran dibuka",
  import_status_batch: "Status pesan massal",
  ai_completion: "Permintaan AI",
  bpjs_number_set: "Nomor BPJS diubah",
  bpjs_status_set: "Status BPJS diubah",
  pkwt_contract_added: "Kontrak PKWT ditambah",
  contract_read: "Dokumen kontrak dibaca",
  contract_read_failed: "Gagal membaca dokumen kontrak",
  pkwt_dates_autofilled: "Tanggal PKWT diisi dari dokumen",
  pkhl_dates_autofilled: "Tanggal PKHL diisi dari dokumen",
  pkwt_contract_updated: "Kontrak PKWT diubah",
  pkwt_contract_deleted: "Kontrak PKWT dihapus",
  pkwt_contract_restored: "Kontrak PKWT dipulihkan",
  pkwt_downloaded: "PKWT diunduh",
  pkhl_downloaded: "PKHL diunduh",
  pkhl_restored: "PKHL dipulihkan",
  employee_blacklist_allowed_once: "Blacklist diizinkan sekali",
  deleted_files_purged: "File terhapus dibersihkan",
  summary_exported: "Ringkasan diunduh",};

export const actionLabel = (action: string) => ACTION_LABELS[action] || action.replace(/_/g, " ");

export const actionTone = (action: string): "bad" | "ok" | "info" =>
  /failed|rejected|revoked|deleted|denied|blocked/.test(action) ? "bad" : /approved|created|registered|saved|login$/.test(action) ? "ok" : "info";

const FIELD_LABELS: Record<string, string> = {
  employee_name: "nama", nik: "NIK", phone_number: "No HP", address: "alamat", date_of_birth: "tanggal lahir", bank_name: "bank",
  bank_account_number: "rekening", bank_account_holder: "pemilik rekening", bpjs_number: "BPJS", site_name: "site", join_date: "tanggal masuk",
  employment_type: "jenis", employment_status: "status", company_name: "perusahaan", status_note: "catatan status",
};

/** Ringkas isi detail (JSON) menjadi satu baris yang mudah dibaca. */
export function auditDetail(detail: string): string {
  if (!detail) return "";
  try {
    const o = JSON.parse(detail);
    if (o && typeof o === "object") {
      if (Array.isArray(o.fields)) return (o.employee ? o.employee + ": " : "") + o.fields.map((f: string) => FIELD_LABELS[f] || f).join(", ");
      if (o.changes && typeof o.changes === "object" && !Array.isArray(o.changes))
        return (o.username ? o.username + ": " : "") +
          Object.entries(o.changes).map(([k, v]) => (Array.isArray(v) ? `${k} ${JSON.stringify(v[0])} → ${JSON.stringify(v[1])}` : k)).join(" · ");
      return Object.entries(o)
        .filter(([k]) => !["ids", "import_id", "employee_ids"].includes(k))
        .map(([k, v]) => `${k}: ${v && typeof v === "object" ? JSON.stringify(v) : String(v)}`)
        .join(" · ");
    }
  } catch {
    /* teks biasa */
  }
  return detail;
}
