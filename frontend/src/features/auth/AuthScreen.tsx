/** Layar masuk: login (+ verifikasi dua langkah), daftar akun, pemulihan password, dan aktivasi akun. */
import { useEffect, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/shared/auth/AuthProvider";
import { ApiError } from "@/shared/api/client";
import { Icon } from "@/shared/ui/Icon";
import { authApi, passwordProblem } from "./api";

type Mode = "login" | "register" | "recover" | "activate";

const activationToken = () => (window.location.hash.startsWith("#activate=") ? decodeURIComponent(window.location.hash.slice(10)) : "");

export function AuthScreen() {
  const [mode, setMode] = useState<Mode>(activationToken() ? "activate" : "login");
  const [message, setMessage] = useState<{ text: string; ok?: boolean } | null>(null);
  const { notice } = useAuth();
  const setup = useQuery({ queryKey: ["setup-status"], queryFn: authApi.setupStatus, staleTime: 60_000 });

  useEffect(() => {
    if (setup.data?.setup_required && mode === "login") setMode("register");
  }, [setup.data?.setup_required, mode]);

  const go = (m: Mode, msg: { text: string; ok?: boolean } | null = null) => {
    setMessage(msg);
    setMode(m);
  };

  return (
    <div id="loginGate" role="dialog" aria-modal="true" aria-labelledby="loginTitle">
      <aside className="login-aside" aria-hidden="true">
        <div className="brand">
          <span className="brand-mark">
            <Icon name="pulse" />
          </span>
          <span className="brand-text">
            Monitoring Center
            <small>Karyawan · Dokumen · Proyek</small>
          </span>
        </div>
        <div className="login-hero">
          <h2>Satu dashboard untuk data karyawan dan proyek.</h2>
          <p>Master Data, BPJS, PKWT, PKHL, serta absensi, gaji, dan invoice proyek Gateway &amp; SCM — dengan hak akses per menu dan per site.</p>
          <ul className="login-points">
            <li>
              <Icon name="shield" />
              <span>
                <b>Data penting disamarkan</b>NIK, rekening, dan nomor HP hanya dibuka oleh akun yang berhak, dan tercatat di log.
              </span>
            </li>
            <li>
              <Icon name="check" />
              <span>
                <b>Persetujuan dua orang</b>Perubahan berisiko diputuskan oleh akun lain sebelum diterapkan.
              </span>
            </li>
            <li>
              <Icon name="history" />
              <span>
                <b>Log aktivitas berantai</b>Setiap perubahan tercatat dan dapat diverifikasi keutuhannya.
              </span>
            </li>
          </ul>
        </div>
        <div className="login-legal">© Monitoring Center</div>
      </aside>
      <div className="login-card">
        <div className="login-brand">
          <Icon name="shield" size={14} />
          Monitoring Center
        </div>
        {mode === "login" && <LoginForm notice={message?.text || notice} ok={message?.ok} onRegister={() => go("register")} onRecover={() => go("recover")} />}
        {mode === "register" && (
          <RegisterForm setupRequired={!!setup.data?.setup_required} setupCodeRequired={!!setup.data?.setup_code_required} roles={setup.data?.registrable_roles ?? []} onDone={(text) => go("login", { text, ok: true })} onBack={() => go("login")} />
        )}
        {mode === "recover" && <RecoverForm smtp={!!setup.data?.smtp_enabled} onDone={(text) => go("login", { text, ok: true })} onBack={() => go("login")} />}
        {mode === "activate" && (
          <ActivateForm
            token={activationToken()}
            onDone={(text) => {
              history.replaceState(null, "", window.location.pathname);
              go("login", { text, ok: true });
            }}
          />
        )}
        <div className="login-roles">Akses setiap akun diatur Relation Officer per menu dan per site.</div>
      </div>
    </div>
  );
}

function Message({ text, ok }: { text?: string; ok?: boolean }) {
  if (!text) return null;
  return (
    <div className={ok ? "login-success" : "login-error"} role={ok ? "status" : "alert"}>
      {text}
    </div>
  );
}

function LoginForm({ notice, ok, onRegister, onRecover }: { notice?: string; ok?: boolean; onRegister: () => void; onRecover: () => void }) {
  const { login } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [needOtp, setNeedOtp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await login(username.trim().toLowerCase(), password, needOtp ? otp.trim() : undefined);
    } catch (err) {
      if (err instanceof ApiError && err.body.otp_required) {
        setNeedOtp(true);
        setError(needOtp ? String(err.body.detail || err.message) : "");
      } else setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h2 id="loginTitle">Masuk ke Dashboard</h2>
      <p>Masuk dengan akun Anda. Sesi berakhir bila tidak ada aktivitas, saat tab ditutup, atau maksimal 12 jam.</p>
      <form onSubmit={submit}>
        <label htmlFor="loginUsername">Username</label>
        <input id="loginUsername" autoComplete="username" autoCapitalize="none" spellCheck={false} placeholder="mis. personalia" required value={username} onChange={(e) => setUsername(e.target.value)} disabled={needOtp} autoFocus />
        <label htmlFor="loginPassword">Password</label>
        <input id="loginPassword" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} disabled={needOtp} />
        {needOtp && (
          <>
            <label htmlFor="loginOtp">Kode verifikasi dua langkah</label>
            <input id="loginOtp" inputMode="numeric" autoComplete="one-time-code" placeholder="6 digit atau kode pemulihan" value={otp} onChange={(e) => setOtp(e.target.value)} autoFocus required />
          </>
        )}
        <button type="submit" disabled={busy}>
          {busy ? "Memeriksa…" : needOtp ? "Verifikasi & masuk" : "Masuk"}
        </button>
      </form>
      <Message text={error || notice} ok={!error && ok} />
      <p className="login-switch">
        <button type="button" className="linklike" onClick={onRecover}>
          Lupa password?
        </button>
      </p>
      <p className="login-switch">
        Belum punya akun?{" "}
        <button type="button" className="linklike" onClick={onRegister}>
          Daftar akun
        </button>
      </p>
    </>
  );
}

function RegisterForm({ setupRequired, setupCodeRequired, roles, onDone, onBack }: {
  setupRequired: boolean;
  setupCodeRequired: boolean;
  roles: { value: string; label: string }[];
  onDone: (msg: string) => void;
  onBack: () => void;
}) {
  const [f, setF] = useState({ display_name: "", username: "", requested_role: "", email: "", note: "", password: "", password2: "", setup_code: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((v) => ({ ...v, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const problem = passwordProblem(f.password, f.username);
    if (problem) return setError(problem);
    if (f.password !== f.password2) return setError("Ulangi password tidak sama.");
    setBusy(true);
    setError("");
    try {
      const res = await authApi.register({
        username: f.username.trim().toLowerCase(),
        display_name: f.display_name.trim(),
        password: f.password,
        email: f.email.trim(),
        note: f.note.trim(),
        ...(setupRequired ? { setup_code: f.setup_code } : { requested_role: f.requested_role || roles[0]?.value }),
      });
      onDone(res.message || (res.status === "approved" ? "Akun berhasil dibuat. Silakan masuk." : "Pendaftaran terkirim. Akun aktif setelah disetujui admin."));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h2 id="loginTitle">{setupRequired ? "Buat akun utama" : "Daftar akun"}</h2>
      {setupRequired ? (
        <div className="setup-banner">
          Belum ada akun di dashboard ini. Akun yang Anda buat sekarang langsung aktif sebagai <b>Relation Officer utama (akun kunci)</b>.
        </div>
      ) : (
        <p>Akun aktif setelah disetujui admin.</p>
      )}
      <form onSubmit={submit} noValidate>
        <label htmlFor="regName">Nama lengkap</label>
        <input id="regName" maxLength={80} autoComplete="name" required value={f.display_name} onChange={set("display_name")} />
        <label htmlFor="regUsername">Username</label>
        <input id="regUsername" autoComplete="username" autoCapitalize="none" spellCheck={false} placeholder="huruf kecil, angka, titik (mis. sinta.hr)" required value={f.username} onChange={set("username")} />
        {setupRequired && setupCodeRequired && (
          <>
            <label htmlFor="regSetupCode">Kode setup</label>
            <input id="regSetupCode" type="password" autoComplete="off" placeholder="OWNER_SETUP_CODE dari file .env server" value={f.setup_code} onChange={set("setup_code")} />
          </>
        )}
        {!setupRequired && (
          <>
            <label htmlFor="regRole">Peran yang diajukan</label>
            <select id="regRole" value={f.requested_role || roles[0]?.value || ""} onChange={set("requested_role")}>
              {roles.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </>
        )}
        <label htmlFor="regEmail">Email (opsional, untuk pemberitahuan &amp; reset password)</label>
        <input id="regEmail" type="email" autoComplete="email" value={f.email} onChange={set("email")} />
        {!setupRequired && (
          <>
            <label htmlFor="regNote">Keterangan (jabatan / keperluan)</label>
            <textarea id="regNote" maxLength={300} placeholder="mis. Staf personalia, penempatan Gateway SUB" value={f.note} onChange={set("note")} />
          </>
        )}
        <div className="reg-grid">
          <div>
            <label htmlFor="regPassword">Password</label>
            <input id="regPassword" type="password" autoComplete="new-password" required value={f.password} onChange={set("password")} />
          </div>
          <div>
            <label htmlFor="regPassword2">Ulangi password</label>
            <input id="regPassword2" type="password" autoComplete="new-password" required value={f.password2} onChange={set("password2")} />
          </div>
        </div>
        <p className="pw-hint">Minimal 8 karakter, huruf dan angka, tidak memuat username.</p>
        <button type="submit" disabled={busy}>
          {busy ? "Mengirim…" : setupRequired ? "Buat akun utama" : "Kirim pendaftaran"}
        </button>
      </form>
      <Message text={error} />
      {!setupRequired && (
        <p className="login-switch">
          Sudah punya akun?{" "}
          <button type="button" className="linklike" onClick={onBack}>
            Kembali ke login
          </button>
        </p>
      )}
    </>
  );
}

function RecoverForm({ smtp, onDone, onBack }: { smtp: boolean; onDone: (msg: string) => void; onBack: () => void }) {
  const [f, setF] = useState({ username: "", recovery_code: "", new_password: "" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok?: boolean } | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((v) => ({ ...v, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const problem = passwordProblem(f.new_password, f.username);
    if (problem) return setMsg({ text: problem });
    setBusy(true);
    try {
      const r = await authApi.recover({ ...f, username: f.username.trim().toLowerCase() });
      onDone(r.message);
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };
  const sendEmail = async () => {
    if (!f.username.trim()) return setMsg({ text: "Isi username terlebih dahulu." });
    try {
      const r = await authApi.forgot(f.username.trim().toLowerCase());
      setMsg({ text: r.message || "Bila username terdaftar dan punya email, tautan reset sudah dikirim.", ok: true });
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : String(err) });
    }
  };

  return (
    <>
      <h2 id="loginTitle">Pulihkan password</h2>
      <p>Pakai salah satu kode pemulihan yang dibuat di Profil &amp; Akun.</p>
      <form onSubmit={submit} noValidate>
        <label htmlFor="recUsername">Username</label>
        <input id="recUsername" autoCapitalize="none" spellCheck={false} autoComplete="username" value={f.username} onChange={set("username")} />
        <label htmlFor="recCode">Kode pemulihan</label>
        <input id="recCode" autoComplete="off" placeholder="xxxx-xxxx-xxxx" value={f.recovery_code} onChange={set("recovery_code")} />
        <label htmlFor="recPassword">Password baru</label>
        <input id="recPassword" type="password" autoComplete="new-password" value={f.new_password} onChange={set("new_password")} />
        <button type="submit" disabled={busy}>
          Simpan password baru
        </button>
        {smtp && (
          <button type="button" className="secondary" onClick={sendEmail}>
            Kirim tautan reset ke email saya
          </button>
        )}
      </form>
      <Message text={msg?.text} ok={msg?.ok} />
      <p className="login-switch">
        <button type="button" className="linklike" onClick={onBack}>
          Kembali ke login
        </button>
      </p>
    </>
  );
}

function ActivateForm({ token, onDone }: { token: string; onDone: (msg: string) => void }) {
  const info = useQuery({ queryKey: ["activation", token], queryFn: () => authApi.activationInfo(token), retry: false });
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const username = info.data?.username ?? "";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const problem = passwordProblem(pw, username);
    if (problem) return setError(problem);
    if (pw !== pw2) return setError("Ulangi password tidak sama.");
    setBusy(true);
    try {
      await authApi.activate(token, pw);
      onDone("Password tersimpan. Silakan masuk dengan password baru Anda.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  if (info.isError) {
    return (
      <>
        <h2 id="loginTitle">Tautan tidak berlaku</h2>
        <Message text={(info.error as Error).message || "Tautan aktivasi sudah dipakai atau kedaluwarsa. Minta tautan baru ke admin."} />
        <p className="login-switch">
          <button type="button" className="linklike" onClick={() => (history.replaceState(null, "", "/"), window.location.reload())}>
            Kembali ke login
          </button>
        </p>
      </>
    );
  }
  return (
    <>
      <h2 id="loginTitle">{info.data?.purpose === "reset" ? "Atur ulang password" : "Aktifkan akun"}</h2>
      <p>{info.data ? `Buat password untuk akun ${info.data.display_name} (${info.data.username}).` : "Memeriksa tautan…"}</p>
      <form onSubmit={submit} noValidate>
        <input autoComplete="username" hidden readOnly value={username} />
        <label htmlFor="actPassword">Password baru</label>
        <input id="actPassword" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
        <label htmlFor="actPassword2">Ulangi password</label>
        <input id="actPassword2" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
        <p className="pw-hint">Minimal 8 karakter, berisi huruf dan angka, tidak memuat username.</p>
        <button type="submit" disabled={busy || !info.data}>
          Simpan password
        </button>
      </form>
      <Message text={error} />
    </>
  );
}
