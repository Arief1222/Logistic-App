/* V62 — Absen WA: foto absen dari grup WhatsApp (extension Chrome) → absensi proyek SCM / Gateway.
   Dimuat setelah app.js, v59.js, v60-ocr.js; memakai api(), esc(), uiToast(), JobUI (lingkup global dashboard).
   Modul memanggil v62AbsenWa.mount(host, adapter) setelah tiap render. Adaptor sama dengan Absen OCR (V60) ditambah:
     start, end        periode proyek (YYYY-MM-DD)
   roster() boleh menyertakan nik & tipe; apply(tanggal, rows) menulis absensi modul (rows: karyawan_id, nama_match, status "H", jam).
   2.0.2: tab seperti extension WA Tools — Ringkasan · Foto absen · Teks · Lainnya · Rekap permintaan
   (parser rekap: rekap-ocrtable.js & rekap-permintaan.js, salinan extension-absen-wa/utils/rekap). */
(function () {
  "use strict";
  const enc = encodeURIComponent;
  const E = (v) => (typeof esc === "function" ? esc(v) : String(v ?? "").replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";"));
  const toast = (m, k = "ok") => (typeof uiToast === "function" ? uiToast(m, k, 6000) : console.log(m));
  const BASE = "/api/v1/absen-wa";
  const PAGE = 30;
  const STATE = {};
  const ST = {
    cocok: ["Cocok", "ok"], mirip: ["Mirip — cek", "warn"], kembar: ["Nama kembar", "warn"], tidak_ketemu: ["Tidak ketemu", "bad"],
    kosong: ["Caption kosong", "bad"], luar_periode: ["Luar periode", "mut"], tanpa_tanggal: ["Tanpa tanggal", "bad"], sudah: ["Sudah dimasukkan", "mut"],
  };
  const OCR = { pending: "stempel belum dibaca", selesai: "stempel terbaca", tanpa_stempel: "tanpa stempel", gagal: "stempel gagal dibaca" };

  const CSS = `.aw{--c:var(--card,var(--surface,#fff));--f:var(--fg,var(--ink,#1c2530));--m:var(--mut,var(--muted,#687991));--b:var(--bd,var(--line,#dce3ec));
  --s:var(--sl,var(--soft,#f1f5f9));--d:var(--dk,#17365d);color:var(--f)}
  .aw .awc{background:var(--c);border:1px solid var(--b);border-radius:12px;padding:14px;margin-bottom:12px}
  .aw h2{margin:0 0 6px;font-size:16px}.aw h3{margin:10px 0 6px;font-size:14px}.aw .m{color:var(--m);font-size:12.5px;margin:4px 0}
  .aw .r{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.aw .sp{flex:1}
  .aw .bad{background:#fdecec;color:#8a1f1f;border-radius:8px;padding:8px 10px;margin-top:8px;white-space:pre-line}
  .aw .info{background:#e8f1fb;color:#1d4a7a;border-radius:8px;padding:8px 10px;margin-top:8px;white-space:pre-line}
  .aw .warn{background:#fff6d6;color:#7a5a00;border-radius:8px;padding:8px 10px;margin:6px 0}
  .aw .chips{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}.aw .chip{border:1px solid var(--b);border-radius:999px;padding:3px 10px;font-size:12px;cursor:pointer;background:var(--c)}
  .aw .chip.on{border-color:var(--d);box-shadow:0 0 0 2px var(--s);font-weight:600}
  .aw table{border-collapse:collapse;width:100%;font-size:12.5px}.aw th,.aw td{border-bottom:1px solid var(--b);padding:5px;text-align:left;vertical-align:top}
  .aw td.c,.aw th.c{text-align:center}.aw .tw{overflow:auto}
  .aw .th{width:76px;height:76px;object-fit:cover;border-radius:6px;cursor:zoom-in;background:var(--s);display:block}
  .aw .ph{width:76px;height:76px;border-radius:6px;background:var(--s)}
  .aw .cap{min-width:190px;max-width:260px;white-space:pre-line;word-break:break-word}
  .aw td.kw{min-width:200px;max-width:270px;white-space:normal!important}.aw td.kw small{white-space:normal!important}.aw td.ac{white-space:nowrap;width:1%}.aw td.ac button{padding:4px 9px;font-size:12px}.aw small{color:var(--m)}
  .aw .b{display:inline-block;border-radius:6px;padding:1px 7px;font-size:11.5px;font-weight:600;white-space:nowrap}
  .aw .b.ok{background:#c5dfb4;color:#12301f}.aw .b.warn{background:#fbe5b5;color:#5a3d00}.aw .b.bad{background:#f6cccc;color:#6b1414}.aw .b.mut{background:var(--s);color:var(--m)}
  .aw select{max-width:230px}.aw input[type=date]{max-width:150px}.aw input[type=time]{max-width:125px}
  .aw tr.sel td{background:var(--s)}.aw code{font-size:12px;word-break:break-all}
  .aw .keybox{background:#0f2a44;color:#fff;border-radius:8px;padding:10px;margin:8px 0;font-family:ui-monospace,monospace;word-break:break-all}
  .aw .conn{border:1px solid #c9d6e6;background:#f5f8fc;border-radius:10px;padding:12px;margin:8px 0}
  .aw .conn.new{border-color:#86c5a4;background:#f0faf4}
  .aw .cf{display:grid;grid-template-columns:120px minmax(0,1fr) auto;gap:8px;align-items:center;margin:6px 0}
  .aw .cf>span{font-size:12px;color:#5b6b80;font-weight:600}
  .aw .cf code{display:block;background:#0f2a44;color:#fff;border-radius:6px;padding:7px 9px;font-family:ui-monospace,monospace;font-size:12px;word-break:break-all;user-select:all}
  .aw .cf button{white-space:nowrap}
  @media(max-width:640px){.aw .cf{grid-template-columns:1fr auto}.aw .cf>span{grid-column:1/-1}}
  .aw ol{margin:6px 0 6px 18px;padding:0;font-size:12.5px}.aw ol li{margin:2px 0}
  .aw .lb{position:fixed;inset:0;background:#000c;z-index:9999;display:grid;place-items:center;cursor:zoom-out}.aw .lb img{max-width:96vw;max-height:96vh}
  .aw .tabs{display:flex;gap:2px;flex-wrap:wrap;border-bottom:1px solid var(--b);margin:0 0 12px}
  .aw .tabs button{border:0;border-bottom:2px solid transparent;background:none;border-radius:0;padding:8px 12px;font-weight:600;color:var(--m);cursor:pointer}
  .aw .tabs button.on{color:var(--f);border-bottom-color:var(--d)}.aw .tabs .n{display:inline-block;min-width:18px;margin-left:5px;padding:0 6px;border-radius:999px;background:var(--s);font-size:11px;color:var(--m)}
  .aw .kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin:8px 0}
  .aw .kpi{border:1px solid var(--b);border-radius:10px;padding:10px}.aw .kpi b{display:block;font-size:20px}.aw .kpi span{font-size:12px;color:var(--m)}
  .aw .exts{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:10px;align-items:start}
  .aw .ext{border:1px solid var(--b);border-radius:10px;padding:12px}.aw .ext h4{margin:0 0 2px;font-size:14px;display:flex;gap:8px;align-items:center}
  .aw .ext dl{display:grid;grid-template-columns:auto minmax(0,1fr);gap:3px 10px;margin:8px 0 0;font-size:12.5px}.aw .ext dt{color:var(--m)}.aw .ext dd{margin:0;word-break:break-word}
  .aw .dot{width:8px;height:8px;border-radius:50%;display:inline-block;background:#9aa7b6}.aw .dot.on{background:#1e9e5a}
  .aw .drop{border:2px dashed var(--b);border-radius:12px;padding:18px;text-align:center;cursor:pointer;color:var(--m);transition:background .12s,border-color .12s}
  .aw .drop b{color:var(--f)}.aw .drop.on{border-color:#1e9e5a;background:#eaf7ef}.aw .drop:hover{border-color:var(--m)}
  .aw textarea{width:100%;box-sizing:border-box;font:12.5px/1.45 ui-monospace,monospace;border:1px solid var(--b);border-radius:8px;padding:8px}
  .aw .rk2{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px}@media(max-width:900px){.aw .rk2{grid-template-columns:1fr}}
  .aw .msg{max-width:520px;white-space:pre-line;word-break:break-word}.aw td.nw{white-space:nowrap}
  .aw details.tb summary{cursor:pointer}.aw details.tb table{margin-top:6px;font-size:12px}`;
  const TABS = [["ringkasan", "Ringkasan"], ["foto", "Foto absen"], ["teks", "Teks"], ["lainnya", "Lainnya"], ["rekap", "Rekap permintaan"]];
  const RK_ST = { baru: ["Baru", "warn"], diproses: ["Diproses", "mut"], selesai: ["Selesai", "ok"], abaikan: ["Abaikan", "mut"] };
  const KIND = { document: "Dokumen", video: "Video", audio: "Audio", other: "Lainnya", text: "Teks", photo: "Foto" };
  const R_TXT = () => window.WARekapText;
  const R_TBL = () => window.WARekapTable;
  const fmtDT = (iso) => (iso ? new Date(iso).toLocaleString("id-ID", { dateStyle: "short", timeStyle: "short" }) : "—");
  const ago = (iso) => {
    if (!iso) return "belum pernah";
    const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    return m < 1 ? "baru saja" : m < 60 ? `${m} menit lalu` : m < 1440 ? `${Math.round(m / 60)} jam lalu` : `${Math.round(m / 1440)} hari lalu`;
  };
  const savedTab = () => {
    try {
      return localStorage.getItem("awTab") || "ringkasan";
    } catch (e) {
      return "ringkasan";
    }
  };

  function st(a) {
    return (STATE[a.key] ||= { loaded: false, status: null, pv: null, edits: {}, sel: new Set(), f: { st: "", tanggal: "", group: "", done: false },
      page: 0, blobs: {}, busy: "", error: "", info: "", result: "", prog: "", zoom: "", keys: null, sites: [], showKeys: false, newKey: null,
      tab: savedTab(), ext: null, msgs: {}, rk: null });
  }
  const J = (body, method = "POST") => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
  const json = async (path, opts) => (await api(path, opts)).json();
  const roster = (a) => (a.roster() || []).filter((k) => k && k.id && k.nama);
  const rName = (a, id) => (roster(a).find((k) => k.id === id) || {}).nama || "";

  async function loadPreview(a, S) {
    const body = { module: a.module, scope: a.scope || "", site: a.site || "", start: a.start, end: a.end, roster: roster(a),
      include_done: S.f.done, group: S.f.group };
    S.pv = await json(`${BASE}/preview`, J(body));
    const keep = new Set();
    for (const it of S.pv.items) {
      if (!S.edits[it.id]) {
        S.edits[it.id] = { k: it.karyawan_id || "", t: it.tanggal || "", j: it.jam || "" };
        if (it.status === "cocok" && it.karyawan_id && it.tanggal >= a.start && it.tanggal <= a.end && !it.sudah_ada) S.sel.add(it.id);
      }
      keep.add(it.id);
    }
    for (const id of [...S.sel]) if (!keep.has(id)) S.sel.delete(id);
  }
  async function loadAll(a, S) {
    S.status = await json(`${BASE}/status`);
    await loadPreview(a, S);
    S.loaded = true;
  }
  async function loadKeys(S) {
    S.keys = (await json(`${BASE}/keys`)).items || [];
    try {
      S.sites = ((await json("/api/v1/shelter/employee-sites")).items || []).map((x) => x.name);
    } catch (e) {
      S.sites = [];
    }
  }
  // ------------------------------------------------------------------ 2.0.2: tab seperti extension
  function msgState(a, S, kind) {
    return (S.msgs[kind] ||= { from: a.start, to: a.end, group: "", q: "", page: 0, data: null });
  }
  async function loadMsgs(a, S, kind) {
    const M = msgState(a, S, kind);
    const qs = new URLSearchParams({ kind, date_from: M.from || "", date_to: M.to || "", group: M.group, q: M.q, limit: "100", offset: String(M.page * 100) });
    M.data = await json(`${BASE}/messages?${qs}`);
  }
  function rkState(a, S) {
    if (!S.rk) {
      const today = new Date();
      const besok = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
      const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      S.rk = { f: { from: a.start, to: a.end, chat: "", status: "", q: "" }, data: null, sel: new Set(), date: ymd(besok), vendor: "SHELTER",
        alldays: false, paste: "", drag: false, msg: "", out: null };
    }
    return S.rk;
  }
  async function loadRekap(a, S) {
    const R = rkState(a, S);
    const qs = new URLSearchParams({ date_from: R.f.from || "", date_to: R.f.to || "", chat: R.f.chat, status: R.f.status, q: R.f.q });
    R.data = await json(`${BASE}/rekap?${qs}`);
    const keep = new Set(R.data.items.map((x) => x.id));
    for (const id of [...R.sel]) if (!keep.has(id)) R.sel.delete(id);
    R.out = null;
  }
  async function loadTab(a, S) {
    if (S.tab === "ringkasan") {
      S.status = await json(`${BASE}/status`);
      S.ext = (await json(`${BASE}/extensions`)).items || [];
    } else if (S.tab === "teks") await loadMsgs(a, S, "text");
    else if (S.tab === "lainnya") await loadMsgs(a, S, "lainnya");
    else if (S.tab === "rekap") await loadRekap(a, S);
  }
  const needsLoad = (S) =>
    (S.tab === "ringkasan" && !S.ext) || (S.tab === "teks" && !(S.msgs.text || {}).data) ||
    (S.tab === "lainnya" && !(S.msgs.lainnya || {}).data) || (S.tab === "rekap" && !(S.rk && S.rk.data));

  async function run(a, S, host, label, fn) {
    S.busy = label;
    S.error = S.info = "";
    paint(host, a);
    try {
      await fn();
    } catch (e) {
      S.error = (e && e.message) || String(e);
    } finally {
      S.busy = "";
      S.prog = "";
      paint(host, a);
    }
  }

  function visible(a, S) {
    const items = (S.pv && S.pv.items) || [];
    return items.filter((it) => (!S.f.st || it.status === S.f.st) && (!S.f.tanggal || (S.edits[it.id] || {}).t === S.f.tanggal));
  }

  async function thumbs(host, a, S) {
    const rows = visible(a, S).slice(S.page * PAGE, S.page * PAGE + PAGE);
    for (const it of rows) {
      if (S.blobs[it.id]) continue;
      try {
        S.blobs[it.id] = URL.createObjectURL(await (await api(it.photo_url)).blob());
      } catch (e) {
        S.blobs[it.id] = "x";
      }
      const img = host.querySelector(`[data-ph="${it.id}"]`);
      if (img && S.blobs[it.id] !== "x") img.outerHTML = `<img class="th" data-zoom="${E(it.id)}" src="${S.blobs[it.id]}" alt="Foto absen">`;
    }
  }


  const serverUrl = (S) => String((S.newKey && S.newKey.server) || (S.status && S.status.server_url) || location.origin).replace(/\/+$/, "");
  function connHTML(S) {
    const k = S.newKey;
    return `<div class="conn new"><b>Kunci "${E(k.name)}" dibuat${k.site ? ` untuk site ${E(k.site)}` : ""}.</b>
      <div class="cf"><span>Kode sambung</span><code>${E(k.connect_code || "")}</code><button class="p" data-copy="code">Salin kode sambung</button></div>
      <div class="cf"><span>Alamat server</span><code>${E(serverUrl(S))}</code><button data-copy="server">Salin</button></div>
      <div class="cf"><span>Kunci (token)</span><code>${E(k.key)}</code><button data-copy="key">Salin</button></div>
      <div class="r"><button data-copy="all">Salin alamat + kunci</button><span class="m">Salin sekarang — demi keamanan kunci tidak bisa ditampilkan lagi. Lupa? Buat kunci baru lalu cabut yang lama.</span></div></div>`;
  }
  function copyText(text, label) {
    const done = () => toast(label + " disalin."),
      fail = () => {
        try {
          const ta = document.createElement("textarea");
          ta.value = text;
          ta.style.cssText = "position:fixed;opacity:0";
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          ta.remove();
          done();
        } catch {
          toast("Salin manual dari kotak di atas.", "warn");
        }
      };
    navigator.clipboard && window.isSecureContext ? navigator.clipboard.writeText(text).then(done, fail) : fail();
  }

  function keysHTML(a, S) {
    if (!S.status || !S.status.is_owner) return "";
    if (!S.showKeys) return `<button data-keys>Kunci extension &amp; cara pasang ▾</button>`;
    const keys = S.keys || [];
    const siteOpts = ['<option value="">(semua site)</option>']
      .concat(S.sites.map((s) => `<option ${s.toLowerCase() === String((S.pv && S.pv.site) || a.site || "").toLowerCase() ? "selected" : ""}>${E(s)}</option>`))
      .join("");
    return `<button data-keys>Tutup pengaturan extension ▴</button>
    <h3>Cara memasang extension (sekali per komputer)</h3>
    <ol><li>${S.status.extension_available ? '<a href="#" data-dlext>Unduh extension (.zip)</a>' : "Paket extension belum ada di server (folder <code>backend/static/extension</code>)."} lalu ekstrak.</li>
    <li>Di Chrome buka <code>chrome://extensions</code> → aktifkan <b>Mode pengembang</b> → <b>Muat yang belum dibuka</b> → pilih folder hasil ekstrak.</li>
    <li>Buat kunci di bawah, lalu klik <b>Salin kode sambung</b>. Klik ikon extension → tempel di kotak <b>Kode sambung</b> → <b>Simpan &amp; tes</b>.
      (Bisa juga isi manual: <b>Alamat server</b> dan <b>Kunci</b> masing-masing disalin dari kotak hijau.)</li>
    <li>Buka WhatsApp Web, buka grup absen → di extension klik <b>Pakai chat yang dibuka</b> → <b>Simpan</b> → <b>Start Monitoring</b>. Gulir ke atas untuk mengambil pesan lama.</li></ol>
    <h3>Alamat server</h3>
    <div class="conn"><div class="cf"><span>Alamat server</span><code>${E(serverUrl(S))}</code><button data-copy="server">Salin</button></div>
    <p class="m" style="margin:4px 0 0">Alamat ini diisi di extension. ${/^http:\/\//.test(serverUrl(S)) && !/localhost|127\.0\.0\.1/.test(serverUrl(S)) ? '<b style="color:#93600b">Masih http — pasang domain + HTTPS (lihat panduan Oracle Cloud) supaya kunci & foto terkirim terenkripsi.</b>' : ""}</p></div>
    <h3>Kunci extension</h3>
    <p class="m">Kunci diikat ke satu site (disarankan): foto yang dikirim hanya terlihat oleh akun site itu. Teks kunci hanya tampil sekali.</p>
    <div class="r"><input data-kname placeholder="Nama kunci, mis. HP admin GW SUB" style="min-width:240px"><select data-ksite>${siteOpts}</select>
    <button class="p" data-kcreate ${S.busy ? "disabled" : ""}>Buat kunci</button></div>
    ${S.newKey ? connHTML(S) : ""}
    <div class="tw"><table><thead><tr><th>Nama</th><th>Site</th><th>Awalan</th><th>Dipakai terakhir</th><th>Grup terakhir</th><th class="c">Pesan</th><th></th></tr></thead><tbody>
    ${keys.map((k) => `<tr><td>${E(k.name)}</td><td>${E(k.site || "semua")}</td><td><code>${E(k.prefix)}…</code></td><td>${E((k.last_used_at || "").slice(0, 16).replace("T", " ") || "—")}</td>
      <td>${E(k.last_group || "—")}</td><td class="c">${k.messages}</td><td>${k.revoked_at ? '<span class="b mut">dicabut</span>' : `<button data-krev="${E(k.id)}">Cabut</button>`}</td></tr>`).join("") ||
      '<tr><td colspan="7" class="m">Belum ada kunci.</td></tr>'}</tbody></table></div>`;
  }

  function rowHTML(a, S, it) {
    const ed = S.edits[it.id] || { k: "", t: "", j: "" },
      done = it.status === "sudah",
      [lbl, tone] = ST[it.status] || [it.status, "mut"],
      cands = it.candidates || [],
      candIds = new Set(cands.map((c) => c.id)),
      opts = ['<option value="">(pilih karyawan)</option>']
        .concat(cands.length ? [`<optgroup label="Kandidat">${cands.map((c) => `<option value="${E(c.id)}" ${c.id === ed.k ? "selected" : ""}>★ ${E(c.nama)} (${Math.round(c.score * 100)}%)</option>`).join("")}</optgroup>`] : [])
        .concat([`<optgroup label="Semua karyawan proyek">${roster(a)
          .filter((k) => !candIds.has(k.id))
          .map((k) => `<option value="${E(k.id)}" ${k.id === ed.k ? "selected" : ""}>${E(k.nama)}${k.nik ? " · " + E(String(k.nik).slice(-4)) : ""}</option>`).join("")}</optgroup>`])
        .join(""),
      bad = ed.t && a.dateError(ed.t);
    return `<tr class="${S.sel.has(it.id) ? "sel" : ""}">
      <td class="c">${done ? "" : `<input type="checkbox" data-sel="${E(it.id)}" ${S.sel.has(it.id) ? "checked" : ""}>`}</td>
      <td>${S.blobs[it.id] && S.blobs[it.id] !== "x" ? `<img class="th" data-zoom="${E(it.id)}" src="${S.blobs[it.id]}" alt="Foto absen">` : `<div class="ph" data-ph="${E(it.id)}"></div>`}</td>
      <td class="cap"><b>${E(it.caption || "(tanpa caption)")}</b><br><small>${E(it.sender || "")}${it.group ? " · " + E(it.group) : ""}</small><br>
        <small>Dikirim ${E(it.sent_date || "?")} ${E(it.sent_time || "")} · ${E(OCR[it.ocr_status] || "")}${it.photo_date ? " " + E(it.photo_date) : ""}</small></td>
      <td>${done ? E(ed.t) : `<input type="date" data-t="${E(it.id)}" value="${E(ed.t)}" min="${E(a.start)}" max="${E(a.end)}">`}<br>
        <small>${it.sumber_tanggal === "foto" ? "dari stempel foto" : it.sumber_tanggal === "kirim" ? "dari waktu kirim" : ""}</small>
        ${bad ? `<br><small style="color:#8a1f1f">di luar periode</small>` : ""}</td>
      <td>${done ? E(ed.j) : `<input type="time" data-j="${E(it.id)}" value="${E(ed.j)}">`}</td>
      <td class="kw">${done ? "" : `<select data-k="${E(it.id)}">${opts}</select>`}<br><span class="b ${tone}">${E(lbl)}</span>
        ${(it.notes || []).map((n) => `<br><small>${E(n)}</small>`).join("")}</td>
      <td class="ac">${done ? `<button data-unlink="${E(it.id)}" title="Lepas tanda sudah dimasukkan (absensi di modul tidak diubah)">Lepas tanda</button>` : `<button data-ign="${E(it.id)}" title="Bukan foto absen">Abaikan</button>`}</td></tr>`;
  }

  function html(a, S) {
    const s = S.status || {},
      tess = s.tesseract || {},
      pv = S.pv || { items: [], summary: {}, total: 0, groups: [] },
      vis = visible(a, S),
      pages = Math.max(1, Math.ceil(vis.length / PAGE)),
      page = Math.min(S.page, pages - 1),
      dis = S.busy ? "disabled" : "",
      dates = [...new Set(pv.items.map((it) => (S.edits[it.id] || {}).t).filter(Boolean))].sort(),
      chips = [["", `Semua (${pv.items.length})`]].concat(Object.keys(ST).filter((k) => pv.summary[k]).map((k) => [k, `${ST[k][0]} (${pv.summary[k]})`]));
    const counts = s.counts || {};
    const nOther = Object.keys(counts).filter((k) => k !== "photo" && k !== "text").reduce((x, k) => x + counts[k], 0);
    const nums = { foto: pv.total || (pv.items || []).length, teks: counts.text || 0, lainnya: nOther,
      rekap: S.rk && S.rk.data ? S.rk.data.total : null, ringkasan: S.ext ? S.ext.length : null };
    const tabsHTML = `<div class="tabs" role="tablist">${TABS.map(([k, l]) => `<button role="tab" data-tab="${k}" class="${S.tab === k ? "on" : ""}">${E(l)}${
      nums[k] != null ? `<span class="n">${E(nums[k])}</span>` : ""}</button>`).join("")}</div>`;
    const flash = `${S.error ? `<div class="bad">${E(S.error)}</div>` : ""}${S.info ? `<div class="info">${E(S.info)}</div>` : ""}`;
    let body;
    if (S.tab === "ringkasan") body = ringkasanHTML(a, S) + flash;
    else if (S.tab === "teks") body = msgsHTML(a, S, "text") + flash;
    else if (S.tab === "lainnya") body = msgsHTML(a, S, "lainnya") + flash;
    else if (S.tab === "rekap") body = rekapHTML(a, S) + flash;
    else body = null;
    return `<style>${CSS}</style><div class="aw">
    <div class="awc"><div class="r"><h2>Absen WA — data dari extension WA Tools</h2><span class="sp"></span>${S.showKeys ? "" : keysHTML(a, S)}</div>
      <p class="m">Extension WA Tools di WhatsApp Web mengirim foto absen (caption = nama), pesan, dan rekap permintaan ke server. Tanggal & jam masuk diambil dari stempel waktu di foto
      (bila terbaca), selain itu dari waktu kirim. Periode proyek: <b>${E(a.start)} s.d. ${E(a.end)}</b>${S.pv && S.pv.site ? ` · site <b>${E(S.pv.site)}</b>` : ""}.</p>
      <p class="m">Foto terakhir diterima: <b>${E((s.last_received || "").slice(0, 16).replace("T", " ") || "belum ada")}</b> · ${s.active_keys ?? 0} kunci aktif · foto disimpan ${E(s.retention_days ?? 120)} hari.</p>
      ${tess.installed === false ? `<div class="warn">${E(tess.message)} Tanggal & jam akan memakai waktu kirim WhatsApp.</div>` : ""}
      ${S.showKeys ? `<div style="margin-top:8px">${keysHTML(a, S)}</div>${S.error ? `<div class="bad">${E(S.error)}</div>` : ""}` : ""}</div>
    ${tabsHTML}${S.busy && body !== null ? `<p class="m">${E(S.busy)}…</p>` : ""}
    ${body !== null ? body + "</div>" : `
    <div class="awc"><div class="r"><h2>Foto absen periode ini</h2><span class="sp"></span>
      <button data-ocr ${S.busy || !pv.ocr_pending || tess.installed === false ? "disabled" : ""}>Baca stempel foto (${pv.ocr_pending || 0} belum)</button>
      <button data-reload ${dis}>Muat ulang</button></div>
      <div class="r"><label class="m">Tanggal <select data-ftgl><option value="">semua</option>${dates.map((d) => `<option ${d === S.f.tanggal ? "selected" : ""}>${E(d)}</option>`).join("")}</select></label>
      ${pv.groups && pv.groups.length > 1 ? `<label class="m">Grup <select data-fgrp><option value="">semua</option>${pv.groups.map((g) => `<option ${g === S.f.group ? "selected" : ""}>${E(g)}</option>`).join("")}</select></label>` : ""}
      <label class="m"><input type="checkbox" data-fdone ${S.f.done ? "checked" : ""}> tampilkan yang sudah dimasukkan</label></div>
      <div class="chips">${chips.map(([k, l]) => `<span class="chip ${S.f.st === k ? "on" : ""}" data-fst="${E(k)}">${E(l)}</span>`).join("")}</div>
      <div data-prog>${S.prog || ""}</div>
      ${S.error ? `<div class="bad">${E(S.error)}</div>` : ""}${S.info ? `<div class="info">${E(S.info)}</div>` : ""}${S.result ? `<div class="info">${S.result}</div>` : ""}
      ${pv.truncated ? `<div class="warn">Ditampilkan ${pv.items.length} dari ${pv.total} foto. Pilih tanggal untuk mempersempit.</div>` : ""}
      ${!S.loaded ? '<p class="m">Memuat…</p>' : !vis.length ? '<p class="m">Tidak ada foto absen untuk filter ini. Pastikan extension sudah berjalan di grup absen dan kuncinya untuk site ini.</p>' : `
      <div class="r" style="margin:6px 0"><label class="m"><input type="checkbox" data-allpg> pilih semua di halaman ini</label><span class="sp"></span>
        <b class="m">${S.sel.size} dipilih</b><button class="p" data-apply ${S.busy || !S.sel.size ? "disabled" : ""}>✓ Masukkan ke absensi (${S.sel.size})</button></div>
      <div class="tw"><table><thead><tr><th></th><th>Foto</th><th>Caption &amp; pengirim</th><th>Tanggal</th><th>Jam masuk</th><th>Karyawan</th><th></th></tr></thead>
      <tbody>${vis.slice(page * PAGE, page * PAGE + PAGE).map((it) => rowHTML(a, S, it)).join("")}</tbody></table></div>
      <div class="r" style="margin-top:8px"><button data-pg="-1" ${page <= 0 ? "disabled" : ""}>◀</button><span class="m">Halaman ${page + 1} dari ${pages} · ${vis.length} foto</span>
      <button data-pg="1" ${page >= pages - 1 ? "disabled" : ""}>▶</button><span class="sp"></span><span class="m">Status hadir (H) ditulis ke absensi modul; jam masuk ikut dicatat di Gateway.</span></div>`}
    </div>${S.zoom && S.blobs[S.zoom] && S.blobs[S.zoom] !== "x" ? `<div class="lb" data-lb><img src="${S.blobs[S.zoom]}" alt=""></div>` : ""}</div>`}`;
  }

  // ------------------------------------------------------------------ Ringkasan (seperti tab Ringkasan extension)
  function ringkasanHTML(a, S) {
    const s = S.status || {},
      c = s.counts || {},
      ocr = s.ocr || s.tesseract || {},
      ext = S.ext || [];
    const other = Object.keys(c).filter((k) => k !== "photo" && k !== "text").reduce((x, k) => x + c[k], 0);
    const WA = { ready: "Terhubung", qr: "Belum login (QR)", loading: "Memuat", unknown: "Tidak dikenali", closed: "Tab ditutup" };
    const lastAt = (x) => (x.status_at ? new Date(x.status_at).getTime() : 0);
    const cards = [...ext].sort((p, q) => lastAt(q) - lastAt(p) || String(p.name).localeCompare(String(q.name))).map((x) => {
      const st = x.status || {},
        on = x.status_at && Date.now() - new Date(x.status_at).getTime() < 3 * 60000;
      const row = (k, v) => `<dt>${E(k)}</dt><dd>${v}</dd>`;
      return `<div class="ext"><h4><span class="dot ${on ? "on" : ""}" title="${on ? "Aktif" : "Tidak aktif"}"></span>${E(x.name)}
        <small>${x.site ? "site " + E(x.site) : "semua site"}${st.version ? " · v" + E(st.version) : ""}</small></h4>
        <small>${x.status_at ? (on ? "Aktif · lapor " : "Terakhir lapor ") + E(ago(x.status_at)) : "Belum pernah melapor (extension versi lama atau belum dipakai)"}</small>
        ${x.status_at ? `<dl>${row("Grup dipantau", E(st.group || "—"))}${row("Chat dibuka", E(st.active_chat || "—"))}
        ${row("WhatsApp Web", E(WA[st.wa_state] || st.wa_state || "—"))}
        ${row("Monitoring", st.monitoring === "running" ? '<span class="b ok">Berjalan</span>' : '<span class="b mut">Berhenti</span>')}
        ${row("Antrian kirim", `${E(st.pending || 0)} menunggu${st.rejected ? ` · <span class="b bad">${E(st.rejected)} ditolak</span>` : ""}`)}
        ${row("Terkirim (sesi ini)", E(st.sent_session || 0))}${row("Terakhir berhasil", E(st.last_success_at ? fmtDT(st.last_success_at) : "—"))}
        ${row("Dibaca di extension", `${E(st.photos || 0)} foto · ${E(st.texts || 0)} teks · ${E((st.documents || 0) + (st.others || 0))} lainnya${st.photos_failed ? ` · ${E(st.photos_failed)} foto gagal` : ""}`)}
        ${row("Rekap permintaan", `${E(st.rekap_items || 0)} permintaan · ${E(st.rekap_tables || 0)} tabel kuota`)}
        ${st.last_error ? row("Galat terakhir", `<span style="color:#8a1f1f">${E(st.last_error)}</span>`) : ""}</dl>` : ""}
        <small>Kirim terakhir ke server: ${E(x.last_used_at ? fmtDT(x.last_used_at) : "belum ada")}${x.last_group ? " · " + E(x.last_group) : ""}</small></div>`;
    });
    return `<div class="awc"><h2>Ringkasan</h2>
      <div class="kpis"><div class="kpi"><b>${E(c.photo || 0)}</b><span>foto diterima</span></div><div class="kpi"><b>${E(c.text || 0)}</b><span>pesan teks</span></div>
      <div class="kpi"><b>${E(other)}</b><span>dokumen & lainnya</span></div><div class="kpi"><b>${E(s.ocr_pending || 0)}</b><span>stempel foto belum dibaca</span></div>
      <div class="kpi"><b>${E(ext.filter((x) => x.status_at && Date.now() - new Date(x.status_at).getTime() < 3 * 60000).length)}/${E(ext.length)}</b><span>extension aktif</span></div></div>
      <p class="m">Terakhir diterima: <b>${E(s.last_received ? fmtDT(s.last_received) : "belum ada")}</b> · Mesin OCR server: <b>${E(ocr.engine || "PaddleOCR")}</b>
      ${ocr.installed === false || ocr.ok === false ? `<span class="b bad">${E(ocr.message || "belum siap")}</span>` : '<span class="b ok">siap</span>'} · data disimpan ${E(s.retention_days ?? 120)} hari.</p>
      <div class="r"><h3>Extension terhubung</h3><span class="sp"></span><button data-tabreload>Muat ulang</button></div>
      ${cards.length ? `<div class="exts">${cards.join("")}</div>` : '<p class="m">Belum ada kunci extension. Pemilik membuat kunci lewat tombol "Kunci extension &amp; cara pasang" di atas.</p>'}
      <p class="m">Status dilaporkan extension WA Tools 1.2.0+ tiap ±1 menit (grup, antrian, jumlah pesan) — sama dengan tab Ringkasan di popup extension.</p></div>`;
  }

  // ------------------------------------------------------------------ Teks & Lainnya
  function msgsHTML(a, S, kind) {
    const M = msgState(a, S, kind),
      d = M.data || { items: [], total: 0, groups: [] },
      pages = Math.max(1, Math.ceil((d.total || 0) / 100));
    const rows = (d.items || []).map((m) => `<tr><td class="nw">${E(m.sent_date || "?")} ${E(m.sent_time || "")}</td><td>${E(m.group || "")}</td><td>${E(m.sender || "")}</td>
      <td class="msg">${kind === "lainnya" ? `<span class="b mut">${E(KIND[m.kind] || m.kind)}</span> ${m.document ? `<b>${E(m.document)}</b><br>` : ""}` : ""}${E(m.text || (kind === "lainnya" ? "" : "(kosong)"))}</td></tr>`);
    return `<div class="awc"><div class="r"><h2>${kind === "text" ? "Pesan teks" : "Dokumen, video & lainnya"}</h2><span class="sp"></span><button data-tabreload>Muat ulang</button></div>
      <p class="m">${kind === "text" ? "Pesan teks dari grup yang dipantau extension (sama dengan tab Teks di extension)." : "Isi dokumen tidak diunduh — hanya nama file dan keterangannya yang dicatat (sama dengan tab Lainnya di extension)."}</p>
      <div class="r"><label class="m">Dari <input type="date" data-mf="from" data-kind="${kind}" value="${E(M.from || "")}"></label>
      <label class="m">Sampai <input type="date" data-mf="to" data-kind="${kind}" value="${E(M.to || "")}"></label>
      <label class="m">Grup <select data-mf="group" data-kind="${kind}"><option value="">semua</option>${(d.groups || []).map((g) => `<option ${g === M.group ? "selected" : ""}>${E(g)}</option>`).join("")}</select></label>
      <label class="m">Cari <input type="search" data-mf="q" data-kind="${kind}" value="${E(M.q)}" placeholder="isi pesan / pengirim"></label></div>
      ${!M.data ? '<p class="m">Memuat…</p>' : !rows.length ? '<p class="m">Tidak ada pesan untuk filter ini.</p>' : `
      <div class="tw"><table><thead><tr><th>Waktu kirim</th><th>Grup</th><th>Pengirim</th><th>${kind === "text" ? "Pesan" : "Isi"}</th></tr></thead><tbody>${rows.join("")}</tbody></table></div>
      <div class="r" style="margin-top:8px"><button data-mpg="-1" data-kind="${kind}" ${M.page <= 0 ? "disabled" : ""}>◀</button>
      <span class="m">Halaman ${M.page + 1} dari ${pages} · ${E(d.total)} pesan</span><button data-mpg="1" data-kind="${kind}" ${M.page >= pages - 1 ? "disabled" : ""}>▶</button></div>`}</div>`;
  }

  // ------------------------------------------------------------------ Rekap permintaan
  function rekapText(R) {
    if (R.out != null) return R.out;
    const T = R_TXT();
    if (!T || !R.data) return "";
    R.out = T.rekapLengkap(R.data.items.filter((x) => x.status !== "abaikan"), R.data.tables, R.date, R.vendor, R.alldays);
    return R.out;
  }
  function tablePreview(t) {
    const days = ["senin", "selasa", "rabu", "kamis", "jumat", "sabtu", "minggu"];
    const rows = [];
    (t.table.gateways || []).forEach((g) => (g.blocks || []).forEach((b) => (b.rows || []).forEach((r) => {
      rows.push(`<tr><td>${E(g.name)}</td><td>${E(b.shift || r.shift || "")}</td><td>${E(r.vendor)}</td>${days.map((d) => `<td class="c">${r.vals[d] != null ? E(r.vals[d]) + (r.fixed && r.fixed[d] ? "*" : "") : ""}</td>`).join("")}</tr>`);
    })));
    return `<table><thead><tr><th>Gateway</th><th>Shift</th><th>Vendor</th>${days.map((d) => `<th class="c">${E(d.slice(0, 3))}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table>`;
  }
  function rekapHTML(a, S) {
    const R = rkState(a, S),
      d = R.data,
      ready = !!(R_TXT() && R_TBL());
    const bs = (d && d.by_status) || {};
    const chips = [["", `Semua (${d ? d.total : 0})`]].concat(Object.keys(RK_ST).map((k) => [k, `${RK_ST[k][0]} (${bs[k] || 0})`]));
    const items = (d && d.items) || [];
    const rows = items.map((x) => {
      const [lbl, tone] = RK_ST[x.status] || [x.status, "mut"];
      return `<tr class="${R.sel.has(x.id) ? "sel" : ""}"><td class="c"><input type="checkbox" data-rksel="${E(x.id)}" ${R.sel.has(x.id) ? "checked" : ""}></td>
        <td class="nw">${E(x.tanggal)}${x.tanggalEksplisit ? "" : '<br><small title="Tanggal tidak disebut di pesan">= tgl kirim</small>'}</td>
        <td>${E(x.project || "—")}</td><td class="nw">${E(x.jam ? x.jam.replace("-", " - ") : x.shift || "—")}${x.jam && x.shift ? `<br><small>${E(x.shift)}</small>` : ""}</td>
        <td class="c">${x.qty != null ? `<b>${E(x.qty)}</b>` : "?"}</td><td>${E(x.jenis || "")}</td>
        <td><small>${E(x.pengirim || "")}${x.chat ? " · " + E(x.chat) : ""}<br>${E(fmtDT(x.waktuKirim))}${x.sumber === "dashboard" ? " · dashboard" : ""}</small></td>
        <td class="msg">${E(x.teks)}</td>
        <td><span class="b ${tone}">${E(lbl)}</span>${x.catatan ? `<br><small>${E(x.catatan)}</small>` : ""}${x.updated_by ? `<br><small>oleh ${E(x.updated_by)}</small>` : ""}</td></tr>`;
    });
    const tables = ((d && d.tables) || []).map((t) => `<details class="tb"><summary><b>${E((t.gateways || []).map((g) => "GATEWAY " + g).join(", "))}</b> · ${E(t.rows)} baris vendor ·
      pesan ${E(fmtDT(t.msgDate))} · ${E(t.chat || "")}${t.sumber === "dashboard" ? ` · diunggah ${E(t.uploaded_by || "")}` : ""}
      <button data-rktdel="${E(t.id)}" style="margin-left:8px">Hapus</button></summary>${tablePreview(t)}</details>`);
    return `<div data-rkarea><div class="awc"><div class="r"><h2>Rekap permintaan</h2><span class="sp"></span>
        <button data-rkxls ${d ? "" : "disabled"}>⬇ Excel</button><button data-tabreload>Muat ulang</button></div>
      <p class="m">Permintaan PHL/MP dari chat & tabel kuota dari gambar yang terbaca extension WA Tools (panel <b>Rekap</b> di WhatsApp Web), atau ditambahkan di bawah.
      Gambar dibaca <b>PaddleOCR</b> di server.</p>
      ${ready ? "" : '<div class="warn">Parser rekap belum termuat — muat ulang halaman.</div>'}
      <div class="r"><label class="m">Tanggal permintaan dari <input type="date" data-rkf="from" value="${E(R.f.from || "")}"></label>
      <label class="m">sampai <input type="date" data-rkf="to" value="${E(R.f.to || "")}"></label>
      <label class="m">Chat <select data-rkf="chat"><option value="">semua</option>${((d && d.chats) || []).map((c) => `<option ${c === R.f.chat ? "selected" : ""}>${E(c)}</option>`).join("")}</select></label>
      <label class="m">Cari <input type="search" data-rkf="q" value="${E(R.f.q)}" placeholder="project / pengirim / isi"></label></div>
      <div class="rk2" style="margin-top:8px">
        <div><div class="r"><label class="m">Rekap untuk <input type="date" data-rkdate value="${E(R.date)}"></label>
          <label class="m">Vendor gambar <input type="text" data-rkvendor value="${E(R.vendor)}" placeholder="Semua vendor" style="width:120px"></label>
          <label class="m"><input type="checkbox" data-rkalldays ${R.alldays ? "checked" : ""}> kuota semua hari</label></div>
          <textarea readonly rows="11" data-rkout>${E(d ? rekapText(R) : "")}</textarea>
          <div class="r"><button class="p" data-rkcopy ${d ? "" : "disabled"}>Salin rekap</button><span class="m">${E(R.date ? (R_TXT() ? R_TXT().labelTanggal(R.date) : R.date) : "")} · permintaan berstatus "Abaikan" tidak dihitung</span></div></div>
        <div><div class="drop ${R.drag ? "on" : ""}" data-rkdrop tabindex="0" role="button"><b>⇩ Seret &amp; lepas gambar tabel kuota ke halaman ini</b><br>
          <small>atau klik untuk memilih · PNG/JPG maks. 10 MB · dibaca PaddleOCR di server</small></div>
          <input type="file" accept="image/*" multiple data-rkfile hidden>
          <textarea rows="5" data-rkpaste placeholder="…atau tempel pesan permintaan dari WhatsApp (bisa banyak sekaligus, mis. hasil Ekspor chat).&#10;Contoh: Mohon dibantu 5 PHL besok shift pagi project Leno">${E(R.paste)}</textarea>
          <div class="r"><button data-rkparse>Urai &amp; simpan teks</button><span class="sp"></span></div>
          ${R.msg ? `<div class="info">${E(R.msg)}</div>` : ""}</div>
      </div></div>
    <div class="awc"><div class="r"><h2>Daftar permintaan</h2><span class="sp"></span><b class="m">${R.sel.size} dipilih</b>
      ${["diproses", "selesai", "abaikan", "baru"].map((k) => `<button data-rkset="${k}" ${R.sel.size ? "" : "disabled"}>${E(RK_ST[k][0])}</button>`).join("")}
      <button data-rkdel ${R.sel.size ? "" : "disabled"}>Hapus</button></div>
      <div class="chips">${chips.map(([k, l]) => `<span class="chip ${R.f.status === k ? "on" : ""}" data-rkst="${E(k)}">${E(l)}</span>`).join("")}</div>
      ${!d ? '<p class="m">Memuat…</p>' : !rows.length ? '<p class="m">Belum ada permintaan untuk filter ini. Pastikan extension WA Tools 1.2.0 terpasang dan panel Rekap dibuka di grup permintaan.</p>' : `
      <div class="tw"><table><thead><tr><th class="c"><input type="checkbox" data-rkall ${items.length && items.every((x) => R.sel.has(x.id)) ? "checked" : ""}></th>
      <th>Tanggal</th><th>Project</th><th>Shift / jam</th><th class="c">Jml</th><th>Jenis</th><th>Pengirim</th><th>Pesan</th><th>Status</th></tr></thead>
      <tbody>${rows.join("")}</tbody></table></div>${d.truncated ? `<div class="warn">Ditampilkan ${items.length} dari ${d.total}. Persempit tanggal.</div>` : ""}`}</div>
    <div class="awc"><h2>Tabel kuota dari gambar</h2>
      ${tables.length ? tables.join("") : '<p class="m">Belum ada tabel kuota. Seret gambar tabel kuota ke kotak di atas, atau buka gambarnya di WhatsApp Web lalu tekan "Baca gambar" di panel Rekap.</p>'}
      <p class="m">Tabel dicari dari tanggal pesan ±7 hari di sekitar rentang di atas. Angka bertanda * dikoreksi otomatis dari baris total.</p></div></div>`;
  }

  /** Urai teks tempelan: format Ekspor chat WhatsApp ("[08.15, 10/12/2026] Nama: pesan" / "10/12/26 08.15 - Nama: pesan") atau paragraf biasa. */
  function parsePasted(text) {
    const T = R_TXT(),
      out = [],
      now = new Date();
    const lines = String(text || "").replace(/\r/g, "").split("\n");
    const reA = /^\[(\d{1,2})[.:](\d{2})(?:\s?[AP]M)?,\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\]\s*([^:]{1,60}):\s?(.*)$/i;
    const reB = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4}),?\s+(\d{1,2})[.:](\d{2})\s*-\s*([^:]{1,60}):\s?(.*)$/;
    const msgs = [];
    let cur = null;
    for (const ln of lines) {
      let m = ln.match(reA), w = null, who = "", body = "";
      if (m) (w = T.waktuDariPrePlain(ln)), (who = m[6]), (body = m[7]);
      else if ((m = ln.match(reB))) {
        const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
        w = new Date(y, Number(m[2]) - 1, Number(m[1]), Number(m[4]), Number(m[5]));
        who = m[6];
        body = m[7];
      }
      if (w) {
        cur = { w, who: who.trim(), body };
        msgs.push(cur);
      } else if (cur && ln.trim()) cur.body += "\n" + ln;
      else if (!ln.trim()) cur = cur && cur.free ? null : cur;
      else {
        cur = { w: now, who: "", body: ln, free: true };
        msgs.push(cur);
      }
    }
    for (const m of msgs) {
      const r = T.parsePermintaan(m.body, m.w, false);
      if (r) out.push(Object.assign(r, { chat: "Tempelan dashboard", pengirim: m.who, waktuKirim: m.w.toISOString() }));
    }
    return { found: msgs.length, items: out };
  }

  async function readImages(a, S, host, files) {
    const R = rkState(a, S),
      imgs = Array.from(files || []).filter((f) => /^image\//.test(f.type));
    if (!imgs.length) return (R.msg = "Yang dilepas bukan gambar. Pakai file PNG/JPG tabel kuota."), paint(host, a);
    const notes = [],
      tables = [];
    for (const f of imgs) {
      if (f.size > 10 * 1024 * 1024) {
        notes.push(`${f.name}: lebih dari 10 MB`);
        continue;
      }
      S.busy = `Membaca ${f.name} dengan PaddleOCR`;
      paint(host, a);
      const fd = new FormData();
      fd.append("image", f, f.name);
      const r = await json(`${BASE}/rekap/upload-ocr`, { method: "POST", body: fd });
      const waktu = f.lastModified ? new Date(f.lastModified) : new Date();
      const table = R_TBL().parseTable(r.res.words, waktu);
      const n = table.gateways.reduce((x, g) => x + g.blocks.reduce((y, b) => y + b.rows.length, 0), 0);
      if (!n) notes.push(`${f.name}: terbaca ${r.res.words.length} kata, tetapi tidak ada tabel kuota yang dikenali`);
      else {
        tables.push({ table, msgDate: waktu.toISOString(), chat: "Unggahan dashboard" });
        notes.push(`${f.name}: ${table.gateways.length} gateway, ${n} baris vendor`);
      }
    }
    if (tables.length) await json(`${BASE}/rekap/save`, J({ items: [], tables, site: a.site || "" }));
    await loadRekap(a, S);
    R.msg = notes.join("\n");
  }

  function paint(host, a) {
    const S = st(a);
    if (S.host && S.host.isConnected && (!host || !host.isConnected)) host = S.host;
    if (S.adapter) a = S.adapter;
    if (!host || !host.isConnected) return;
    host.innerHTML = html(a, S);
    thumbs(host, a, S);
  }

  async function apply(host, a, S) {
    const items = ((S.pv && S.pv.items) || []).filter((it) => S.sel.has(it.id));
    const errs = [],
      seen = new Map(),
      byDate = {};
    items.forEach((it, n) => {
      const ed = S.edits[it.id] || {};
      const who = it.caption || "(tanpa caption)";
      if (!ed.k) return errs.push(`${who}: karyawan belum dipilih`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(ed.t || "")) return errs.push(`${who}: tanggal kosong`);
      const de = a.dateError(ed.t);
      if (de) return errs.push(`${who}: ${de}`);
      const key = ed.k + "|" + ed.t;
      if (seen.has(key)) return errs.push(`${who}: ${rName(a, ed.k)} tanggal ${ed.t} sudah dipilih di foto lain (dilewati)`);
      seen.set(key, it.id);
      (byDate[ed.t] ||= []).push({ id: it.id, nama: "WA#" + n, karyawan_id: ed.k, nama_match: rName(a, ed.k), status: "H", telat: "", keterangan: "",
        jam: ed.j || "", keep_extra: true });
    });
    let written = 0;
    const links = [],
      skipped = [];
    for (const d of Object.keys(byDate).sort()) {
      const rows = byDate[d];
      const res = await a.apply(d, rows);
      const sk = new Map((res.skipped || []).map((x) => [x.nama, x.why]));
      rows.forEach((r) => {
        if (sk.has(r.nama)) skipped.push(`${r.nama_match} ${d}: ${sk.get(r.nama)}`);
        else links.push({ id: r.id, karyawan_id: r.karyawan_id, karyawan_nama: r.nama_match, tanggal: d, jam: r.jam });
      });
      written += res.written || 0;
    }
    let lres = { linked: 0, aliases: 0 };
    if (links.length) lres = await json(`${BASE}/links`, J({ module: a.module, scope: a.scope || "", site: a.site || "", items: links }));
    links.forEach((l) => S.sel.delete(l.id));
    S.result = `<b>${written} absensi ditulis</b> ke ${E(a.title || "proyek")} dari ${links.length} foto${lres.aliases ? ` · ${lres.aliases} ejaan nama dipelajari` : ""}.` +
      (a.module === "scm" && written ? " Ctrl+Z di tab Absensi membatalkan penulisan." : "") +
      (errs.length || skipped.length ? `<br>Dilewati:<br>${errs.concat(skipped).slice(0, 30).map(E).join("<br>")}` : "");
    await loadPreview(a, S);
  }

  function wire(host, a) {
    host.addEventListener("change", (e) => {
      const S = st(S0(host)),
        t = e.target,
        a2 = S.adapter || a;
      if (t.dataset.sel) {
        t.checked ? S.sel.add(t.dataset.sel) : S.sel.delete(t.dataset.sel);
      } else if (t.dataset.k) {
        (S.edits[t.dataset.k] ||= {}).k = t.value;
        if (t.value) S.sel.add(t.dataset.k);
      } else if (t.dataset.t) (S.edits[t.dataset.t] ||= {}).t = t.value;
      else if (t.dataset.j) (S.edits[t.dataset.j] ||= {}).j = t.value;
      else if (t.dataset.ftgl !== undefined) (S.f.tanggal = t.value), (S.page = 0);
      else if (t.dataset.fgrp !== undefined) return (S.f.group = t.value), run(a2, S, host, "Memuat", () => loadPreview(a2, S));
      else if (t.dataset.fdone !== undefined) return (S.f.done = t.checked), run(a2, S, host, "Memuat", () => loadPreview(a2, S));
      else if (t.dataset.mf) {
        const M = msgState(a2, S, t.dataset.kind);
        M[t.dataset.mf] = t.value;
        M.page = 0;
        return run(a2, S, host, "Memuat", () => loadMsgs(a2, S, t.dataset.kind));
      } else if (t.dataset.rkf) {
        rkState(a2, S).f[t.dataset.rkf] = t.value;
        return run(a2, S, host, "Memuat", () => loadRekap(a2, S));
      } else if (t.dataset.rkdate !== undefined) (rkState(a2, S).date = t.value), (S.rk.out = null);
      else if (t.dataset.rkvendor !== undefined) (rkState(a2, S).vendor = t.value), (S.rk.out = null);
      else if (t.dataset.rkalldays !== undefined) (rkState(a2, S).alldays = t.checked), (S.rk.out = null);
      else if (t.dataset.rksel) {
        const R = rkState(a2, S);
        t.checked ? R.sel.add(t.dataset.rksel) : R.sel.delete(t.dataset.rksel);
      } else if (t.dataset.rkall !== undefined) {
        const R = rkState(a2, S);
        ((R.data && R.data.items) || []).forEach((x) => (t.checked ? R.sel.add(x.id) : R.sel.delete(x.id)));
      } else if (t.dataset.rkfile !== undefined) {
        const files = Array.from(t.files || []);
        return run(a2, S, host, "Membaca gambar", () => readImages(a2, S, host, files));
      }
      else if (t.dataset.allpg !== undefined) {
        const vis = visible(a2, S).slice(S.page * PAGE, S.page * PAGE + PAGE).filter((it) => it.status !== "sudah");
        vis.forEach((it) => (t.checked ? S.sel.add(it.id) : S.sel.delete(it.id)));
      } else return;
      paint(host, a2);
    });
    host.addEventListener("click", (e) => {
      const t = e.target.closest("[data-fst],[data-pg],[data-reload],[data-ocr],[data-apply],[data-ign],[data-unlink],[data-zoom],[data-lb],[data-keys],[data-kcreate],[data-copy],[data-krev],[data-dlext]," +
        "[data-tab],[data-tabreload],[data-mpg],[data-rkst],[data-rkset],[data-rkdel],[data-rktdel],[data-rkcopy],[data-rkxls],[data-rkparse],[data-rkdrop]");
      if (!t) return;
      const S = st(S0(host)),
        a2 = S.adapter || a;
      if (t.dataset.tab) {
        S.tab = t.dataset.tab;
        S.error = S.info = "";
        try {
          localStorage.setItem("awTab", S.tab);
        } catch (err) {
          /* abaikan */
        }
        return needsLoad(S) ? run(a2, S, host, "Memuat", () => loadTab(a2, S)) : paint(host, a2);
      }
      if (t.dataset.tabreload !== undefined) return run(a2, S, host, "Memuat", () => loadTab(a2, S));
      if (t.dataset.mpg) {
        const M = msgState(a2, S, t.dataset.kind);
        M.page = Math.max(0, M.page + +t.dataset.mpg);
        return run(a2, S, host, "Memuat", () => loadMsgs(a2, S, t.dataset.kind));
      }
      if (t.dataset.rkst !== undefined) return (rkState(a2, S).f.status = t.dataset.rkst), run(a2, S, host, "Memuat", () => loadRekap(a2, S));
      if (t.dataset.rkset) {
        const R = rkState(a2, S),
          status = t.dataset.rkset;
        const catatan = status === "selesai" || status === "abaikan" ? window.prompt(`Catatan untuk ${R.sel.size} permintaan (boleh kosong):`, "") : null;
        if (catatan === null && (status === "selesai" || status === "abaikan")) return;
        return run(a2, S, host, "Menyimpan", async () => {
          const r = await json(`${BASE}/rekap/status`, J({ ids: [...R.sel], status, ...(catatan != null ? { catatan } : {}) }));
          R.sel.clear();
          await loadRekap(a2, S);
          S.info = `${r.updated} permintaan ditandai "${RK_ST[status][0]}".`;
        });
      }
      if (t.dataset.rkdel !== undefined) {
        const R = rkState(a2, S);
        return (
          window.confirm(`Hapus ${R.sel.size} permintaan dari dashboard? (Data di extension tidak ikut terhapus.)`) &&
          run(a2, S, host, "Menghapus", async () => {
            await json(`${BASE}/rekap/delete`, J({ ids: [...R.sel] }));
            R.sel.clear();
            await loadRekap(a2, S);
          })
        );
      }
      if (t.dataset.rktdel) {
        e.preventDefault();
        return (
          window.confirm("Hapus tabel kuota ini dari dashboard?") &&
          run(a2, S, host, "Menghapus", async () => {
            await json(`${BASE}/rekap/delete`, J({ table_ids: [t.dataset.rktdel] }));
            await loadRekap(a2, S);
          })
        );
      }
      if (t.dataset.rkcopy !== undefined) return copyText(rekapText(rkState(a2, S)), "Rekap");
      if (t.dataset.rkdrop !== undefined) {
        const inp = host.querySelector("[data-rkfile]");
        return inp && inp.click();
      }
      if (t.dataset.rkparse !== undefined) {
        const R = rkState(a2, S),
          box = host.querySelector("[data-rkpaste]");
        R.paste = box ? box.value : R.paste;
        const res = parsePasted(R.paste);
        if (!res.items.length) return (R.msg = res.found ? `${res.found} pesan dibaca, tetapi tidak ada yang berisi permintaan PHL/MP.` : "Tempel pesan permintaan dulu."), paint(host, a2);
        return run(a2, S, host, "Menyimpan", async () => {
          const r = await json(`${BASE}/rekap/save`, J({ items: res.items, tables: [], site: a2.site || "" }));
          R.paste = "";
          await loadRekap(a2, S);
          R.msg = `${res.items.length} permintaan terurai dari ${res.found} pesan · ${r.items.created} baru, ${r.items.updated} sudah ada.`;
        });
      }
      if (t.dataset.rkxls !== undefined) {
        const R = rkState(a2, S),
          qs = new URLSearchParams({ date_from: R.f.from || "", date_to: R.f.to || "", chat: R.f.chat, status: R.f.status, q: R.f.q });
        return run(a2, S, host, "Menyusun Excel", async () => {
          const blob = await (await api(`${BASE}/rekap/export?${qs}`)).blob(),
            url = URL.createObjectURL(blob),
            x = document.createElement("a");
          x.href = url;
          x.download = `rekap-permintaan-${R.f.from || "awal"}-sd-${R.f.to || "akhir"}.xlsx`;
          document.body.appendChild(x);
          x.click();
          setTimeout(() => (URL.revokeObjectURL(url), x.remove()), 4000);
        });
      }
      if (t.dataset.fst !== undefined) return (S.f.st = t.dataset.fst), (S.page = 0), paint(host, a2);
      if (t.dataset.pg) return (S.page = Math.max(0, S.page + +t.dataset.pg)), paint(host, a2);
      if (t.dataset.zoom) return (S.zoom = t.dataset.zoom), paint(host, a2);
      if (t.dataset.lb !== undefined) return (S.zoom = ""), paint(host, a2);
      if (t.dataset.reload !== undefined) return run(a2, S, host, "Memuat", () => loadAll(a2, S));
      if (t.dataset.apply !== undefined) return run(a2, S, host, "Menulis absensi", () => apply(host, a2, S));
      if (t.dataset.ign)
        return run(a2, S, host, "Menyimpan", async () => {
          await api(`${BASE}/messages/review`, J({ ids: [t.dataset.ign], review: "abaikan" }));
          S.sel.delete(t.dataset.ign);
          await loadPreview(a2, S);
        });
      if (t.dataset.unlink)
        return (
          window.confirm("Lepas tanda 'sudah dimasukkan'? Absensi yang sudah ditulis di modul TIDAK dihapus; ubah manual di tab absensi bila perlu.") &&
          run(a2, S, host, "Menyimpan", async () => {
            await api(`${BASE}/links/${enc(t.dataset.unlink)}`, { method: "DELETE" });
            delete S.edits[t.dataset.unlink];
            await loadPreview(a2, S);
          })
        );
      if (t.dataset.ocr !== undefined)
        return run(a2, S, host, "Membaca stempel foto", async () => {
          const r = await json(`${BASE}/ocr`, J({}));
          if (r.job_id && window.JobUI) {
            const box = () => host.querySelector("[data-prog]");
            const fin = await window.JobUI.watchJob(r.job_id, (x) => {
              S.prog = window.JobUI.progressHTML(x);
              if (box()) box().innerHTML = S.prog;
            }, "absen_wa_ocr", "Baca stempel foto WA");
            if (fin.status !== "done") throw new Error((fin.error || "Pembacaan stempel gagal") + "");
          }
          for (const it of (S.pv && S.pv.items) || []) delete S.edits[it.id];
          await loadAll(a2, S);
          S.info = "Stempel foto selesai dibaca; tanggal & jam diperbarui (pilihan yang sudah Anda ubah di-reset).";
        });
      if (t.dataset.keys !== undefined) {
        S.showKeys = !S.showKeys;
        S.newKey = null;
        return S.showKeys ? run(a2, S, host, "Memuat kunci", () => loadKeys(S)) : paint(host, a2);
      }
      if (t.dataset.kcreate !== undefined) {
        /* baca isian sebelum run(): run() menggambar ulang panel */
        const name = (host.querySelector("[data-kname]") || {}).value || "",
          site = (host.querySelector("[data-ksite]") || {}).value || "";
        if (!name.trim()) return (S.error = "Isi nama kunci dulu (mis. HP admin GW SUB)."), paint(host, a2);
        return run(a2, S, host, "Membuat kunci", async () => {
          S.newKey = await json(`${BASE}/keys`, J({ name, site }));
          await loadKeys(S);
        });
      }
      if (t.dataset.copy !== undefined) {
        const srv = serverUrl(S),
          k = S.newKey || {};
        const v = t.dataset.copy;
        if (v === "server") return copyText(srv, "Alamat server");
        if (v === "key" && k.key) return copyText(k.key, "Kunci");
        if (v === "code" && k.connect_code) return copyText(k.connect_code, "Kode sambung");
        if (v === "all" && k.key) return copyText(`Alamat server: ${srv}\nKunci: ${k.key}`, "Alamat + kunci");
        return;
      }
      if (t.dataset.krev)
        return (
          window.confirm("Cabut kunci ini? Extension yang memakainya tidak bisa mengirim lagi.") &&
          run(a2, S, host, "Mencabut", async () => {
            await api(`${BASE}/keys/${enc(t.dataset.krev)}`, { method: "DELETE" });
            await loadKeys(S);
          })
        );
      if (t.dataset.dlext !== undefined) {
        e.preventDefault();
        return run(a2, S, host, "Mengunduh", async () => {
          const blob = await (await api(`${BASE}/extension.zip`)).blob(),
            url = URL.createObjectURL(blob),
            x = document.createElement("a");
          x.href = url;
          x.download = "wa-tools-monitoring-center.zip";
          document.body.appendChild(x);
          x.click();
          setTimeout(() => (URL.revokeObjectURL(url), x.remove()), 4000);
        });
      }
    });
    host.addEventListener("input", (e) => {
      const t = e.target;
      if (!t || !t.dataset || t.dataset.rkpaste === undefined) return;
      const S = st(S0(host));
      rkState(S.adapter || a, S).paste = t.value;
    });
    // Seluruh tab Rekap permintaan menerima gambar yang dilepas (kotak bergaris ikut menyala).
    const dropTarget = (e) => e.target && e.target.closest && e.target.closest("[data-rkdrop],[data-rkarea]");
    const zone = () => host.querySelector("[data-rkdrop]");
    const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files");
    ["dragenter", "dragover"].forEach((ev) =>
      host.addEventListener(ev, (e) => {
        if (!hasFiles(e) || !dropTarget(e)) return;
        e.preventDefault();
        e.stopPropagation(); // jangan diteruskan ke penangan seret-lepas global modul SCM/Gateway
        const z = zone();
        if (z && !z.classList.contains("on")) z.classList.add("on");
      }),
    );
    host.addEventListener("dragleave", (e) => {
      const a0 = dropTarget(e),
        z = zone();
      if (a0 && z && !a0.contains(e.relatedTarget)) z.classList.remove("on");
    });
    host.addEventListener("drop", (e) => {
      if (!hasFiles(e) || !dropTarget(e)) return;
      e.preventDefault();
      e.stopPropagation();
      const S = st(S0(host)),
        a2 = S.adapter || a,
        files = Array.from(e.dataTransfer.files || []);
      run(a2, S, host, "Membaca gambar", () => readImages(a2, S, host, files));
    });
    host.addEventListener("keydown", (e) => {
      const S = st(S0(host));
      if (e.key === "Escape" && S.zoom) (S.zoom = ""), paint(host, S.adapter || a);
    });
  }

  const hostKey = new WeakMap();
  const S0 = (host) => ({ key: hostKey.get(host) });
  const mounted = new WeakSet();
  function mount(host, adapter) {
    if (!host || !adapter || !adapter.start || !adapter.end) return;
    const S = st(adapter);
    S.adapter = adapter;
    S.host = host;
    hostKey.set(host, adapter.key);
    if (!mounted.has(host)) {
      mounted.add(host);
      wire(host, adapter);
    }
    paint(host, adapter);
    if (!S.loaded && !S.busy)
      run(adapter, S, host, "Memuat", async () => {
        await loadAll(adapter, S);
        if (S.tab !== "foto" && needsLoad(S)) await loadTab(adapter, S);
      });
  }
  window.v62AbsenWa = { mount, _state: STATE };
})();
