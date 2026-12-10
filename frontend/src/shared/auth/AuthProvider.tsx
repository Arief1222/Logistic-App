import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@/shared/api/client";
import { sessionStore } from "./session";
import type { AccessLevel, LoginResponse, MeResponse, MenuKey, Permissions, User } from "./types";

type Status = "loading" | "anonymous" | "authenticated";

interface AuthContextValue {
  status: Status;
  user: User | null;
  permissions: Permissions;
  me: MeResponse | null;
  /** Pesan yang ditampilkan di halaman login (mis. "Sesi berakhir"). */
  notice: string;
  login: (username: string, password: string, otp?: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  /** Boleh membuka menu (level minimal Lihat). */
  can: (menu: MenuKey) => boolean;
  /** Level akses menu: none / view / edit. */
  level: (menu: MenuKey) => AccessLevel;
  canEdit: (menu: MenuKey) => boolean;
}

const EMPTY: Permissions = { menus: [], access: {}, is_owner: false, full_access: false };
const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState<Status>(sessionStore.token() ? "loading" : "anonymous");
  const [me, setMe] = useState<MeResponse | null>(null);
  const [notice, setNotice] = useState("");

  const reset = useCallback(
    (message = "") => {
      const hadModules = Boolean((window as unknown as { __MOD?: object }).__MOD);
      sessionStore.clear();
      setMe(null);
      setNotice(message);
      setStatus("anonymous");
      qc.clear();
      // Modul proyek lama punya timer & pendengar sendiri: muat ulang halaman agar benar-benar bersih.
      if (hadModules) setTimeout(() => window.location.assign("/"), 50);
    },
    [qc],
  );

  const refresh = useCallback(async () => {
    if (!sessionStore.token()) {
      setStatus("anonymous");
      return;
    }
    try {
      const data = await api.get<MeResponse>("/api/v1/auth/me");
      setMe(data);
      setStatus("authenticated");
    } catch {
      reset("Sesi berakhir. Silakan login kembali.");
    }
  }, [reset]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const onExpired = (e: Event) => reset((e as CustomEvent<string>).detail || "Sesi berakhir. Silakan login kembali.");
    window.addEventListener("session-expired", onExpired);
    return () => window.removeEventListener("session-expired", onExpired);
  }, [reset]);

  const login = useCallback(
    async (username: string, password: string, otp?: string) => {
      const res = await api.post<LoginResponse>("/api/v1/auth/login", { username, password, ...(otp ? { otp } : {}) }, { silent: true });
      sessionStore.set(res.token);
      setNotice("");
      await refresh();
    },
    [refresh],
  );

  const logout = useCallback(async () => {
    try {
      await api.post("/api/v1/auth/logout", {}, { silent: true });
    } catch {
      /* sesi mungkin sudah berakhir */
    }
    reset("");
  }, [reset]);

  const value = useMemo<AuthContextValue>(() => {
    const permissions = me?.permissions ?? EMPTY;
    const level = (menu: MenuKey): AccessLevel => {
      if (!me) return "none";
      if (menu === "settings") return "view"; // Profil & Akun selalu tersedia
      return permissions.access[menu] ?? (permissions.menus.includes(menu) ? "view" : "none");
    };
    return {
      status,
      user: me?.user ?? null,
      permissions,
      me,
      notice,
      login,
      logout,
      refresh,
      level,
      can: (menu) => level(menu) !== "none",
      canEdit: (menu) => level(menu) === "edit",
    };
  }, [status, me, notice, login, logout, refresh]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth harus dipakai di dalam <AuthProvider>");
  return ctx;
}
