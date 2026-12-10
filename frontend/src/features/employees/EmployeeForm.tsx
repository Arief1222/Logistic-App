/** Formulir tambah/ubah karyawan (laci samping). Hanya field yang berubah yang dikirim ke server. */
import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "@/shared/api/client";
import { useAuth } from "@/shared/auth/AuthProvider";
import { Drawer, Field } from "@/shared/ui/components";
import { useFeedback } from "@/shared/ui/feedback";
import { employeesApi, type Employee, type EmployeeInput, type SiteFolder } from "./api";

const EMPTY: Required<Omit<EmployeeInput, "confirm_same_name" | "confirm_type_change">> = {
  employee_name: "", company_name: "", employment_type: "Reguler", employment_status: "aktif", status_note: "", nik: "",
  phone_number: "", address: "", date_of_birth: "", bank_name: "", bank_account_number: "", bank_account_holder: "",
  bpjs_number: "", site_name: "", join_date: "",
};
type FormValues = typeof EMPTY;

export function EmployeeForm({ employee, sites, defaultSite, onClose }: { employee?: Employee; sites: SiteFolder[]; defaultSite?: string; onClose: () => void }) {
  const qc = useQueryClient();
  const { canEdit } = useAuth();
  const { toast, confirm } = useFeedback();
  const initial: FormValues = employee
    ? (Object.fromEntries(Object.keys(EMPTY).map((k) => [k, (employee as unknown as Record<string, string>)[k] ?? ""])) as FormValues)
    : { ...EMPTY, site_name: defaultSite ?? "" };
  const [v, setV] = useState<FormValues>(initial);
  const [error, setError] = useState("");
  const set = (k: keyof FormValues) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));

  const save = useMutation({
    mutationFn: async (extra: EmployeeInput = {}) => {
      if (employee) {
        const changes = Object.fromEntries(Object.entries(v).filter(([k, val]) => val !== initial[k as keyof FormValues])) as EmployeeInput;
        if (!Object.keys(changes).length && !Object.keys(extra).length) return { ok: true, message: "Tidak ada perubahan." };
        return employeesApi.update(employee.id, { ...changes, ...extra });
      }
      return employeesApi.create({ ...v, ...extra });
    },
  });

  const submit = async (e?: FormEvent, extra: EmployeeInput = {}) => {
    e?.preventDefault();
    setError("");
    if (!v.employee_name.trim()) return setError("Nama lengkap wajib diisi.");
    if (v.nik && !v.nik.includes("•") && !/^\d{16}$/.test(v.nik)) return setError("NIK harus terdiri dari tepat 16 angka.");
    if (v.employment_status === "blacklist" && !v.status_note.trim()) return setError("Isi alasan blacklist.");
    try {
      const res = await save.mutateAsync(extra);
      void qc.invalidateQueries({ queryKey: ["employees"] });
      if (res.held) {
        toast(res.detail || "Data ditahan untuk persetujuan admin.", "warn", 8000);
        onClose();
        return;
      }
      toast(res.message || (employee ? "Data karyawan disimpan." : "Karyawan ditambahkan."), res.pending_approval?.length ? "warn" : "ok", res.pending_approval?.length ? 8000 : 4500);
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.body.code === "same_name") {
        if (await confirm(String(err.body.detail), { title: "Nama sudah ada", okText: "Tetap simpan" })) return submit(undefined, { ...extra, confirm_same_name: true });
        return;
      }
      if (err instanceof ApiError && err.status === 409 && err.body.code === "type_change_docs") {
        if (await confirm(String(err.body.detail), { title: "Ubah posisi pekerja", okText: "Lanjutkan" })) return submit(undefined, { ...extra, confirm_type_change: true });
        return;
      }
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const sensitiveHint = employee ? "Nilai tersamar tidak diubah kecuali Anda menggantinya. Mengganti NIK/rekening yang sudah terisi butuh persetujuan." : undefined;
  return (
    <Drawer
      title={employee ? `Ubah data — ${employee.employee_name}` : "Tambah data karyawan"}
      subtitle={employee ? `Terakhir diubah ${new Date(employee.updated_at).toLocaleString("id-ID")}` : "Lengkapi identitas, kepegawaian, dan rekening"}
      onClose={onClose}
      footer={
        <>
          <button type="submit" form="employeeForm" disabled={save.isPending}>
            {save.isPending ? "Menyimpan…" : "Simpan data karyawan"}
          </button>
          <button type="button" className="secondary" onClick={onClose}>
            Batal
          </button>
        </>
      }
    >
      <form id="employeeForm" className="profile-grid form-2col" onSubmit={submit} noValidate>
        <div className="form-section">1 · Identitas</div>
        <Field label="Nama lengkap *" full htmlFor="f-name">
          <input id="f-name" maxLength={120} value={v.employee_name} onChange={set("employee_name")} placeholder="Nama sesuai identitas" autoFocus />
        </Field>
        <Field label="NIK KTP (16 digit)" hint={sensitiveHint ?? "16 digit sesuai KTP"} htmlFor="f-nik">
          <input id="f-nik" inputMode="numeric" maxLength={16} value={v.nik} onChange={set("nik")} placeholder="Nomor Induk Kependudukan" />
        </Field>
        <Field label="Tanggal lahir" htmlFor="f-dob">
          <input id="f-dob" type={v.date_of_birth.includes("•") ? "text" : "date"} value={v.date_of_birth} onChange={set("date_of_birth")} />
        </Field>
        <Field label="Alamat" full htmlFor="f-addr">
          <textarea id="f-addr" rows={2} maxLength={500} value={v.address} onChange={set("address")} placeholder="Alamat domisili" />
        </Field>

        <div className="form-section">2 · Informasi kepegawaian</div>
        <Field label="Perusahaan" htmlFor="f-company">
          <input id="f-company" maxLength={120} value={v.company_name} onChange={set("company_name")} placeholder="Nama perusahaan" />
        </Field>
        <Field label="Posisi pekerja" htmlFor="f-type">
          <select id="f-type" value={v.employment_type} onChange={set("employment_type")}>
            <option value="Reguler">Reguler</option>
            <option value="PHL">PHL (Pegawai Harian Lepas)</option>
            <option value="Belum ditentukan">Belum ditentukan</option>
          </select>
        </Field>
        <Field label="Tanggal mulai bekerja" hint="Dipakai untuk pengingat BPJS" htmlFor="f-join">
          <input id="f-join" type="date" value={v.join_date} onChange={set("join_date")} />
        </Field>
        <Field label="Folder site / lokasi kerja" htmlFor="f-site">
          <select id="f-site" value={v.site_name} onChange={set("site_name")}>
            <option value="">Belum ditempatkan</option>
            {sites.map((s) => (
              <option key={s.name} value={s.name}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Nomor BPJS (KPJ)" hint={canEdit("bpjs") ? undefined : "Hanya akun dengan akses Edit BPJS yang dapat mengubah."} htmlFor="f-bpjs">
          <input id="f-bpjs" inputMode="numeric" maxLength={30} value={v.bpjs_number} onChange={set("bpjs_number")} disabled={!canEdit("bpjs")} placeholder="11 digit" />
        </Field>
        {employee && (
          <>
            <Field label="Status karyawan" htmlFor="f-status">
              <select id="f-status" value={v.employment_status} onChange={set("employment_status")}>
                <option value="aktif">Aktif</option>
                <option value="resign">Resign</option>
                <option value="blacklist">Blacklist</option>
              </select>
            </Field>
            <Field label={v.employment_status === "blacklist" ? "Alasan blacklist *" : "Catatan status"} full htmlFor="f-note">
              <input id="f-note" maxLength={300} value={v.status_note} onChange={set("status_note")} />
            </Field>
          </>
        )}

        <div className="form-section">3 · Kontak &amp; rekening</div>
        <Field label="Nomor telepon" htmlFor="f-phone">
          <input id="f-phone" maxLength={30} value={v.phone_number} onChange={set("phone_number")} placeholder="08xxxxxxxxxx" />
        </Field>
        <Field label="Nama bank" htmlFor="f-bank">
          <input id="f-bank" maxLength={100} value={v.bank_name} onChange={set("bank_name")} placeholder="Contoh: BCA, BRI, Mandiri" />
        </Field>
        <Field label="Nomor rekening" htmlFor="f-acc">
          <input id="f-acc" maxLength={40} inputMode="numeric" value={v.bank_account_number} onChange={set("bank_account_number")} />
        </Field>
        <Field label="Nama pemilik rekening" htmlFor="f-holder">
          <input id="f-holder" maxLength={120} value={v.bank_account_holder} onChange={set("bank_account_holder")} placeholder="Sesuai buku rekening" />
        </Field>
      </form>
      {error && (
        <p className="status warn-text" role="alert">
          {error}
        </p>
      )}
      <p className="muted privacy-note">NIK, No HP, rekening, BPJS, alamat, dan tanggal lahir selalu disamarkan di daftar. Membuka nilai lengkap tercatat di Log Aktivitas.</p>
    </Drawer>
  );
}
