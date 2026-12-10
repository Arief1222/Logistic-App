import { useCallback, useEffect, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { useAuth } from "@/shared/auth/AuthProvider";
import { ChangePasswordDialog } from "@/features/auth/ChangePasswordDialog";
import { CommandPalette } from "@/features/search/CommandPalette";
import { ProjectModulesLayer } from "@/features/projects/ProjectModulesLayer";
import { ProcessTray } from "@/features/jobs/ProcessTray";
import { useTheme } from "../theme";
import { findNavItem } from "../navigation";
import { Sidebar } from "./Sidebar";
import { Topbar } from "./Topbar";

const COLLAPSE_KEY = "shelter_nav_collapsed";

export function AppShell() {
  const { user } = useAuth();
  const location = useLocation();
  const { theme, toggle } = useTheme();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSE_KEY) === "1");
  const [navOpen, setNavOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const item = findNavItem(location.pathname);

  useEffect(() => {
    document.body.classList.toggle("nav-collapsed", collapsed);
    localStorage.setItem(COLLAPSE_KEY, collapsed ? "1" : "0");
  }, [collapsed]);
  useEffect(() => {
    document.body.classList.toggle("nav-open", navOpen);
  }, [navOpen]);
  useEffect(() => {
    document.title = item ? `${item.title} · Monitoring Center` : "Monitoring Center";
  }, [item]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    const onScroll = () => document.body.classList.toggle("scrolled", window.scrollY > 24);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll);
    };
  }, []);

  const closeNav = useCallback(() => setNavOpen(false), []);
  const forced = !!user?.must_change_password;

  return (
    <>
      <Sidebar collapsed={collapsed} onToggleCollapse={() => setCollapsed((v) => !v)} onNavigate={closeNav} />
      <div className="nav-backdrop" onClick={closeNav} aria-hidden="true" />
      <div className="shell">
        <Topbar item={item} theme={theme} onToggleTheme={toggle} onOpenNav={() => setNavOpen(true)} onOpenSearch={() => setSearchOpen(true)} onChangePassword={() => setPwOpen(true)} />
        <main>
          <Outlet />
          {/* Modul Gateway & SCM tetap hidup saat berpindah menu (state & timer modul dipertahankan). */}
          <ProjectModulesLayer />
        </main>
      </div>
      {/* Proses latar belakang: impor, ekspor, baca dokumen, proses modul Gateway/SCM */}
      <ProcessTray />
      {searchOpen && <CommandPalette onClose={() => setSearchOpen(false)} />}
      {(pwOpen || forced) && <ChangePasswordDialog forced={forced} onClose={() => setPwOpen(false)} />}
    </>
  );
}
