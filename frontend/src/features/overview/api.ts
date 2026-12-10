import { api } from "@/shared/api/client";

export interface AttentionItem {
  key: string;
  level: "red" | "amber" | "violet" | "blue";
  count: number;
  title: string;
  hint: string;
  go: string;
  panel?: string;
}

export interface Summary {
  month: string;
  today: string;
  site: string;
  sections: Record<string, boolean>;
  generated_at: string;
  active_employees: number;
  employees_status: { aktif: number; resign: number; blacklist: number };
  employees_coverage: { total: number; nik: number; rek: number; bpjs: number; hp: number; reg: number; phl: number; pkwt: number; pkhl: number; undetermined: number; no_site: number };
  approvals_pending: number;
  sync_conflicts_open: number;
  duplicate_nik_groups: number;
  blacklist_reviews_pending: number;
  pkwt_alerts: { expired: number; soon: number; limit_exceeded: number; limit_near: number; compensation_due: number; no_dates: number; duplicate: number };
  pkwt_missing: number;
  pkhl_alerts: { expired: number; soon: number; no_dates: number; duplicate: number };
  pkhl_missing: number;
  bpjs_reminders: { no_bpjs: number; to_deactivate: number };
  gw_projects: Record<string, unknown>;
  module_summary: Record<string, { name?: string; site?: string; period?: string; hc?: number; hadir?: number; updated_at?: string; stale?: boolean; module?: string }>;
  audit_24h: number;
  attention: AttentionItem[];
}

export interface Trend {
  available: boolean;
  mode: "daily" | "monthly";
  unit: string;
  keys: string[];
  series: { key: string; Reguler: number; PHL: number; "Belum ditentukan": number }[];
  sites: { site: string; avg?: number; total?: number }[];
}

export interface SiteFolder {
  name: string;
  employee_count: number;
  active_count: number;
  reguler_active: number;
  phl_active: number;
  is_default?: boolean;
}

export const overviewApi = {
  summary: (month?: string, site?: string) => api.get<Summary>("/api/v1/shelter/dashboard/summary", { month, site }),
  trend: (mode: "daily" | "monthly", site?: string) => api.get<Trend>("/api/v1/overview/attendance-trend", { mode, site }),
  sites: () => api.get<{ items: SiteFolder[]; overall: SiteFolder }>("/api/v1/shelter/employee-sites"),
  recentAudit: () => api.get<{ items: { id: number; at: string; username: string; action: string; detail: string }[] }>("/api/v1/auth/audit", { limit: 8 }),
};
