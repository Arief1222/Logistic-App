import { api } from "@/shared/api/client";

export interface ContractSummary {
  id: string;
  kind: "pdf" | "link";
  link_url: string;
  contract_number: string;
  start_date: string;
  end_date: string;
  count: number;
  alerts: string[];
  days_left: number | null;
  limit_until?: string;
}

export interface Employee {
  id: string;
  employee_name: string;
  company_name: string;
  employment_type: "Reguler" | "PHL" | "Belum ditentukan";
  employment_status: "aktif" | "resign" | "blacklist";
  employment_status_label?: string;
  status_note: string;
  nik: string;
  phone_number: string;
  address: string;
  date_of_birth: string;
  bank_name: string;
  bank_account_number: string;
  bank_account_holder: string;
  bpjs_number: string;
  site_name: string;
  join_date: string;
  gender?: string;
  place_of_birth?: string;
  created_at: string;
  updated_at: string;
  pkwt: ContractSummary | null;
  pkhl: ContractSummary | null;
}

export interface SiteFolder {
  name: string;
  employee_count: number;
  active_count: number;
  reguler_active: number;
  phl_active: number;
  is_default?: boolean;
}

export interface SitesResponse {
  items: SiteFolder[];
  unassigned: Omit<SiteFolder, "name">;
  overall: Omit<SiteFolder, "name">;
  site_scope: string[] | null;
}

export interface HistoryItem {
  id: number;
  at: string;
  username: string;
  action: string;
  changes: Record<string, [unknown, unknown]>;
  note: string;
}

export type EmployeeInput = Partial<Pick<Employee,
  "employee_name" | "company_name" | "employment_type" | "employment_status" | "status_note" | "nik" | "phone_number" | "address" |
  "date_of_birth" | "bank_name" | "bank_account_number" | "bank_account_holder" | "bpjs_number" | "site_name" | "join_date">> & {
  confirm_same_name?: boolean;
  confirm_type_change?: boolean;
};

export interface SaveResult {
  ok: boolean;
  id?: string;
  held?: boolean;
  detail?: string;
  message?: string;
  pending_approval?: { id: string; kind: string; summary: string }[];
}

export const UNASSIGNED = "__UNASSIGNED__";

export const employeesApi = {
  list: (params: { q?: string; status?: string; employment_type?: string; site?: string }) =>
    api.get<{ items: Employee[]; can_reveal: boolean; pending_reviews: number; open_sync_conflicts: number; duplicate_nik_groups: number }>(
      "/api/v1/shelter/employees",
      { active: "all", ...params },
    ),
  get: (id: string, reveal = false) => api.get<Employee>(`/api/v1/shelter/employees/${id}`, { reveal: reveal || undefined, context: reveal ? "employees" : undefined }),
  history: (id: string) => api.get<{ items: HistoryItem[]; employee_name: string }>(`/api/v1/shelter/employees/${id}/history`),
  create: (body: EmployeeInput) => api.post<SaveResult>("/api/v1/shelter/employees", body),
  update: (id: string, body: EmployeeInput) => api.patch<SaveResult>(`/api/v1/shelter/employees/${id}`, body),
  bulkMove: (ids: string[], site_name: string) => api.post<{ moved: number; site_name: string }>("/api/v1/shelter/employees/bulk-site", { ids, site_name }),
  sites: () => api.get<SitesResponse>("/api/v1/shelter/employee-sites"),
  createSite: (name: string) => api.post("/api/v1/shelter/employee-sites", { name }),
  renameSite: (name: string, new_name: string) => api.patch(`/api/v1/shelter/employee-sites/${encodeURIComponent(name)}`, { name: new_name }),
  deleteSite: (name: string) => api.delete(`/api/v1/shelter/employee-sites/${encodeURIComponent(name)}`),
  reveal: (ids: string[], context: string) =>
    api.post<{ employees: Record<string, Partial<Employee>> }>("/api/v1/employees/reveal", { employee_ids: ids, context }, { silent: true }),
};
