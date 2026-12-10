// Content script untuk web.whatsapp.com — fitur "Rekap Permintaan".
// Membaca chat permintaan PHL/MP (teks/caption) dan tabel kuota dari gambar (OCR PaddleOCR di halaman offscreen),
// lalu (bila diaktifkan) mengirim jumlahnya ke dashboard Monitoring Center (tab Rekap Permintaan) lewat background.
import P from './parser.js';
import T from './ocrtable.js';

(function () {
  const KEY = 'wa_rekap_items_v1';
  const KEY_T = 'wa_rekap_tables_v1';
  const KEY_V = 'wa_rekap_vendor_v1';
  const KEY_S = 'wa_rekap_synced_v1';   // id -> tanda tangan data yang sudah diserahkan ke antrian kirim
  const KEY_SEND = 'wa_rekap_send_v1';  // kirim ke dashboard? (bawaan: ya)
  let lastOCRText = '';
  const MIN_AUTO_WIDTH = 800;   // thumbnail chat biasanya lebih kecil; gambar penuh lebih besar
  let items = {};               // id -> permintaan teks
  let tables = {};              // id -> {table, msgDate, chat}
  let pendingImgs = {};         // id -> info gambar kecil yang belum dibaca
  let ocrBusy = false;
  let vendorFilter = 'SHELTER'; // vendor yang diambil dari tabel gambar (pisahkan koma, kosong = semua)
  let setStatus = () => {};
  let openPanel = null;         // diisi setelah panel dibuat
  let synced = {};              // id -> tanda tangan terakhir yang sudah dikirim ke background
  let sendEnabled = true;
  let setSync = () => {};
  try {
    chrome.runtime.onMessage.addListener(msg => {
      if (msg && msg.type === 'REKAP_OPEN' && openPanel) openPanel();
    });
  } catch (e) {}

  // ---------- Baca pesan dari DOM ----------
  function parseWaktu(pre) {
    const m = pre.match(/\[(\d{1,2})[.:](\d{2})(?:\s?([AP]M))?,\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\]/i);
    if (!m) return null;
    let h = Number(m[1]);
    if (m[3]) { const pm = /pm/i.test(m[3]); if (pm && h < 12) h += 12; if (!pm && h === 12) h = 0; }
    return new Date(Number(m[6]), Number(m[5]) - 1, Number(m[4]), h, Number(m[2]));
  }
  function chatTitle() {
    const h = document.querySelector('#main header span[title]');
    return h ? h.getAttribute('title') : 'chat';
  }

  function scanDOM() {
    const title = chatTitle();
    let baru = 0;
    document.querySelectorAll('#main div.copyable-text[data-pre-plain-text]').forEach(el => {
      const pre = el.getAttribute('data-pre-plain-text') || '';
      const waktu = parseWaktu(pre);
      if (!waktu) return;
      const textEl = el.querySelector('span.selectable-text');
      const text = textEl ? textEl.innerText : '';
      const row = el.closest('[data-id]') || el.closest('[role="row"]') || el.parentElement;
      const img = row && row.querySelector('img[src^="blob:"], img[src^="data:"]');
      const hasImage = !!img;
      const id = title + '|' + pre + '|' + (text || '').slice(0, 60);

      if (text && !items[id]) {
        const r = P.parsePermintaan(text, waktu, hasImage);
        if (r) {
          const sender = (pre.match(/\]\s*(.*?):\s*$/) || [])[1] || '';
          items[id] = Object.assign(r, { chat: title, pengirim: sender, waktuKirim: waktu.toISOString() });
          baru++;
        }
      }
      // Gambar pada pesan permintaan -> antre OCR
      if (hasImage && items[id] && !tables['img|' + id] && !pendingImgs[id]) {
        if (img.naturalWidth >= MIN_AUTO_WIDTH) queueOCR(id, img, waktu, title);
        else pendingImgs[id] = { chat: title, waktu: waktu.toISOString() };
      }
    });
    if (baru) save();
    return baru;
  }

  // ---------- OCR ----------
  async function imgToDataUrl(img) {
    const blob = await (await fetch(img.src)).blob();
    return new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(blob); });
  }

  const ocrQueue = [];
  function queueOCR(id, img, waktu, title) {
    ocrQueue.push({ id, img, waktu, title });
    pumpOCR();
  }
  async function pumpOCR() {
    if (ocrBusy || !ocrQueue.length) return;
    ocrBusy = true;
    const job = ocrQueue.shift();
    try {
      setStatus('Membaca gambar (PaddleOCR)… pertama kali memuat model ±15 MB, bisa 10–30 detik');
      const dataUrl = await imgToDataUrl(job.img);
      const res = await chrome.runtime.sendMessage({ type: 'OCR', dataUrl });
      if (!res || !res.ok) throw new Error(res && res.error || 'OCR gagal');
      lastOCRText = res.res.text || '';
      const table = T.parseTable(res.res.words, job.waktu);
      const nBaris = table.gateways.reduce((s, g) => s + g.blocks.reduce((a, b) => a + b.rows.length, 0), 0);
      if (nBaris > 0) {
        tables['img|' + job.id] = { table, words: res.res.words, msgDate: job.waktu.toISOString(), chat: job.title };
        saveTables();
        setStatus('Gambar terbaca: ' + table.gateways.length + ' gateway, ' + nBaris + ' baris vendor' +
          (res.res.ms ? ' (' + (res.res.ms / 1000).toFixed(1) + ' dtk)' : ''));
      } else {
        setStatus('Gambar dibaca (' + res.res.words.length + ' kata, ukuran ' + res.res.width + '×' + res.res.height + ') tapi tidak ada tabel kuota yang dikenali. Tekan "Salin teks OCR" lalu kirim ke saya.');
      }
    } catch (e) {
      setStatus('OCR gagal: ' + (e.message || e));
    }
    ocrBusy = false;
    document.dispatchEvent(new CustomEvent('warekap-refresh'));
    pumpOCR();
  }

  // Baca gambar yang sedang dibuka (viewer). Viewer WA menyimpan gambar sebelum/sesudahnya
  // di halaman, jadi yang dipilih adalah gambar yang paling luas TERLIHAT di layar.
  function gambarTerlihat() {
    const vw = window.innerWidth, vh = window.innerHeight;
    return Array.from(document.querySelectorAll('img[src^="blob:"]'))
      .map(img => {
        const r = img.getBoundingClientRect();
        const w = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0));
        const h = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
        const cs = getComputedStyle(img);
        const hidden = cs.visibility === 'hidden' || cs.display === 'none' || parseFloat(cs.opacity) === 0;
        return { img, area: hidden ? 0 : w * h };
      })
      .filter(x => x.area > 20000 && x.img.naturalWidth >= 300)
      .sort((a, b) => b.area - a.area || b.img.naturalWidth - a.img.naturalWidth);
  }
  function bacaGambarTerbuka() {
    const c = gambarTerlihat();
    if (!c.length) {
      setStatus('Tidak ada gambar besar yang terlihat. Klik gambar di chat sampai terbuka besar, lalu tekan tombol ini lagi.');
      return;
    }
    const img = c[0].img;
    const id = 'viewer|' + img.naturalWidth + 'x' + img.naturalHeight + '|' + img.src.slice(-12);
    setStatus('Membaca gambar terlihat (' + img.naturalWidth + '×' + img.naturalHeight + ' px)…');
    queueOCR(id, img, new Date(), chatTitle());
  }

  // ---------- Simpan / muat ----------
  function save() { try { chrome.storage.local.set({ [KEY]: items }); } catch (e) {} queueSync(); }
  function saveTables() { try { chrome.storage.local.set({ [KEY_T]: tables }); } catch (e) {} queueSync(); }
  function load(cb) {
    try {
      chrome.storage.local.get([KEY, KEY_T, KEY_V, KEY_S, KEY_SEND], r => {
        items = r[KEY] || {}; tables = r[KEY_T] || {}; synced = r[KEY_S] || {};
        if (typeof r[KEY_V] === 'string') vendorFilter = r[KEY_V];
        if (typeof r[KEY_SEND] === 'boolean') sendEnabled = r[KEY_SEND];
        cb();
      });
    } catch (e) { cb(); }
  }

  // ---------- Kirim ke dashboard Monitoring Center ----------
  // Hanya data yang berubah sejak kiriman terakhir yang diserahkan ke background; background yang mengantre,
  // mengirim ke server (kunci extension yang sama dengan Monitor Absensi) dan mengulang saat server offline.
  function hash(str) { // FNV-1a 2x32 bit -> id pendek & stabil (tanpa nama/teks chat di id)
    let h1 = 0x811c9dc5, h2 = 0x01000193 ^ str.length;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
      h2 = Math.imul(h2 ^ c, 2246822519) >>> 0;
    }
    return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
  }
  function syncPayload(force) {
    const out = { items: [], kuota: [] }, sig = {};
    Object.keys(items).forEach(id => {
      const i = items[id];
      const rec = {
        id: 'r' + hash(id), chat: i.chat || '', pengirim: i.pengirim || '', waktuKirim: i.waktuKirim || '',
        tanggal: i.tanggal, tanggalEksplisit: !!i.tanggalEksplisit, shift: i.shift || '', jam: i.jam || '',
        qty: i.qty == null ? null : i.qty, jenis: i.jenis || '', project: i.project || '', viaGambar: !!i.viaGambar,
        mentions: (i.mentions || []).slice(0, 10), teks: (i.teks || '').slice(0, 2000),
      };
      const s = hash(JSON.stringify(rec));
      sig[rec.id] = s;
      if (force || synced[rec.id] !== s) out.items.push(rec);
    });
    Object.keys(tables).forEach(id => {
      const t = tables[id];
      if (!t || !t.table) return;
      const rec = { id: 'k' + hash(id), chat: t.chat || '', msgDate: t.msgDate || '', rows: T.flattenKuota(t.table, t.msgDate) };
      const s = hash(JSON.stringify(rec));
      sig[rec.id] = s;
      if (force || synced[rec.id] !== s) out.kuota.push(rec);
    });
    return { out, sig };
  }
  let syncTimer = null;
  function queueSync(force) {
    if (!sendEnabled) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => doSync(force), force ? 0 : 1500);
  }
  async function doSync(force) {
    if (!sendEnabled) return;
    const { out, sig } = syncPayload(force);
    if (!out.items.length && !out.kuota.length) { refreshSync(); return; }
    try {
      const res = await chrome.runtime.sendMessage({ type: 'REKAP_SYNC', payload: out });
      if (res && res.accepted) {
        out.items.forEach(r => { synced[r.id] = sig[r.id]; });
        out.kuota.forEach(r => { synced[r.id] = sig[r.id]; });
        try { chrome.storage.local.set({ [KEY_S]: synced }); } catch (e) {}
      }
      setSync(res && res.status);
    } catch (e) {
      setSync({ state: 'error', message: 'Extension dimuat ulang — muat ulang halaman WhatsApp Web.' });
    }
  }
  async function refreshSync() {
    try { setSync((await chrome.runtime.sendMessage({ type: 'REKAP_SYNC_STATUS' })) || null); } catch (e) {}
  }
  function describeSync(st) {
    if (!sendEnabled) return 'Kirim ke dashboard: mati';
    if (!st) return '';
    const pend = st.pending ? ' · ' + st.pending + ' menunggu' : '';
    switch (st.state) {
      case 'ok': return 'Dashboard: terkirim' + (st.lastSuccessAt ? ' ' + new Date(st.lastSuccessAt).toLocaleTimeString('id-ID') : '') + pend;
      case 'not_configured': return 'Dashboard: belum terhubung — isi kode sambung di popup → Monitor Absensi' + pend;
      case 'unauthorized': return 'Dashboard: kunci extension ditolak' + pend;
      case 'offline': return 'Dashboard: server tidak terjangkau, dicoba lagi otomatis' + pend;
      default: return st.message ? 'Dashboard: ' + st.message + pend : (pend ? 'Dashboard:' + pend : '');
    }
  }

  // ---------- Panel UI ----------
  function buildUI() {
    const btn = document.createElement('button');
    btn.id = 'warekap-btn';
    btn.textContent = 'Rekap';
    document.body.appendChild(btn);

    const panel = document.createElement('div');
    panel.id = 'warekap-panel';
    panel.innerHTML = `
      <div class="wr-head">
        <span class="wr-title">Rekap permintaan</span>
        <button class="wr-x" id="wr-close" aria-label="Tutup">×</button>
      </div>
      <div class="wr-grid">
        <label class="wr-field"><span>Tanggal</span><input type="date" id="wr-date"></label>
        <label class="wr-field"><span>Vendor dari gambar</span><input type="text" id="wr-vendor" placeholder="Semua vendor"></label>
      </div>
      <label class="wr-check wr-inline"><input type="checkbox" id="wr-alldays"> Kuota gambar: tampilkan semua hari</label>
      <div class="wr-meta" id="wr-info"></div>
      <textarea id="wr-out" spellcheck="false" placeholder="Rekap akan muncul di sini"></textarea>
      <div class="wr-status" id="wr-status"></div>
      <div class="wr-meta" id="wr-sync"></div>
      <div class="wr-actions">
        <button class="wr-primary" id="wr-copy">Salin rekap</button>
        <button class="wr-secondary" id="wr-img">Baca gambar</button>
      </div>
      <details class="wr-more">
        <summary>Pengaturan</summary>
        <label class="wr-check"><input type="checkbox" id="wr-allchat"> Semua chat tersimpan</label>
        <label class="wr-check"><input type="checkbox" id="wr-send"> Kirim jumlah permintaan ke dashboard Monitoring Center</label>
        <div class="wr-links">
          <button id="wr-refresh">Perbarui</button>
          <button id="wr-dbg">Salin teks OCR</button>
          <button id="wr-resend">Kirim ulang ke dashboard</button>
          <button id="wr-clear">Hapus data</button>
        </div>
      </details>`;
    document.body.appendChild(panel);

    const $ = id => panel.querySelector('#' + id);
    let dirty = false; // true kalau rekap diedit manual, supaya tidak tertimpa otomatis
    setStatus = s => { $('wr-status').textContent = s; };
    $('wr-date').value = P.ymd(new Date());
    $('wr-vendor').value = vendorFilter;
    $('wr-send').checked = sendEnabled;
    setSync = st => { $('wr-sync').textContent = describeSync(st); };

    function render(force) {
      scanDOM();
      panel.dataset.theme = document.body.classList.contains('dark') ? 'dark' : 'light';
      const title = chatTitle();
      const all = $('wr-allchat').checked;
      const list = Object.values(items).filter(i => all || i.chat === title);
      const tgl = $('wr-date').value;
      const tbls = Object.values(tables).filter(t => all || t.chat === title);
      const gambar = $('wr-alldays').checked
        ? T.buatRekapSemuaHari(tbls, vendorFilter.split(','))
        : T.buatRekapGambar(tbls, tgl, P.labelTanggal, vendorFilter.split(','));
      const teks = P.buatRekap(list, tgl);
      const out = [gambar, teks].filter(Boolean).join('\n\n') || 'Tidak ada permintaan untuk ' + P.labelTanggal(tgl);
      if (force || !dirty) { $('wr-out').value = out; dirty = false; }
      const kecil = Object.keys(pendingImgs).length;
      $('wr-info').textContent = list.length + ' permintaan teks · ' + tbls.length + ' gambar terbaca' +
        (all ? ' · semua chat' : '') +
        (kecil && !tbls.length ? ' · buka gambarnya lalu tekan "Baca gambar"' : '');
    }

    btn.onclick = () => { panel.classList.toggle('open'); render(); refreshSync(); };
    openPanel = () => { panel.classList.add('open'); render(true); refreshSync(); };
    $('wr-close').onclick = () => panel.classList.remove('open');
    $('wr-date').onchange = () => render(true);
    $('wr-allchat').onchange = () => render(true);
    $('wr-alldays').onchange = () => render(true);
    $('wr-out').oninput = () => { dirty = true; };
    $('wr-refresh').onclick = () => render(true);
    $('wr-img').onclick = bacaGambarTerbuka;
    $('wr-dbg').onclick = () => { navigator.clipboard.writeText(lastOCRText || '(belum ada hasil OCR)'); setStatus('Teks OCR terakhir disalin.'); };
    $('wr-vendor').onchange = () => { vendorFilter = $('wr-vendor').value; try { chrome.storage.local.set({ [KEY_V]: vendorFilter }); } catch (e) {} render(true); };
    $('wr-send').onchange = () => {
      sendEnabled = $('wr-send').checked;
      try { chrome.storage.local.set({ [KEY_SEND]: sendEnabled }); } catch (e) {}
      if (sendEnabled) queueSync(); else setSync(null);
    };
    $('wr-resend').onclick = () => { if (!sendEnabled) { setStatus('Aktifkan dulu "Kirim jumlah permintaan ke dashboard".'); return; } setStatus('Mengirim ulang semua rekap ke dashboard…'); queueSync(true); };
    // "Hapus data" hanya menghapus data di browser ini; data yang sudah terkirim tetap ada di dashboard.
    $('wr-clear').onclick = () => { items = {}; tables = {}; pendingImgs = {}; synced = {}; save(); saveTables(); try { chrome.storage.local.set({ [KEY_S]: {} }); } catch (e) {} setStatus('Data di browser ini dihapus (data di dashboard tidak ikut terhapus).'); render(true); };
    $('wr-copy').onclick = () => {
      navigator.clipboard.writeText($('wr-out').value);
      $('wr-copy').textContent = 'Tersalin';
      setTimeout(() => ($('wr-copy').textContent = 'Salin rekap'), 1200);
    };
    document.addEventListener('warekap-refresh', () => render());

    // Rekap diperbarui otomatis saat pesan baru masuk
    const mo = new MutationObserver(() => {
      clearTimeout(mo._t);
      mo._t = setTimeout(() => { if (scanDOM() && panel.classList.contains('open')) render(); }, 600);
    });
    mo.observe(document.body, { childList: true, subtree: true });
  }

  load(() => {
    const wait = setInterval(() => {
      if (document.querySelector('#app')) { clearInterval(wait); buildUI(); queueSync(); }
    }, 1000);
  });
})();
