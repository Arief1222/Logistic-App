import { NavLink } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/shared/auth/AuthProvider";
import { Icon } from "@/shared/ui/Icon";
import { api } from "@/shared/api/client";
import { NAV_GROUPS, NAV_ITEMS } from "../navigation";

interface Props {
  collapsed: boolean;
  onToggleCollapse: () => void;
  onNavigate: () => void;
}

export function Sidebar({ collapsed, onToggleCollapse, onNavigate }: Props) {
  const { can, me } = useAuth();
  const alerts = useQuery({
    queryKey: ["alerts", "badge"],
    queryFn: () => api.get<{ urgent: number }>("/api/v1/alerts"),
    staleTime: 120_000,
    refetchInterval: 300_000,
  });
  const badges: Record<string, number> = {
    approvals: me?.pending_requests ?? 0,
    alerts: alerts.data?.urgent ?? 0,
  };
  const visible = NAV_ITEMS.filter((i) => i.menu === null || can(i.menu));

  return (
    <aside className="sidebar" aria-label="Navigasi utama">
      <div className="brand">
        <span className="brand-mark">
          <Icon name="pulse" />
        </span>
        <span className="brand-text">
          Monitoring Center
          <small>Karyawan · Dokumen · Proyek</small>
        </span>
      </div>
      {NAV_GROUPS.map((group) => {
        const items = visible.filter((i) => i.group === group);
        if (!items.length) return null;
        return (
          <div key={group} className={`nav-group${group === "Pengaturan" ? " settings-block" : ""}`}>
            <div className="nav-label">{group}</div>
            <nav className="nav" aria-label={group}>
              {items.map((item) => {
                const badge = item.badgeKey ? badges[item.badgeKey] : 0;
                return (
                  <NavLink
                    key={item.path}
                    to={item.path}
                    end={item.path === "/"}
                    title={collapsed ? item.label : undefined}
                    className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}
                    onClick={onNavigate}
                  >
                    <Icon name={item.icon} />
                    <span>{item.label}</span>
                    {badge > 0 && <span className="nav-badge">{badge > 99 ? "99+" : badge}</span>}
                  </NavLink>
                );
              })}
            </nav>
          </div>
        );
      })}
      <div className="sidebar-foot">
        <span className="live-dot" />
        <span className="sidebar-foot-text">Terhubung ke server</span>
        <button type="button" className="collapse-btn" aria-label={collapsed ? "Lebarkan menu" : "Ciutkan menu"} onClick={onToggleCollapse}>
          <Icon name="chevron" />
        </button>
      </div>
    </aside>
  );
}
