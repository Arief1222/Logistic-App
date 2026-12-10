// Parser tabel kuota dari hasil OCR (PaddleOCR: kata + posisi). Bisa dites di Node.
const _api = (function (root) {
  // Daftar vendor yang dikenal. Tambahkan vendor baru di sini kalau ada.
  const VENDORS = ['SHELTER', 'BSM', 'EGS', 'MDA', 'SMP', 'BIMANTARA', 'ASOSA', 'HAYO', 'UKAZ', 'GSI', 'SWAT'];
  let VENDOR_LIST = VENDORS.slice();
  function setVendors(arr) { const a = (arr || []).map(v => String(v).toUpperCase().replace(/[^A-Z0-9]/g, '')).filter(Boolean); VENDOR_LIST = a.length ? a : VENDORS.slice(); }
  const DAY_NAMES = ['senin', 'selasa', 'rabu', 'kamis', 'jumat', 'sabtu', 'minggu'];
  const DAY_LABEL = { senin: 'Senin', selasa: 'Selasa', rabu: 'Rabu', kamis: 'Kamis', jumat: "Jumat", sabtu: 'Sabtu', minggu: 'Minggu' };
  const JS_DAY = ['minggu', 'senin', 'selasa', 'rabu', 'kamis', 'jumat', 'sabtu'];

  function lev(a, b) {
    const m = a.length, n = b.length;
    const d = Array.from({ length: m + 1 }, (_, i) => [i].concat(Array(n).fill(0)));
    for (let j = 0; j <= n; j++) d[0][j] = j;
    for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[m][n];
  }

  // ---------- Praproses gambar (opsional) ----------
  // Hitam-putih + hapus garis tabel. Dulu wajib untuk Tesseract; PaddleOCR membaca gambar asli (tidak dipakai lagi),
  // disimpan untuk eksperimen/debug.
  function preprocess(data, w, h, opts) {
    opts = opts || {};
    const thr = opts.threshold || 130, vmin = opts.vmin || 60, hmin = opts.hmin || 100;
    const bin = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < w * h; i++, p += 4) {
      const lum = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
      bin[i] = lum <= thr ? 1 : 0;
    }
    const kill = new Uint8Array(w * h);
    for (let x = 0; x < w; x++) { // garis vertikal
      let run = 0;
      for (let y = 0; y <= h; y++) {
        if (y < h && bin[y * w + x]) run++;
        else { if (run >= vmin) for (let k = y - run; k < y; k++) { kill[k * w + x] = 1; if (x > 0) kill[k * w + x - 1] = 1; if (x < w - 1) kill[k * w + x + 1] = 1; } run = 0; }
      }
    }
    for (let y = 0; y < h; y++) { // garis horizontal
      let run = 0;
      for (let x = 0; x <= w; x++) {
        if (x < w && bin[y * w + x]) run++;
        else { if (run >= hmin) for (let k = x - run; k < x; k++) { kill[y * w + k] = 1; if (y > 0) kill[(y - 1) * w + k] = 1; if (y < h - 1) kill[(y + 1) * w + k] = 1; } run = 0; }
      }
    }
    for (let i = 0, p = 0; i < w * h; i++, p += 4) {
      const v = (bin[i] && !kill[i]) ? 0 : 255;
      data[p] = data[p + 1] = data[p + 2] = v; data[p + 3] = 255;
    }
    return data;
  }

  // ---------- Util parsing ----------
  function median(a) { const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)] || 1; }

  function groupLines(words) {
    const ws = words.map(w => ({ t: w.text, x0: w.bbox.x0, x1: w.bbox.x1, y0: w.bbox.y0, y1: w.bbox.y1 }))
      .filter(w => w.t && !/^[|\[\]()_.,:;'`!\\\/ ]+$/.test(w.t.trim()))
      .map(w => Object.assign(w, { t: w.t.trim(), xc: (w.x0 + w.x1) / 2, yc: (w.y0 + w.y1) / 2 }));
    const mh = median(ws.map(w => w.y1 - w.y0));
    ws.sort((a, b) => a.yc - b.yc);
    const lines = [];
    ws.forEach(w => {
      const L = lines[lines.length - 1];
      if (L && Math.abs(w.yc - L.yc) <= mh * 0.6) { L.words.push(w); L.yc = L.words.reduce((s, x) => s + x.yc, 0) / L.words.length; }
      else lines.push({ yc: w.yc, words: [w] });
    });
    lines.forEach(L => { L.words.sort((a, b) => a.xc - b.xc); L.text = L.words.map(w => w.t).join(' '); });
    return lines;
  }

  function dayOf(word) {
    const l = word.toLowerCase().replace(/[^a-z]/g, '');
    if (l.length < 4) return null;
    let best = null, bd = 99;
    DAY_NAMES.forEach(d => { const x = lev(l, d); if (x < bd) { bd = x; best = d; } });
    return bd <= 2 ? best : null;
  }

  function toNumber(word) {
    let s = word.replace(/^[^0-9A-Za-z]+|[^0-9A-Za-z]+$/g, '');
    if (!s || s.length > 3) return null;
    if (!/^[0-9sSoOlIiBg]+$/.test(s)) return null;
    s = s.replace(/[sS]/g, '5').replace(/[oO]/g, '0').replace(/[lIi]/g, '1').replace(/B/g, '8').replace(/g/g, '9');
    const n = parseInt(s, 10);
    return isNaN(n) ? null : n;
  }

  function totalish(t) {
    const l = t.toLowerCase().replace(/[^a-z]/g, '');
    if (l.length < 4) return false;
    if (/^(sub)?total/.test(l)) return true; // "TotalSBY", "Subtotalsiang" (spasi hilang)
    return ['total', 'subtotal', 'siang', 'malam'].some(k => lev(l, k) <= (k.length >= 6 ? 2 : 1));
  }
  function findShift(label) {
    // jam bisa terbaca "20.00-08.00", "20 00-08 00", atau "20000800"
    const txt = label.filter(w => !/[A-Za-z]{2,}/.test(w.t)).map(w => w.t).join(' ');
    const m = txt.match(/(\d{2})\D{0,2}(\d{2})\s*[-–—]\s*(\d{2})\D{0,2}(\d{2})/);
    if (m) return parseInt(m[1], 10) < 12 ? '08:00-20:00' : '20:00-08:00';
    const w = label.find(x => isTimeWord(x.t));
    return w ? shiftOf(w.t) : null;
  }
  function isTimeWord(t) { return /^[0-9oO][0-9oOsS][:.;]?[0-9oOsS]{2}/.test(t) && t.length >= 5; }
  function shiftOf(t) { return t[0] === '0' || /^[oO]/.test(t) ? '08:00-20:00' : '20:00-08:00'; }

  function matchVendor(raw, used) {
    const r = raw.toUpperCase().replace(/[^A-Z]/g, '');
    if (!r) return null;
    let best = null, bd = 99;
    VENDOR_LIST.forEach(v => {
      let d = lev(r, v);
      if (v.startsWith(r) || r.startsWith(v)) d -= 0.5;
      if (used.indexOf(v) >= 0) d += 0.75; // vendor yang sudah dipakai di blok ini kurang diutamakan
      if (d < bd) { bd = d; best = v; }
    });
    const lim = r.length <= 3 ? 1.5 : 2.5;
    return bd <= lim ? best : r;
  }

  // ---------- Parser utama ----------
  // words: [{text, bbox:{x0,y0,x1,y1}}] dari PaddleOCR. msgDate: Date pesan.
  function parseTable(words, msgDate) {
    const lines = groupLines(words);
    const tables = { gateways: [], grand: null, msgDate: msgDate ? msgDate.toISOString() : null };
    let gw = null, cols = null, block = null;

    function closeBlock(totals) {
      if (!block) return;
      if (!block.rows.length && !totals) { block = null; return; }
      block.totals = totals || null;
      validate(block, cols);
      const cnt = {}; block.rows.forEach(r => { cnt[r.shift] = (cnt[r.shift] || 0) + 1; });
      block.shift = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0] || '';
      if (block.rows.length) gw.blocks.push(block);
      block = null;
    }
    function newBlock() { block = { rows: [], totals: null, mismatch: [] }; }

    lines.forEach(L => {
      const gm = L.text.match(/GATEWAY\s*([A-Za-z0-9]+)/i); // PaddleOCR kadang menghapus spasi: "GATEWAYSBY"
      if (gm) { closeBlock(null); gw = { name: gm[1].toUpperCase(), blocks: [] }; tables.gateways.push(gw); cols = null; newBlock(); return; }
      if (!gw) { if (/total/i.test(L.text)) {} else return; }

      // header hari
      const dws = L.words.map(w => ({ w, d: dayOf(w.t) })).filter(x => x.d);
      if (dws.length >= 3) {
        const cs = dws.map(x => ({ day: x.d, xc: x.w.xc }));
        const gap = cs.length > 1 ? (cs[cs.length - 1].xc - cs[0].xc) / (cs.length - 1) : 100;
        cols = { list: cs, gap, numStart: cs[0].xc - gap * 0.55 };
        return;
      }
      if (!cols) return;

      const label = L.words.filter(w => w.xc < cols.numStart);
      const nums = [];
      L.words.filter(w => w.xc >= cols.numStart).forEach(w => {
        const n = toNumber(w.t); if (n === null) return;
        let best = null, bd = 1e9;
        cols.list.forEach(c => { const dd = Math.abs(c.xc - w.xc); if (dd < bd) { bd = dd; best = c; } });
        if (best && bd <= cols.gap * 0.5) nums.push({ day: best.day, n });
      });

      const labelText = label.map(w => w.t).join(' ');
      // Baris total: "Total Per Hari" (keseluruhan) / "Total <gateway>" / "Subtotal siang|malam"
      if (label.some(w => totalish(w.t))) {
        const g = {}; nums.forEach(x => { g[x.day] = x.n; });
        if (/\bper\b|per\s*hari/i.test(labelText)) tables.grand = g;
        else { closeBlock(g); newBlock(); }
        return;
      }
      const shiftFound = findShift(label);
      const vendorWords = label.filter(w => /[A-Za-z]{2,}/.test(w.t));
      if (!shiftFound && !vendorWords.length) {
        // baris total (oranye) tanpa label
        if (nums.length) { const t = {}; nums.forEach(x => { t[x.day] = x.n; }); closeBlock(t); newBlock(); }
        return;
      }
      if (!block) newBlock();
      const used = block.rows.map(r => r.vendor);
      const vendor = vendorWords.length ? matchVendor(vendorWords.map(w => w.t).join(''), used) : '?';
      const lastShift = block.rows.length ? block.rows[block.rows.length - 1].shift : '';
      const shift = shiftFound || lastShift;
      const vals = {}; nums.forEach(x => { vals[x.day] = x.n; });
      block.rows.push({ vendor, shift, vals, fixed: {} });
    });
    closeBlock(null);
    return tables;
  }

  // Cocokkan jumlah per kolom dengan baris total; perbaiki salah baca yang jelas.
  function validate(block, cols) {
    if (!block.totals) return;
    Object.keys(block.totals).forEach(d => {
      const total = block.totals[d];
      const sum = () => block.rows.reduce((s, r) => s + (r.vals[d] || 0), 0);
      if (sum() === total) return;
      // 1) angka "0" yang sebenarnya "10" (angka 1 hilang)
      const zeros = block.rows.filter(r => r.vals[d] === 0);
      if (zeros.length && total - sum() === 10 * zeros.length) {
        zeros.forEach(r => { r.vals[d] = 10; r.fixed[d] = true; });
      }
      if (sum() === total) return;
      // 2) satu sel yang kurang (mis. "2" seharusnya "20", "9" seharusnya "90")
      const diff = total - sum();
      const cand = block.rows.filter(r => {
        const v = r.vals[d];
        if (v === undefined) return Object.keys(r.vals).length > 0 && diff > 0 && diff % 5 === 0;
        const nv = v + diff;
        return diff > 0 && nv % 5 === 0 && nv !== v && (String(nv).startsWith(String(v)) || String(nv).endsWith(String(v)));
      });
      if (cand.length === 1) { cand[0].vals[d] = (cand[0].vals[d] || 0) + diff; cand[0].fixed[d] = true; }
      if (sum() !== total) block.mismatch.push(d);
    });
  }

  // ---------- Rekap ----------
  function weekdayKey(dateYmd) {
    const [y, m, d] = dateYmd.split('-').map(Number);
    return JS_DAY[new Date(y, m - 1, d).getDay()];
  }

  // tables: [{table, msgDate}] -> teks rekap untuk tanggal tertentu
  function buatRekapGambar(tableList, dateYmd, labelTanggal, vendorFilter) {
    const vf = (vendorFilter || []).map(v => v.toUpperCase().trim()).filter(Boolean);
    const okV = v => !vf.length || vf.indexOf(String(v).toUpperCase()) >= 0;
    const key = weekdayKey(dateYmd);
    const [y, m, d] = dateYmd.split('-').map(Number);
    const target = new Date(y, m - 1, d).getTime();
    const jarak = t => Math.abs(new Date(t.msgDate).getTime() - target);
    // pakai tabel yang pesannya paling dekat dengan tanggal yang dipilih (berapa pun jaraknya)
    const cand = tableList.filter(t => t.msgDate).sort((a, b) => jarak(a) - jarak(b));
    if (!cand.length) return '';
    const seen = {}; let out = '';
    let grandTxt = '', warn = false, fixedAny = false, jauh = null;
    cand.forEach(t => {
      t.table.gateways.forEach(g => {
        if (seen[g.name]) return; seen[g.name] = true;
        if (jarak(t) > 7 * 86400000 && !jauh) jauh = new Date(t.msgDate);
        out += '\n*GATEWAY ' + g.name + '*\n';
        let gtotal = 0, any = false;
        g.blocks.forEach(b => {
          const rows = b.rows.filter(r => r.vals[key] > 0 && okV(r.vendor));
          const sub = rows.reduce((s, r) => s + (r.vals[key] || 0), 0);
          if (!rows.length) return;
          any = true; gtotal += sub;
          const bad = b.mismatch.indexOf(key) >= 0;
          if (bad) warn = true;
          out += 'Shift ' + (b.shift || '?') + ' — total ' + sub + (bad ? ' ⚠️' : '') + '\n';
          rows.forEach(r => { if (r.fixed[key]) fixedAny = true; out += '- ' + r.vendor + ' ' + r.vals[key] + (r.fixed[key] ? '*' : '') + '\n'; });
        });
        if (!any) out += 'Tidak ada kuota' + (vf.length ? ' ' + vf.join(', ') : '') + ' hari ini\n';
        else out += 'Total ' + g.name + ': ' + gtotal + '\n';
      });
      if (!vf.length && !grandTxt && t.table.grand && t.table.grand[key] !== undefined) grandTxt = 'Total per hari (dari gambar): ' + t.table.grand[key];
    });
    if (grandTxt) out += '\n' + grandTxt + '\n';
    if (fixedAny) out += '\n_* dikoreksi otomatis dari baris total_';
    if (jauh) out += '\n_⚠️ tabel ini dari pesan tanggal ' + jauh.getDate() + '/' + (jauh.getMonth() + 1) + '/' + jauh.getFullYear() + ' — pastikan masih berlaku untuk tanggal ini_';
    if (warn) out += '\n_⚠️ jumlah tidak cocok dengan baris total — cek gambar_';
    return out.replace(/^\n+/, '');
  }

  // Rekap semua hari yang ada di tabel (tanggal dihitung dari minggu pesan dikirim)
  function buatRekapSemuaHari(tableList, vendorFilter) {
    const vf = (vendorFilter || []).map(v => v.toUpperCase().trim()).filter(Boolean);
    const okV = v => !vf.length || vf.indexOf(String(v).toUpperCase()) >= 0;
    const urut = ['senin', 'selasa', 'rabu', 'kamis', 'jumat', 'sabtu', 'minggu'];
    const bln = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    const cand = tableList.filter(t => t.msgDate).sort((a, b) => new Date(b.msgDate) - new Date(a.msgDate));
    if (!cand.length) return '';
    const seen = {}; let out = '🖼️ _Kuota dari gambar — semua hari' + (vf.length ? ' (' + vf.join(', ') + ')' : '') + '_\n';
    let fixedAny = false, warn = false, any = false;
    cand.forEach(t => {
      const md = new Date(t.msgDate);
      const mon = new Date(md.getFullYear(), md.getMonth(), md.getDate() - ((md.getDay() + 6) % 7));
      t.table.gateways.forEach(g => {
        if (seen[g.name]) return; seen[g.name] = true;
        out += '\n*GATEWAY ' + g.name + '*\n';
        let adaIsi = false;
        g.blocks.forEach(b => {
          const lines = [];
          urut.forEach((day, i) => {
            const rows = b.rows.filter(r => r.vals[day] > 0 && okV(r.vendor));
            if (!rows.length) return;
            const dt = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + i);
            rows.forEach(r => { if (r.fixed[day]) fixedAny = true; });
            if (b.mismatch.indexOf(day) >= 0) warn = true;
            lines.push('- ' + day[0].toUpperCase() + day.slice(1) + ' ' + dt.getDate() + ' ' + bln[dt.getMonth() + 1] + ': ' +
              rows.map(r => (vf.length === 1 ? '' : r.vendor + ' ') + r.vals[day] + (r.fixed[day] ? '*' : '')).join(', '));
          });
          if (!lines.length) return;
          adaIsi = true; any = true;
          out += 'Shift ' + (b.shift || '?') + '\n' + lines.join('\n') + '\n';
        });
        if (!adaIsi) out += 'Tidak ada kuota' + (vf.length ? ' ' + vf.join(', ') : '') + '\n';
      });
    });
    if (fixedAny) out += '\n_* dikoreksi otomatis dari baris total_';
    if (warn) out += '\n_⚠️ ada jumlah yang tidak cocok dengan baris total — cek gambar_';
    return out;
  }

  // Tabel -> baris datar untuk dikirim ke dashboard (tab Rekap Permintaan).
  // Tanggal tiap kolom hari dihitung dari minggu pesan dikirim (Senin minggu itu + indeks hari), sama seperti "semua hari".
  function flattenKuota(table, msgDateIso) {
    const urut = ['senin', 'selasa', 'rabu', 'kamis', 'jumat', 'sabtu', 'minggu'];
    const md = new Date(msgDateIso || table.msgDate);
    if (isNaN(md.getTime())) return [];
    const mon = new Date(md.getFullYear(), md.getMonth(), md.getDate() - ((md.getDay() + 6) % 7));
    const pad = n => String(n).padStart(2, '0');
    const rows = [];
    (table.gateways || []).forEach(g => g.blocks.forEach(b => b.rows.forEach(r => {
      urut.forEach((day, i) => {
        const v = r.vals[day];
        if (!(v > 0)) return;
        const dt = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + i);
        rows.push({
          gateway: g.name, shift: b.shift || r.shift || '', vendor: String(r.vendor || '?'), hari: day,
          tanggal: dt.getFullYear() + '-' + pad(dt.getMonth() + 1) + '-' + pad(dt.getDate()),
          jumlah: v, dikoreksi: !!r.fixed[day], cocokTotal: b.mismatch.indexOf(day) < 0,
        });
      });
    })));
    return rows;
  }

  const api = { preprocess, parseTable, buatRekapGambar, buatRekapSemuaHari, flattenKuota, VENDORS, setVendors };
  return api;
})(globalThis);
export default _api;
