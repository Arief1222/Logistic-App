/* V60 — Absensi OCR (Tesseract) untuk tab SCM dan Gateway.
   Dimuat setelah app.js & v59.js; memakai api(), esc(), uiToast(), JobUI (lingkup global dashboard).
   Modul (Shadow DOM, sering render ulang) memanggil v60AbsenOcr.mount(host, adapter) setelah tiap render.
   State disimpan di luar DOM per adapter.key, jadi koreksi tidak hilang saat modul render ulang.

   adapter = {
     key, module: "scm"|"gw", scope, site, title,
     roster(): [{id, nama}]            karyawan proyek (untuk pilihan & pencocokan nama)
     allowNew: boolean                 (2.0: selalu ada opsi "+ Karyawan baru: NAMA")
     newNikRequired: boolean           karyawan baru wajib NIK 16 digit (Gateway)
     dateError(tanggal): string        "" bila tanggal boleh ditulis, selain itu pesan kesalahan
     apply(tanggal, rows): Promise<{written, skipped:[{nama, why}], notes:[]}>   modul menulis ke absensinya sendiri
   } */
(function () {
  "use strict";
  const enc = encodeURIComponent;
  const E = (v) => (typeof esc === "function" ? esc(v) : String(v ?? ""));
  const toast = (m, k = "ok") => (typeof uiToast === "function" ? uiToast(m, k, 5000) : console.log(m));
  const BASE = "/api/v1/absensi-ocr";
  const STATE = {};
  const LABEL = { belum_dibaca: "Belum dibaca", sudah_dibaca: "Sudah dibaca", sudah_dicek: "Sudah dicek ✓" };
  const CHECKS = [["clock_in", "In"], ["clock_out", "Out"], ["sakit", "S"], ["izin", "I"], ["alpha", "A"]];

  const CSS = `.ao{--ao-card:var(--card,var(--surface,#fff));--ao-fg:var(--fg,var(--ink,#1c2530));--ao-mut:var(--mut,var(--muted,#687991));
  --ao-bd:var(--bd,var(--line,#dce3ec));--ao-soft:var(--sl,var(--soft,#f1f5f9));--ao-dk:var(--dk,#17365d);color:var(--ao-fg)}
  .ao .ao-c{background:var(--ao-card);border:1px solid var(--ao-bd);border-radius:12px;padding:14px;margin-bottom:12px}
  .ao h2{margin:0 0 6px;font-size:16px}.ao .ao-m{color:var(--ao-mut);font-size:12.5px;margin:4px 0}
  .ao .ao-r{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.ao .ao-sp{flex:1}
  .ao .ao-bad{background:#fdecec;color:#8a1f1f;border-radius:8px;padding:8px 10px;margin-top:8px;white-space:pre-line}
  .ao .ao-info{background:#e8f1fb;color:#1d4a7a;border-radius:8px;padding:8px 10px;margin-top:8px}
  .ao .ao-warn{background:#fff6d6;color:#7a5a00;border-radius:8px;padding:8px 10px;margin:6px 0}
  .ao .ao-th{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}
  .ao .ao-t{border:1px solid var(--ao-bd);border-radius:8px;padding:5px 9px;font-size:12px;cursor:pointer;background:var(--ao-card)}
  .ao .ao-t.on{border-color:var(--ao-dk);box-shadow:0 0 0 2px var(--ao-soft)}.ao .ao-t small{display:block;color:var(--ao-mut)}
  .ao .ao-rv{display:grid;grid-template-columns:minmax(220px,34%) 1fr;gap:12px;align-items:start}
  @media(max-width:900px){.ao .ao-rv{grid-template-columns:1fr}}
  .ao .ao-img{border:1px solid var(--ao-bd);border-radius:8px;overflow:auto;max-height:70vh}.ao .ao-img img{width:100%;display:block;cursor:zoom-in}
  .ao .ao-tw{overflow:auto;max-height:70vh}.ao table{border-collapse:collapse;width:100%;font-size:12.5px}
  .ao th,.ao td{border-bottom:1px solid var(--ao-bd);padding:3px 5px;text-align:left;white-space:nowrap}.ao td.c,.ao th.c{text-align:center}
  .ao tr.fl td{background:#fff6d6;color:#3b2f00}.ao td input[type=text]{width:100%;min-width:130px}.ao td select{max-width:190px}
  .ao .ao-b{display:inline-block;min-width:22px;text-align:center;border-radius:5px;padding:1px 6px;font-weight:700;color:#12301f}
  .ao .b-H{background:#c5dfb4}.ao .b-S{background:#d3e3f5}.ao .b-I{background:#fbe5b5}.ao .b-A{background:#f6cccc}
  .ao .ao-lab{display:inline-block;border-radius:999px;padding:1px 8px;font-size:11.5px;font-weight:700;white-space:nowrap}
  .ao .lab-ok{background:#dcf2e5;color:#0f5a3a}.ao .lab-cek{background:#ffe8a3;color:#5c4300}.ao .lab-man{background:#e6edf6;color:#1d4a7a}
  .ao tr.fl td .ao-lab.lab-cek{box-shadow:0 0 0 1px #e0b400}
  .ao .ao-nw{display:flex;gap:4px;margin-top:3px}.ao .ao-nw input{width:150px!important;min-width:0!important}.ao .ao-nw select{max-width:110px;min-width:96px}
  .ao .ao-legend{display:flex;flex-wrap:wrap;gap:6px 14px;align-items:center;margin:6px 0;font-size:12px;color:var(--ao-mut)}
  .ao button.ao-okb{padding:1px 7px;font-size:11.5px;margin-left:4px;cursor:pointer}
  .ao .ao-lb{position:fixed;inset:0;background:#000b;z-index:9999;overflow:auto;display:grid;place-items:center;cursor:zoom-out}
  .ao .ao-lb img{max-width:96vw;max-height:96vh}.ao .ao-res{margin-top:8px;font-size:12.5px}`;

  function st(a) {
    return (STATE[a.key] ||= { images: [], cur: null, rows: [], tanggal: "", warnings: [], paksa: "", busy: "", error: "", info: "", result: null,
      tess: null, loaded: false, blobs: {}, zoom: false, focus: null, prog: "" });
  }
  const J = (o) => ({ method: o.method || "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(o.body || {}) });
  const get = async (path) => (await api(path)).json();
  /* jenis bawaan karyawan baru: dari keterangan (PHL …) */
  const defTipe = (r) => (/^PHL/.test(r.jenis || "") ? "PHL" : "REGULER");
  /* 2.0: hasil baca versi lama (sebelum label) — baris tanpa pilihan diarahkan ke "Karyawan baru" & ditandai kuning */
  const upgradeRow = (r) => {
    if (r.match_kind || r.karyawan_id || !(r.nama || statusOf(r))) return r;
    return { ...r, karyawan_id: "__new", match_kind: r.nama ? "new" : "unread", perlu_review: true,
      alasan: (r.alasan || []).concat(r.nama ? ["tidak ada di daftar karyawan proyek — dimasukkan sebagai karyawan baru"] : ["nama tidak terbaca — ketik nama karyawan"]) };
  };
  const statusOf = (r) => (r.clock_in || r.clock_out ? "H" : r.sakit ? "S" : r.izin ? "I" : r.alpha ? "A" : "");
  const qs = (a) => `module=${enc(a.module)}&scope=${enc(a.scope || "")}`;

  async function refresh(a, S) {
    S.images = (await get(`${BASE}/images?${qs(a)}`)).items || [];
    if (S.cur && !S.images.some((i) => i.id === S.cur)) S.cur = null;
  }
  async function load(a, S, id) {
    const d = await get(`${BASE}/images/${enc(id)}`);
    S.cur = id;
    S.rows = ((d.result && d.result.rows) || []).map((r) => upgradeRow({ ...r }));
    S.tanggal = d.tanggal || (d.result && d.result.tanggal) || "";
    S.warnings = (d.result && d.result.warnings) || [];
    if (!S.blobs[id]) {
      try {
        S.blobs[id] = URL.createObjectURL(await (await api(`${BASE}/images/${enc(id)}/file`)).blob());
      } catch (e) {}
    }
  }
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

  function html(a, S) {
    const idx = S.images.findIndex((i) => i.id === S.cur),
      unread = S.images.filter((i) => i.status === "belum_dibaca"),
      checked = S.images.filter((i) => i.status === "sudah_dicek").length,
      cur = idx >= 0 ? S.images[idx] : null,
      roster = a.roster() || [],
      need = S.rows.filter((r) => r.perlu_review).length,
      cocok = S.rows.filter((r) => !r.perlu_review && r.match_kind === "exact").length,
      dis = S.busy ? "disabled" : "";
    const tessBad = S.tess && !S.tess.installed ? `<div class="ao-bad">${E(S.tess.message)}</div>` : S.tess && S.tess.message ? `<div class="ao-warn">${E(S.tess.message)}</div>` : "";
    /* 2.0: pilihan karyawan tidak pernah kosong otomatis — cocok/mirip memilih karyawan, selain itu "+ Karyawan baru: NAMA" */
    const pct = (r) => Math.round((+r.nama_skor || 0) * 100);
    const opts = (r) =>
      `<option value="">(lewati)</option><option value="__new" ${r.karyawan_id === "__new" ? "selected" : ""}>+ Karyawan baru: ${E(r.nama || "(ketik nama)")}</option>` +
      roster
        .map((k) => `<option value="${E(k.id)}" ${k.id === r.karyawan_id ? "selected" : ""}>${E(k.nama)}${k.id === r.karyawan_id && r.match_kind === "similar" && r.perlu_review ? ` (mirip ${pct(r)}%)` : ""}</option>`)
        .join("");
    const label = (r) => {
      if (r.perlu_review) {
        const t = r.match_kind === "similar" ? `Mirip ${pct(r)}% — cek` : r.match_kind === "new" ? "Karyawan baru — cek" : r.match_kind === "unread" ? "Nama tidak terbaca" : "Perlu dicek";
        return `<span class="ao-lab lab-cek">${t}</span><button type="button" class="ao-okb" data-ok="${S.rows.indexOf(r)}" title="Tandai sudah dicek (pilihan tetap)">✓</button>`;
      }
      if (!r.karyawan_id) return '<span class="ao-lab lab-man">Dilewati</span>';
      if (r.match_kind === "exact") return '<span class="ao-lab lab-ok">Cocok</span>';
      return `<span class="ao-lab lab-ok">✓ Dicek${r.karyawan_id === "__new" ? " · baru" : ""}</span>`;
    };
    const newFields = (r, i) =>
      r.karyawan_id !== "__new"
        ? ""
        : `<div class="ao-nw"><input type="text" data-f="nikb" data-i="${i}" value="${E(r.nik_baru || "")}" inputmode="numeric" maxlength="16" placeholder="NIK 16 digit${a.newNikRequired ? " (wajib)" : ""}">` +
          `<select data-f="tipeb" data-i="${i}"><option value="REGULER" ${(r.tipe_baru || defTipe(r)) === "REGULER" ? "selected" : ""}>Reguler</option><option value="PHL" ${(r.tipe_baru || defTipe(r)) === "PHL" ? "selected" : ""}>PHL</option></select></div>`;
    const rowsH = S.rows
      .map(
        (r, i) => `<tr class="${r.perlu_review ? "fl" : ""}" title="${E((r.alasan || []).join("; "))}"><td>${r.no}</td>
      <td><input type="text" data-f="nama" data-i="${i}" value="${E(r.nama)}"></td>
      <td><select data-f="kid" data-i="${i}">${opts(r)}</select>${newFields(r, i)}</td><td>${label(r)}</td>
      ${CHECKS.map(([k]) => `<td class="c"><input type="checkbox" data-f="${k}" data-i="${i}" ${r[k] ? "checked" : ""}></td>`).join("")}
      <td><input type="text" data-f="telat" data-i="${i}" value="${E(r.telat)}" style="width:60px;min-width:0"></td>
      <td><input type="text" data-f="ket" data-i="${i}" value="${E(r.keterangan)}"></td>
      <td class="c">${r.status ? `<span class="ao-b b-${r.status}">${r.status}</span>` : ""}</td></tr>`,
      )
      .join("");
    return `<style>${CSS}</style><div class="ao">${tessBad}
    <div class="ao-c"><h2>1. Unggah screenshot absensi (OCR lokal)</h2>
      <p class="ao-m">Gambar PNG/JPEG disimpan di server (dihapus otomatis setelah ${S.tess ? S.tess.retention_days : 90} hari). OCR hanya membaca gambar yang belum dibaca, maksimal ${(S.tess && S.tess.max_upload) || 8} per klik. Form harus bertabel 9 kolom: No, Nama, Clock-in, Clock-out, Sakit, Izin, Alpha, Keterlambatan, Keterangan.</p>
      <div class="ao-r"><input type="file" data-up accept="image/png,image/jpeg" multiple ${dis}>
      <button class="p" data-read ${!S.busy && unread.length && !(S.tess && !S.tess.installed) ? "" : "disabled"}>Baca dengan OCR (${unread.length} gambar baru)</button>
      <label class="ao-m">Paksa tanggal (opsional) <input type="date" data-paksa value="${E(S.paksa)}"></label>
      ${S.busy ? `<span class="ao-m">${E(S.busy)}…</span>` : ""}</div>
      <div data-prog>${S.prog || ""}</div>
      ${S.error ? `<div class="ao-bad">${E(S.error)}</div>` : ""}${S.info ? `<div class="ao-info">${E(S.info)}</div>` : ""}</div>
    <div class="ao-c"><h2>2. Periksa dan koreksi</h2>${
      !S.images.length
        ? '<p class="ao-m">Belum ada gambar.</p>'
        : `<div class="ao-th">${S.images.map((im, n) => `<div class="ao-t ${im.id === S.cur ? "on" : ""}" data-pick="${E(im.id)}" title="${E(im.filename)}"><b>${n + 1}</b> ${E(LABEL[im.status] || im.status)}<small>${E(im.tanggal || "tanggal ?")}${im.perlu_review ? " · " + im.perlu_review + " perlu cek" : ""}</small></div>`).join("")}</div>
      <div class="ao-r"><button data-nav="-1" ${idx <= 0 ? "disabled" : dis}>◀ Sebelumnya</button><b class="ao-m">Gambar ${idx + 1} dari ${S.images.length} · ${checked} sudah dicek</b>
      <button data-nav="1" ${idx < 0 || idx >= S.images.length - 1 ? "disabled" : dis}>Berikutnya ▶</button><span class="ao-sp"></span>
      <label class="ao-m">Tanggal absensi <input type="date" data-tgl value="${E(S.tanggal)}"></label>
      <button data-draft ${S.rows.length ? dis : "disabled"}>Simpan sementara</button>
      <button class="p" data-apply ${S.rows.length ? dis : "disabled"}>✓ Terapkan ke absensi, lanjut</button></div>
      ${cur && cur.status === "belum_dibaca" ? '<div class="ao-info">Gambar ini belum dibaca. Klik “Baca dengan OCR” di atas.</div>' : ""}
      ${S.warnings.map((w) => `<div class="ao-warn">${E(w)}</div>`).join("")}
      ${S.rows.length ? `<div class="ao-legend"><b>${cocok} cocok · ${need} perlu dicek</b><span><span class="ao-lab lab-ok">Cocok</span> nama sama persis, langsung dimasukkan</span><span><span class="ao-lab lab-cek">Mirip / Karyawan baru</span> sudah dipilih otomatis, mohon dicek (klik ✓ bila benar)</span></div>` : ""}
      ${need ? `<div class="ao-warn">${need} baris berlatar kuning perlu diperiksa (arahkan kursor untuk melihat alasannya). Pilihan karyawannya sudah terisi; ganti bila salah, atau klik ✓ bila sudah benar.</div>` : ""}
      ${S.result ? `<div class="ao-res">${S.result}</div>` : ""}
      ${S.cur ? `<div class="ao-rv"><div class="ao-img">${S.blobs[S.cur] ? `<img data-zoom src="${S.blobs[S.cur]}" alt="Gambar absensi">` : ""}</div>
      <div class="ao-tw"><table><thead><tr><th>No</th><th>Nama (OCR)</th><th>Karyawan</th><th>Hasil</th>${CHECKS.map((c) => `<th class="c">${c[1]}</th>`).join("")}<th>Telat</th><th>Keterangan</th><th class="c">Status</th></tr></thead><tbody>${rowsH || '<tr><td colspan="12" class="ao-m">Belum ada hasil OCR untuk gambar ini.</td></tr>'}</tbody></table></div></div>
      <div class="ao-r" style="margin-top:10px"><span class="ao-m">Klik gambar untuk memperbesar. Panah ← → memindah gambar.</span><span class="ao-sp"></span>
      <button data-reread ${dis}>Baca ulang</button><button data-del ${dis}>Hapus gambar ini</button></div>` : ""}`
    }</div>${S.zoom && S.blobs[S.cur] ? `<div class="ao-lb" data-lb><img src="${S.blobs[S.cur]}" alt=""></div>` : ""}</div>`;
  }

  function paint(host, a) {
    const S = st(a);
    /* modul render ulang saat penerapan: pakai host & adapter terbaru agar hasil tetap tampil */
    if (S.host && S.host.isConnected && (!host || !host.isConnected)) host = S.host;
    if (S.adapter) a = S.adapter;
    if (!host || !host.isConnected) return;
    host.innerHTML = html(a, S);
    if (S.focus) {
      const el = host.querySelector(`[data-f="${S.focus.f}"][data-i="${S.focus.i}"]`);
      if (el) {
        el.focus();
        try {
          if (S.focus.p != null) el.setSelectionRange(S.focus.p, S.focus.p);
        } catch (e) {}
      }
    }
  }

  function patch(S, i, f, el, a) {
    const r = S.rows[i];
    if (!r) return;
    if (f === "nama") r.nama = el.value.toUpperCase();
    else if (f === "ket") r.keterangan = el.value.toUpperCase();
    else if (f === "telat") r.telat = el.value;
    else if (f === "nikb") {
      r.nik_baru = el.value.replace(/\D/g, "").slice(0, 16);
      if (!r.tipe_baru) r.tipe_baru = defTipe(r);
    }
    else if (f === "tipeb") r.tipe_baru = el.value;
    else if (f === "kid") {
      r.karyawan_id = el.value;
      const k = el.value && el.value !== "__new" ? ((a && a.roster && a.roster()) || []).find((x) => x.id === el.value) : null;
      r.nama_match = k ? k.nama : "";
      r.nama_skor = el.value ? 1 : 0;
      r.match_kind = "manual";
      if (el.value === "__new" && !r.tipe_baru) r.tipe_baru = defTipe(r);
    } else r[f] = el.checked;
    r.perlu_review = false;
    r.alasan = [];
    r.status = statusOf(r);
  }

  function wire(host, a) {
    const S = st(a);
    const track = (e) => {
      const t = e.target;
      S.focus = t.dataset && t.dataset.f ? { f: t.dataset.f, i: t.dataset.i, p: t.selectionStart } : null;
    };
    host.addEventListener("focusin", track);
    host.addEventListener("input", (e) => {
      const t = e.target;
      if (t.dataset.paksa !== undefined) S.paksa = t.value;
      if (t.dataset.tgl !== undefined) S.tanggal = t.value;
      if (t.dataset.f === "nikb") {
        track(e);
        S.rows[+t.dataset.i].nik_baru = t.value.replace(/\D/g, "").slice(0, 16);
        return;
      }
      if (t.dataset.f && t.type === "text") {
        track(e);
        S.rows[+t.dataset.i][t.dataset.f === "nama" ? "nama" : t.dataset.f === "ket" ? "keterangan" : "telat"] =
          t.dataset.f === "telat" ? t.value : t.value.toUpperCase();
      }
    });
    host.addEventListener("change", (e) => {
      const t = e.target;
      if (t.dataset.up !== undefined) return upload(host, a, t.files);
      if (t.dataset.f) {
        patch(S, +t.dataset.i, t.dataset.f, t, a);
        S.focus = null;
        paint(host, a);
      }
    });
    host.addEventListener("keydown", (e) => {
      if (["INPUT", "SELECT", "TEXTAREA"].includes(e.target.tagName) || !S.cur) return;
      const idx = S.images.findIndex((i) => i.id === S.cur),
        n = e.key === "ArrowLeft" ? idx - 1 : e.key === "ArrowRight" ? idx + 1 : -1;
      if (n >= 0 && n < S.images.length) run(a, S, host, "Memuat", () => load(a, S, S.images[n].id));
      if (e.key === "Escape" && S.zoom) {
        S.zoom = false;
        paint(host, a);
      }
    });
    host.addEventListener("click", (e) => {
      const t = e.target.closest("[data-ok],[data-pick],[data-nav],[data-read],[data-apply],[data-draft],[data-reread],[data-del],[data-zoom],[data-lb]");
      if (!t) return;
      const d = t.dataset;
      if (d.ok !== undefined) {
        /* sudah dicek: pilihan tetap, tanda kuning hilang */
        const r = S.rows[+d.ok];
        if (r) {
          r.perlu_review = false;
          r.alasan = [];
          if (r.karyawan_id === "__new" && !r.tipe_baru) r.tipe_baru = defTipe(r);
        }
        return paint(host, a);
      }
      if (d.pick) return run(a, S, host, "Memuat", () => load(a, S, d.pick));
      if (d.nav) {
        const i = S.images.findIndex((x) => x.id === S.cur) + +d.nav;
        return S.images[i] && run(a, S, host, "Memuat", () => load(a, S, S.images[i].id));
      }
      if (d.zoom !== undefined || d.lb !== undefined) {
        S.zoom = !S.zoom;
        return paint(host, a);
      }
      if (d.read !== undefined) return read(host, a, S.images.filter((i) => i.status === "belum_dibaca").slice(0, 8).map((i) => i.id));
      if (d.reread !== undefined) return S.cur && read(host, a, [S.cur]);
      if (d.draft !== undefined) return run(a, S, host, "Menyimpan", async () => {
        await put(a, S);
        await refresh(a, S);
        S.info = "Koreksi disimpan sementara.";
      });
      if (d.del !== undefined)
        return window.confirm("Hapus gambar ini?") && run(a, S, host, "Menghapus", async () => {
          await api(`${BASE}/images/${enc(S.cur)}`, { method: "DELETE" });
          const old = S.cur;
          S.cur = null;
          S.rows = [];
          URL.revokeObjectURL(S.blobs[old]);
          delete S.blobs[old];
          await refresh(a, S);
          if (S.images.length) await load(a, S, S.images[0].id);
        });
      if (d.apply !== undefined) return applyCur(host, a);
    });
  }

  async function put(a, S) {
    const d = await (await api(`${BASE}/images/${enc(S.cur)}`, J({ method: "PUT", body: { tanggal: S.tanggal, rows: S.rows } }))).json();
    return d;
  }

  async function upload(host, a, files) {
    const S = st(a);
    const list = Array.from(files || []).slice(0, 8);
    if (!list.length) return;
    await run(a, S, host, "Mengunggah", async () => {
      const fd = new FormData();
      fd.append("module", a.module);
      fd.append("scope", a.scope || "");
      fd.append("site", a.site || "");
      list.forEach((f) => fd.append("images", f));
      const r = await window.JobUI.uploadWithProgress(`${BASE}/images`, fd, (p) => {
        S.prog = window.JobUI.progressHTML(null, p);
        const el = host.querySelector("[data-prog]");
        if (el) el.innerHTML = S.prog;
      });
      const items = r.items || [];
      const errs = items.filter((x) => x.error).map((x) => `${x.filename}: ${x.error}`);
      const dup = items.filter((x) => x.duplicate).length;
      if (errs.length) S.error = errs.join("\n");
      if (dup) S.info = `${dup} gambar sudah pernah diunggah dan dilewati.`;
      await refresh(a, S);
      const first = items.find((x) => x.id && !x.duplicate);
      if (first) await load(a, S, first.id);
    });
  }

  async function read(host, a, ids) {
    const S = st(a);
    if (!ids.length) return;
    await run(a, S, host, "Membaca dengan OCR", async () => {
      const r = await (await api(`${BASE}/read`, J({ body: { module: a.module, scope: a.scope || "", ids, tanggal: S.paksa || "", roster: a.roster() } }))).json();
      const fin = await window.JobUI.watchJob(r.job_id, (s) => {
        S.prog = window.JobUI.progressHTML(s);
        const el = host.querySelector("[data-prog]");
        if (el) el.innerHTML = S.prog;
      }, "absen_ocr_" + a.key, "Baca absensi OCR");
      if (fin.status !== "done") throw new Error(fin.message || "Pembacaan gagal.");
      const res = (fin.result && fin.result.results) || [];
      const bad = res.filter((x) => !x.ok);
      await refresh(a, S);
      const first = res.find((x) => x.ok);
      if (first) await load(a, S, ids.includes(S.cur) ? S.cur : first.id);
      if (bad.length) S.error = bad.map((x) => x.error).join("\n");
      else S.info = `${res.length} gambar selesai dibaca. Periksa hasilnya, lalu terapkan ke absensi.`;
    });
  }

  async function applyCur(host, a) {
    const S = st(a);
    await run(a, S, host, "Menerapkan ke absensi", async () => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(S.tanggal)) throw new Error("Isi tanggal dulu (header gambar tidak terbaca).");
      const bad = a.dateError && a.dateError(S.tanggal);
      if (bad) throw new Error(bad);
      const noName = S.rows.filter((r) => r.karyawan_id === "__new" && !r.nama && statusOf(r)).map((r) => r.no);
      if (noName.length) throw new Error(`Ketik nama karyawan baru pada baris ${noName.join(", ")} (nama tidak terbaca), atau pilih karyawan / lewati.`);
      if (a.newNikRequired) {
        const noNik = S.rows.filter((r) => r.karyawan_id === "__new" && statusOf(r) && !/^\d{16}$/.test(r.nik_baru || "")).map((r) => r.nama || "#" + r.no);
        if (noNik.length) throw new Error(`Isi NIK 16 digit untuk karyawan baru: ${noNik.slice(0, 8).join(", ")}${noNik.length > 8 ? " …" : ""}.`);
      }
      const yellow = S.rows.filter((r) => r.perlu_review && r.karyawan_id && statusOf(r));
      if (yellow.length && !window.confirm(`${yellow.length} baris kuning belum dicek:\n` +
          yellow.slice(0, 10).map((r) => `• ${r.nama || "#" + r.no} → ${r.karyawan_id === "__new" ? "karyawan baru" : r.nama_match}`).join("\n") +
          `${yellow.length > 10 ? "\n…" : ""}\n\nTetap masukkan sesuai pilihan yang terisi?`)) {
        throw new Error("Penerapan dibatalkan — periksa baris kuning lebih dulu.");
      }
      const saved = await put(a, S);
      const rows = (saved.result && saved.result.rows) || [];
      const res = await a.apply(S.tanggal, rows);
      if (!res || !res.written) {
        throw new Error("Tidak ada baris yang bisa ditulis. Pilih karyawan pada kolom “Karyawan” untuk baris yang ingin diterapkan." +
          (res && res.skipped && res.skipped.length ? "\nDilewati: " + res.skipped.slice(0, 5).map((s) => `${s.nama} (${s.why})`).join("; ") : ""));
      }
      await api(`${BASE}/images/${enc(S.cur)}/confirm`, J({ body: { tanggal: S.tanggal, rows, written: res.written } }));
      const skipped = res.skipped || [];
      S.result = `${res.written} baris absensi tanggal ${E(S.tanggal)} tertulis${skipped.length ? `, ${skipped.length} dilewati: ${E(skipped.slice(0, 8).map((s) => `${s.nama} (${s.why})`).join("; "))}` : ""}.${(res.notes || []).map((n) => " " + E(n)).join("")}`;
      const before = S.cur;
      await refresh(a, S);
      const i = S.images.findIndex((x) => x.id === before);
      const next = S.images.slice(i + 1).find((x) => x.status !== "sudah_dicek") || S.images[i];
      if (next) await load(a, S, next.id);
      toast(`${res.written} baris absensi tertulis.`);
      if (a.after) a.after();
    });
  }

  const mounted = new WeakSet();
  function mount(host, adapter) {
    if (!host) return;
    const S = st(adapter);
    if (!mounted.has(host)) {
      mounted.add(host);
      wire(host, adapter);
    }
    S.host = host;
    S.adapter = adapter;
    paint(host, adapter);
    if (!S.loaded) {
      S.loaded = true;
      (async () => {
        try {
          S.tess = await get(`${BASE}/status`);
          await refresh(adapter, S);
          if (S.images.length && !S.cur) await load(adapter, S, S.images[S.images.length - 1].id);
        } catch (e) {
          S.error = (e && e.message) || String(e);
          S.loaded = false;
        }
        paint(host, adapter);
      })();
    }
  }
  window.v60AbsenOcr = { mount };
})();
