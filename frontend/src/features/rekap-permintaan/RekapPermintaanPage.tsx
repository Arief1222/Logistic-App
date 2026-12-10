/**
 * Tab "Rekap Permintaan": jumlah permintaan PHL/MP yang dikirim extension WhatsApp (menu Rekap Permintaan).
 * - Permintaan dari chat (teks/caption) dikelompokkan per tanggal → project → shift/jam.
 * - Kuota dari gambar (dibaca PaddleOCR di extension) per gateway → shift → vendor.
 * Data masuk otomatis dari extension (kunci extension yang sama dengan Absen WA).
 */
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/shared/api/client";
import { useAuth } from "@/shared/auth/AuthProvider";
import { useDebounced } from "@/shared/hooks/useDebounced";
import { Badge, Box, EmptyState, KpiCard, Segmented } from "@/shared/ui/components";
import { DataTable, type Column } from "@/shared/ui/DataTable";
import { Icon } from "@/shared/ui/Icon";
import { useFeedback } from "@/shared/ui/feedback";
import { formatDate, formatDateTimeShort, formatNumber, todayWib } from "@/shared/lib/format";
import { labelTanggal, rekapText } from "./rekapText";
import type { RekapItem, RekapKuota, RekapResponse } from "./types";

type Mode = "hari" | "rentang";
const BASE = "/api/v1/rekap-permintaan";

function addDays(ymd: string, n: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

export default function RekapPermintaanPage() {
  const qc = useQueryClient();
  const { canEdit } = useAuth();
  const { toast, confirm } = useFeedback();
  const editable = canEdit("salaryModule") || canEdit("jntModule");
  const [mode, setMode] = useState<Mode>("hari");
  const [day, setDay] = useState(todayWib());
  const [from, setFrom] = useState(addDays(todayWib(), -6));
  const [to, setTo] = useState(todayWib());
  const [chat, setChat] = useState("");
  const [project, setProject] = useState("");
  const [vendor, setVendor] = useState("SHELTER");
  const [showHidden, setShowHidden] = useState(false);
  const [q, setQ] = useState("");
  const term = useDebounced(q.trim(), 300);

  const dateFrom = mode === "hari" ? day : from;
  const dateTo = mode === "hari" ? day : to;
  const list = useQuery({
    queryKey: ["rekap-permintaan", dateFrom, dateTo, chat, project, term, showHidden],
    queryFn: () => api.get<RekapResponse>(BASE, { date_from: dateFrom, date_to: dateTo, chat, project, q: term, include_hidden: showHidden || undefined }),
    refetchInterval: 60_000,
  });
  const d = list.data;
  const refresh = () => void qc.invalidateQueries({ queryKey: ["rekap-permintaan"] });

  const hide = useMutation({
    mutationFn: (b: { kind: "items" | "kuota"; ids: string[]; hidden: boolean }) => api.post(`${BASE}/hide`, b),
    onSuccess: (_r, b) => (toast(b.hidden ? "Data diabaikan (tidak dihitung)." : "Data dihitung lagi.", "ok"), refresh()),
    onError: (e: Error) => toast(e.message, "error", 6000),
  });

  const vendorList = vendor ? [vendor] : [];
  const kuota = useMemo(() => (d?.kuota ?? []).filter((r) => !vendor || r.vendor === vendor), [d, vendor]);
  const kuotaTotal = kuota.reduce((a, r) => a + r.jumlah, 0);
  const vendors = useMemo(() => [...new Set(["SHELTER", ...(d?.vendors ?? [])])].sort(), [d]);
  const days = useMemo(() => {
    const s = new Set<string>();
    (d?.summary ?? []).forEach((x) => s.add(x.tanggal));
    kuota.forEach((x) => s.add(x.tanggal));
    return [...s].sort();
  }, [d, kuota]);

  const copy = async (tanggal: string) => {
    if (!d) return;
    const text = rekapText(tanggal, d.summary, d.kuota, vendorList);
    try {
      await navigator.clipboard.writeText(text);
      toast(`Rekap ${labelTanggal(tanggal)} disalin — tinggal tempel di WhatsApp.`, "ok");
    } catch {
      toast("Tidak bisa menyalin otomatis. Izinkan akses clipboard di browser.", "error");
    }
  };

  const toggleItem = async (r: RekapItem) => {
    if (!r.hidden && !(await confirm("Abaikan permintaan ini? Jumlahnya tidak dihitung di rekap (bisa dikembalikan).", { okText: "Abaikan" }))) return;
    hide.mutate({ kind: "items", ids: [r.id], hidden: !r.hidden });
  };

  const itemCols: Column<RekapItem>[] = [
    { key: "tgl", header: "Untuk tanggal", render: (r) => <>{formatDate(r.tanggal)}{!r.tanggal_eksplisit && <span className="cell-sub" title="Tanggal tidak disebut di chat; dipakai tanggal pesan">tgl pesan</span>}</> },
    { key: "proj", header: "Project", render: (r) => <><strong>{r.project || "Tanpa project"}</strong><span className="cell-sub">{r.chat}</span></> },
    { key: "slot", header: "Shift / jam", render: (r) => r.jam ? r.jam.replace("-", " - ") : r.shift || <span className="muted">—</span> },
    {
      key: "qty", header: "Jumlah",
      render: (r) => r.pengantar_gambar ? <Badge tone="info" title="Caption gambar tanpa jumlah — isinya dibaca dari tabel gambar">Pengantar gambar</Badge>
        : r.qty == null ? <Badge tone="warn">Tanpa jumlah</Badge> : <strong>{formatNumber(r.qty)} {r.jenis}</strong>,
    },
    { key: "teks", header: "Pesan", render: (r) => <span className="cell-wrap" title={r.teks}>{r.teks.length > 140 ? r.teks.slice(0, 140) + "…" : r.teks}</span> },
    { key: "from", header: "Pengirim", render: (r) => <>{r.sender || "—"}<span className="cell-sub">{r.sent_at ? formatDateTimeShort(r.sent_at) : ""}</span></> },
    {
      key: "act", header: "", className: "col-act",
      render: (r) => editable ? (
        <button type="button" className="ghost btn-sm" onClick={() => toggleItem(r)}>{r.hidden ? "Hitung lagi" : "Abaikan"}</button>
      ) : null,
    },
  ];

  const kuotaCols: Column<RekapKuota>[] = [
    { key: "tgl", header: "Tanggal", render: (r) => formatDate(r.tanggal) },
    { key: "gw", header: "Gateway", render: (r) => <strong>{r.gateway}</strong> },
    { key: "shift", header: "Shift", render: (r) => r.shift || "—" },
    { key: "vendor", header: "Vendor", render: (r) => r.vendor },
    {
      key: "jml", header: "Kuota",
      render: (r) => <>
        <strong>{formatNumber(r.jumlah)}</strong>
        {r.dikoreksi && <Badge tone="info" title="Dikoreksi otomatis dari baris total tabel">dikoreksi</Badge>}
        {!r.cocok_total && <Badge tone="warn" title="Jumlah kolom tidak cocok dengan baris total — cek gambar">cek gambar</Badge>}
      </>,
    },
    { key: "src", header: "Sumber", render: (r) => <><span>{r.chat || "—"}</span><span className="cell-sub">gambar {r.msg_date ? formatDateTimeShort(r.msg_date) : ""}</span></> },
  ];

  return (
    <>
      <div className="cards kpi-4">
        <KpiCard label="Permintaan (orang)" icon="users" value={formatNumber(d?.totals.orang)} loading={!d}
          foot={d ? `${formatNumber(d.totals.pesan)} pesan permintaan` : undefined} />
        <KpiCard label="Tanpa jumlah" icon="alert" tone="amber" value={formatNumber(d?.totals.tanpa_jumlah)} loading={!d} foot="Cek isi pesannya" />
        <KpiCard label={`Kuota gambar${vendor ? ` · ${vendor}` : ""}`} icon="layers" tone="violet" value={formatNumber(kuotaTotal)} loading={!d}
          foot={d ? `${formatNumber(d.images.filter((i) => !i.hidden).length)} gambar tabel` : undefined} />
        <KpiCard label="Terakhir diterima" icon="clock" tone="slate" value={d?.last_received ? formatDateTimeShort(d.last_received) : "—"} loading={!d}
          foot="Dikirim otomatis oleh extension" />
      </div>

      <div className="toolbar-row">
        <div className="filters">
          <Segmented<Mode> label="Periode" value={mode} onChange={setMode} options={[{ value: "hari", label: "Per hari" }, { value: "rentang", label: "Rentang" }]} />
          {mode === "hari" ? (
            <>
              <button type="button" className="ghost btn-sm" aria-label="Hari sebelumnya" onClick={() => setDay(addDays(day, -1))}><Icon name="chevron" /></button>
              <input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} aria-label="Tanggal" />
              <button type="button" className="ghost btn-sm" aria-label="Hari berikutnya" onClick={() => setDay(addDays(day, 1))}><Icon name="chevronRight" /></button>
            </>
          ) : (
            <>
              <input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} aria-label="Dari tanggal" />
              <span className="muted">s/d</span>
              <input type="date" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} aria-label="Sampai tanggal" />
            </>
          )}
          <select value={chat} onChange={(e) => setChat(e.target.value)} aria-label="Grup WhatsApp">
            <option value="">Semua grup</option>
            {(d?.chats ?? []).map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select value={project} onChange={(e) => setProject(e.target.value)} aria-label="Project">
            <option value="">Semua project</option>
            {(d?.projects ?? []).map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
          <select value={vendor} onChange={(e) => setVendor(e.target.value)} aria-label="Vendor kuota">
            <option value="">Kuota: semua vendor</option>
            {vendors.map((v) => <option key={v} value={v}>Kuota: {v}</option>)}
          </select>
          <input type="search" placeholder="Cari isi pesan / pengirim" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Cari" />
        </div>
        <div className="actions">
          <label className="check-inline"><input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} /> Tampilkan yang diabaikan</label>
          <button type="button" className="secondary" onClick={() => list.refetch()}><Icon name="refresh" /> Muat ulang</button>
        </div>
      </div>

      <Box title="Rekap per tanggal" subtitle="Format sama dengan panel Rekap di extension — salin lalu tempel di WhatsApp.">
        {!d ? <p className="muted">Memuat…</p> : days.length === 0 ? (
          <EmptyState title="Belum ada permintaan">
            Belum ada permintaan untuk {mode === "hari" ? labelTanggal(day) : `${formatDate(from)} – ${formatDate(to)}`}. Data masuk otomatis
            dari extension (menu <strong>Rekap Permintaan</strong> di WhatsApp Web) yang sudah tersambung dengan kunci extension dari tab Absen WA.
          </EmptyState>
        ) : (
          <div className="rekap-days">
            {days.map((t) => {
              const sum = d.summary.filter((s) => s.tanggal === t);
              const kq = kuota.filter((k) => k.tanggal === t);
              const gws = [...new Set(kq.map((k) => k.gateway))];
              return (
                <div key={t} className="rekap-day">
                  <div className="rekap-day-head">
                    <strong>{labelTanggal(t)}</strong>
                    <span className="muted">{formatNumber(sum.reduce((a, s) => a + s.total, 0))} orang dari chat · kuota {formatNumber(kq.reduce((a, k) => a + k.jumlah, 0))}</span>
                    <button type="button" className="secondary btn-sm" onClick={() => copy(t)}><Icon name="file" /> Salin rekap</button>
                  </div>
                  {sum.length > 0 && (
                    <table className="rekap-mini">
                      <thead><tr><th>Project</th><th>Shift / jam</th><th>Total</th><th>Pesan</th></tr></thead>
                      <tbody>
                        {sum.map((s) => (
                          <tr key={s.project + s.slot}>
                            <td>{s.project}</td><td>{s.slot}</td>
                            <td><strong>{s.ada_qty ? formatNumber(s.total) : "?"}</strong> {s.jenis.join("/")}{s.tanpa_jumlah > 0 && <span className="cell-sub warn-text">{s.tanpa_jumlah} tanpa jumlah</span>}</td>
                            <td>{s.pesan}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                  {gws.length > 0 && (
                    <table className="rekap-mini">
                      <thead><tr><th>Gateway</th><th>Shift</th><th>Vendor</th><th>Kuota</th></tr></thead>
                      <tbody>
                        {kq.map((k, i) => (
                          <tr key={k.gateway + k.shift + k.vendor + i}>
                            <td>{k.gateway}</td><td>{k.shift}</td><td>{k.vendor}</td>
                            <td><strong>{k.jumlah}</strong>{k.dikoreksi ? "*" : ""}{!k.cocok_total && " ⚠️"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Box>

      <Box title="Permintaan dari chat" subtitle="Pesan yang dikenali sebagai permintaan PHL/MP. Abaikan pesan yang salah baca agar tidak dihitung.">
        <DataTable rows={d?.items} columns={itemCols} rowKey={(r) => r.id} loading={list.isLoading} error={list.error} onRetry={() => list.refetch()}
          unit="permintaan" resetKey={`${dateFrom}|${dateTo}|${chat}|${project}|${term}|${showHidden}`}
          empty={<EmptyState title="Tidak ada permintaan chat">Coba ubah tanggal atau filter.</EmptyState>} />
      </Box>

      <Box title="Kuota dari gambar" subtitle={`Tabel kuota yang dibaca PaddleOCR di extension. Untuk tiap gateway & tanggal dipakai gambar terbaru${d?.totals.kuota_baris_lama ? ` (${d.totals.kuota_baris_lama} baris dari gambar lama dilewati)` : ""}.`}>
        <DataTable rows={kuota} columns={kuotaCols} rowKey={(r) => `${r.image_id}|${r.gateway}|${r.shift}|${r.vendor}|${r.tanggal}`} loading={list.isLoading}
          unit="baris" resetKey={`${dateFrom}|${dateTo}|${vendor}|${chat}`}
          empty={<EmptyState title="Tidak ada kuota gambar">Belum ada tabel kuota{vendor ? ` untuk ${vendor}` : ""} pada periode ini.</EmptyState>} />
        {d && d.images.length > 0 && (
          <details className="rekap-images">
            <summary>Gambar tabel ({d.images.length})</summary>
            <ul>
              {d.images.map((im) => (
                <li key={im.id}>
                  <span>{im.chat || "—"} · gambar {im.msg_date ? formatDateTimeShort(im.msg_date) : "—"} · {im.rows} baris · {im.key_name}</span>
                  {im.hidden ? <Badge tone="muted">diabaikan</Badge> : im.dipakai ? <Badge tone="ok">dipakai</Badge> : <Badge tone="muted">diganti gambar lebih baru</Badge>}
                  {editable && (
                    <button type="button" className="ghost btn-sm" onClick={() => hide.mutate({ kind: "kuota", ids: [im.id], hidden: !im.hidden })}>
                      {im.hidden ? "Hitung lagi" : "Abaikan"}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </details>
        )}
      </Box>
    </>
  );
}
