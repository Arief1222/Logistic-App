/** Profil & Akun: data diri, verifikasi dua langkah, kode pemulihan, sesi aktif, riwayat login, ringkasan harian. */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/shared/api/client";
import { useAuth } from "@/shared/auth/AuthProvider";
import { Badge, Box, Field, Modal } from "@/shared/ui/components";
import { useFeedback } from "@/shared/ui/feedback";
import { formatDateTime, formatDateTimeShort, initials } from "@/shared/lib/format";

interface Session { id: string; created_at: string; last_seen_at: string; expires_at: string; user_agent: string; ip: string; current: boolean }

const uaShort = (ua: string) => {
  if (!ua) return "Perangkat tidak dikenal";
  const b = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : ua.split(" ")[0];
  const os = /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Mac OS/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${b} · ${os}` : b;
};

function RecoveryCodes({ codes, onClose }: { codes: string[]; onClose: () => void }) {
  const { toast } = useFeedback();
  return (
    <Modal title="Kode pemulihan" onClose={onClose} footer={<button type="button" onClick={onClose}>Sudah saya simpan</button>}>
      <p>Simpan kode ini di tempat aman. Setiap kode hanya bisa dipakai sekali untuk masuk atau mengganti password bila Anda kehilangan akses authenticator. Kode tidak akan ditampilkan lagi.</p>
      <pre className="code-block codes">{codes.join("\n")}</pre>
      <button type="button" className="secondary" onClick={() => navigator.clipboard.writeText(codes.join("\n")).then(() => toast("Kode disalin.", "ok"))}>Salin semua</button>
    </Modal>
  );
}

export default function AccountPage() {
  const qc = useQueryClient();
  const { user, me, refresh } = useAuth();
  const { toast, prompt, confirm } = useFeedback();
  const [profile, setProfile] = useState({ display_name: user?.display_name ?? "", email: user?.email ?? "" });
  const [codes, setCodes] = useState<string[] | null>(null);
  const [totp, setTotp] = useState<{ secret: string; otpauth_uri: string } | null>(null);
  const [otp, setOtp] = useState("");

  const sessions = useQuery({ queryKey: ["account", "sessions"], queryFn: () => api.get<{ items: Session[]; idle_minutes: number }>("/api/v1/auth/sessions") });
  const logins = useQuery({ queryKey: ["account", "logins"], queryFn: () => api.get<{ items: { at: string; action: string; ip: string; user_agent: string; detail: string }[] }>("/api/v1/auth/my-logins") });
  const digest = useQuery({ queryKey: ["account", "digest"], queryFn: () => api.get<{ digest_email: boolean; digest_wa: boolean; wa_number: string; email_ready?: boolean; wa_ready?: boolean }>("/api/v1/auth/digest") });

  const fail = (e: Error) => toast(e.message, "error", 7000);
  const saveProfile = useMutation({ mutationFn: () => api.patch("/api/v1/auth/me", profile), onSuccess: () => (toast("Profil disimpan.", "ok"), void refresh()), onError: fail });
  const revoke = useMutation({ mutationFn: (id: string) => api.delete(`/api/v1/auth/sessions/${id}`), onSuccess: () => void qc.invalidateQueries({ queryKey: ["account"] }), onError: fail });
  const revokeOthers = useMutation({ mutationFn: () => api.post("/api/v1/auth/sessions/revoke-others"), onSuccess: () => (toast("Sesi lain diakhiri.", "ok"), void qc.invalidateQueries({ queryKey: ["account"] })), onError: fail });
  const saveDigest = useMutation({ mutationFn: (body: Record<string, unknown>) => api.put("/api/v1/auth/digest", body), onSuccess: () => (toast("Pengaturan ringkasan harian disimpan.", "ok"), void qc.invalidateQueries({ queryKey: ["account", "digest"] })), onError: fail });

  const startTotp = async () => {
    try {
      setTotp(await api.post<{ secret: string; otpauth_uri: string }>("/api/v1/auth/2fa/setup"));
    } catch (e) {
      fail(e as Error);
    }
  };
  const enableTotp = async () => {
    try {
      const r = await api.post<{ recovery_codes: string[] }>("/api/v1/auth/2fa/enable", { code: otp.trim() });
      setTotp(null);
      setOtp("");
      setCodes(r.recovery_codes);
      await refresh();
    } catch (e) {
      fail(e as Error);
    }
  };
  const disableTotp = async () => {
    const password = await prompt("Masukkan password Anda untuk mematikan verifikasi dua langkah.", { title: "Matikan verifikasi dua langkah", okText: "Matikan", danger: true });
    if (!password) return;
    try {
      await api.post("/api/v1/auth/2fa/disable", { password });
      toast("Verifikasi dua langkah dimatikan.", "ok");
      await refresh();
    } catch (e) {
      fail(e as Error);
    }
  };
  const newCodes = async () => {
    const password = await prompt("Masukkan password Anda. Kode pemulihan lama tidak berlaku lagi.", { title: "Buat kode pemulihan baru", okText: "Buat kode" });
    if (!password) return;
    try {
      const r = await api.post<{ recovery_codes: string[] }>("/api/v1/auth/recovery-codes", { password });
      setCodes(r.recovery_codes);
    } catch (e) {
      fail(e as Error);
    }
  };

  if (!user) return null;
  return (
    <div className="account-page">
      <div className="account-card">
        <span className="avatar-lg">{initials(user.display_name)}</span>
        <div>
          <strong style={{ fontSize: 16 }}>{user.display_name}</strong>
          <div className="muted" style={{ fontSize: 12, marginTop: 3 }}>
            {user.username} · {user.role_label} {user.is_owner && <Badge tone="info">akun kunci</Badge>}
          </div>
        </div>
        <div className="account-meta">
          <div><span>Login terakhir</span><b>{formatDateTimeShort(user.last_login_at)}</b></div>
          <div><span>Password terakhir diganti</span><b>{formatDateTimeShort(user.password_changed_at)}</b></div>
          <div><span>Verifikasi dua langkah</span><b>{user.totp_enabled ? "Aktif" : "Belum aktif"}</b></div>
        </div>
      </div>

      <div className="ov-grid even">
        <Box title="Profil" subtitle="Nama tampilan dan email pemulihan">
          <Field label="Nama tampilan"><input value={profile.display_name} maxLength={80} onChange={(e) => setProfile({ ...profile, display_name: e.target.value })} /></Field>
          <Field label="Email (untuk pemberitahuan & reset password)" hint={me?.smtp_enabled ? undefined : "Server belum mengatur SMTP; email belum dikirim otomatis."}>
            <input type="email" value={profile.email} onChange={(e) => setProfile({ ...profile, email: e.target.value })} />
          </Field>
          <div className="form-actions"><button type="button" disabled={saveProfile.isPending} onClick={() => saveProfile.mutate()}>Simpan profil</button></div>
        </Box>

        <Box title="Verifikasi dua langkah" subtitle="Kode 6 digit dari aplikasi authenticator (Google Authenticator, Microsoft Authenticator, dll.)">
          {user.totp_enabled ? (
            <>
              <p><Badge tone="ok">Aktif</Badge> Login membutuhkan kode dari aplikasi authenticator.</p>
              <div className="form-actions">
                <button type="button" className="secondary" onClick={newCodes}>Buat kode pemulihan baru</button>
                <button type="button" className="ghost danger-text" onClick={disableTotp}>Matikan</button>
              </div>
            </>
          ) : totp ? (
            <>
              <p>Tambahkan akun di aplikasi authenticator dengan kunci berikut (atau buka tautan di ponsel), lalu masukkan kode 6 digit.</p>
              <pre className="code-block">{totp.secret}</pre>
              <a href={totp.otpauth_uri} className="btn-link">Buka di aplikasi authenticator</a>
              <Field label="Kode 6 digit"><input inputMode="numeric" maxLength={6} value={otp} onChange={(e) => setOtp(e.target.value)} /></Field>
              <div className="form-actions"><button type="button" onClick={enableTotp} disabled={otp.trim().length < 6}>Aktifkan</button><button type="button" className="secondary" onClick={() => setTotp(null)}>Batal</button></div>
            </>
          ) : (
            <>
              <p className="muted">Lindungi akun dari pencurian password.</p>
              <div className="form-actions"><button type="button" onClick={startTotp}>Aktifkan verifikasi dua langkah</button><button type="button" className="secondary" onClick={newCodes}>Buat kode pemulihan</button></div>
            </>
          )}
        </Box>
      </div>

      <Box
        title="Sesi aktif"
        subtitle={`Sesi berakhir setelah ${sessions.data?.idle_minutes || 60} menit tanpa aktivitas`}
        actions={<button type="button" className="secondary btn-sm" onClick={async () => (await confirm("Akhiri semua sesi selain sesi ini?")) && revokeOthers.mutate()}>Akhiri sesi lain</button>}
        className="mb-16"
      >
        <ul className="doc-list">
          {(sessions.data?.items ?? []).map((s) => (
            <li key={s.id}>
              <div>
                <b>{uaShort(s.user_agent)}</b> {s.current && <Badge tone="ok">Sesi ini</Badge>}
                <span className="cell-sub">{s.ip} · masuk {formatDateTime(s.created_at)} · aktif {formatDateTimeShort(s.last_seen_at)}</span>
              </div>
              {!s.current && <button type="button" className="ghost btn-sm" onClick={() => revoke.mutate(s.id)}>Akhiri</button>}
            </li>
          ))}
        </ul>
      </Box>

      <div className="ov-grid even">
        <Box title="Riwayat login" subtitle="20 aktivitas login terakhir akun ini">
          <ul className="feed">
            {(logins.data?.items ?? []).slice(0, 20).map((l, i) => (
              <li key={i}>
                <span className={`feed-dot ${/failed|blocked/.test(l.action) ? "bad" : "ok"}`} />
                <span><b>{l.action === "login" ? "Login berhasil" : l.action.replace(/_/g, " ")}</b><span className="cell-sub">{l.ip} · {uaShort(l.user_agent)}{l.detail ? ` · ${l.detail}` : ""}</span></span>
                <span className="feed-meta">{formatDateTimeShort(l.at)}</span>
              </li>
            ))}
          </ul>
        </Box>
        <Box title="Ringkasan harian" subtitle="Peringatan penting dikirim setiap pagi">
          {digest.data && (
            <>
              <label className="check-line"><input type="checkbox" checked={digest.data.digest_email} onChange={(e) => saveDigest.mutate({ digest_email: e.target.checked })} /> Kirim lewat email</label>
              <label className="check-line"><input type="checkbox" checked={digest.data.digest_wa} onChange={(e) => saveDigest.mutate({ digest_wa: e.target.checked })} /> Kirim lewat WhatsApp</label>
              <Field label="Nomor WhatsApp">
                <input defaultValue={digest.data.wa_number} placeholder="62812xxxxxxx" onBlur={(e) => e.target.value !== digest.data!.wa_number && saveDigest.mutate({ wa_number: e.target.value })} />
              </Field>
              <button type="button" className="secondary btn-sm" onClick={() => api.post("/api/v1/auth/digest/test").then(() => toast("Ringkasan uji dikirim.", "ok")).catch(fail)}>Kirim uji sekarang</button>
            </>
          )}
        </Box>
      </div>
      {codes && <RecoveryCodes codes={codes} onClose={() => setCodes(null)} />}
    </div>
  );
}
