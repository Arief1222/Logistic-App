// Pengurai pesan permintaan PHL/MP dari chat WhatsApp + rekap teks per tanggal.
// Dipakai bersama oleh extension WA Tools (panel Rekap) dan dashboard Monitoring Center (tab Rekap permintaan).
// Bisa dites di Node: const R = require('./permintaan.js').
(function (root) {
  const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  const BULAN = ['', 'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  const BULAN_KE = {
    januari: 1, jan: 1, februari: 2, feb: 2, maret: 3, mar: 3, april: 4, apr: 4, mei: 5, juni: 6, jun: 6, juli: 7, jul: 7,
    agustus: 8, agu: 8, agt: 8, september: 9, sep: 9, oktober: 10, okt: 10, november: 11, nov: 11, desember: 12, des: 12,
  };

  const pad = (n) => String(n).padStart(2, '0');
  function ymd(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function labelTanggal(s) {
    const [y, m, d] = s.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    return HARI[dt.getDay()] + ', ' + d + ' ' + BULAN[m] + ' ' + y;
  }

  /** Apakah teks (huruf kecil) berisi permintaan tenaga (PHL/MP/orang/kuota)? Ucapan terima kasih tanpa permintaan baru diabaikan. */
  function isPermintaan(t) {
    const minta = /(dibantu|permintaan|butuh|membutuhkan|minta|request|mohon bantuan)/.test(t);
    const tenaga = /(phl|\bmp\b|man ?power|\borg\b|orang|kuota|\bos\b|tenaga)/.test(t);
    if (!(minta && tenaga)) return false;
    const terimaKasih = /(terima ?kasih|thanks|sudah dibantu|sudah terpenuhi|siap dibantu)/.test(t);
    const mintaBaru = /(mohon|minta|butuh|permintaan|request)/.test(t);
    return !(terimaKasih && !mintaBaru);
  }

  /**
   * Urai satu pesan. `waktu` = Date waktu kirim; `viaGambar` = pesan disertai gambar.
   * Hasil: {tanggal, tanggalEksplisit, shift, jam, qty, jenis, project, mentions, viaGambar, teks} atau null.
   */
  function parsePermintaan(teks, waktu, viaGambar) {
    const asli = (teks || '').replace(/\s+/g, ' ').trim();
    if (!asli) return null;
    const t = asli.toLowerCase();
    if (!isPermintaan(t)) return null;

    let tgl = new Date(waktu.getFullYear(), waktu.getMonth(), waktu.getDate());
    let eksplisit = false;
    const reTgl = new RegExp('(\\d{1,2})\\s+(' + Object.keys(BULAN_KE).join('|') + ')\\b(?:\\s+(\\d{4}))?');
    const mt = t.match(reTgl);
    if (mt) {
      const th = mt[3] ? Number(mt[3]) : waktu.getFullYear();
      tgl = new Date(th, BULAN_KE[mt[2]] - 1, Number(mt[1]));
      eksplisit = true;
    } else if (/\blusa\b/.test(t)) {
      tgl.setDate(tgl.getDate() + 2);
      eksplisit = true;
    } else if (/\bbesok\b/.test(t)) {
      tgl.setDate(tgl.getDate() + 1);
      eksplisit = true;
    }

    let jam = '';
    const mj = t.match(/(\d{1,2})[.:](\d{2})\s*(?:-|s\/d|sd|sampai)\s*(\d{1,2})[.:](\d{2})/);
    if (mj) jam = pad(mj[1]) + '.' + mj[2] + '-' + pad(mj[3]) + '.' + mj[4];

    let shift = '';
    const ms = t.match(/\b(pagi|siang|sore|malam)\b/);
    if (ms) shift = ms[1][0].toUpperCase() + ms[1].slice(1);
    else if (mj) {
      const h = Number(mj[1]);
      shift = h >= 5 && h < 11 ? 'Pagi' : h < 15 ? 'Siang' : h < 19 ? 'Sore' : 'Malam';
    }

    let qty = null;
    const mq = t.match(/dibantu\s+(\d+)/) || t.match(/(\d+)\s*(?:phl|orang|org|mp|os)\b/);
    if (mq) qty = Number(mq[1]);

    const mJenis = t.match(/\b(phl|os|mp)\b/);
    const jenis = mJenis ? mJenis[1].toUpperCase() : '';

    let project = '';
    // Nama project berhenti di koma, @, "jam", "u/", "untuk", atau kata waktu (besok, lusa, shift, pagi, …).
    const mp = asli.match(/project\s+([A-Za-z0-9&\-. ]+?)(?=\s*(?:,|@|$|\bjam\b|\bu\/|\buntuk\b|\b(?:besok|lusa|hari|tgl|tanggal|shift|pagi|siang|sore|malam|mulai)\b))/i);
    if (mp) project = mp[1].trim();

    const mentions = (asli.match(/@(?:Unknown user|~?[^\s@,]+)/g) || []).map((m) => m.trim());

    return { tanggal: ymd(tgl), tanggalEksplisit: eksplisit, shift, jam, qty, jenis, project, mentions, viaGambar: !!viaGambar, teks: asli };
  }

  const judul = (s) => s.replace(/\b([a-z])/g, (c) => c.toUpperCase());
  const labelJam = (j) => (j ? j.replace('-', ' - ') : '');

  /** Rekap teks untuk satu tanggal: per project → per shift/jam → total orang. */
  function buatRekap(items, tanggal) {
    const list = items
      .filter((r) => r.tanggal === tanggal)
      .filter((r) => !(r.viaGambar && r.qty == null && !r.jam));
    const per = {};
    const urut = [];
    list.forEach((r) => {
      const p = r.project ? judul(r.project) : 'Tanpa project';
      if (!per[p]) {
        per[p] = {};
        urut.push(p);
      }
      const k = r.jam ? labelJam(r.jam) : r.shift || 'tanpa jam';
      const slot = per[p][k] || (per[p][k] = { total: 0, adaQty: false });
      if (r.qty != null) {
        slot.total += r.qty;
        slot.adaQty = true;
      }
    });
    return urut
      .map((p) => {
        const baris = Object.keys(per[p])
          .sort()
          .map((k) => 'shift ' + k + ' - total ' + (per[p][k].adaQty ? per[p][k].total : '?'));
        return p + '\n' + baris.join('\n');
      })
      .join('\n\n');
  }

  /** Waktu kirim dari atribut data-pre-plain-text WhatsApp: "[08.15, 10/12/2026] Nama: " (format 24 jam atau AM/PM). */
  function waktuDariPrePlain(pre) {
    const m = (pre || '').match(/\[(\d{1,2})[.:](\d{2})(?:\s?([AP]M))?,\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\]/i);
    if (!m) return null;
    let h = Number(m[1]);
    if (m[3]) {
      const pm = /pm/i.test(m[3]);
      if (pm && h < 12) h += 12;
      if (!pm && h === 12) h = 0;
    }
    return new Date(Number(m[6]), Number(m[5]) - 1, Number(m[4]), h, Number(m[2]));
  }

  /** Teks rekap siap salin (sama dengan isi panel extension). */
  function rekapLengkap(items, tables, tanggal, vendor, semuaHari) {
    const T = root.WARekapTable;
    const vf = String(vendor || '').split(',');
    const bagian = [];
    if (T && tables && tables.length) {
      bagian.push(semuaHari ? T.buatRekapSemuaHari(tables, vf) : T.buatRekapGambar(tables, tanggal, labelTanggal, vf));
    }
    bagian.push(buatRekap(items, tanggal));
    return bagian.filter(Boolean).join('\n\n') || 'Tidak ada permintaan untuk ' + labelTanggal(tanggal);
  }

  const api = { parsePermintaan, buatRekap, labelTanggal, ymd, waktuDariPrePlain, rekapLengkap, isPermintaan };
  if (root) root.WARekapText = api; // global (extension, dashboard)
  if (typeof module !== 'undefined' && module.exports) module.exports = api; // Node / bundler
})(typeof globalThis !== 'undefined' ? globalThis : this);
