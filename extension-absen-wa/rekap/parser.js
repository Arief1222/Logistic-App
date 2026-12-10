// Parser chat permintaan. Dipakai oleh content.js (dan bisa dites di Node).
const _api = (function (root) {
  const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', "Jumat", 'Sabtu'];
  const BULAN_NAMA = ['', 'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli',
    'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  const BULAN = {
    januari: 1, jan: 1, februari: 2, feb: 2, maret: 3, mar: 3, april: 4, apr: 4, mei: 5,
    juni: 6, jun: 6, juli: 7, jul: 7, agustus: 8, agu: 8, agt: 8, september: 9, sep: 9,
    oktober: 10, okt: 10, november: 11, nov: 11, desember: 12, des: 12
  };

  function pad(n) { return String(n).padStart(2, '0'); }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  // Judul/format tanggal ala WA: "Rabu, 2 Desember 2026"
  function labelTanggal(ymdStr) {
    const [y, m, d] = ymdStr.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    return HARI[dt.getDay()] + ', ' + d + ' ' + BULAN_NAMA[m] + ' ' + y;
  }

  // Apakah teks ini chat permintaan?
  function isPermintaan(l) {
    const minta = /(dibantu|permintaan|butuh|membutuhkan|minta|request|mohon bantuan)/.test(l);
    const objek = /(phl|\bmp\b|man ?power|\borg\b|orang|kuota|\bos\b|tenaga)/.test(l);
    if (!(minta && objek)) return false;
    // buang ucapan terima kasih / konfirmasi
    const ucapan = /(terima ?kasih|thanks|sudah dibantu|sudah terpenuhi|siap dibantu)/.test(l);
    const tegasMinta = /(mohon|minta|butuh|permintaan|request)/.test(l);
    if (ucapan && !tegasMinta) return false;
    return true;
  }

  // text: isi pesan / caption. msgDate: Date waktu pesan dikirim. hasImage: pesan memuat gambar.
  function parsePermintaan(text, msgDate, hasImage) {
    const t = (text || '').replace(/\s+/g, ' ').trim();
    if (!t) return null;
    const l = t.toLowerCase();
    if (!isPermintaan(l)) return null;

    // Tanggal tujuan
    let target = new Date(msgDate.getFullYear(), msgDate.getMonth(), msgDate.getDate());
    let tanggalEksplisit = false;
    const reTgl = new RegExp('(\\d{1,2})\\s+(' + Object.keys(BULAN).join('|') + ')\\b(?:\\s+(\\d{4}))?');
    const m = l.match(reTgl);
    if (m) {
      const y = m[3] ? Number(m[3]) : msgDate.getFullYear();
      target = new Date(y, BULAN[m[2]] - 1, Number(m[1]));
      tanggalEksplisit = true;
    } else if (/\blusa\b/.test(l)) {
      target.setDate(target.getDate() + 2); tanggalEksplisit = true;
    } else if (/\bbesok\b/.test(l)) {
      target.setDate(target.getDate() + 1); tanggalEksplisit = true;
    }

    // Jam
    let jam = '';
    const mj = l.match(/(\d{1,2})[.:](\d{2})\s*(?:-|s\/d|sd|sampai)\s*(\d{1,2})[.:](\d{2})/);
    if (mj) jam = pad(mj[1]) + '.' + mj[2] + '-' + pad(mj[3]) + '.' + mj[4];

    // Shift
    let shift = '';
    const ms = l.match(/\b(pagi|siang|sore|malam)\b/);
    if (ms) shift = ms[1][0].toUpperCase() + ms[1].slice(1);
    else if (mj) {
      const h = Number(mj[1]);
      shift = h >= 5 && h < 11 ? 'Pagi' : h < 15 ? 'Siang' : h < 19 ? 'Sore' : 'Malam';
    }

    // Jumlah & jenis
    let qty = null;
    const mq = l.match(/dibantu\s+(\d+)/) || l.match(/(\d+)\s*(?:phl|orang|org|mp|os)\b/);
    if (mq) qty = Number(mq[1]);
    const mr = l.match(/\b(phl|os|mp)\b/);
    const jenis = mr ? mr[1].toUpperCase() : '';

    // Project
    let project = '';
    // berhenti sebelum kata waktu (besok/shift/pagi/…) supaya "project Nabati besok jam …" -> "Nabati"
    const mp = t.match(/project\s+([A-Za-z0-9&\-\. ]+?)(?=\s*(?:,|@|$|\bjam\b|\bu\/|\buntuk\b|\bbesok\b|\blusa\b|\bshift\b|\bpagi\b|\bsiang\b|\bsore\b|\bmalam\b|\btgl\b|\btanggal\b|\bhari\b))/i);
    if (mp) project = mp[1].trim();

    // Mention (PIC)
    const mentions = (t.match(/@(?:Unknown user|~?[^\s@,]+)/g) || []).map(s => s.trim());

    return {
      tanggal: ymd(target), tanggalEksplisit, shift, jam, qty, jenis, project, mentions,
      viaGambar: !!hasImage, teks: t
    };
  }

  function judul(str) { return str.replace(/\b([a-z])/g, c => c.toUpperCase()); }
  function rapikanJam(j) { return j ? j.replace('-', ' - ') : ''; }

  // Rekap permintaan teks/caption, dikelompokkan per project:
  //   Nabati
  //   shift 06.00 - 15.00 - total 1
  function buatRekap(items, tanggalYmd) {
    const list = items.filter(i => i.tanggal === tanggalYmd)
      // caption gambar tanpa jumlah/jam = pengantar tabel; isinya dibaca dari gambar
      .filter(i => !(i.viaGambar && i.qty == null && !i.jam));
    const proyek = {}; const urutProyek = [];
    list.forEach(i => {
      const nama = i.project ? judul(i.project) : 'Tanpa project';
      if (!proyek[nama]) { proyek[nama] = {}; urutProyek.push(nama); }
      const kunci = i.jam ? rapikanJam(i.jam) : (i.shift || 'tanpa jam');
      const e = proyek[nama][kunci] || (proyek[nama][kunci] = { total: 0, adaQty: false });
      if (i.qty != null) { e.total += i.qty; e.adaQty = true; }
    });
    return urutProyek.map(nama => {
      const baris = Object.keys(proyek[nama]).sort().map(k => {
        const e = proyek[nama][k];
        return 'shift ' + k + ' - total ' + (e.adaQty ? e.total : '?');
      });
      return nama + '\n' + baris.join('\n');
    }).join('\n\n');
  }

  const api = { parsePermintaan, buatRekap, labelTanggal, ymd };
  return api;
})(globalThis);
export default _api;
