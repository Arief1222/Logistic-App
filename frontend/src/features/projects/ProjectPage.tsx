/**
 * Halaman proyek. Isinya (modul Gateway/SCM) dirender oleh ProjectModulesLayer di AppShell agar tetap hidup
 * saat berpindah menu; komponen rute ini hanya menandai halaman yang aktif.
 */
import type { ModuleKind } from "./legacy/moduleHost";

export default function ProjectPage({ kind }: { kind: ModuleKind }) {
  return <span hidden data-project-route={kind} />;
}
