import { useState, type FormEvent } from "react";
import { useAuth } from "@/shared/auth/AuthProvider";
import { useFeedback } from "@/shared/ui/feedback";
import { authApi, passwordProblem } from "./api";

/** Ganti password. `forced` = password sementara: dialog tidak bisa ditutup sebelum diganti. */
export function ChangePasswordDialog({ forced, onClose }: { forced: boolean; onClose: () => void }) {
  const { user, refresh, logout } = useAuth();
  const { toast } = useFeedback();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const problem = passwordProblem(next, user?.username);
    if (problem) return setError(problem);
    if (next !== confirm) return setError("Ulangi password baru tidak sama.");
    setBusy(true);
    setError("");
    try {
      await authApi.changePassword(current, next);
      toast("Password berhasil diganti.", "ok");
      await refresh();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ui-dialog pw-dialog" role="dialog" aria-modal="true" aria-labelledby="pwDialogTitle">
      <div className="ui-dialog-card">
        <h3 id="pwDialogTitle">Ganti password</h3>
        <p>{forced ? "Akun Anda memakai password sementara. Ganti dulu sebelum melanjutkan." : "Gunakan password yang belum pernah dipakai di tempat lain."}</p>
        <form onSubmit={submit}>
          <input type="text" autoComplete="username" hidden readOnly value={user?.username ?? ""} />
          <div className="field">
            <label htmlFor="pwCurrent">Password saat ini</label>
            <input id="pwCurrent" type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} autoFocus />
          </div>
          <div className="field">
            <label htmlFor="pwNew">Password baru</label>
            <input id="pwNew" type="password" autoComplete="new-password" required minLength={8} value={next} onChange={(e) => setNext(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="pwConfirm">Ulangi password baru</label>
            <input id="pwConfirm" type="password" autoComplete="new-password" required minLength={8} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </div>
          <p className="pw-hint">Minimal 8 karakter, berisi huruf dan angka, dan tidak memuat username.</p>
          {error && (
            <p className="status warn-text" role="alert">
              {error}
            </p>
          )}
          <div className="ui-dialog-actions">
            {forced ? (
              <button type="button" className="secondary" onClick={() => void logout()}>
                Keluar
              </button>
            ) : (
              <button type="button" className="secondary" onClick={onClose}>
                Batal
              </button>
            )}
            <button type="submit" disabled={busy}>
              Simpan password
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
