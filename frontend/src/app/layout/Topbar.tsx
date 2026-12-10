import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/shared/auth/AuthProvider";
import { saveState } from "@/shared/api/saveState";
import { Icon } from "@/shared/ui/Icon";
import { formatTime, initials } from "@/shared/lib/format";
import { NotificationBell } from "@/features/notifications/NotificationBell";
import type { NavItem } from "../navigation";

function SaveIndicator() {
  const s = useSyncExternalStore(saveState.subscribe, saveState.get);
  if (s.pending) return <span className="save-state busy" title="Perubahan sedang dikirim ke server">Menyimpan…</span>;
  if (s.lastErr) return <span className="save-state err" title={s.lastErr}>Gagal menyimpan</span>;
  if (s.lastOk) return <span className="save-state ok" title="Semua perubahan sudah tersimpan di server">Tersimpan {formatTime(s.lastOk)}</span>;
  return null;
}

function UserMenu({ onChangePassword }: { onChangePassword: () => void }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDoc = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("click", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, []);
  if (!user) return null;
  return (
    <div className="user-menu" ref={ref}>
      <button type="button" className="user-chip" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className="avatar">{initials(user.display_name)}</span>
        <span>
          <b>{user.display_name}</b>
          <span className="role">
            {user.role_label}
            {user.is_owner ? " · akun kunci" : ""}
          </span>
        </span>
      </button>
      {open && (
        <div className="user-dropdown" role="menu">
          <button type="button" role="menuitem" onClick={() => (setOpen(false), navigate("/settings/account"))}>
            <Icon name="user" /> Profil &amp; Akun
          </button>
          <button type="button" role="menuitem" onClick={() => (setOpen(false), onChangePassword())}>
            <Icon name="key" /> Ganti password
          </button>
          <button type="button" role="menuitem" className="danger-text" onClick={() => void logout()}>
            <Icon name="logout" /> Keluar
          </button>
        </div>
      )}
    </div>
  );
}

interface Props {
  item?: NavItem;
  theme: "light" | "dark";
  onToggleTheme: () => void;
  onOpenNav: () => void;
  onOpenSearch: () => void;
  onChangePassword: () => void;
}

export function Topbar({ item, theme, onToggleTheme, onOpenNav, onOpenSearch, onChangePassword }: Props) {
  return (
    <header className="top">
      <div className="top-title">
        <button type="button" className="secondary icon-btn menu-toggle" aria-label="Buka navigasi" onClick={onOpenNav}>
          <Icon name="menu" />
        </button>
        <div>
          <div className="crumbs">
            <span>{item?.group ?? "Monitoring Center"}</span>
            <Icon name="chevronRight" />
            <span>{item?.label ?? ""}</span>
          </div>
          <h1>{item?.title ?? "Monitoring Center"}</h1>
          {item?.description && <p>{item.description}</p>}
        </div>
      </div>
      <div className="top-actions">
        <SaveIndicator />
        <button type="button" className="secondary search-btn" onClick={onOpenSearch} title="Cari (Ctrl+K)">
          <Icon name="search" />
          <span className="search-btn-label">Cari</span>
          <kbd>Ctrl K</kbd>
        </button>
        <NotificationBell />
        <button type="button" className="secondary icon-btn" aria-label={theme === "dark" ? "Gunakan tema terang" : "Gunakan tema gelap"} onClick={onToggleTheme}>
          <Icon name={theme === "dark" ? "sun" : "moon"} />
        </button>
        <UserMenu onChangePassword={onChangePassword} />
      </div>
    </header>
  );
}
