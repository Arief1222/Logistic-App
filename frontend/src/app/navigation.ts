import type { MenuKey } from "@/shared/auth/types";

export interface NavItem {
  path: string;
  label: string;
  /** Judul & keterangan di header halaman. */
  title: string;
  description: string;
  icon: string;
  /** Menu hak akses; null = semua akun yang login. */
  menu: MenuKey | null;
  group: "Menu utama" | "Karyawan" | "Proyek" | "Pengaturan";
  badgeKey?: "approvals" | "alerts";
}

export const NAV_ITEMS: NavItem[] = [
  { path: "/", label: "Ringkasan", title: "Ringkasan", description: "Indikator utama sesuai hak akses Anda", icon: "overview", menu: "overview", group: "Menu utama" },
  { path: "/alerts", label: "Peringatan", title: "Peringatan", description: "Kontrak, dokumen, BPJS, dan persetujuan yang perlu ditindaklanjuti", icon: "alert", menu: null, group: "Menu utama", badgeKey: "alerts" },
  { path: "/employees", label: "Master Data Karyawan", title: "Master Data Karyawan", description: "Sumber tunggal data karyawan, site, dan rekening", icon: "users", menu: "employees", group: "Karyawan" },
  { path: "/bpjs", label: "Nomor BPJS", title: "Nomor BPJS", description: "Kelengkapan nomor KPJ BPJS Ketenagakerjaan", icon: "card", menu: "bpjs", group: "Karyawan" },
  { path: "/pkwt", label: "PKWT", title: "Dokumen PKWT", description: "Kontrak berjangka karyawan Reguler", icon: "file", menu: "pkwt", group: "Karyawan" },
  { path: "/pkhl", label: "PKHL", title: "Dokumen PKHL", description: "Perjanjian kerja harian lepas karyawan PHL", icon: "file", menu: "pkhl", group: "Karyawan" },
  { path: "/projects/gateway", label: "Gateway", title: "Gateway", description: "Absensi, gaji, payroll, dan invoice proyek Gateway", icon: "receipt", menu: "salaryModule", group: "Proyek" },
  { path: "/projects/scm", label: "SCM", title: "SCM PROJECT", description: "Absensi, gaji, payroll, dan invoice proyek SCM", icon: "truck", menu: "jntModule", group: "Proyek" },
  { path: "/settings/account", label: "Profil & Akun", title: "Profil & Akun", description: "Data akun, keamanan login, dan sesi aktif", icon: "settings", menu: "settings", group: "Pengaturan" },
  { path: "/settings/approvals", label: "Persetujuan", title: "Persetujuan", description: "Pendaftaran akun, Blacklist, dan perubahan berisiko", icon: "check", menu: "approvals", group: "Pengaturan", badgeKey: "approvals" },
  { path: "/settings/users", label: "Pengguna & Akses", title: "Pengguna & Hak Akses", description: "Akun yang dapat masuk dan hak aksesnya", icon: "shield", menu: "users", group: "Pengaturan" },
  { path: "/settings/audit", label: "Log Aktivitas", title: "Log Aktivitas", description: "Jejak perubahan data dan akses, dengan verifikasi rantai", icon: "history", menu: "audit", group: "Pengaturan" },
];

export const NAV_GROUPS: NavItem["group"][] = ["Menu utama", "Karyawan", "Proyek", "Pengaturan"];

export function findNavItem(pathname: string): NavItem | undefined {
  if (pathname === "/") return NAV_ITEMS[0];
  return [...NAV_ITEMS].filter((i) => i.path !== "/").sort((a, b) => b.path.length - a.path.length).find((i) => pathname.startsWith(i.path));
}
