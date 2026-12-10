/**
 * Server menyimpan tautan dalam format lama "tab" atau "tab:panel" (mis. "settings:approvals", "bpjs").
 * Fungsi ini menerjemahkannya ke rute aplikasi React.
 */
const TAB_ROUTES: Record<string, string> = {
  overview: "/",
  alerts: "/alerts",
  employees: "/employees",
  bpjs: "/bpjs",
  pkwt: "/pkwt",
  pkhl: "/pkhl",
  salaryModule: "/projects/gateway",
  jntModule: "/projects/scm",
  gw: "/projects/gateway",
  scm: "/projects/scm",
  settings: "/settings/account",
};
const SETTINGS_PANELS: Record<string, string> = {
  account: "/settings/account",
  approvals: "/settings/approvals",
  users: "/settings/users",
  access: "/settings/users?tab=access",
  audit: "/settings/audit",
};

export function linkToRoute(link?: string | null, panel?: string | null): string | null {
  if (!link) return null;
  if (link.startsWith("/")) return link;
  const [tab, sub] = link.split(":");
  const p = sub || panel || "";
  if (tab === "settings") return SETTINGS_PANELS[p] ?? "/settings/account";
  const base = TAB_ROUTES[tab];
  if (!base) return null;
  return p === "check" ? `${base}?view=check` : base;
}
