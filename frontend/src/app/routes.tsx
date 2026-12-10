import { lazy, Suspense, type ReactNode } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "@/shared/auth/AuthProvider";
import type { MenuKey } from "@/shared/auth/types";
import { EmptyState, Skeleton } from "@/shared/ui/components";
import { AppShell } from "./layout/AppShell";
import { NAV_ITEMS } from "./navigation";

// Setiap domain dimuat terpisah (code splitting) agar halaman pertama ringan.
const OverviewPage = lazy(() => import("@/features/overview/OverviewPage"));
const AlertsPage = lazy(() => import("@/features/alerts/AlertsPage"));
const EmployeesPage = lazy(() => import("@/features/employees/EmployeesPage"));
const BpjsPage = lazy(() => import("@/features/bpjs/BpjsPage"));
const PkwtPage = lazy(() => import("@/features/pkwt/PkwtPage"));
const PkhlPage = lazy(() => import("@/features/pkhl/PkhlPage"));
const ProjectPage = lazy(() => import("@/features/projects/ProjectPage"));
const AccountPage = lazy(() => import("@/features/account/AccountPage"));
const ApprovalsPage = lazy(() => import("@/features/approvals/ApprovalsPage"));
const UsersPage = lazy(() => import("@/features/users/UsersPage"));
const AuditPage = lazy(() => import("@/features/audit/AuditPage"));

function PageFallback() {
  return (
    <div className="page-loading" aria-busy="true">
      <Skeleton height={28} width={260} />
      <Skeleton height={120} />
      <Skeleton height={320} />
    </div>
  );
}

/** Halaman hanya tampil bila akun punya akses ke menunya (backend tetap memeriksa setiap permintaan). */
function Guard({ menu, children }: { menu: MenuKey | null; children: ReactNode }) {
  const { can } = useAuth();
  if (menu && !can(menu)) {
    return (
      <EmptyState title="Akses ditolak">Akun Anda tidak memiliki akses ke menu ini. Minta akun kunci menambah hak akses bila memang perlu.</EmptyState>
    );
  }
  return <Suspense fallback={<PageFallback />}>{children}</Suspense>;
}

function HomeRedirect() {
  const { can } = useAuth();
  if (can("overview")) return <Guard menu="overview"><OverviewPage /></Guard>;
  const first = NAV_ITEMS.find((i) => i.menu && i.menu !== "overview" && can(i.menu));
  return <Navigate to={first?.path ?? "/alerts"} replace />;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<HomeRedirect />} />
        <Route path="alerts" element={<Guard menu={null}><AlertsPage /></Guard>} />
        <Route path="employees" element={<Guard menu="employees"><EmployeesPage /></Guard>} />
        <Route path="bpjs" element={<Guard menu="bpjs"><BpjsPage /></Guard>} />
        <Route path="pkwt" element={<Guard menu="pkwt"><PkwtPage /></Guard>} />
        <Route path="pkhl" element={<Guard menu="pkhl"><PkhlPage /></Guard>} />
        <Route path="projects/gateway" element={<Guard menu="salaryModule"><ProjectPage kind="gw" /></Guard>} />
        <Route path="projects/scm" element={<Guard menu="jntModule"><ProjectPage kind="scm" /></Guard>} />
        <Route path="settings" element={<Navigate to="/settings/account" replace />} />
        <Route path="settings/account" element={<Guard menu={null}><AccountPage /></Guard>} />
        <Route path="settings/approvals" element={<Guard menu="approvals"><ApprovalsPage /></Guard>} />
        <Route path="settings/users" element={<Guard menu="users"><UsersPage /></Guard>} />
        <Route path="settings/audit" element={<Guard menu="audit"><AuditPage /></Guard>} />
        <Route path="*" element={<EmptyState title="Halaman tidak ditemukan">Periksa alamat atau pilih menu di samping.</EmptyState>} />
      </Route>
    </Routes>
  );
}
