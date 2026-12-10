export type AccessLevel = "none" | "view" | "edit";

/** Kunci menu = kunci hak akses di backend (lihat app/domains/auth/service.py → ENDPOINT_ACCESS). */
export type MenuKey =
  | "overview"
  | "employees"
  | "bpjs"
  | "pkwt"
  | "pkhl"
  | "salaryModule"
  | "jntModule"
  | "export_template"
  | "approvals"
  | "users"
  | "audit"
  | "sensitive"
  | "blacklist"
  | "settings";

export interface User {
  id: string;
  username: string;
  display_name: string;
  role: string;
  role_label: string;
  is_active: boolean;
  must_change_password: boolean;
  last_login_at: string | null;
  password_changed_at: string | null;
  is_owner: boolean;
  is_backup_owner: boolean;
  locked: boolean;
  created_at: string;
  email: string;
  totp_enabled: boolean;
  access_override: Record<string, AccessLevel>;
  site_scope: string[];
  pending_activation: boolean;
}

export interface Permissions {
  menus: MenuKey[];
  access: Partial<Record<MenuKey, AccessLevel>>;
  is_owner: boolean;
  full_access: boolean;
}

export interface MeResponse {
  user: User;
  permissions: Permissions;
  idle_minutes: number;
  smtp_enabled: boolean;
  unread_notifications: number;
  pending_requests: number;
}

export interface LoginResponse {
  ok: boolean;
  token: string;
  expires_at: string;
  idle_minutes: number;
  user: User;
  permissions: Permissions;
}
