import { api } from "@/shared/api/client";

export interface SetupStatus {
  setup_required: boolean;
  setup_code_required: boolean;
  has_users: boolean;
  smtp_enabled: boolean;
  registrable_roles: { value: string; label: string }[];
}

export const authApi = {
  setupStatus: () => api.get<SetupStatus>("/api/v1/auth/setup-status"),
  register: (body: { username: string; display_name: string; password: string; requested_role?: string; email?: string; note?: string; setup_code?: string }) =>
    api.post<{ ok: boolean; status: string; first_account?: boolean; message?: string }>("/api/v1/auth/register", body, { silent: true }),
  recover: (body: { username: string; recovery_code: string; new_password: string }) =>
    api.post<{ ok: boolean; message: string }>("/api/v1/auth/recover", body, { silent: true }),
  forgot: (username: string) => api.post<{ ok: boolean; message?: string }>("/api/v1/auth/forgot", { username }, { silent: true }),
  activationInfo: (token: string) =>
    api.get<{ purpose: string; username: string; display_name: string; expires_at: string }>(`/api/v1/auth/activation/${encodeURIComponent(token)}`),
  activate: (token: string, new_password: string) => api.post<{ ok: boolean; message?: string }>("/api/v1/auth/activate", { token, new_password }, { silent: true }),
  changePassword: (current_password: string, new_password: string) =>
    api.post<{ ok: boolean }>("/api/v1/auth/change-password", { current_password, new_password }),
};

/** Aturan password yang sama dengan server: ≥ 8 karakter, huruf & angka, tidak memuat username. */
export function passwordProblem(pw: string, username = ""): string {
  if (pw.length < 8) return "Password minimal 8 karakter.";
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return "Password harus berisi huruf dan angka.";
  if (username && pw.toLowerCase().includes(username.toLowerCase())) return "Password tidak boleh memuat username.";
  return "";
}
