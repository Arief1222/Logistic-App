import { api } from "@/shared/api/client";
import type { AccessLevel, User } from "@/shared/auth/types";

export interface ManagedUser extends User {
  is_hidden: boolean;
  effective_access: Record<string, AccessLevel>;
}

export interface RoleAccess {
  menus: string[];
  menu_labels: Record<string, string>;
  levels: AccessLevel[];
  roles: { value: string; label: string; is_builtin: boolean; description: string }[];
  matrix: Record<string, Record<string, AccessLevel>>;
  defaults: Record<string, Record<string, AccessLevel>>;
}

export interface Role {
  key: string;
  label: string;
  is_builtin: boolean;
  description: string;
  user_count: number;
}

export const usersApi = {
  list: () => api.get<{ items: ManagedUser[]; roles: { value: string; label: string }[]; smtp_enabled: boolean; hidden_count: number }>("/api/v1/auth/users"),
  create: (body: { username: string; display_name: string; role: string; email?: string; site_scope?: string[] }) =>
    api.post<{ user: ManagedUser; activation_url: string; expires_hours: number; emailed: boolean }>("/api/v1/auth/users", body),
  update: (id: string, body: Partial<{ display_name: string; role: string; is_active: boolean; unlock: boolean; email: string; site_scope: string[]; access_override: Record<string, AccessLevel> }>) =>
    api.patch<{ user: ManagedUser }>(`/api/v1/auth/users/${id}`, body),
  resetPassword: (id: string) => api.post<{ activation_url: string; expires_hours: number; emailed: boolean }>(`/api/v1/auth/users/${id}/reset-password`),
  remove: (id: string, mode: "hide" | "permanent" | "restore") => api.delete(`/api/v1/auth/users/${id}`, { query: { mode } }),
  transferOwner: (id: string) => api.post(`/api/v1/auth/users/${id}/transfer-owner`),
  backupOwner: (id: string, enabled: boolean) => api.post(`/api/v1/auth/users/${id}/backup-owner`, { enabled }),
  roleAccess: () => api.get<RoleAccess>("/api/v1/auth/role-access"),
  saveRoleAccess: (matrix: RoleAccess["matrix"]) => api.put<{ pending?: boolean; message?: string }>("/api/v1/auth/role-access", { matrix }),
  roles: () => api.get<{ items: Role[] }>("/api/v1/auth/roles"),
  createRole: (label: string, description: string, copy_from: string) => api.post("/api/v1/auth/roles", { label, description, copy_from }),
  deleteRole: (key: string) => api.delete(`/api/v1/auth/roles/${key}`),
};
