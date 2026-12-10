/** Teks rekap siap tempel ke WhatsApp — formatnya sama dengan panel Rekap di extension. */
import type { RekapKuota, RekapSummary } from "./types";

const HARI = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const BULAN = ["", "Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

export function labelTanggal(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return `${HARI[dt.getDay()]}, ${d} ${BULAN[m]} ${y}`;
}

export function rekapKuotaText(rows: RekapKuota[], vendors: string[]): string {
  const vf = vendors.map((v) => v.toUpperCase());
  const list = rows.filter((r) => !vf.length || vf.includes(r.vendor.toUpperCase()));
  if (!list.length) return "";
  const gateways = [...new Set(list.map((r) => r.gateway))];
  let out = "";
  let fixed = false;
  let warn = false;
  for (const g of gateways) {
    const gr = list.filter((r) => r.gateway === g);
    out += `\n*GATEWAY ${g}*\n`;
    let total = 0;
    for (const s of [...new Set(gr.map((r) => r.shift))]) {
      const sr = gr.filter((r) => r.shift === s);
      const sub = sr.reduce((a, r) => a + r.jumlah, 0);
      const bad = sr.some((r) => !r.cocok_total);
      if (bad) warn = true;
      total += sub;
      out += `Shift ${s || "?"} — total ${sub}${bad ? " ⚠️" : ""}\n`;
      for (const r of sr) {
        if (r.dikoreksi) fixed = true;
        out += `- ${r.vendor} ${r.jumlah}${r.dikoreksi ? "*" : ""}\n`;
      }
    }
    out += `Total ${g}: ${total}\n`;
  }
  if (fixed) out += "\n_* dikoreksi otomatis dari baris total_";
  if (warn) out += "\n_⚠️ jumlah tidak cocok dengan baris total — cek gambar_";
  return out.replace(/^\n+/, "");
}

export function rekapChatText(summary: RekapSummary[]): string {
  const byProject = new Map<string, RekapSummary[]>();
  for (const s of summary) byProject.set(s.project, [...(byProject.get(s.project) ?? []), s]);
  return [...byProject.entries()]
    .map(([p, rows]) => `${p}\n${rows.map((r) => `shift ${r.slot} - total ${r.ada_qty ? r.total : "?"}`).join("\n")}`)
    .join("\n\n");
}

export function rekapText(tanggal: string, summary: RekapSummary[], kuota: RekapKuota[], vendors: string[]): string {
  const k = rekapKuotaText(kuota.filter((r) => r.tanggal === tanggal), vendors);
  const c = rekapChatText(summary.filter((s) => s.tanggal === tanggal));
  return [k, c].filter(Boolean).join("\n\n") || `Tidak ada permintaan untuk ${labelTanggal(tanggal)}`;
}
