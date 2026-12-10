import { useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/shared/auth/AuthProvider";
import type { AccessLevel } from "@/shared/auth/types";
import { Badge, Box, Field, Modal, Segmented, Skeleton } from "@/shared/ui/components";
import { DataTable, type Column } from "@/shared/ui/DataTable";
import { Icon } from "@/shared/ui/Icon";
import { useFeedback } from "@/shared/ui/feedback";
import { formatDateTimeShort } from "@/shared/lib/format";
import { api } from "@/shared/api/client";
import { usersApi, type ManagedUser, type RoleAccess } from "./api";

function ActivationLink({ url, onClose, emailed }: { url: string; emailed?: boolean; onClose: () => void }) {
  const { toast } = useFeedback();
  return (
    <Modal title="Tautan aktivasi" onClose={onClose} footer={<button type="button" onClick={onClose}>Selesai</button>}>
      <p>{emailed ? "Tautan juga sudah dikirim ke email pengguna." : "Kirim tautan sekali pakai ini ke pengguna lewat jalur yang aman. Pengguna membuat password sendiri."}</p>
      <div className="copy-line">
        <input readOnly value={url} onFocus={(e) => e.target.select()} />
        <button type="button" className="secondary" onClick={() => navigator.clipboard.writeText(url).then(() => toast("Tautan disalin.", "ok"))}>Salin</button>
      </div>
    </Modal>
  );
}

function UserEditor({ user, roles, sites, onClose }: { user: ManagedUser; roles: { value: string; label: string }[]; sites: string[]; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useFeedback();
  const [f, setF] = useState({ display_name: user.display_name, role: user.role, email: user.email, is_active: user.is_active, site_scope: user.site_scope ?? [] });
  const save = useMutation({
    mutationFn: () => usersApi.update(user.id, f),
    onSuccess: () => (toast("Akun diperbarui.", "ok"), void qc.invalidateQueries({ queryKey: ["users"] }), onClose()),
    onError: (e: Error) => toast(e.message, "error", 7000),
  });
  const toggleSite = (s: string) => setF((x) => ({ ...x, site_scope: x.site_scope.includes(s) ? x.site_scope.filter((y) => y !== s) : [...x.site_scope, s] }));
  return (
    <Modal
      title={`Ubah akun — ${user.username}`}
      onClose={onClose}
      footer={<><button type="button" className="secondary" onClick={onClose}>Batal</button><button type="button" disabled={save.isPending} onClick={() => save.mutate()}>Simpan</button></>}
    >
      <Field label="Nama tampilan"><input value={f.display_name} maxLength={80} onChange={(e) => setF({ ...f, display_name: e.target.value })} /></Field>
      <Field label="Peran">
        <select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} disabled={user.is_owner}>
          {roles.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
        </select>
      </Field>
      <Field label="Email"><input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
      <label className="check-line"><input type="checkbox" checked={f.is_active} disabled={user.is_owner} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /> Akun aktif</label>
      {!user.is_owner && (
        <Field label="Batasi ke site (kosong = semua site)">
          <div className="chip-picker">
            {sites.map((s) => (
              <button key={s} type="button" className={`chip${f.site_scope.includes(s) ? " on" : ""}`} onClick={() => toggleSite(s)}>{s}</button>
            ))}
          </div>
        </Field>
      )}
    </Modal>
  );
}

function UsersTab() {
  const qc = useQueryClient();
  const { user: me } = useAuth();
  const { toast, confirm } = useFeedback();
  const list = useQuery({ queryKey: ["users"], queryFn: usersApi.list });
  const sites = useQuery({ queryKey: ["employees", "sites"], queryFn: () => api.get<{ items: { name: string }[] }>("/api/v1/shelter/employee-sites") });
  const [form, setForm] = useState({ username: "", display_name: "", role: "personalia", email: "" });
  const [link, setLink] = useState<{ url: string; emailed?: boolean } | null>(null);
  const [editing, setEditing] = useState<ManagedUser | null>(null);
  const owner = !!me?.is_owner;
  const refresh = () => void qc.invalidateQueries({ queryKey: ["users"] });

  const create = useMutation({
    mutationFn: () => usersApi.create({ ...form, username: form.username.trim().toLowerCase() }),
    onSuccess: (r) => {
      setLink({ url: r.activation_url, emailed: r.emailed });
      setForm({ username: "", display_name: "", role: form.role, email: "" });
      refresh();
    },
    onError: (e: Error) => toast(e.message, "error", 7000),
  });
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      const r = (await fn()) as { activation_url?: string; emailed?: boolean };
      if (r?.activation_url) setLink({ url: r.activation_url, emailed: r.emailed });
      toast(ok, "ok");
      refresh();
    } catch (e) {
      toast((e as Error).message, "error", 7000);
    }
  };

  const columns: Column<ManagedUser>[] = [
    { key: "name", header: "Nama pengguna", render: (u) => <><strong>{u.display_name}</strong>{u.email && <span className="cell-sub">{u.email}</span>}</> },
    { key: "username", header: "Username", render: (u) => <span className="mono">{u.username}</span> },
    { key: "role", header: "Peran", render: (u) => <>{u.role_label}{u.is_owner && <> <Badge tone="info">akun kunci</Badge></>}{u.is_backup_owner && <> <Badge tone="muted">cadangan</Badge></>}{u.site_scope?.length ? <span className="cell-sub">Site: {u.site_scope.join(", ")}</span> : null}</> },
    {
      key: "status", header: "Status akun",
      render: (u) => u.pending_activation ? <Badge tone="warn">Belum aktivasi</Badge> : u.locked ? <Badge tone="bad">Terkunci</Badge> : u.is_active ? <Badge tone="ok">Aktif</Badge> : <Badge tone="muted">Nonaktif</Badge>,
    },
    { key: "login", header: "Login terakhir", render: (u) => (u.last_login_at ? formatDateTimeShort(u.last_login_at) : <span className="muted">Belum pernah</span>) },
    {
      key: "act", header: "Aksi", className: "col-act",
      render: (u) => owner && u.id !== me?.id ? (
        <div className="actions">
          <button type="button" className="secondary btn-sm" onClick={() => setEditing(u)}>Ubah</button>
          {u.locked && <button type="button" className="ghost btn-sm" onClick={() => run(() => usersApi.update(u.id, { unlock: true }), "Kunci akun dibuka.")}>Buka kunci</button>}
          <button type="button" className="ghost btn-sm" onClick={async () => (await confirm(`Buat tautan reset password untuk ${u.username}? Sesi aktifnya diakhiri.`)) && run(() => usersApi.resetPassword(u.id), "Tautan reset dibuat.")}>Reset password</button>
          {!u.is_owner && <button type="button" className="ghost btn-sm" onClick={async () => (await confirm(`Jadikan ${u.username} akun kunci cadangan?`)) && run(() => usersApi.backupOwner(u.id, !u.is_backup_owner), "Status cadangan diubah.")}>{u.is_backup_owner ? "Cabut cadangan" : "Jadikan cadangan"}</button>}
          {!u.is_owner && <button type="button" className="ghost btn-sm danger-text" onClick={async () => (await confirm(`Sembunyikan akun ${u.username}? Akun dinonaktifkan dan tidak tampil di daftar.`, { danger: true, okText: "Sembunyikan" })) && run(() => usersApi.remove(u.id, "hide"), "Akun disembunyikan.")}>Hapus</button>}
        </div>
      ) : null,
    },
  ];

  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };

  return (
    <>
      <DataTable rows={list.data?.items} columns={columns} rowKey={(u) => u.id} loading={list.isLoading} error={list.error} onRetry={() => list.refetch()} unit="akun" />
      {owner && (
        <Box title="Tambah akun" subtitle="Anda menerima tautan aktivasi sekali pakai; pengguna membuat password sendiri." className="mt-24">
          <form className="users-grid" onSubmit={submit}>
            <Field label="Username *"><input required autoCapitalize="none" spellCheck={false} placeholder="mis. rina.hr" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} /></Field>
            <Field label="Nama tampilan *"><input required maxLength={80} placeholder="mis. Rina (Personalia)" value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} /></Field>
            <Field label="Peran *">
              <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                {(list.data?.roles ?? []).map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
            </Field>
            <Field label="Email (opsional)"><input type="email" placeholder="Untuk tautan aktivasi & reset" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
            <div className="form-actions" style={{ gridColumn: "1/-1", margin: 0 }}>
              <button type="submit" disabled={create.isPending}><Icon name="plus" /> Tambah akun</button>
            </div>
          </form>
        </Box>
      )}
      {link && <ActivationLink url={link.url} emailed={link.emailed} onClose={() => setLink(null)} />}
      {editing && <UserEditor user={editing} roles={list.data?.roles ?? []} sites={(sites.data?.items ?? []).map((s) => s.name)} onClose={() => setEditing(null)} />}
    </>
  );
}

const LEVEL_LABEL: Record<AccessLevel, string> = { none: "Tidak ada", view: "Lihat", edit: "Edit" };

function AccessTab() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const { toast } = useFeedback();
  const q = useQuery({ queryKey: ["role-access"], queryFn: usersApi.roleAccess });
  const [matrix, setMatrix] = useState<RoleAccess["matrix"] | null>(null);
  useEffect(() => {
    if (q.data) setMatrix(structuredClone(q.data.matrix));
  }, [q.data]);
  const save = useMutation({
    mutationFn: () => usersApi.saveRoleAccess(matrix!),
    onSuccess: (r) => {
      toast(r?.pending ? r.message || "Perubahan hak akses menunggu persetujuan." : "Hak akses disimpan.", r?.pending ? "warn" : "ok", 7000);
      void qc.invalidateQueries({ queryKey: ["role-access"] });
    },
    onError: (e: Error) => toast(e.message, "error", 7000),
  });
  if (!q.data || !matrix) return <Skeleton height={300} />;
  const d = q.data;
  const dirty = JSON.stringify(matrix) !== JSON.stringify(d.matrix);
  const owner = !!user?.is_owner;
  return (
    <Box title="Hak akses per peran" subtitle="Edit = lihat dan ubah data · Lihat = hanya membaca · Tidak ada = menu disembunyikan. Backend menolak perubahan dari peran yang hanya punya akses Lihat.">
      <div className="tablewrap">
        <table className="perm-matrix">
          <thead>
            <tr>
              <th>Menu</th>
              {d.roles.map((r) => <th key={r.value}>{r.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {d.menus.map((m) => (
              <tr key={m}>
                <td><strong>{d.menu_labels[m] ?? m}</strong></td>
                {d.roles.map((r) => (
                  <td key={r.value}>
                    <select
                      aria-label={`${d.menu_labels[m]} untuk ${r.label}`}
                      value={matrix[r.value]?.[m] ?? "none"}
                      disabled={!owner || r.value === "relation_officer"}
                      onChange={(e) => setMatrix({ ...matrix, [r.value]: { ...matrix[r.value], [m]: e.target.value as AccessLevel } })}
                    >
                      {d.levels.map((l) => <option key={l} value={l}>{LEVEL_LABEL[l] ?? l}</option>)}
                    </select>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {owner && (
        <div className="form-actions">
          <button type="button" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>Simpan hak akses</button>
          <button type="button" className="secondary" onClick={() => setMatrix(structuredClone(d.defaults))}>Kembalikan ke bawaan</button>
          {dirty && <span className="muted">Ada perubahan yang belum disimpan.</span>}
        </div>
      )}
    </Box>
  );
}

function RolesTab() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const { toast, prompt, confirm } = useFeedback();
  const q = useQuery({ queryKey: ["roles"], queryFn: usersApi.roles });
  const add = async () => {
    const label = await prompt("Nama peran baru (mis. Admin Site Madiun). Hak awal disalin dari Personalia; atur di tab Hak Akses.", { title: "Tambah peran", okText: "Tambah" });
    if (!label?.trim()) return;
    try {
      await usersApi.createRole(label.trim(), "", "personalia");
      toast("Peran ditambahkan.", "ok");
      void qc.invalidateQueries({ queryKey: ["roles"] });
      void qc.invalidateQueries({ queryKey: ["role-access"] });
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  return (
    <Box title="Peran" subtitle="Peran bawaan tidak bisa dihapus. Peran tambahan hanya bisa dihapus bila tidak dipakai akun." actions={user?.is_owner ? <button type="button" onClick={add}><Icon name="plus" /> Peran</button> : undefined}>
      <ul className="doc-list">
        {(q.data?.items ?? []).map((r) => (
          <li key={r.key}>
            <div><b>{r.label}</b> {r.is_builtin && <Badge tone="muted">bawaan</Badge>}<span className="cell-sub">{r.user_count} akun{r.description ? ` · ${r.description}` : ""}</span></div>
            {user?.is_owner && !r.is_builtin && r.user_count === 0 && (
              <button type="button" className="ghost btn-sm" onClick={async () => {
                if (!(await confirm(`Hapus peran ${r.label}?`, { danger: true, okText: "Hapus" }))) return;
                try { await usersApi.deleteRole(r.key); void qc.invalidateQueries({ queryKey: ["roles"] }); } catch (e) { toast((e as Error).message, "error"); }
              }}>Hapus</button>
            )}
          </li>
        ))}
      </ul>
    </Box>
  );
}

export default function UsersPage() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get("tab") as "users" | "access" | "roles") || "users";
  return (
    <>
      <div className="toolbar-row">
        <Segmented label="Bagian" value={tab} onChange={(v) => setParams(v === "users" ? {} : { tab: v }, { replace: true })} options={[{ value: "users", label: "Pengguna" }, { value: "access", label: "Hak akses" }, { value: "roles", label: "Peran" }]} />
      </div>
      {tab === "users" && <UsersTab />}
      {tab === "access" && <AccessTab />}
      {tab === "roles" && <RolesTab />}
    </>
  );
}
