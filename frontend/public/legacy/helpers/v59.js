/* V59 — Progres job X/N, Import ZIP PKHL harian, lampiran PKHL.
   Dimuat setelah app.js; memakai api(), headers(), esc(), API (lingkup global app.js) dan window.v59Modal. */
(function () {
  "use strict";
  const enc = encodeURIComponent;
  const toast = (m, k = "ok", ms = 4500) => (typeof uiToast === "function" ? uiToast(m, k, ms) : console.log(m));
  const M = () => window.v59Modal || {};

  /* ===================== Progres job (dipakai semua proses panjang) ===================== */
  const SS_KEY = "v59_active_jobs";
  const ssGet = () => {
    try {
      return JSON.parse(sessionStorage.getItem(SS_KEY) || "{}") || {};
    } catch (e) {
      return {};
    }
  };
  const ssSet = (o) => {
    try {
      sessionStorage.setItem(SS_KEY, JSON.stringify(o));
    } catch (e) {}
  };
  const remember = (ctx, jobId, title) => {
    const o = ssGet();
    o[ctx] = { id: jobId, title: title || "", at: Date.now() };
    ssSet(o);
  };
  const forget = (ctx) => {
    const o = ssGet();
    delete o[ctx];
    ssSet(o);
  };

  function progressHTML(st, upload) {
    if (upload != null) {
      const pct = Math.round(upload * 100);
      return `<div class="v59-prog" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100">
  <div class="v59-prog-bar"><span style="width:${pct}%"></span></div>
  <div class="v59-prog-text"><b>Mengunggah file</b> … ${pct}%</div></div>`;
    }
    st = st || {};
    const pct = st.percent || 0;
    const stage = st.stage_total ? `Tahap ${st.stage_no}/${st.stage_total} ` : "";
    const count = st.total ? ` ${st.done}/${st.total}${st.unit ? " " + esc(st.unit) : ""}` : "";
    const cls = st.status === "failed" ? " failed" : st.status === "done" ? " done" : "";
    return `<div class="v59-prog${cls}" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100">
  <div class="v59-prog-bar"><span style="width:${pct}%"></span></div>
  <div class="v59-prog-text"><b>${esc(stage)}${esc(st.stage_label || (st.status === "queued" ? "Menunggu giliran" : "Memproses"))}</b>${count} · ${pct}%</div>
  ${st.message && st.status !== "running" ? `<div class="v59-prog-msg">${esc(st.message)}</div>` : ""}</div>`;
  }

  function errorsHTML(st, limit = 50) {
    const e = (st && st.errors) || [];
    if (!e.length) return "";
    return `<details class="v59-errs"><summary>${e.length} catatan / error per baris</summary><ul>${e
      .slice(0, limit)
      .map((x) => `<li>${x.row != null ? `<b>${esc(x.row)}</b>: ` : ""}${esc(x.message)}</li>`)
      .join("")}</ul>${e.length > limit ? `<p class="muted">${e.length - limit} lainnya tidak ditampilkan.</p>` : ""}</details>`;
  }

  /* 2.0: beri tahu panel Proses aplikasi (pojok kanan bawah) tentang job yang dipantau modul. */
  const announce = (jobId, title, reopen) => {
    try {
      window.dispatchEvent(new CustomEvent("job-tracked", { detail: { jobId, title: title || "", reopen } }));
    } catch (e) {}
  };

  /** Pantau job sampai selesai. onUpdate(st) dipanggil tiap pembaruan. Mengembalikan status akhir. */
  async function watchJob(jobId, onUpdate, ctx, title) {
    if (ctx) remember(ctx, jobId, title);
    announce(jobId, title);
    let delay = 400;
    for (;;) {
      let st;
      try {
        st = await (await api(`/api/v1/jobs/${enc(jobId)}`)).json();
      } catch (e) {
        if (e.status === 404) {
          if (ctx) forget(ctx);
          throw e;
        }
        await new Promise((r) => setTimeout(r, 1500));
        continue;
      }
      try {
        onUpdate && onUpdate(st);
      } catch (e) {}
      if (["done", "failed", "cancelled"].includes(st.status)) {
        if (ctx) forget(ctx);
        return st;
      }
      await new Promise((r) => setTimeout(r, delay));
      delay = Math.min(1200, delay + 100);
    }
  }

  /** Unggah FormData dengan progres browser (XMLHttpRequest upload.onprogress). Hasil: JSON balasan. */
  function uploadWithProgress(path, fd, onProgress) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open("POST", API + path);
      const h = headers({});
      Object.entries(h).forEach(([k, v]) => x.setRequestHeader(k, v));
      x.upload.onprogress = (e) => {
        if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total);
      };
      x.onload = () => {
        let b = {};
        try {
          b = JSON.parse(x.responseText || "{}");
        } catch (e) {}
        if (x.status >= 200 && x.status < 300) resolve(b);
        else {
          const err = Error(
            typeof window.friendlyError === "function"
              ? window.friendlyError(x.status, typeof b.detail === "string" ? b.detail : b.message)
              : b.detail || "Gagal (" + x.status + ")",
          );
          err.status = x.status;
          err.body = b;
          reject(err);
        }
      };
      x.onerror = () => reject(Error("Server tidak terjangkau."));
      x.send(fd);
    });
  }

  /** Jalankan endpoint yang membalas {job_id} di dalam dialog progres. */
  async function runJobDialog({ title, start, ctx, done }) {
    const { openModal, closeModal } = M();
    /* 2.0: dialog tidak memblokir — "Jalankan di latar belakang" menyembunyikannya; proses tetap berjalan
       dan tampil di panel Proses, dari sana dialog bisa dibuka lagi untuk melihat hasil/melanjutkan. */
    const w = openModal(`<h3>${esc(title)}</h3><div data-prog>${progressHTML({ status: "queued" })}</div>
  <div data-errs></div><div class="ui-dialog-actions"><button type="button" class="secondary" data-bg>Jalankan di latar belakang</button><button type="button" class="secondary" data-close>Tutup</button></div>`);
    const box = w.querySelector("[data-prog]"),
      errs = w.querySelector("[data-errs]"),
      bg = w.querySelector("[data-bg]");
    const mm = M();
    let running = true;
    w.querySelector("[data-close]").onclick = () => (running && mm.minimizeModal ? mm.minimizeModal(w) : closeModal());
    bg.onclick = () => (mm.minimizeModal ? mm.minimizeModal(w) : closeModal());
    try {
      const r = await start((p) => (box.innerHTML = progressHTML(null, p)));
      if (!r || !r.job_id) {
        running = false;
        bg.remove();
        box.innerHTML = progressHTML({ status: "done", percent: 100, message: (r && (r.message || r.summary)) || "Selesai." });
        return r;
      }
      announce(r.job_id, title, mm.restoreModal ? () => mm.restoreModal(w) : undefined);
      const st = await watchJob(r.job_id, (s) => (box.innerHTML = progressHTML(s)), ctx, title);
      running = false;
      bg.remove();
      errs.innerHTML = errorsHTML(st);
      if (done) done(st, w);
      return st;
    } catch (e) {
      running = false;
      bg.remove();
      box.innerHTML = progressHTML({ status: "failed", percent: 0, message: e.message, stage_label: "Gagal" });
      return null;
    }
  }

  window.JobUI = { progressHTML, errorsHTML, watchJob, uploadWithProgress, runJobDialog, remember, forget, active: ssGet };

  /* Lanjutkan progres setelah halaman di-refresh: tampilkan pita kecil untuk job yang masih berjalan. */
  async function resumeBanner() {
    const act = ssGet();
    const keys = Object.keys(act);
    if (!keys.length || typeof dashboardToken === "undefined" || !dashboardToken) return;
    let bar = document.getElementById("v59JobBar");
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "v59JobBar";
      bar.className = "v59-jobbar";
      bar.setAttribute("aria-live", "polite");
      document.body.appendChild(bar);
    }
    for (const k of keys) {
      const j = act[k];
      const el = document.createElement("div");
      el.className = "v59-jobbar-item";
      el.innerHTML = `<b>${esc(j.title || "Proses")}</b><div data-p></div><button type="button" class="linklike" data-x>Tutup</button>`;
      bar.appendChild(el);
      el.querySelector("[data-x]").onclick = () => el.remove();
      watchJob(j.id, (s) => (el.querySelector("[data-p]").innerHTML = progressHTML(s)), k, j.title)
        .then((s) => {
          if (s && s.status === "done") toast(`${j.title || "Proses"}: ${s.message || "selesai"}`, "ok", 7000);
          if (s && s.status === "failed") toast(`${j.title || "Proses"}: ${s.message}`, "error", 9000);
        })
        .catch(() => el.remove());
    }
  }
  window.addEventListener("load", () => setTimeout(resumeBanner, 1200));

  /* ===================== Import ZIP PKHL harian ===================== */
  const ST_BADGE = {
    new_employee: "ok",
    new_pkhl: "ok",
    completed: "info",
    duplicate: "muted",
    conflict: "danger",
    error: "danger",
  };
  let siteCache = null;
  async function loadSites() {
    if (siteCache) return siteCache;
    try {
      const d = await (await api("/api/v1/shelter/employee-sites")).json();
      siteCache = (d.items || d.sites || []).map((s) => (typeof s === "string" ? s : s.name)).filter(Boolean);
    } catch (e) {
      siteCache = [];
    }
    return siteCache;
  }

  function zipPreviewHTML(res, sites, choice) {
    const c = res.counts || {};
    const chips = [
      ["new_employee", "Karyawan baru"],
      ["new_pkhl", "PKHL baru"],
      ["completed", "Dilengkapi"],
      ["duplicate", "Duplikat"],
      ["conflict", "Konflik"],
      ["error", "Error"],
    ]
      .filter(([k]) => c[k])
      .map(([k, l]) => `<span class="badge ${ST_BADGE[k]}">${l}: ${c[k]}</span>`)
      .join(" ");
    const siteSel = (r) => {
      const cur = (choice[r.key] && choice[r.key].name) || "";
      const pdf = r.site_pdf || "";
      const opts = sites.map((s) => `<option value="${esc(s)}" ${cur === s ? "selected" : ""}>${esc(s)}</option>`).join("");
      const addOpt = pdf && !sites.some((s) => s.toLowerCase() === pdf.toLowerCase())
        ? `<option value="__new__" ${choice[r.key] && choice[r.key].create ? "selected" : ""}>＋ Tambah site baru: ${esc(pdf)}</option>`
        : "";
      return `<select data-site="${esc(r.key)}" data-pdf="${esc(pdf)}" aria-label="Pilih site untuk ${esc(r.name)}"><option value="">— pilih site —</option>${addOpt}${opts}</select>`;
    };
    const rows = (res.rows || [])
      .map((r) => {
        const needSite = r.status === "new_employee" && !r.site_registered;
        const att = (r.attachments || []).map((a) => `<span class="badge muted" title="${esc(a.name)}">${esc(a.label)}</span>`).join(" ");
        const notes = [r.reason, ...(r.warnings || []), ...(r.issues || [])].filter(Boolean);
        return `<tr class="${needSite ? "v59-need" : ""}"><td>${esc(r.name || "—")}<span class="cell-sub mono">${esc(r.nik)}</span></td>
   <td>${needSite ? siteSel(r) : esc(r.site || r.site_pdf || "—")}${needSite ? `<span class="cell-sub warn-text">PDF: ${esc(r.site_pdf || "-")}</span>` : ""}</td>
   <td>${esc(r.work_date || "—")}</td><td class="mono wrap">${esc(r.number || "—")}</td>
   <td><span class="badge ${ST_BADGE[r.status] || "muted"}">${esc(r.status_label)}</span>${r.fill && r.fill.length ? `<span class="cell-sub">melengkapi: ${esc(r.fill.join(", "))}</span>` : ""}</td>
   <td class="wrap">${att || '<span class="muted">—</span>'}</td>
   <td class="wrap">${notes.map((n) => `<div class="${/konflik|error|salah|tidak ada|BLACKLIST/i.test(n) ? "danger-text" : "warn-text"}">${esc(n)}</div>`).join("") || '<span class="muted">—</span>'}</td></tr>`;
      })
      .join("");
    const skipped = (res.skipped || []).length
      ? `<details class="v59-errs"><summary>${res.skipped.length} file dilaporkan (tidak diproses)</summary><ul>${res.skipped
          .map((s) => `<li><span class="mono">${esc(s.file)}</span> — ${esc(s.reason)}</li>`)
          .join("")}</ul></details>`
      : "";
    return `<p>Belum ada data yang disimpan. Periksa hasil baca setiap NIK. NIK, HP, dan rekening disamarkan.</p>
  <div class="badge-row" style="margin:8px 0">${chips || '<span class="muted">Tidak ada baris.</span>'}</div>
  <div class="tablewrap" style="max-height:52vh"><table class="mini-table v59-zip-table"><thead><tr><th>Nama / NIK</th><th>Site</th><th>Tanggal kerja</th><th>Nomor PKHL</th><th>Status</th><th>Lampiran</th><th>Keterangan</th></tr></thead>
  <tbody>${rows}</tbody></table></div>${skipped}`;
  }

  async function pkhlZipImport(file, onDone) {
    const { openModal, closeModal, modalError } = M();
    if (!/\.zip$/i.test(file.name)) {
      toast("File harus berformat .zip.", "warn");
      return;
    }
    const title = "Impor ZIP PKHL harian";
    const w = openModal(`<h3>${title}</h3><p class="muted">${esc(file.name)} · ${(file.size / 1024 / 1024).toFixed(1)} MB</p>
  <div data-prog>${progressHTML(null, 0)}</div><div data-body></div><p class="status" data-modal-status role="status" aria-live="polite"></p>
  <div class="ui-dialog-actions" data-acts><button type="button" class="secondary" data-m="cancel">Tutup</button></div>`);
    const prog = w.querySelector("[data-prog]"),
      body = w.querySelector("[data-body]"),
      acts = w.querySelector("[data-acts]");
    w.querySelector("[data-m=cancel]").onclick = () => closeModal();
    let st;
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("dry_run", "true");
      const r = await uploadWithProgress("/api/v1/pkhl/import-zip", fd, (p) => (prog.innerHTML = progressHTML(null, p)));
      st = await watchJob(r.job_id, (s) => (prog.innerHTML = progressHTML(s)), "pkhl_zip", title + " — pratinjau");
    } catch (e) {
      prog.innerHTML = progressHTML({ status: "failed", stage_label: "Gagal", message: e.message });
      return;
    }
    if (st.status !== "done") {
      prog.innerHTML = progressHTML(st);
      body.innerHTML = errorsHTML(st);
      return;
    }
    const res = st.result;
    const sites = await loadSites();
    const choice = {};
    const paint = () => {
      body.innerHTML = zipPreviewHTML(res, sites, choice);
      body.querySelectorAll("[data-site]").forEach((sel) => {
        sel.onchange = () => {
          const k = sel.dataset.site;
          if (sel.value === "__new__") choice[k] = { name: sel.dataset.pdf, create: true };
          else if (sel.value) choice[k] = { name: sel.value, create: false };
          else delete choice[k];
          update();
        };
      });
      update();
    };
    const todoRows = (res.rows || []).filter((r) => ["new_employee", "new_pkhl", "completed"].includes(r.status));
    const update = () => {
      const missing = todoRows.filter((r) => r.status === "new_employee" && !r.site_registered && !choice[r.key]).length;
      const go = acts.querySelector("[data-m=go]");
      if (go) {
        go.disabled = !todoRows.length || missing > 0;
        go.textContent = missing ? `Pilih site untuk ${missing} karyawan` : `Terapkan ${todoRows.length} PKHL`;
      }
    };
    prog.innerHTML = progressHTML(st);
    acts.innerHTML = `<button type="button" class="secondary" data-m="cancel">Batal</button><button type="button" data-m="go">Terapkan</button>`;
    acts.querySelector("[data-m=cancel]").onclick = () => closeModal();
    paint();
    acts.querySelector("[data-m=go]").onclick = async () => {
      const go = acts.querySelector("[data-m=go]");
      go.disabled = true;
      go.textContent = "Mengajukan…";
      try {
        const r = await (
          await api("/api/v1/pkhl/import-zip/submit", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token: res.token, sites: choice }),
          })
        ).json();
        if (r.nothing_to_apply) {
          closeModal();
          toast("Tidak ada data baru untuk diterapkan (semua duplikat/konflik).", "info", 7000);
          return;
        }
        body.innerHTML = "";
        acts.innerHTML = `<button type="button" class="secondary" data-m="cancel">Tutup</button>`;
        acts.querySelector("[data-m=cancel]").onclick = () => closeModal();
        const fin = await watchJob(r.job_id, (s) => (prog.innerHTML = progressHTML(s)), "pkhl_zip_apply", "Terapkan PKHL");
        prog.innerHTML = progressHTML(fin);
        body.innerHTML = errorsHTML(fin);
        if (fin.status === "done") {
          toast(fin.message || "Selesai.", fin.result && fin.result.pending ? "info" : "ok", 8000);
          if (onDone) onDone(fin);
        }
      } catch (e) {
        go.disabled = false;
        go.textContent = "Terapkan";
        modalError(w, e.message);
      }
    };
  }
  window.pkhlZipImport = pkhlZipImport;


  /* ===================== Retensi PKHL (masa simpan) ===================== */
  const mb = (b) => (b / 1024 / 1024).toFixed(1).replace(".", ",") + " MB";
  window.v59Retention = async (el) => {
    if (!el) return;
    let d;
    try {
      d = await (await api("/api/v1/pkhl/retention")).json();
    } catch (e) {
      el.innerHTML = "";
      return;
    }
    const owner = typeof currentUser !== "undefined" && currentUser && currentUser.is_owner;
    const soon = d.due_7_days || {},
      now = d.due_now || {};
    el.innerHTML = `<span class="badge info">Data disimpan ${d.months} bulan</span>
  <span>${soon.documents ? `<b>${soon.documents}</b> dokumen akan terhapus dalam 7 hari` : "Tidak ada dokumen yang akan terhapus dalam 7 hari"}</span>
  <span class="muted">(tanggal kerja sebelum ${esc(d.cutoff)} dihapus otomatis setiap hari; Master Data &amp; KTP terbaru tetap ada)</span>
  ${owner ? `<button type="button" class="btn-sm secondary" data-ret-run>🧹 Jalankan pembersihan sekarang</button>` : ""}`;
    const b = el.querySelector("[data-ret-run]");
    if (b)
      b.onclick = async () => {
        const msg = now.documents || now.attachments
          ? `Hapus permanen ${now.documents} PKHL dan ${now.attachments} lampiran (${mb(now.bytes || 0)}) yang tanggal kerjanya sebelum ${d.cutoff}? ${now.ktp_kept ? now.ktp_kept + " KTP terbaru tetap disimpan. " : ""}Master Data tidak berubah. Tindakan ini tidak bisa dibatalkan.`
          : `Tidak ada data yang lewat masa simpan (${d.months} bulan). Tetap jalankan pemeriksaan?`;
        if (!confirm(msg)) return;
        const st = await JobUI.runJobDialog({
          title: "Pembersihan PKHL " + d.months + " bulan",
          ctx: "pkhl_retention",
          start: async () => (await api("/api/v1/pkhl/retention/run", { method: "POST" })).json(),
        });
        if (st && st.status === "done") window.v59Retention(el);
      };
  };

  /* ===================== Lampiran PKHL ===================== */
  async function openAttachment(id, name, mime) {
    try {
      const r = await api(`/api/v1/shelter/pkhl-attachments/${enc(id)}/file`);
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      if ((mime || blob.type || "").startsWith("image/")) {
        const { openModal, closeModal } = M();
        const w = openModal(`<h3>${esc(name || "Lampiran")}</h3><div class="v59-img"><img src="${url}" alt="${esc(name || "Lampiran")}"></div>
  <div class="ui-dialog-actions"><button type="button" class="secondary" data-c>Tutup</button></div>`);
        w.querySelector("[data-c]").onclick = () => {
          closeModal();
          URL.revokeObjectURL(url);
        };
      } else {
        const tab = window.open(url, "_blank", "noopener");
        if (!tab) toast("Izinkan pop-up untuk membuka PDF di tab baru.", "warn");
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
    } catch (e) {
      toast("Gagal membuka lampiran: " + e.message, "error", 7000);
    }
  }
  window.openPkhlAttachment = openAttachment;
  const ORDER = ["ktp", "foto_masuk", "surat_pernyataan", "perjanjian_bersama", "lain"];
  /** HTML baris lampiran untuk satu PKHL (dipakai halaman PKHL & panel karyawan). */
  window.pkhlAttachHTML = (list) => {
    if (!list || !list.length) return "";
    const items = list.slice().sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
    return `<div class="v59-att">${items
      .map(
        (a) =>
          `<span class="v59-att-item"><span>${a.kind === "ktp" || a.kind === "foto_masuk" ? "🖼" : "📄"} ${esc(a.label)}</span><button type="button" class="btn-sm secondary" data-att="${esc(a.id)}" data-att-name="${esc(a.name)}" data-att-mime="${esc(a.mime)}">Buka</button></span>`,
      )
      .join("")}</div>`;
  };
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-att]");
    if (!b) return;
    e.preventDefault();
    openAttachment(b.dataset.att, b.dataset.attName, b.dataset.attMime);
  });
})();
