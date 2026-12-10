/* V59 — Template Ekspor Absensi (Bagian B.7), ekspor dengan template (job X/N), impor absensi harian Gateway,
   padanan nama. Dimuat setelah app.js & v59.js; memakai api(), esc(), API, headers(), window.v59Modal, window.JobUI. */
(function () {
  "use strict";
  const enc = encodeURIComponent;
  const toast = (m, k = "ok", ms = 4500) => (typeof uiToast === "function" ? uiToast(m, k, ms) : console.log(m));
  const M = () => window.v59Modal || {};
  const J = () => window.JobUI || {};
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const MN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
  const curMonth = () => new Date().toISOString().slice(0, 7);
  const scopeLabel = (s) => (s === "gw" ? "Gateway" : "SCM");
  const isOwner = () => !!(typeof currentPerms !== "undefined" && currentPerms && currentPerms.is_owner);

  async function jget(path) {
    return (await api(path)).json();
  }
  async function jsend(path, method, body) {
    return (await api(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) })).json();
  }
  function errList(e) {
    const d = e && e.body && e.body.detail;
    if (d && typeof d === "object" && Array.isArray(d.errors))
      return `<b>${esc(d.message || "Template tidak valid.")}</b><ul class="v59-errlist">${d.errors.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;
    return esc((e && e.message) || String(e));
  }
  async function saveBlob(blob, name) {
    let dl = null;
    try {
      dl = await (window.claude && window.claude.use ? window.claude.use("downloads") : null);
    } catch (e) {
      dl = null;
    }
    if (dl && dl.save) return dl.save({ filename: name, data: blob });
    const u = URL.createObjectURL(blob),
      a = document.createElement("a");
    a.href = u;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 8000);
  }
  async function downloadJobFile(jobId, fallback) {
    const r = await api(`/api/v1/jobs/${enc(jobId)}/file`);
    const cd = r.headers.get("Content-Disposition") || "",
      mm = /filename="?([^";]+)"?/.exec(cd);
    await saveBlob(await r.blob(), (mm && mm[1].replace(/^[0-9a-f]{32}__/, "")) || fallback);
  }

  let SCHEMA = null;
  async function schema() {
    if (!SCHEMA) SCHEMA = await jget("/api/v1/export-templates/schema");
    return SCHEMA;
  }

  /* ================= Pratinjau tampilan Excel ================= */
  function previewHTML(sheets, sample) {
    if (!sheets || !sheets.length) return '<p class="muted">Tidak ada sheet.</p>';
    const tabs = sheets.map((s, i) => `<button type="button" class="chip ${i ? "" : "on"}" data-ptab="${i}">${esc(s.name)}</button>`).join("");
    const one = (s, i) => {
      const skip = new Set(),
        span = {};
      (s.merged || []).forEach(([r1, c1, r2, c2]) => {
        span[r1 + ":" + c1] = { rs: Math.max(1, r2 - r1 + 1), cs: Math.max(1, c2 - c1 + 1) };
        for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) if (r !== r1 || c !== c1) skip.add(r + ":" + c);
      });
      const shown = new Set(s.rows.map((x) => x.r));
      const body = s.rows
        .map((row, k) => {
          const gap = k && row.r - s.rows[k - 1].r > 1 ? `<tr><td colspan="${s.cols.length + 1}" class="muted l">⋯</td></tr>` : "";
          const tds = row.c
            .map((c, j) => {
              const key = row.r + ":" + (j + 1);
              if (skip.has(key)) return "";
              const sp = span[key];
              const st = c.f ? `background:#${c.f};${/^(176B52|2F8F6F|C00000)$/i.test(c.f) ? "color:#fff;" : ""}` : "";
              const v = c.v == null ? "" : typeof c.v === "string" && c.v.startsWith("=") ? `<span class="v59-fx" title="${esc(c.v)}">ƒx</span>` : esc(c.v);
              return `<td${sp ? ` rowspan="${shown.has(row.r + sp.rs - 1) ? sp.rs : 1}" colspan="${sp.cs}"` : ""} class="${typeof c.v === "string" && !/^[A-Z?/]{1,3}$/.test(c.v) ? "l" : ""}" style="${st}${c.b ? "font-weight:700;" : ""}">${v}</td>`;
            })
            .join("");
          return `${gap}<tr><th class="rn">${row.r}</th>${tds}</tr>`;
        })
        .join("");
      const px = (s.widths || []).map((w) => Math.round((+w || 8.43) * 7 + 5));
      const total = 34 + px.reduce((a, b) => a + b, 0);
      return `<div class="v59-xl-wrap" data-psheet="${i}" ${i ? "hidden" : ""}><table class="v59-xl" style="table-layout:fixed;width:${total}px"><colgroup><col style="width:34px">${px.map((w) => `<col style="width:${w}px">`).join("")}</colgroup><thead><tr><th></th>${s.cols.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table><p class="muted small">${s.total_rows} baris di sheet ini · ditampilkan judul, header, ±10 baris pertama dan rekap. ƒx = rumus Excel hidup.</p></div>`;
    };
    return `${sample ? '<p class="small v59-sample">Pratinjau memakai <b>data contoh</b> (bukan data karyawan asli).</p>' : '<p class="small muted">Pratinjau memakai data absensi asli; NIK & rekening disamarkan.</p>'}<div class="row gap wrapr v59-ptabs">${tabs}</div>${sheets.map(one).join("")}`;
  }
  function bindPreviewTabs(box) {
    box.querySelectorAll("[data-ptab]").forEach((b) =>
      b.addEventListener("click", () => {
        box.querySelectorAll("[data-ptab]").forEach((x) => x.classList.toggle("on", x === b));
        box.querySelectorAll("[data-psheet]").forEach((x) => (x.hidden = x.dataset.psheet !== b.dataset.ptab));
      }),
    );
  }

  /* ================= Pengelola template ================= */
  async function manager(scope, target, opts = {}) {
    const { openModal, closeModal } = M();
    const w = openModal(`<div class="v59-tpl"><div class="row between wrapr"><h3>Template Ekspor ${scopeLabel(scope)}${target ? " · " + esc(opts.targetLabel || target) : ""}</h3>
      <div class="row gap"><button type="button" class="secondary" data-vtab="list">Template</button><button type="button" class="secondary" data-vtab="alias">Padanan nama</button><button type="button" class="secondary" data-close>Tutup</button></div></div>
      <div data-body><p class="muted">Memuat…</p></div></div>`);
    w.querySelector(".ui-dialog-card").classList.add("v59-wide", "v59-ui");
    w.querySelector("[data-close]").onclick = () => closeModal();
    const body = w.querySelector("[data-body]");
    let showArchived = false;
    const renderList = async () => {
      body.innerHTML = '<p class="muted">Memuat…</p>';
      let d;
      try {
        d = await jget(`/api/v1/export-templates?scope=${scope}&target=${enc(target || "")}&archived=${showArchived}`);
      } catch (e) {
        body.innerHTML = `<p class="warn-text">${esc(e.message)}</p>`;
        return;
      }
      const can = d.can_edit;
      body.innerHTML = `<p class="muted small">Template menentukan bentuk file Excel ekspor absensi. Template <b>bawaan</b> tidak bisa diubah — gunakan <b>Duplikat</b> lalu ubah salinannya.
        ${can ? "" : "Akun Anda hanya bisa memilih template saat ekspor (perlu akses <b>Template Ekspor: Edit</b> untuk mengubah)."}</p>
        <div class="row gap wrapr" style="margin:6px 0">${can ? '<button type="button" class="primary" data-new>+ Buat template</button>' : ""}
        <label class="row gap small"><input type="checkbox" data-arch ${showArchived ? "checked" : ""}> Tampilkan yang diarsipkan</label></div>
        <div class="table-wrap"><table class="v59-tpl-table"><thead><tr><th>Nama</th><th>Berlaku</th><th>Versi</th><th>Diubah</th><th></th></tr></thead><tbody>
        ${d.items
          .map(
            (t) => `<tr><td><b>${esc(t.name)}</b> ${t.is_builtin ? '<span class="badge muted">Bawaan</span>' : ""} ${t.id === d.default_id ? '<span class="badge ok">Default</span>' : ""} ${t.is_archived ? '<span class="badge muted">Arsip</span>' : ""}</td>
          <td>${t.target ? esc(t.target) : "Semua"}</td><td>v${t.version}</td><td class="small">${esc(t.updated_at ? new Date(t.updated_at).toLocaleString("id-ID", { dateStyle: "short", timeStyle: "short" }) : "")}<br><span class="muted">${esc(t.updated_by || "")}</span></td>
          <td><div class="row gap wrapr"><button type="button" class="secondary sm" data-tact="edit" data-id="${t.id}">${t.is_builtin || !can ? "Lihat" : "Ubah"}</button>
          ${can ? `<button type="button" class="secondary sm" data-tact="dup" data-id="${t.id}">Duplikat</button>` : ""}
          ${can && !t.is_archived && t.id !== d.default_id && target ? `<button type="button" class="secondary sm" data-tact="def" data-id="${t.id}">Jadikan default ${esc(target)}</button>` : ""}
          <button type="button" class="secondary sm" data-tact="hist" data-id="${t.id}">Riwayat</button>
          ${can && !t.is_builtin ? `<button type="button" class="secondary sm" data-tact="${t.is_archived ? "unarch" : "arch"}" data-id="${t.id}">${t.is_archived ? "Pulihkan" : "Arsipkan"}</button>` : ""}
          ${can && t.is_archived ? `<button type="button" class="secondary sm danger" data-tact="del" data-id="${t.id}">Hapus</button>` : ""}</div></td></tr>`,
          )
          .join("")}</tbody></table></div>`;
      const q = (s) => body.querySelector(s);
      q("[data-arch]").onchange = (e) => {
        showArchived = e.target.checked;
        renderList();
      };
      if (q("[data-new]"))
        q("[data-new]").onclick = async () => {
          const base = await jget(`/api/v1/export-templates/${d.default_id}`);
          editor({ scope, target, tpl: { name: "", scope, target: target || "", definition: base.definition, is_builtin: false, version: 0 }, can, back: renderList });
        };
      body.querySelectorAll("[data-tact]").forEach((b) =>
        b.addEventListener("click", async () => {
          const id = b.dataset.id,
            a = b.dataset.tact;
          try {
            if (a === "edit") return editor({ scope, target, tpl: await jget(`/api/v1/export-templates/${id}`), can, back: renderList });
            if (a === "hist") return history(id, renderList, can);
            if (a === "dup") {
              const name = prompt("Nama salinan template:", "");
              if (name === null) return;
              const t = await jsend(`/api/v1/export-templates/${id}/duplicate`, "POST", { name: name || undefined, target: target || "" });
              toast("Template diduplikat.");
              return editor({ scope, target, tpl: t, can, back: renderList });
            }
            if (a === "def") await jsend(`/api/v1/export-templates/${id}/default`, "POST", { target });
            if (a === "arch" || a === "unarch") await jsend(`/api/v1/export-templates/${id}/archive`, "POST", { archived: a === "arch" });
            if (a === "del") {
              if (!confirm("Hapus permanen template ini beserta riwayat versinya?")) return;
              await api(`/api/v1/export-templates/${id}`, { method: "DELETE" });
            }
            toast("Tersimpan.");
            renderList();
          } catch (e) {
            toast(e.message, "error", 8000);
          }
        }),
      );
    };
    const renderAlias = () => aliases(body, scope, target);
    w.querySelector('[data-vtab="list"]').onclick = renderList;
    w.querySelector('[data-vtab="alias"]').onclick = renderAlias;
    if (opts.tab === "alias") renderAlias();
    else renderList();
  }

  async function history(id, back, can) {
    const { openModal } = M();
    const d = await jget(`/api/v1/export-templates/${id}/versions`);
    const w = openModal(`<h3>Riwayat versi</h3><div class="table-wrap"><table><thead><tr><th>Versi</th><th>Nama</th><th>Catatan</th><th>Oleh</th><th>Waktu</th><th></th></tr></thead><tbody>
      ${d.items.map((v, i) => `<tr><td>v${v.version}</td><td>${esc(v.name)}</td><td>${esc(v.note || "")}</td><td>${esc(v.created_by)}</td><td class="small">${esc(new Date(v.created_at).toLocaleString("id-ID", { dateStyle: "short", timeStyle: "short" }))}</td><td>${can && i ? `<button type="button" class="secondary sm" data-rv="${v.version}">Kembalikan</button>` : ""}</td></tr>`).join("")}
      </tbody></table></div><div class="ui-dialog-actions"><button type="button" class="secondary" data-back>Kembali</button></div>`);
    w.querySelector(".ui-dialog-card").classList.add("v59-ui");
    w.querySelector("[data-back]").onclick = () => manager.last && manager.last();
    w.querySelectorAll("[data-rv]").forEach((b) =>
      b.addEventListener("click", async () => {
        if (!confirm(`Kembalikan ke versi ${b.dataset.rv}? Isi versi itu disimpan sebagai versi baru; riwayat tidak dihapus.`)) return;
        try {
          await jsend(`/api/v1/export-templates/${id}/restore`, "POST", { version: +b.dataset.rv });
          toast("Versi dikembalikan.");
          manager.last && manager.last();
        } catch (e) {
          toast(e.message, "error", 8000);
        }
      }),
    );
  }

  /* ================= Editor formulir ================= */
  const opt = (v, cur, label) => `<option value="${esc(v)}" ${String(v) === String(cur) ? "selected" : ""}>${esc(label == null ? v : label)}</option>`;
  const fld = (label, inner, hint) => `<label class="field"><span>${label}</span>${inner}${hint ? `<small class="muted">${hint}</small>` : ""}</label>`;

  async function editor({ scope, target, tpl, can, back }) {
    const sch = await schema();
    const ro = !can || tpl.is_builtin;
    const D = clone(tpl.definition || {});
    D.sheets = D.sheets || [];
    let cur = Math.max(0, D.sheets.findIndex((s) => s.jenis === "matriks"));
    let jsonMode = false,
      timer = null,
      month = curMonth();
    const { openModal } = M();
    const w = openModal(`<div class="v59-tpl-ed">
      <div class="row between wrapr"><h3>${ro ? "Lihat" : tpl.id ? "Ubah" : "Buat"} template ${scopeLabel(scope)}</h3>
      <div class="row gap wrapr">${isOwner() || can ? '<button type="button" class="secondary sm" data-json>Lihat JSON</button>' : ""}<button type="button" class="secondary sm" data-back>Kembali ke daftar</button></div></div>
      <div class="row gap wrapr" style="align-items:flex-end">${fld("Nama template", `<input data-name maxlength="80" value="${esc(tpl.name || "")}" ${ro ? "disabled" : ""}>`)}
      ${fld(scope === "gw" ? "Berlaku untuk Gateway" : "Berlaku untuk proyek", `<input data-target maxlength="80" value="${esc(tpl.target || "")}" placeholder="kosong = semua" ${ro ? "disabled" : ""}>`)}
      ${ro ? "" : fld("Catatan perubahan", '<input data-note maxlength="200" placeholder="opsional">')}</div>
      <div class="v59-tpl-split"><div class="v59-tpl-form" data-form></div>
      <div class="v59-tpl-prev"><div class="row gap wrapr" style="align-items:flex-end">${fld("Bulan pratinjau", `<input type="month" data-pm value="${month}">`)}
        <label class="row gap small"><input type="checkbox" data-psample ${target ? "" : "checked disabled"}> Data contoh</label>
        <button type="button" class="secondary sm" data-prev>Perbarui pratinjau</button><button type="button" class="secondary sm" data-sample>Unduh contoh .xlsx</button></div>
        <div data-pbox class="v59-pbox"><p class="muted">Memuat pratinjau…</p></div></div></div>
      <div data-status class="small"></div>
      <div class="ui-dialog-actions">${ro ? "" : '<button type="button" class="primary" data-save>Simpan template</button>'}<button type="button" class="secondary" data-back2>Tutup</button></div></div>`);
    w.querySelector(".ui-dialog-card").classList.add("v59-wide", "v59-ui");
    const q = (s) => w.querySelector(s);
    const status = (h, warn) => {
      q("[data-status]").innerHTML = h;
      q("[data-status]").classList.toggle("warn-text", !!warn);
    };
    q("[data-back]").onclick = q("[data-back2]").onclick = () => (back ? manager.last() : M().closeModal());

    const S = () => D.sheets[cur];
    function sheetList() {
      return `<div class="v59-sheets">${D.sheets
        .map((s, i) => `<button type="button" class="chip ${i === cur ? "on" : ""}" data-sh="${i}">${esc(s.nama_sheet || s.jenis)} <span class="muted">· ${esc(sch.jenis_sheet[s.jenis] || s.jenis)}</span></button>`)
        .join("")}${ro ? "" : `<select data-addsheet><option value="">+ Tambah sheet…</option>${Object.entries(sch.jenis_sheet).map(([k, v]) => opt(k, "", v)).join("")}</select>`}</div>`;
    }
    function identCols(s) {
      const cols = s.kolom_identitas || [];
      const all = sch.kolom_identitas;
      return `<div class="v59-tpl-cols" data-cols>${cols
        .map(
          (c, i) => `<div class="v59-tpl-col" draggable="${!ro}" data-ci="${i}"><span class="muted" aria-hidden="true">⋮⋮</span><b style="min-width:110px">${esc(c.kunci)}</b>
        <input data-cj="${i}" value="${esc(c.judul || "")}" placeholder="${esc(all[c.kunci] ? all[c.kunci].judul : "")}" style="width:150px" ${ro ? "disabled" : ""}>
        <input type="number" data-cw="${i}" value="${c.lebar || ""}" placeholder="${all[c.kunci] ? all[c.kunci].lebar : ""}" min="2" max="80" step="0.5" style="width:70px" title="Lebar kolom" ${ro ? "disabled" : ""}>
        ${all[c.kunci] && all[c.kunci].disamarkan ? '<span class="badge muted" title="Selalu disamarkan sesuai aturan data penting">disamarkan</span>' : ""}
        ${ro ? "" : `<button type="button" class="linklike" data-cdel="${i}" aria-label="Hapus kolom">✕</button>`}</div>`,
        )
        .join("")}</div>${ro ? "" : `<select data-cadd><option value="">+ Tambah kolom…</option>${Object.keys(all).filter((k) => !cols.some((c) => c.kunci === k)).map((k) => opt(k, "", all[k].judul)).join("")}</select>`}`;
    }
    function matrixForm(s) {
      s.kolom_tanggal = s.kolom_tanggal || { mode: "kode_shift", jumlah: "bulan", peta_kode: { jenis: "shift_ab", kode_tidak_pasti: "?" } };
      const kt = s.kolom_tanggal,
        pk = kt.peta_kode || (kt.peta_kode = { jenis: "shift_ab", kode_tidak_pasti: "?" });
      s.judul = s.judul || [];
      while (s.judul.length < 3) s.judul.push({ teks: "", gaya: s.judul.length ? "catatan" : "judul", gabung: !s.judul.length });
      const rb = (s.rekap_bawah = s.rekap_bawah || {});
      rb.total_per_tanggal = rb.total_per_tanggal || { aktif: false };
      rb.total_lembur = rb.total_lembur || { aktif: false };
      rb.per_kode = rb.per_kode || [];
      const kn = (s.kolom_nilai = s.kolom_nilai || { aktif: false });
      const tipe = (s.filter && s.filter.tipe) || [];
      const dis = ro ? "disabled" : "";
      const lemburSheets = D.sheets.filter((x) => x.jenis === "matriks" && x.kolom_tanggal && x.kolom_tanggal.mode === "lembur_jam");
      return `
      <fieldset><legend>Sheet</legend><div class="row gap wrapr">${fld("Nama sheet", `<input data-k="nama_sheet" value="${esc(s.nama_sheet || "")}" maxlength="60" ${dis}>`, "Variabel: {tipe} {ym} {BULAN} {tahun} {gw_kode} {proyek}")}
        ${fld("Satu sheet per", `<select data-k="ulang" ${dis}>${opt("bulan_tipe", s.ulang, "bulan × tipe karyawan")}${opt("bulan", s.ulang, "bulan")}</select>`)}
        ${fld("Tipe karyawan", `<span class="row gap">${sch.tipe.map((t) => `<label class="row gap small"><input type="checkbox" data-tipe="${t}" ${tipe.includes(t) ? "checked" : ""} ${dis}>${t}</label>`).join("")}</span>`, "Tidak dicentang = semua")}
        ${fld("Filter divisi", `<input data-k="filter.divisi" value="${esc(((s.filter && s.filter.divisi) || []).join(", "))}" placeholder="kosong = semua" ${dis}>`)}</div></fieldset>
      <fieldset><legend>Judul (baris 1–3)</legend>${s.judul
        .slice(0, 3)
        .map(
          (j, i) => `<div class="row gap wrapr"><input data-jt="${i}" value="${esc(j.teks || "")}" maxlength="200" style="flex:1;min-width:240px" placeholder="Baris ${i + 1}" ${dis}>
        <select data-jg="${i}" ${dis}>${opt("judul", j.gaya, "Judul besar")}${opt("subjudul", j.gaya, "Subjudul")}${opt("catatan", j.gaya, "Catatan kecil")}</select>
        <label class="row gap small"><input type="checkbox" data-jm="${i}" ${j.gabung ? "checked" : ""} ${dis}>Gabung sel</label></div>`,
        )
        .join("")}<small class="muted">Variabel: ${sch.variabel.map((v) => "{" + v + "}").join(" ")}</small>
        <label class="row gap small"><input type="checkbox" data-k="baris_total_atas.aktif" ${s.baris_total_atas && s.baris_total_atas.aktif ? "checked" : ""} ${dis}> Baris 4: total keseluruhan (SUM)</label></fieldset>
      <fieldset><legend>Kolom identitas (seret untuk mengubah urutan)</legend>${identCols(s)}<small class="muted">Data diambil dari Master Data Karyawan. No. HP & rekening selalu disamarkan sesuai aturan data penting.</small></fieldset>
      <fieldset><legend>Kolom tanggal & peta kode</legend><div class="row gap wrapr">
        ${fld("Isi sel tanggal", `<select data-k="kolom_tanggal.mode" ${dis}>${Object.entries(sch.mode_tanggal).map(([k, v]) => opt(k, kt.mode, v)).join("")}</select>`)}
        ${fld("Jumlah kolom", `<select data-k="kolom_tanggal.jumlah" ${dis}>${opt("bulan", kt.jumlah, "Sesuai jumlah hari bulan")}${opt("31", kt.jumlah, "Selalu 31")}</select>`)}
        ${kt.mode === "kode_shift" ? fld("Peta kode", `<select data-k="kolom_tanggal.peta_kode.jenis" ${dis}>${opt("shift_ab", pk.jenis, "A/B dari logika shift Gateway")}${opt("rentang_jam", pk.jenis, "Shift bernama (rentang jam masuk)")}${scope === "scm" ? opt("status", pk.jenis, "Status SCM (H/I/S/A)") : ""}</select>`) : ""}
        ${kt.mode === "hadir" ? fld("Kode hadir", `<input data-k="kolom_tanggal.peta_kode.kode_hadir" value="${esc(pk.kode_hadir || "H")}" maxlength="5" style="width:70px" ${dis}>`) : ""}
        ${fld("Kode tidak pasti", `<input data-k="kolom_tanggal.peta_kode.kode_tidak_pasti" value="${esc(pk.kode_tidak_pasti || "?")}" maxlength="3" style="width:60px" ${dis}>`, "Masuk sheet PERIKSA")}</div>
        ${kt.mode === "kode_shift" && pk.jenis === "rentang_jam" ? rangeEditor(pk, dis) : ""}
        ${kt.mode === "lembur_jam" ? lemburEditor(kt, dis) : ""}
        <small class="muted">Singkatan hari (SN SL RB KM JM SB MN) dihitung sistem dari tanggal periode.</small></fieldset>
      <fieldset><legend>Kolom ringkasan</legend>${(s.kolom_ringkasan || [])
        .map(
          (r, i) => `<div class="row gap wrapr"><select data-rk="${i}" ${dis}>${opt("total_hadir", r.kunci, "Total hadir")}${opt("hitung_kode", r.kunci, "Hitung kode")}${opt("total_lembur", r.kunci, "Total lembur (jam)")}</select>
        <input data-rj="${i}" value="${esc(r.judul || "")}" maxlength="40" placeholder="Judul kolom" ${dis}>
        ${r.kunci === "hitung_kode" ? `<input data-rc="${i}" value="${esc(r.kode || "")}" maxlength="5" style="width:60px" placeholder="Kode" ${dis}><select data-rm="${i}" ${dis}>${opt("persis", r.cocok, "persis")}${opt("mengandung", r.cocok, "mengandung")}</select>` : ""}
        ${r.kunci === "total_hadir" ? `<select data-rr="${i}" ${dis}>${opt("kode", r.rumus, "COUNTIF per kode")}${opt("hari_unik", r.rumus, "Hari unik (format V58)")}</select><label class="small">Hari dua shift dihitung <input type="number" data-rb="${i}" value="${r.bobot_gabungan == null ? 1 : r.bobot_gabungan}" min="0" max="3" style="width:50px" ${dis}>×</label>` : ""}
        ${ro ? "" : `<button type="button" class="linklike" data-rdel="${i}">✕</button>`}</div>`,
        )
        .join("")}${ro ? "" : '<button type="button" class="secondary sm" data-radd>+ Kolom ringkasan</button>'}</fieldset>
      <fieldset><legend>Rekap bawah</legend>
        <label class="row gap small"><input type="checkbox" data-k="rekap_bawah.total_per_tanggal.aktif" ${rb.total_per_tanggal.aktif ? "checked" : ""} ${dis}> Total per tanggal</label>
        ${(rb.per_kode || []).map((p, i) => `<div class="row gap"><input data-pl="${i}" value="${esc(p.label || "")}" placeholder="Label" maxlength="40" ${dis}><input data-pc="${i}" value="${esc(p.kode || "")}" placeholder="Kode" maxlength="5" style="width:60px" ${dis}>${ro ? "" : `<button type="button" class="linklike" data-pdel="${i}">✕</button>`}</div>`).join("")}
        ${ro ? "" : '<button type="button" class="secondary sm" data-padd>+ Baris hitung kode</button>'}
        <label class="row gap small"><input type="checkbox" data-k="rekap_bawah.total_lembur.aktif" ${rb.total_lembur.aktif ? "checked" : ""} ${dis || (!lemburSheets.length ? "disabled" : "")}> Total lembur (dari sheet lembur di file & periode yang sama)</label>
        ${!lemburSheets.length ? '<small class="muted">Tambahkan sheet dengan isi "Jam lembur" untuk mengaktifkan. Sheet lembur hanya dibuat bila ada data Jam Out dari impor harian — data lembur tidak dikarang.</small>' : ""}</fieldset>
      <fieldset><legend>Kolom nilai bantu</legend><label class="row gap small"><input type="checkbox" data-k="kolom_nilai.aktif" ${kn.aktif ? "checked" : ""} ${dis}> Aktifkan (bawaan mati)</label>
        ${kn.aktif ? `<div class="row gap wrapr">${fld("Tarif per hari", `<input type="number" data-k="kolom_nilai.tarif_per_hari" value="${kn.tarif_per_hari || 0}" min="0" step="500" ${dis}>`)}${fld("Potongan", `<input type="number" data-k="kolom_nilai.potongan" value="${kn.potongan || 0}" min="0" step="500" ${dis}>`)}</div>` : ""}
        <small class="warn-text">Hanya hitungan bantu di file ekspor (=TOTAL×tarif − potongan), <b>bukan payroll Gateway</b>. Gaji & payroll tetap dihitung di tab Gaji/Payroll.</small></fieldset>`;
    }
    function rangeEditor(pk, dis) {
      pk.rentang = pk.rentang || [];
      return `<div class="v59-ranges">${pk.rentang
        .map(
          (r, i) => `<div class="row gap wrapr"><input data-gl="${i}" value="${esc(r.label || "")}" placeholder="Nama shift" maxlength="40" ${dis}><input data-gk="${i}" value="${esc(r.kode || "")}" placeholder="Kode" maxlength="5" style="width:60px" ${dis}>
        <input type="time" data-gf="${i}" value="${esc(r.dari || "")}" ${dis}><span>–</span><input type="time" data-gt="${i}" value="${esc(r.sampai || "")}" ${dis}>${ro ? "" : `<button type="button" class="linklike" data-gdel="${i}">✕</button>`}</div>`,
        )
        .join("")}${ro ? "" : '<button type="button" class="secondary sm" data-gadd>+ Shift</button>'}<small class="muted">Jam masuk menentukan kode. Rentang boleh melewati tengah malam (mis. 19:00–03:59).</small></div>`;
    }
    function lemburEditor(kt, dis) {
      const l = (kt.lembur = kt.lembur || { selesai: { A: "19:00", B: "07:00" }, minimal_menit: 60, pembulatan: "jam_penuh" });
      return `<div class="row gap wrapr">${fld("Shift A selesai", `<input type="time" data-k="kolom_tanggal.lembur.selesai.A" value="${esc(l.selesai.A || "")}" ${dis}>`)}${fld("Shift B selesai", `<input type="time" data-k="kolom_tanggal.lembur.selesai.B" value="${esc(l.selesai.B || "")}" ${dis}>`)}
        ${fld("Minimal (menit)", `<input type="number" data-k="kolom_tanggal.lembur.minimal_menit" value="${l.minimal_menit}" min="0" max="600" style="width:80px" ${dis}>`)}
        ${fld("Pembulatan", `<select data-k="kolom_tanggal.lembur.pembulatan" ${dis}>${opt("jam_penuh", l.pembulatan, "ke bawah, jam penuh")}${opt("setengah_jam", l.pembulatan, "ke bawah, ½ jam")}</select>`)}</div>
        <small class="muted">Jam lembur = Jam Out − jam selesai shift (dari impor harian mesin absen). Tanpa Jam Out sel dibiarkan kosong.</small>`;
    }
    function globalForm() {
      const g = (D.gaya = D.gaya || {}),
        c = (g.cetak = g.cetak || {}),
        pc = (D.pencocokan = D.pencocokan || {}),
        dis = ro ? "disabled" : "";
      const wk = (g.warna_kode = g.warna_kode || {});
      const col = (k, lbl) => fld(lbl, `<input type="color" data-color="${k}" value="#${esc(g[k] || "176B52")}" ${dis}>`);
      return `<fieldset><legend>Pencocokan & pemeriksaan</legend>
        <label class="row gap small"><input type="checkbox" data-g="pencocokan.padanan_nama" ${pc.padanan_nama ? "checked" : ""} ${dis}> Pakai padanan nama untuk absensi tanpa NIK</label>
        <label class="row gap small"><input type="checkbox" data-g="pencocokan.doj_dari_master_data" ${pc.doj_dari_master_data !== false ? "checked" : ""} ${dis}> DOJ diisi dari Master Data bila kosong (tanpa XLOOKUP)</label>
        <label class="row gap small"><input type="checkbox" data-g="sheet_periksa" ${D.sheet_periksa !== false ? "checked" : ""} ${dis}> Sheet PERIKSA (data tidak cocok / perlu dicek)</label></fieldset>
        <fieldset><legend>Gaya</legend><div class="row gap wrapr">${fld("Font", `<select data-g="gaya.font" ${dis}>${sch.font.map((f) => opt(f, g.font || "Arial")).join("")}</select>`)}
        ${fld("Ukuran", `<input type="number" data-g="gaya.ukuran" value="${g.ukuran || 10}" min="6" max="20" style="width:70px" ${dis}>`)}
        ${col("warna_header", "Header")}${col("warna_teks_header", "Teks header")}${col("warna_akhir_pekan", "Minggu")}${col("warna_total", "Baris total")}</div>
        <div class="row gap wrapr">${Object.entries(wk).map(([k, v]) => `<label class="row gap small"><b>${esc(k)}</b><input type="color" data-wk="${esc(k)}" value="#${esc(v)}" ${dis}></label>`).join("")}
        ${ro ? "" : '<input data-wknew placeholder="Kode baru" maxlength="11" style="width:90px"><button type="button" class="secondary sm" data-wkadd>+ Warna kode</button>'}</div>
        <div class="row gap wrapr">${fld("Kertas", `<select data-g="gaya.cetak.kertas" ${dis}>${Object.entries(sch.kertas).map(([k, v]) => opt(k, c.kertas || 9, v)).join("")}</select>`)}
        ${fld("Orientasi", `<select data-g="gaya.cetak.orientasi" ${dis}>${opt("landscape", c.orientasi, "Mendatar")}${opt("portrait", c.orientasi, "Tegak")}</select>`)}
        <label class="row gap small"><input type="checkbox" data-g="gaya.cetak.muat_lebar" ${c.muat_lebar !== false ? "checked" : ""} ${dis}> Muat 1 lebar halaman</label>
        <label class="row gap small"><input type="checkbox" data-g="gaya.freeze" ${g.freeze !== false ? "checked" : ""} ${dis}> Bekukan judul & kolom identitas</label></div></fieldset>`;
    }
    function simpleSheetForm(s) {
      return `<fieldset><legend>${esc(sch.jenis_sheet[s.jenis] || s.jenis)}</legend>${fld("Nama sheet", `<input data-k="nama_sheet" value="${esc(s.nama_sheet || "")}" maxlength="60" ${ro ? "disabled" : ""}>`)}
        <p class="muted small">${{ ringkasan: "Ringkasan seluruh proyek (format V58).", shift_lain: "Kehadiran di shift selain Pagi/Malam.", rincian: "Satu baris per kehadiran beserta cara penentuan shift.", periksa: "Data yang perlu dicek: NIK tidak ada di Master Data, tanpa NIK, shift tidak pasti." }[s.jenis] || ""}</p></fieldset>`;
    }
    function draw() {
      const box = q("[data-form]");
      if (jsonMode) {
        box.innerHTML = `<textarea data-jsontext spellcheck="false" style="width:100%;min-height:60vh;font-family:monospace;font-size:12px" ${ro ? "readonly" : ""}>${esc(JSON.stringify(D, null, 2))}</textarea>
          ${ro ? "" : '<button type="button" class="secondary sm" data-jsonapply>Terapkan JSON ke formulir</button>'}`;
        const ap = box.querySelector("[data-jsonapply]");
        if (ap)
          ap.onclick = () => {
            try {
              const o = JSON.parse(box.querySelector("[data-jsontext]").value);
              Object.keys(D).forEach((k) => delete D[k]);
              Object.assign(D, o);
              D.sheets = D.sheets || [];
              cur = 0;
              jsonMode = false;
              draw();
              schedule();
            } catch (e) {
              status("JSON tidak valid: " + esc(e.message), true);
            }
          };
        return;
      }
      const s = S();
      box.innerHTML =
        sheetList() +
        (s
          ? (s.jenis === "matriks" ? matrixForm(s) : simpleSheetForm(s)) +
            (ro ? "" : `<div class="row gap"><button type="button" class="secondary sm" data-shup>↑ Pindah ke atas</button><button type="button" class="secondary sm danger" data-shdel>Hapus sheet ini</button></div>`)
          : "") +
        globalForm();
      bindForm(box);
    }
    const setPath = (o, path, v) => {
      const ks = path.split(".");
      let x = o;
      ks.slice(0, -1).forEach((k) => (x = x[k] = x[k] && typeof x[k] === "object" ? x[k] : {}));
      x[ks[ks.length - 1]] = v;
    };
    const val = (el) => (el.type === "checkbox" ? el.checked : el.type === "number" ? (el.value === "" ? null : +el.value) : el.value);
    function bindForm(box) {
      const s = S();
      const on = (sel, ev, fn) => box.querySelectorAll(sel).forEach((el) => el.addEventListener(ev, () => fn(el)));
      const redraw = () => {
        draw();
        schedule();
      };
      on("[data-sh]", "click", (el) => {
        cur = +el.dataset.sh;
        draw();
      });
      on("[data-addsheet]", "change", (el) => {
        if (!el.value) return;
        const base = el.value === "matriks" ? clone(sch.default_sheet) : { jenis: el.value, nama_sheet: el.value.toUpperCase() };
        base.id = el.value + "_" + Math.random().toString(36).slice(2, 7);
        D.sheets.push(base);
        cur = D.sheets.length - 1;
        redraw();
      });
      on("[data-k]", "change", (el) => {
        let v = val(el);
        if (el.dataset.k === "filter.divisi") v = String(v || "").split(",").map((x) => x.trim()).filter(Boolean);
        if (el.dataset.k === "kolom_nilai.tarif_per_hari" || el.dataset.k === "kolom_nilai.potongan") v = +v || 0;
        setPath(s, el.dataset.k, v);
        if (el.dataset.k === "kolom_tanggal.mode") {
          const pk = s.kolom_tanggal.peta_kode || {};
          s.kolom_tanggal.peta_kode = v === "hadir" ? { jenis: "hadir", kode_hadir: "H", kode_tidak_pasti: pk.kode_tidak_pasti || "?" } : { jenis: scope === "scm" ? "status" : "shift_ab", kode_tidak_pasti: pk.kode_tidak_pasti || "?" };
        }
        redraw();
      });
      on("[data-tipe]", "change", () => {
        s.filter = s.filter || {};
        s.filter.tipe = [...box.querySelectorAll("[data-tipe]:checked")].map((x) => x.dataset.tipe);
        schedule();
      });
      on("[data-jt]", "input", (el) => ((s.judul[+el.dataset.jt].teks = el.value), schedule()));
      on("[data-jg]", "change", (el) => ((s.judul[+el.dataset.jg].gaya = el.value), schedule()));
      on("[data-jm]", "change", (el) => ((s.judul[+el.dataset.jm].gabung = el.checked), schedule()));
      on("[data-cj]", "change", (el) => ((s.kolom_identitas[+el.dataset.cj].judul = el.value || undefined), schedule()));
      on("[data-cw]", "change", (el) => ((s.kolom_identitas[+el.dataset.cw].lebar = el.value ? +el.value : undefined), schedule()));
      on("[data-cdel]", "click", (el) => (s.kolom_identitas.splice(+el.dataset.cdel, 1), redraw()));
      on("[data-cadd]", "change", (el) => el.value && (s.kolom_identitas.push({ kunci: el.value }), redraw()));
      // seret untuk mengubah urutan kolom identitas
      let dragFrom = null;
      box.querySelectorAll("[data-ci]").forEach((el) => {
        el.addEventListener("dragstart", () => ((dragFrom = +el.dataset.ci), el.classList.add("drag")));
        el.addEventListener("dragend", () => el.classList.remove("drag"));
        el.addEventListener("dragover", (e) => e.preventDefault());
        el.addEventListener("drop", (e) => {
          e.preventDefault();
          const to = +el.dataset.ci;
          if (dragFrom == null || dragFrom === to) return;
          const [m] = s.kolom_identitas.splice(dragFrom, 1);
          s.kolom_identitas.splice(to, 0, m);
          dragFrom = null;
          redraw();
        });
      });
      const rk = s.kolom_ringkasan || (s.kolom_ringkasan = []);
      on("[data-rk]", "change", (el) => ((rk[+el.dataset.rk] = { kunci: el.value, judul: rk[+el.dataset.rk].judul }), redraw()));
      on("[data-rj]", "change", (el) => ((rk[+el.dataset.rj].judul = el.value), schedule()));
      on("[data-rc]", "change", (el) => ((rk[+el.dataset.rc].kode = el.value), schedule()));
      on("[data-rm]", "change", (el) => ((rk[+el.dataset.rm].cocok = el.value), schedule()));
      on("[data-rr]", "change", (el) => ((rk[+el.dataset.rr].rumus = el.value), schedule()));
      on("[data-rb]", "change", (el) => ((rk[+el.dataset.rb].bobot_gabungan = +el.value || 0), schedule()));
      on("[data-rdel]", "click", (el) => (rk.splice(+el.dataset.rdel, 1), redraw()));
      on("[data-radd]", "click", () => (rk.push({ kunci: "hitung_kode", kode: "A", judul: "KODE A", cocok: "persis" }), redraw()));
      const pk = s.rekap_bawah ? s.rekap_bawah.per_kode : [];
      on("[data-pl]", "change", (el) => ((pk[+el.dataset.pl].label = el.value), schedule()));
      on("[data-pc]", "change", (el) => ((pk[+el.dataset.pc].kode = el.value), schedule()));
      on("[data-pdel]", "click", (el) => (pk.splice(+el.dataset.pdel, 1), redraw()));
      on("[data-padd]", "click", () => (pk.push({ label: "SHIFT", kode: "H" }), redraw()));
      const rg = s.kolom_tanggal && s.kolom_tanggal.peta_kode ? s.kolom_tanggal.peta_kode.rentang || [] : [];
      on("[data-gl]", "change", (el) => ((rg[+el.dataset.gl].label = el.value), schedule()));
      on("[data-gk]", "change", (el) => ((rg[+el.dataset.gk].kode = el.value), schedule()));
      on("[data-gf]", "change", (el) => ((rg[+el.dataset.gf].dari = el.value), schedule()));
      on("[data-gt]", "change", (el) => ((rg[+el.dataset.gt].sampai = el.value), schedule()));
      on("[data-gdel]", "click", (el) => (rg.splice(+el.dataset.gdel, 1), redraw()));
      on("[data-gadd]", "click", () => {
        s.kolom_tanggal.peta_kode.rentang = rg;
        rg.push({ label: "Shift", kode: "H", dari: "07:00", sampai: "18:59" });
        redraw();
      });
      on("[data-g]", "change", (el) => (setPath(D, el.dataset.g, el.dataset.g === "gaya.cetak.kertas" ? +el.value : val(el)), schedule()));
      on("[data-color]", "change", (el) => ((D.gaya[el.dataset.color] = el.value.slice(1).toUpperCase()), schedule()));
      on("[data-wk]", "change", (el) => ((D.gaya.warna_kode[el.dataset.wk] = el.value.slice(1).toUpperCase()), schedule()));
      on("[data-wkadd]", "click", () => {
        const k = (box.querySelector("[data-wknew]").value || "").trim();
        if (k) (D.gaya.warna_kode[k] = "FFF2CC"), redraw();
      });
      on("[data-shup]", "click", () => {
        if (cur > 0) {
          const [m] = D.sheets.splice(cur, 1);
          D.sheets.splice(cur - 1, 0, m);
          cur--;
          redraw();
        }
      });
      on("[data-shdel]", "click", () => {
        if (!confirm("Hapus sheet ini dari template?")) return;
        D.sheets.splice(cur, 1);
        cur = Math.max(0, cur - 1);
        redraw();
      });
    }
    async function preview() {
      const pbox = q("[data-pbox]");
      pbox.innerHTML = '<p class="muted">Menyusun pratinjau…</p>';
      try {
        const d = await jsend("/api/v1/export-templates/preview", "POST", {
          scope,
          target: q("[data-psample]").checked ? "" : target || "",
          sample: q("[data-psample]").checked,
          month: q("[data-pm]").value || curMonth(),
          definition: D,
        });
        pbox.innerHTML = previewHTML(d.sheets, d.sample);
        bindPreviewTabs(pbox);
        status("");
      } catch (e) {
        pbox.innerHTML = `<div class="warn-text">${errList(e)}</div>`;
      }
    }
    function schedule() {
      clearTimeout(timer);
      timer = setTimeout(preview, 700);
    }
    q("[data-prev]").onclick = preview;
    q("[data-pm]").onchange = preview;
    q("[data-psample]").onchange = preview;
    q("[data-sample]").onclick = async () => {
      try {
        const r = await api("/api/v1/export-templates/sample.xlsx", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ scope, definition: D, month: q("[data-pm]").value || curMonth() }),
        });
        await saveBlob(await r.blob(), `CONTOH-${(q("[data-name]").value || "TEMPLATE").replace(/[^A-Za-z0-9]+/g, "-")}.xlsx`);
      } catch (e) {
        status(errList(e), true);
      }
    };
    const jb = q("[data-json]");
    if (jb)
      jb.onclick = () => {
        jsonMode = !jsonMode;
        jb.textContent = jsonMode ? "Kembali ke formulir" : "Lihat JSON";
        draw();
      };
    const sv = q("[data-save]");
    if (sv)
      sv.onclick = async () => {
        const name = q("[data-name]").value.trim(),
          tgt = q("[data-target]").value.trim();
        if (!name) return status("Nama template wajib diisi.", true);
        sv.disabled = true;
        try {
          const body = { name, target: tgt, definition: D, note: (q("[data-note]") || {}).value || "" };
          const t = tpl.id
            ? await jsend(`/api/v1/export-templates/${tpl.id}`, "PUT", { ...body, base_version: tpl.version })
            : await jsend("/api/v1/export-templates", "POST", { ...body, scope });
          tpl.id = t.id;
          tpl.version = t.version;
          status(`Tersimpan sebagai versi ${t.version}.`);
          toast("Template tersimpan (v" + t.version + ").");
        } catch (e) {
          status(errList(e), true);
        }
        sv.disabled = false;
      };
    draw();
    preview();
  }

  /* ================= Padanan nama ================= */
  async function aliases(body, scope, target) {
    body.innerHTML = '<p class="muted">Memuat…</p>';
    let d;
    try {
      d = await jget(`/api/v1/name-aliases?scope=${scope}&target=${enc(target || "")}`);
    } catch (e) {
      body.innerHTML = `<p class="warn-text">${esc(e.message)}</p>`;
      return;
    }
    body.innerHTML = `<p class="muted small">Padanan nama menghubungkan nama di file absensi (tanpa NIK) ke NIK di Master Data — pengganti Sheet4/Sheet5 manual. Dipakai saat impor harian dan ekspor dengan template yang mengaktifkan padanan nama.</p>
      <div class="row gap wrapr" style="align-items:flex-end">${fld("Nama di absensi", '<input data-an maxlength="120">')}${fld("NIK (16 digit)", '<input data-ak inputmode="numeric" maxlength="16">')}
      ${fld("Berlaku untuk", `<input data-at value="${esc(target || "")}" placeholder="kosong = semua" maxlength="80">`)}${fld("Catatan", '<input data-ac maxlength="200">')}<button type="button" class="primary" data-asave>Simpan padanan</button></div>
      <div class="table-wrap"><table><thead><tr><th>Nama di absensi</th><th>Karyawan (Master Data)</th><th>NIK</th><th>Berlaku</th><th>Catatan</th><th></th></tr></thead><tbody>
      ${d.items.map((a) => `<tr><td>${esc(a.alias_name)}</td><td>${esc(a.employee_name || "—")}</td><td>${esc(a.nik)}</td><td>${esc(a.target || "Semua")}</td><td>${esc(a.note || "")}</td><td><button type="button" class="linklike" data-adel="${a.id}">Hapus</button></td></tr>`).join("") || '<tr><td colspan="6" class="muted">Belum ada padanan nama.</td></tr>'}
      </tbody></table></div>`;
    const q = (s) => body.querySelector(s);
    q("[data-asave]").onclick = async () => {
      try {
        const r = await jsend("/api/v1/name-aliases", "POST", { scope, target: q("[data-at]").value.trim(), alias_name: q("[data-an]").value, nik: q("[data-ak]").value, note: q("[data-ac]").value });
        toast("Padanan tersimpan: " + r.employee_name);
        aliases(body, scope, target);
      } catch (e) {
        toast(e.message, "error", 8000);
      }
    };
    body.querySelectorAll("[data-adel]").forEach((b) =>
      b.addEventListener("click", async () => {
        if (!confirm("Hapus padanan nama ini?")) return;
        try {
          await api(`/api/v1/name-aliases/${b.dataset.adel}`, { method: "DELETE" });
          aliases(body, scope, target);
        } catch (e) {
          toast(e.message, "error");
        }
      }),
    );
  }

  /* ================= Ekspor dengan template (job X/N) ================= */
  async function exportWithTemplate({ scope, target, title, month, date_from, date_to, template_id }) {
    return J().runJobDialog({
      title: `Ekspor absensi ${title || target}`,
      ctx: "export_" + scope + "_" + target,
      start: () =>
        jsend("/api/v1/export-templates/export", "POST", {
          scope,
          target,
          template_id: template_id || undefined,
          month: month || undefined,
          date_from: date_from || undefined,
          date_to: date_to || undefined,
        }),
      done: async (st, w) => {
        if (st.status !== "done") return;
        const act = w.querySelector(".ui-dialog-actions");
        const b = document.createElement("button");
        b.type = "button";
        b.className = "primary";
        b.textContent = "Unduh lagi";
        b.onclick = () => downloadJobFile(st.id || st.job_id, (st.result && st.result.filename) || "absensi.xlsx");
        act.prepend(b);
        try {
          await downloadJobFile(st.id || st.job_id, (st.result && st.result.filename) || "absensi.xlsx");
          toast("File siap: " + ((st.result && st.result.filename) || ""));
        } catch (e) {
          toast(e.message, "error");
        }
      },
    });
  }

  /** Isi <select> pilihan template (dipakai kartu ekspor modul). */
  async function fillTemplateSelect(sel, scope, target) {
    if (!sel) return;
    try {
      const d = await jget(`/api/v1/export-templates?scope=${scope}&target=${enc(target || "")}`);
      sel.innerHTML = d.items.map((t) => opt(t.id, d.default_id, t.name + (t.id === d.default_id ? " (default)" : ""))).join("");
      sel.dataset.canEdit = d.can_edit ? "1" : "";
    } catch (e) {
      sel.innerHTML = '<option value="">(template bawaan)</option>';
    }
  }

  /* ================= Impor absensi harian Gateway ================= */
  async function gwDailyImport(gw, gwName, onDone) {
    const { openModal } = M();
    const w = openModal(`<h3>Impor absensi harian ${esc(gwName || "Gateway " + gw)}</h3>
      <p class="muted small">Pilih file <b>Laporan Kehadiran</b> dari mesin absen (Reguler, berisi jam In/Out) dan/atau file <b>TANGGAL … SHIFT A/B</b> (PHL). Bisa beberapa file sekaligus. Data yang sudah ada tidak ditimpa; Jam Out disimpan sebagai sumber lembur.</p>
      <input type="file" accept=".xlsx" multiple data-files>
      <div data-prog></div><div data-res></div>
      <div class="ui-dialog-actions"><button type="button" class="primary" data-read>Baca file</button><button type="button" class="secondary" data-x>Tutup</button></div>`);
    w.querySelector(".ui-dialog-card").classList.add("v59-wide", "v59-ui");
    const q = (s) => w.querySelector(s);
    q("[data-x]").onclick = () => M().closeModal();
    q("[data-read]").onclick = async () => {
      const files = [...(q("[data-files]").files || [])];
      if (!files.length) return toast("Pilih file .xlsx terlebih dahulu.", "error");
      const fd = new FormData();
      fd.append("gw", gw);
      files.forEach((f) => fd.append("files", f, f.name));
      q("[data-read]").disabled = true;
      let st;
      try {
        const r = await J().uploadWithProgress("/api/v1/gw/daily-import", fd, (p) => (q("[data-prog]").innerHTML = J().progressHTML(null, p)));
        st = await J().watchJob(r.job_id, (s) => (q("[data-prog]").innerHTML = J().progressHTML(s)), "gw_daily_" + gw, "Impor absensi harian");
      } catch (e) {
        q("[data-prog]").innerHTML = J().progressHTML({ status: "failed", message: e.message, stage_label: "Gagal" });
        q("[data-read]").disabled = false;
        return;
      }
      q("[data-read]").disabled = false;
      if (st.status !== "done") return;
      const res = st.result;
      const c = res.counts;
      const projOpts = (res.projects || []).map((p) => opt(p.prefix, "", `${p.nama} · ${p.bulan}`)).join("");
      q("[data-res]").innerHTML = `${res.errors && res.errors.length ? `<p class="warn-text small">${res.errors.map(esc).join("<br>")}</p>` : ""}
        <p><b>${c.rows}</b> baris dibaca · <span class="badge ok">${c.ok} siap</span> ${c.warn ? `<span class="badge warn">${c.warn} perlu dicek</span>` : ""} ${c.skip ? `<span class="badge danger">${c.skip} dilewati</span>` : ""} · ${c.with_out} berisi Jam Out</p>
        <p class="small muted">File: ${res.files.map((f) => `${esc(f.filename)} (${f.kind === "mesin" ? "mesin absen" : "PHL shift " + esc(f.shift)}, ${f.rows} baris)`).join(" · ")}</p>
        ${
          res.projects && res.projects.length
            ? `<div class="row gap wrapr" style="align-items:flex-end">${fld("Proyek tujuan Reguler", `<select data-tr>${projOpts}</select>`)}${fld("Proyek tujuan PHL", `<select data-tp>${projOpts}</select>`)}</div>`
            : `<p class="warn-text">Belum ada proyek ${esc(gwName || gw)} untuk bulan ${esc((res.months || []).join(", "))}. Buat proyeknya dulu di modul Gateway.</p>`
        }
        <div class="table-wrap" style="max-height:40vh"><table class="v59-zip-table"><thead><tr><th>Tanggal</th><th>Nama</th><th>NIK</th><th>Tipe</th><th>In</th><th>Out</th><th>Status</th></tr></thead><tbody>
        ${res.rows.slice(0, 400).map((r) => `<tr class="${r.status === "skip" ? "v59-need" : ""}"><td>${esc(r.date)}</td><td>${esc(r.nama)}</td><td>${esc(r.nik || "—")}</td><td>${r.tipe === "R" ? "Reguler" : "PHL"}${r.shift ? " " + esc(r.shift) : ""}</td><td>${esc(r.jam_in)}</td><td>${esc(r.jam_out || "-")}</td>
          <td>${r.status === "ok" ? "Siap" : esc(r.reason)}${r.match && r.match !== "nik" ? `<br><span class="muted small">cocok lewat ${esc(r.match)}</span>` : ""}</td></tr>`).join("")}</tbody></table></div>
        ${res.projects && res.projects.length ? '<div class="row gap"><button type="button" class="primary" data-apply>Terapkan ke proyek</button></div>' : ""}`;
      const ap = q("[data-apply]");
      if (ap)
        ap.onclick = async () => {
          ap.disabled = true;
          const targets = { R: q("[data-tr]").value, P: q("[data-tp]").value, K: q("[data-tp]").value };
          try {
            const r = await jsend("/api/v1/gw/daily-import/apply", "POST", { token: res.token, targets });
            const s2 = await J().watchJob(r.job_id, (s) => (q("[data-prog]").innerHTML = J().progressHTML(s)), "gw_daily_apply_" + gw, "Terapkan absensi harian");
            if (s2.status === "done") {
              const o = s2.result;
              q("[data-res]").innerHTML = `<p class="ok-text">Selesai: ${o.added} kehadiran ditambahkan, ${o.exists} sudah ada (tidak diubah), ${o.out_saved} Jam Out disimpan, ${o.members_added} karyawan baru di proyek${o.skipped ? `, ${o.skipped} dilewati` : ""}.</p>` +
                (o.nik_conflict ? `<p class="danger-text">${o.nik_conflict} baris dilewati karena aturan 1 NIK = 1 site + 1 jenis kerja:</p><ul>${(o.nik_conflicts || []).slice(0, 20)
                  .map((c) => `<li>${esc(c.name || "-")} — NIK ${esc(c.nik)}: ${esc(c.reason)}</li>`).join("")}</ul>` : "");
              onDone && onDone(o);
            }
          } catch (e) {
            toast(e.message, "error", 8000);
            ap.disabled = false;
          }
        };
    };
  }

  manager.last = null;
  const openManager = (scope, target, opts) => {
    manager.last = () => openManager(scope, target, opts);
    return manager(scope, target, opts);
  };
  window.v59TemplateManager = openManager;
  window.v59ExportWithTemplate = exportWithTemplate;
  window.v59FillTemplateSelect = fillTemplateSelect;
  window.v59GwDailyImport = gwDailyImport;
  window.v59PreviewHTML = previewHTML;
})();
