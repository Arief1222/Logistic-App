/**
 * Lapisan modul proyek. Dirender sekali di AppShell sehingga modul Gateway/SCM yang sudah dibuka tetap hidup
 * (state, timer, data yang belum disimpan) saat pengguna berpindah ke menu lain — sama seperti dashboard lama.
 */
import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/shared/auth/AuthProvider";
import { useFeedback } from "@/shared/ui/feedback";
import { api } from "@/shared/api/client";
import { setBridgeAuth, setBridgeToaster } from "./legacy/bridge";
import { getMountedModule, mountModule, MODULE_TAB, type ModuleKind } from "./legacy/moduleHost";

const ROUTES: Record<ModuleKind, string> = { gw: "/projects/gateway", scm: "/projects/scm" };

function activeKind(pathname: string): ModuleKind | null {
  if (pathname.startsWith(ROUTES.gw)) return "gw";
  if (pathname.startsWith(ROUTES.scm)) return "scm";
  return null;
}

function ModuleHostView({ kind, active }: { kind: ModuleKind; active: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const { user, permissions, can } = useAuth();
  const authRef = useRef({ user, permissions });
  authRef.current = { user, permissions };
  const [error, setError] = useState("");

  useEffect(() => {
    if (!ref.current || !can(MODULE_TAB[kind] as "salaryModule" | "jntModule")) return;
    mountModule(kind, ref.current, { user: () => authRef.current.user, perms: () => authRef.current.permissions }).catch((e: Error) =>
      setError(e.message || String(e)),
    );
  }, [kind, can]);

  return (
    <section className={`module-host-wrap${active ? "" : " hidden"}`} aria-label={kind === "gw" ? "Modul Gateway" : "Modul SCM"}>
      {error ? (
        <div className="empty-state error">
          <strong>Modul gagal dimuat</strong>
          <span>{error}</span>
        </div>
      ) : (
        <div ref={ref} className="module-host" />
      )}
    </section>
  );
}

export function ProjectModulesLayer() {
  const location = useLocation();
  const qc = useQueryClient();
  const { user, permissions, can } = useAuth();
  const { toast } = useFeedback();
  const kind = activeKind(location.pathname);
  // Modul baru dipasang saat pertama kali dibuka, lalu dipertahankan.
  const [opened, setOpened] = useState<ModuleKind[]>([]);

  useEffect(() => {
    if (kind && !opened.includes(kind)) setOpened((o) => [...o, kind]);
  }, [kind, opened]);

  useEffect(() => setBridgeAuth(user, permissions), [user, permissions]);
  useEffect(() => setBridgeToaster((m, k, ms) => toast(m, (k as "info" | "ok" | "warn" | "error") || "info", ms)), [toast]);

  // Beri tahu modul apakah sedang terlihat (modul menunda sinkron berat saat tidak aktif).
  useEffect(() => {
    (["gw", "scm"] as ModuleKind[]).forEach((k) => getMountedModule(k)?.then((h) => h.post({ type: "shelter-module-active", active: k === kind })));
  }, [kind]);

  // Pesan dari modul: daftar site baru → buat folder site di Master Data; karyawan tersinkron → muat ulang Master Data.
  useEffect(() => {
    const onMessage = async (ev: Event) => {
      const { kind: from, data } = (ev as CustomEvent<{ kind: ModuleKind; data: any }>).detail || {};
      if (data?.type === "shelter-site-list" && Array.isArray(data.sites)) {
        if (!can("employees") || (user?.site_scope?.length && !user.is_owner)) return;
        let known: Set<string>;
        try {
          const d = await api.get<{ items: { name: string }[] }>("/api/v1/shelter/employee-sites");
          known = new Set(d.items.map((x) => x.name.trim().toLowerCase()));
        } catch {
          return;
        }
        let changed = false;
        for (const raw of data.sites as string[]) {
          const name = String(raw || "").trim().replace(/\s+/g, " ");
          if (!name || name.length > 120 || known.has(name.toLowerCase())) continue;
          known.add(name.toLowerCase());
          try {
            await api.post("/api/v1/shelter/employee-sites", { name }, { silent: true });
            changed = true;
          } catch {
            /* sudah dibuat dari tab lain */
          }
        }
        if (changed) void qc.invalidateQueries({ queryKey: ["employees"] });
      }
      if (from === "gw" && data?.type === "shelter-employees-synced") {
        const res = data.result || {};
        const conflicts = (res.conflicts || []).length + (res.site_conflicts || []).length;
        // Sinkron berjalan setiap modul dibuka; beri tahu hanya bila ada yang perlu diperiksa.
        if (conflicts) toast(`Sinkron karyawan dari modul: ${conflicts} data perlu diperiksa di Master Data.`, "warn", 8000);
        void qc.invalidateQueries({ queryKey: ["employees"] });
      }
    };
    window.addEventListener("module-message", onMessage);
    return () => window.removeEventListener("module-message", onMessage);
  }, [can, qc, toast, user]);

  if (!opened.length) return null;
  return (
    <>
      {opened.map((k) => (
        <ModuleHostView key={k} kind={k} active={k === kind} />
      ))}
    </>
  );
}
