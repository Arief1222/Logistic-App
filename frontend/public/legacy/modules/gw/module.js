/* Modul GW — dipasang langsung di dashboard (V58). Kode asli modul, dibungkus sandbox. */
window.__MOD = window.__MOD || {};
window.__MOD.gw = function (__sb) {
  with (__sb) {
/* V58: Excel dikerjakan di server — pengganti ringan ExcelJS. Modul menyusun workbook seperti biasa;
   writeBuffer() mengirim rekamannya ke /api/v1/xlsx/build dan server membuat file .xlsx (openpyxl). */
window.ExcelJS = (function () {
  const colL = (n) => {
    let s = "";
    while (n > 0) {
      const m = (n - 1) % 26;
      s = String.fromCharCode(65 + m) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  };
  const colN = (s) => [...String(s).toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  const split = (a) => {
    const m = /^([A-Z]+)(\d+)$/i.exec(String(a));
    return m ? [colN(m[1]), +m[2]] : [1, 1];
  };
  const STYLE = ["font", "fill", "alignment", "border", "numFmt", "dataValidation", "protection"];
  class Cell {
    constructor(ws, r, c) {
      this._ws = ws;
      this.row = r;
      this.col = c;
      this.address = colL(c) + r;
      this._d = ws._cells[this.address] || (ws._cells[this.address] = {});
      ws._touch(r, c);
    }
    get value() {
      return this._d.value === undefined ? null : this._d.value;
    }
    set value(v) {
      this._d.value = v;
    }
    get text() {
      const v = this.value;
      return v == null ? "" : typeof v === "object" ? (v.richText ? v.richText.map((x) => x.text).join("") : String(v.result ?? v.text ?? "")) : String(v);
    }
    get style() {
      const o = {};
      STYLE.forEach((k) => this._d[k] !== undefined && (o[k] = this._d[k]));
      return o;
    }
    set style(s) {
      STYLE.forEach((k) => (s && s[k] !== undefined ? (this._d[k] = s[k]) : delete this._d[k]));
    }
    get type() {
      return typeof this.value === "number" ? 2 : 3;
    }
  }
  STYLE.forEach((k) =>
    Object.defineProperty(Cell.prototype, k, {
      get() {
        return this._d[k];
      },
      set(v) {
        this._d[k] = v;
      },
    }),
  );
  class Row {
    constructor(ws, n) {
      this._ws = ws;
      this.number = n;
      this._d = ws._rows[n] || (ws._rows[n] = {});
    }
    getCell(c) {
      return this._ws.getCell(this.number, typeof c === "string" ? colN(c) : c);
    }
    get height() {
      return this._d.height;
    }
    set height(v) {
      this._d.height = v;
    }
    get hidden() {
      return !!this._d.hidden;
    }
    set hidden(v) {
      this._d.hidden = !!v;
    }
    get font() {
      return this._d.font;
    }
    set font(v) {
      this._d.font = v;
    }
    set values(arr) {
      (arr || []).forEach((v, i) => (this.getCell(i + 1).value = v));
    }
    eachCell(o, fn) {
      if (typeof o === "function") fn = o;
      for (let c = 1; c <= this._ws._maxCol; c++) {
        const a = colL(c) + this.number;
        if (this._ws._cells[a]) fn(this.getCell(c), c);
      }
    }
    commit() {}
  }
  class Column {
    constructor(ws, n) {
      this._ws = ws;
      this.number = n;
      this.letter = colL(n);
      this._d = ws._cols[n] || (ws._cols[n] = {});
    }
  }
  ["width", "hidden", "numFmt", "font"].forEach((k) =>
    Object.defineProperty(Column.prototype, k, {
      get() {
        return this._d[k];
      },
      set(v) {
        this._d[k] = v;
      },
    }),
  );
  class Worksheet {
    constructor(name, opts) {
      this.name = name;
      this._cells = {};
      this._rows = {};
      this._cols = {};
      this._merges = [];
      this._cf = [];
      this._maxRow = 0;
      this._maxCol = 0;
      this.views = (opts && opts.views) || [];
      this.pageSetup = Object.assign({}, (opts && opts.pageSetup) || {});
      this.properties = Object.assign({}, (opts && opts.properties) || {});
      this.state = (opts && opts.state) || "visible";
      this._imgs = [];
    }
    /* V59: gambar (tanda tangan) — id dari Workbook.addImage */
    addImage(id, range) {
      this._imgs.push({ id, tl: (range && range.tl) || { col: 0, row: 0 }, ext: (range && range.ext) || null });
    }
    _touch(r, c) {
      if (r > this._maxRow) this._maxRow = r;
      if (c > this._maxCol) this._maxCol = c;
    }
    get rowCount() {
      return this._maxRow;
    }
    get actualRowCount() {
      return this._maxRow;
    }
    get columnCount() {
      return this._maxCol;
    }
    getCell(a, b) {
      if (b !== undefined) return new Cell(this, +a, typeof b === "string" ? colN(b) : +b);
      const [c, r] = split(a);
      return new Cell(this, r, c);
    }
    getRow(n) {
      return new Row(this, n);
    }
    getColumn(c) {
      return new Column(this, typeof c === "string" ? colN(c) : c);
    }
    set columns(list) {
      (list || []).forEach((x, i) => {
        const col = this.getColumn(i + 1);
        if (x && x.width) col.width = x.width;
        if (x && x.header) this.getCell(1, i + 1).value = x.header;
      });
    }
    addRow(values) {
      const n = this._maxRow + 1,
        row = this.getRow(n);
      if (Array.isArray(values)) values.forEach((v, i) => v !== undefined && (row.getCell(i + 1).value = v));
      this._touch(n, 1);
      return row;
    }
    addRows(list) {
      return (list || []).map((v) => this.addRow(v));
    }
    mergeCells(...a) {
      let ref;
      if (a.length === 4) ref = colL(a[1]) + a[0] + ":" + colL(a[3]) + a[2];
      else if (a.length === 2) ref = a[0] + ":" + a[1];
      else ref = String(a[0]);
      this._merges.push(ref);
    }
    addConditionalFormatting(cf) {
      this._cf.push(cf);
    }
    _json() {
      const cells = {};
      for (const [k, d] of Object.entries(this._cells)) {
        const o = {};
        for (const [p, v] of Object.entries(d)) o[p] = v instanceof Date ? { date: v.toISOString() } : v;
        if (o.value && typeof o.value === "object" && o.value.result instanceof Date) o.value = { ...o.value, result: o.value.result.toISOString() };
        cells[k] = o;
      }
      return { name: this.name, cells, rows: this._rows, cols: this._cols, merges: this._merges, views: this.views, pageSetup: this.pageSetup, conditional: this._cf, state: this.state, images: this._imgs };
    }
  }
  class Workbook {
    constructor() {
      this.worksheets = [];
      this.calcProperties = {};
      this.creator = "";
      const wb = this;
      this.xlsx = {
        async writeBuffer() {
          const r = await fetch("/api/v1/xlsx/build", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ kind: "exceljs", book: { sheets: wb.worksheets.map((w) => w._json()), images: wb._images } }),
          });
          if (!r.ok) {
            let b = {};
            try {
              b = await r.json();
            } catch (e) {}
            throw new Error(b.detail || "Server Excel gagal (HTTP " + r.status + ")");
          }
          return r.arrayBuffer();
        },
      };
    }
    addImage(img) {
      this._images = this._images || [];
      this._images.push({ base64: String((img && img.base64) || ""), extension: String((img && img.extension) || "png") });
      return this._images.length - 1;
    }
    addWorksheet(name, opts) {
      const ws = new Worksheet(name || "Sheet" + (this.worksheets.length + 1), opts);
      this.worksheets.push(ws);
      return ws;
    }
    getWorksheet(n) {
      return typeof n === "number" ? this.worksheets[n - 1] : this.worksheets.find((w) => w.name === n);
    }
    eachSheet(fn) {
      this.worksheets.forEach((w, i) => fn(w, i + 1));
    }
  }
  return { Workbook };
})();



;

window.__W = { PF: "", LBL: "Gateway SEA", subs: [], real: null };
/* V30: dashboard memberi tahu apakah tab modul ini sedang dilihat; polling diperlambat bila tidak. */
window.__moduleActive = true;
addEventListener("message", function (e) {
  if (e.origin !== location.origin || !e.data || e.data.type !== "shelter-module-active") return;
  const was = window.__moduleActive;
  window.__moduleActive = !!e.data.active;
  if (window.__moduleActive && !was && window.__absStore && window.__absStore.refresh) window.__absStore.refresh();
});
/* V29: site Master Data ditentukan dari prefix workspace tujuan, bukan proyek yang sedang dibuka. */
/* V59-DATA */
window.__siteFromPrefix = function (pf) {
  pf = String(pf || "").toLowerCase();
  if (pf === "" || pf.indexOf("sea_") === 0) return "GW SEA";
  if (pf.indexOf("sub_") === 0) return "GW SUB";
  var m = /^([a-z0-9]{1,8})_/.exec(pf);
  return m ? "GW " + m[1].toUpperCase() : "";
};
/* /V59-DATA */
window.__pendingCentralSync = window.__pendingCentralSync || [];
window.__runCentralEmployeeSync = function (list, site) {
  const fn = window.__syncEmployeeItemsToCentral;
  if (typeof fn !== "function") {
    window.__pendingCentralSync.push([list, site]);
    return;
  }
  fn(list, site)
    .then(function (res) {
      try {
        if (window.parent && window.parent !== window)
          window.parent.postMessage(
            { type: "shelter-employees-synced", source: "absensi-salary-invoice", mode: "change", result: res },
            location.origin,
          );
      } catch (e) {}
    })
    .catch(function (err) {
      console.warn("Sinkronisasi Master Data pusat gagal:", err);
      try {
        if (typeof toast === "function")
          toast("Data modul tersimpan, tetapi sinkron ke Master Data pusat gagal: " + ((err && err.message) || err));
      } catch (e) {}
    });
};
/* Simpan modul tidak pernah gagal karena sinkron Master Data; sinkron berjalan setelahnya. */
window.__queueCentralEmployeeSync = function (list, pf) {
  try {
    const snap = JSON.parse(JSON.stringify(list || [])),
      site = window.__siteFromPrefix(pf);
    setTimeout(function () {
      window.__runCentralEmployeeSync(snap, site);
    }, 0);
  } catch (e) {
    console.warn("Antrean sinkron Master Data gagal:", e);
  }
};
window.__wrap = function (r, pfx) {
  const W = window.__W,
    fx = pfx != null;
  if (!fx) W.real = r;
  const pre = (c) => (fx ? pfx : W.PF || "") + c,
    p = Object.create(r),
    J = (x) => JSON.stringify(x),
    base = {};
  const MIDS = Array.from({ length: 20 }, (_, i) => (i ? "all~" + i : "all")),
    DD = (m) => Array.from({ length: 31 }, (_, i) => m + "-" + String(i + 1).padStart(2, "0")),
    CH = 250;
  const isM = (c, i) => c === "master" && i === "all",
    isA = (c, i) => c === "absen" && /^\d{4}-\d{2}$/.test(i),
    bk = (c, i) => pre(c) + "/" + i,
    note = (c, i, d) => {
      base[bk(c, i)] = d == null ? null : J(d);
    };
  const asmM = (ps) => {
    if (ps.every((x) => x == null)) return null;
    const o = { ...(ps[0] || {}) };
    delete o.n;
    let l = [...(o.list || [])];
    for (let k = 1; k < ps.length; k++) if (ps[k] && ps[k].list) l = l.concat(ps[k].list);
    o.list = l;
    return o;
  };
  const asmA = (main, ds) => {
    if (main == null && ds.every((x) => x == null)) return null;
    const o = { ...(main || {}) },
      days = { ...(o.days || {}) };
    delete o.sh;
    ds.forEach((d, k) => {
      if (d) {
        const dd = String(k + 1).padStart(2, "0");
        if (d.e && d.e.length) days[dd] = d.e;
        else delete days[dd];
      }
    });
    o.days = days;
    return o;
  };
  p.get = async (c, i) => {
    if (isM(c, i)) {
      const ps = await Promise.all(MIDS.map((x) => r.get(pre(c), x)));
      ps.forEach((d, k) => note(c, MIDS[k], d));
      return asmM(ps);
    }
    if (isA(c, i)) {
      const ids = DD(i),
        res = await Promise.all([r.get(pre(c), i), ...ids.map((x) => r.get(pre("absen_d"), x))]);
      note(c, i, res[0]);
      res.slice(1).forEach((d, k) => note("absen_d", ids[k], d));
      return asmA(res[0], res.slice(1));
    }
    return r.get(pre(c), i);
  };
  p.set = async (c, i, d) => {
    if (isM(c, i)) {
      const list = (d && d.list) || [],
        rest = { ...d };
      delete rest.list;
      if (list.length > CH * 20) throw new Error("Data karyawan melebihi 5.000 orang.");
      const n = Math.max(1, Math.ceil(list.length / CH));
      for (let k = 19; k >= 0; k--) {
        const part = k < n ? (k ? { list: list.slice(k * CH, (k + 1) * CH) } : { ...rest, list: list.slice(0, CH), n }) : { list: [] },
          j = J(part),
          key = bk(c, MIDS[k]),
          old = base[key];
        if (k >= n && (old == null || old === J({ list: [] }))) continue;
        if (old !== j) {
          await r.set(pre(c), MIDS[k], part);
          base[key] = j;
        }
      }
      window.__queueCentralEmployeeSync(list, fx ? pfx : W.PF || "");
      return;
    }
    if (isA(c, i)) {
      const days = (d && d.days) || {},
        rest = { ...d },
        ids = DD(i);
      delete rest.days;
      rest.sh = 1;
      for (let k = 0; k < 31; k++) {
        const arr = days[String(k + 1).padStart(2, "0")] || [],
          part = { e: arr },
          j = J(part),
          key = bk("absen_d", ids[k]),
          old = base[key];
        if (old === j) continue;
        if (!arr.length && old == null) continue;
        await r.set(pre("absen_d"), ids[k], part);
        base[key] = j;
      }
      const mj = J(rest),
        mk = bk(c, i);
      if (base[mk] !== mj) {
        await r.set(pre(c), i, rest);
        base[mk] = mj;
      }
      return;
    }
    return r.set(pre(c), i, d);
  };
  const mw = (refs, asm, cb) => {
    const vals = refs.map(() => undefined);
    let n = 0,
      dead = false;
    const us = refs.map(([c, id], k) =>
      r.watch(pre(c), id, (d) => {
        if (vals[k] === undefined) n++;
        vals[k] = d == null ? null : d;
        note(c, id, d);
        if (!dead && n === refs.length) cb(asm(vals));
      }),
    );
    const u = () => {
      dead = true;
      us.forEach((f) => {
        try {
          f && f();
        } catch (e) {}
      });
    };
    W.subs.push(u);
    return u;
  };
  p.watch = (c, i, cb) => {
    if (isM(c, i))
      return mw(
        MIDS.map((x) => [c, x]),
        asmM,
        cb,
      );
    if (isA(c, i)) return mw([[c, i], ...DD(i).map((x) => ["absen_d", x])], (ps) => asmA(ps[0], ps.slice(1)), cb);
    const u = r.watch(pre(c), i, cb);
    W.subs.push(u);
    return u;
  };
  return p;
};

;

document.documentElement.dataset.theme = "light";
/* V46: ukuran bawaan 100% agar selaras dengan dashboard; pilihan zoom yang sudah disimpan pengguna tetap dipakai. */
function loadZoom() {
  try {
    return +localStorage.getItem("abs-zoom") || 1;
  } catch (e) {
    return 1;
  }
}
/*PURE-START*/
const MONTHS = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const pad = (n) => String(n).padStart(2, "0");
const esc = (s) =>
  String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const clone = (o) => JSON.parse(JSON.stringify(o));
const tcode = (t) => (t === "REGULER" ? "R" : t === "KERNET" ? "K" : "P");
const pkName = (pre, k) => {
  const x = X(),
    r = k === 2 ? x.p2 : x.p1,
    same = x.p1.join("-") === x.p2.join("-");
  return `${pre} (${r.join("-")})${k === 2 && same ? " II" : ""}`;
};
const isAdjOwner = (m) => {
  const f = ((typeof S !== "undefined" && S.master) || []).find((x) => x.nik === m.nik);
  return !f || f.tipe === m.tipe;
};
const KNOWN_JENIS = new Set(["KERNET", "DRIVER", "SOPIR", "PHL", "REG", "REGULER", "BACKUP", "HELPER", "LOADER", "CHECKER", "ADMIN"]);
const SPLIT_NOTE = /\s+(NEW REG|CALON|STATUS|STSTAUS|BACKUP|BONGKAR)\b.*$/;
/* ===== Pemisah nama dan jabatan (belajar dari kamus) ===== */
const KW_SEED = new Set(
  "PHL EVENT MALAM SORE PAGI BACKUP MITRA MUAT SORTIR PB CALON NEW REG REGULER STATUS STSTAUS BONGKAR KERNET PERAK DRIVER SOPIR HELPER LOADER CHECKER ADMIN".split(
    " ",
  ),
);
const LEAD_KW = new Set("BACKUP PHL CALON NEW STATUS STSTAUS KERNET REG REGULER BONGKAR".split(" "));
let KW = new Set(KW_SEED);
const KAMUS = new Set();
const IGN_NAME = /^(PT\.? )?(SHELTER|JNT|J&T|JNT CARGO|J&T CARGO|JNT EXPRESS|VENDOR|ABSENSI|SHIFT|NAMA|JABATAN|NO|TOTAL)$/;
function learnPhrase(p){p=String(p||'').toUpperCase().replace(/\s+/g,' ').trim();if(!p||p.split(' ').length>6||p.length>48||!/^[A-Z ]+$/.test(p))return false;if(KAMUS.has(p))return false;if(!p.split(' ').some(w=>KW_SEED.has(w)))return false;KAMUS.add(p);return true}
function resetKamus(list) {
  KAMUS.clear();
  KW = new Set(KW_SEED);
  (list || []).forEach(learnPhrase);
}
const isJabOnly = (t) => {
  const w = t.split(" ").filter(Boolean);
  return !!w.length && (KAMUS.has(t) || w.every((x) => KW.has(x)));
};
const jabShift = (j) => (/\bPAGI\b/.test(j || "") ? "PAGI" : /\b(SORE|MALAM)\b/.test(j || "") ? "MALAM" : "");
function splitJab(w) {
  w = w.filter(Boolean);
  if (!w.length) return { nama: "", jab: "" };
  let a = 0;
  if (w.length > 1 && LEAD_KW.has(w[0])) {
    a = 1;
    while (a < w.length - 1 && KW.has(w[a])) a++;
  }
  let best = 0;
  for (let k = Math.min(6, w.length - a - 1); k >= 1; k--) {
    if (KAMUS.has(w.slice(w.length - k).join(" "))) {
      best = k;
      break;
    }
  }
  let i = w.length - best;
  while (i > a + 1 && KW.has(w[i - 1])) i--;
  return { nama: w.slice(a, i).join(" "), jab: [w.slice(0, a).join(" "), w.slice(i).join(" ")].filter(Boolean).join(" ") };
}
const TYPO_SEED = ["BACKUP", "SORTIR", "REGULER", "KERNET", "STATUS", "BONGKAR"];
function ed1(a, b) {
  if (a === b) return true;
  const n = a.length,
    m = b.length;
  if (Math.abs(n - m) > 1) return false;
  let i = 0;
  while (i < n && i < m && a[i] === b[i]) i++;
  if (n === m) {
    if (a.slice(i + 1) === b.slice(i + 1)) return true;
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
  }
  return n > m ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}
function fixWord(w) {
  if (w.length < 6 || w.length > 9 || KW.has(w)) return w;
  for (const t of TYPO_SEED) if (ed1(w, t)) return t;
  return w;
}
const routeInfo = () => {
  const pf = (window.__W && window.__W.PF) || "";
  return pf === "sub_pagi_" ? { site: "PAGI", pf } : pf === "sub_" ? { site: "MALAM", pf } : null;
};
const siteLbl = (pf) => (pf === "sub_pagi_" ? "Gateway SUB PAGI" : "Gateway SUB MALAM");
function normName(s) {
  return String(s || "")
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
function nikClean(s) {
  return String(s == null ? "" : s).replace(/[\s.\-'’`]/g, "");
}
function isNik(s) {
  return /^\d{16}$/.test(s);
}
function daysIn(month) {
  const [y, m] = month.split("-").map(Number);
  return new Date(y, m, 0).getDate();
}
function nikInfo(nik) {
  if (!isNik(nik)) return null;
  let d = +nik.slice(6, 8),
    mo = +nik.slice(8, 10),
    yy = +nik.slice(10, 12);
  const female = d >= 40;
  if (female) d -= 40;
  const cur = new Date().getFullYear() % 100,
    Y = (yy > cur ? 1900 : 2000) + yy,
    dt = new Date(Y, mo - 1, d);
  const ok = mo >= 1 && mo <= 12 && d >= 1 && dt.getMonth() === mo - 1;
  return { ok, dt: ok ? dt : null, female, age: ok ? Math.floor((Date.now() - dt.getTime()) / (365.25 * 864e5)) : null };
}
function parseLine(line){
  const t=String(line).replace(/ /g,' ').trim();
  if(!t) return null;
  const hk=(t.match(/\b(NIK|NAMA|NO\.?\s*HP|NOMOR\s*HP|TANGGAL|JENIS\s*ABSEN|JAM|NOTE)\b/gi)||[]).length;
  if(hk>=2 && !/\d{8,}/.test(t.replace(/[\s.\-]/g,''))) return null;
  let tokens=t.split(/\t|;|\|/).map(x=>x.trim()).filter(x=>x!=='');
  if(tokens.length===1){
    const c=t.split(',').map(x=>x.trim()).filter(Boolean);
    if(c.length>1) tokens=c; else {const w=t.split(/\s{2,}/).map(x=>x.trim()).filter(Boolean); if(w.length>1) tokens=w}
  }
  const r={raw:line,nik:'',nama:'',hp:'',jam:'',jenis:'',tgl:'',catatan:'',jabatan:'',shift:'',jabLearn:[],issues:[]};
  const names=[],jabs=[];
  for(const tok of tokens){
    let m;
    if((m=tok.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T]\d{2}:\d{2}(?::\d{2})?)?$/))){r.tgl=m[1]+'-'+m[2]+'-'+m[3];continue}
    if((m=tok.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/))){r.tgl=m[3]+'-'+pad(+m[2])+'-'+pad(+m[1]);continue}
    if(/^\d{1,2}[:.]\d{2}(:\d{2})?$/.test(tok)){r.jam=tok.replace('.',':').slice(0,5).padStart(5,'0');continue}
    if(/^\d(\.\d+)?[eE]\+?\d+$/.test(tok)){r.issues.push('NIK rusak (format angka Excel)');continue}
    const cl=nikClean(tok);
    if(/^\d+$/.test(cl)){
      if(cl.length===16){if(!r.nik)r.nik=cl;continue}
      if(/^(62|0)?8\d{8,12}$/.test(cl)){if(!r.hp)r.hp=cl;continue}
      if(cl.length>=14&&cl.length<=18){if(!r.nikBad)r.nikBad=cl;continue}
      if(cl.length<=4) continue;
      continue;
    }
    let rest=tok;
    rest=rest.replace(/(^|\D)(\d{16})(?!\d)/,(a,p,s)=>{if(!r.nik)r.nik=s;return p+' '});
    rest=rest.replace(/(^|\D)((?:\+?62|0)8[\d\- ]{8,13}\d)(?!\d)/,(a,p,s)=>{if(!r.hp)r.hp=nikClean(s).replace(/^\+/,'');return p+' '});
    rest=rest.replace(/(^|\D)(\d{1,2}[:.][0-5]\d)(?!\d)/,(a,p,s)=>{if(!r.jam)r.jam=s.replace('.',':').padStart(5,'0');return p+' '});
    rest=rest.replace(/^\s*\d{1,3}[.)]\s+/,'');
    const letters=rest.replace(/[^A-Za-z'.,\- ]/g,' ').replace(/\s+/g,' ').trim().toUpperCase().split(' ').map(fixWord).join(' ');
    if(!letters||!/[A-Z]/.test(letters)) continue;
    if(IGN_NAME.test(letters)) continue;
    if(KNOWN_JENIS.has(letters)){r.jenis=letters;jabs.push(letters);continue}
    if(isJabOnly(letters)){jabs.push(letters);if(!KAMUS.has(letters))r.jabLearn.push(letters);continue}
    names.push(letters);
  }
  if(names.length){
    const sp=splitJab(names[0].split(' '));
    r.nama=sp.nama||names[0];
    if(sp.jab){jabs.push(sp.jab);if(!r.jenis){const x=sp.jab.split(' ').filter(z=>KNOWN_JENIS.has(z)).pop();if(x)r.jenis=x}}
    if(names.length>1){r.extra=names.slice(1).join(' ');r.issues.push('Ada teks lain di baris ini ('+r.extra+'), tidak dimasukkan ke nama/jabatan. Periksa.')}
  }
  {const u=[...new Set(jabs.map(x=>x.trim()).filter(Boolean))];r.jabatan=u.filter(p=>!u.some(q=>q!==p&&(' '+q+' ').includes(' '+p+' '))).join(' ');r.catatan=r.jabatan;r.shift=jabShift(r.jabatan)}
  if(/X{4,}/i.test(line)&&/CONTOH|NAMA OS|STATUS KARYAWAN/i.test(line)) return null;
  if(!r.nik&&!r.nama&&!r.nikBad) return null;
  if(!r.nik&&!r.nikBad&&/\b(ABSENSI|PERIODE|SHIFT|REPORT|LAPORAN)\b/i.test(t)) return null;
  if(!r.nik){r.issues.push(r.nikBad?('NIK '+r.nikBad.length+' digit (harus 16)'):'NIK kosong')}
  return r;
}
function parseText(text) {
  const rows = [];
  let n = 0;
  for (const line of String(text || "").split(/\r?\n/)) {
    const r = parseLine(line);
    if (r) {
      r.id = "r" + ++n;
      rows.push(r);
    }
  }
  return rows;
}
function buildIndex(master) {
  const byNik = new Map(),
    byName = new Map(),
    byNT = new Map();
  for (const m of master) {
    if (!byNik.has(m.nik)) byNik.set(m.nik, m);
    byNT.set(m.nik + "|" + m.tipe, m);
    const k = normName(m.nama);
    if (k) {
      if (!byName.has(k)) byName.set(k, []);
      byName.get(k).push(m);
    }
  }
  return { byNik, byName, byNT };
}
function inferTipe(r, opt) {
  const f = (x) => (/KERNET/.test(x) ? "KERNET" : /PHL|BACKUP/.test(x) ? "PHL" : /REG/.test(x) ? "REGULER" : "");
  return f(r.jenis || "") || f(r.catatan || "");
}
function pickCand(it, cd, r, opt, idx) {
  // jabatan yang tertulis di file menentukan peran; jangan diganti peran lain milik NIK yang sama
  const rt = r.tipeNew || inferTipe(r, opt),
    m0 = (rt && idx.byNT && idx.byNT.get(cd.nik + "|" + rt)) || cd;
  it.nik = cd.nik;
  if (rt && m0.tipe !== rt) {
    it.isNew = true;
    it.sameNik = true;
    it.tipe = rt;
    it.save = true;
  } else {
    it.m = m0;
    it.tipe = m0.tipe;
    it.save = true;
  }
}
function resolveRows(rows, idx, opt) {
  const items = [],
    seen = new Set();
  const c = { total: rows.length, reg: 0, phl: 0, ker: 0, baru: 0, cek: 0, dup: 0, skip: 0, rt: 0 };
  for (const r of rows) {
    const nik = nikClean(r.nikEdit != null ? r.nikEdit : r.nik),
      valid = isNik(nik);
    const it = {
      id: r.id,
      row: r,
      nik,
      status: "",
      m: null,
      cand: null,
      tipe: "",
      save: false,
      dup: false,
      isNew: false,
      date: r.tgl || opt.date,
    };
    const nk = normName(r.nama),
      byName = nk ? idx.byName.get(nk) || [] : [];
    const act = r.action;
    if (valid && idx.byNik.has(nik)) {
      const rt = r.tipeNew || inferTipe(r, opt),
        m0 = (rt && idx.byNT && idx.byNT.get(nik + "|" + rt)) || idx.byNik.get(nik);
      if (rt && m0.tipe !== rt && !act) {
        it.status = "baru";
        it.isNew = true;
        it.sameNik = true;
        it.tipe = rt;
        it.save = true;
      } else {
        it.status = "cocok";
        it.m = m0;
        it.tipe = m0.tipe;
        it.save = act !== "lewati";
      }
    } else if (valid) {
      const cand = byName.filter((m) => m.nik !== nik);
      if (cand.length) {
        it.status = "mirip";
        it.cand = cand[0];
        const a = act || "gabung";
        if (a === "gabung") pickCand(it, cand[0], r, opt, idx);
        else if (a === "baru") {
          it.isNew = true;
          it.tipe = r.tipeNew || inferTipe(r, opt);
          it.save = true;
        }
      } else {
        it.status = "baru";
        it.isNew = true;
        it.tipe = r.tipeNew || inferTipe(r, opt);
        it.save = act !== "lewati";
      }
    } else if (byName.length >= 1) {
      it.status = "cek";
      it.cand = byName[0];
      if ((act || "gabung") === "gabung") pickCand(it, byName[0], r, opt, idx);
    } else it.status = "error";
    if (it.isNew && !it.tipe) {
      it.save = false;
      it.needType = true;
      c.needT = (c.needT || 0) + 1;
      if (it.status === "baru") c.cek++;
    }
    if (opt.route && r.shift && r.shift !== opt.route.site && it.tipe && it.save) it.target = r.shift === "PAGI" ? "sub_pagi_" : "sub_";
    if (it.save) {
      const k = it.date + "|" + it.nik + "|" + it.tipe;
      if (seen.has(k)) {
        it.dup = true;
        it.save = false;
        c.dup++;
      } else seen.add(k);
    }
    if (!it.save && !it.dup) c.skip++;
    if (it.save) {
      if (it.target) c.rt++;
      else {
        if (it.tipe === "REGULER") c.reg++;
        else if (it.tipe === "KERNET") c.ker++;
        else c.phl++;
        if (it.isNew) c.baru++;
      }
    }
    if (it.status === "mirip" || it.status === "cek" || it.status === "error") c.cek++;
    items.push(it);
  }
  return { items, counts: c };
}
function buildMatrix(month, tipe, master, md, opts) {
  opts = opts || {};
  const t = tcode(tipe),
    N = daysIn(month),
    days = (md && md.days) || {};
  const marks = new Map(),
    dayTot = Array(N + 1).fill(0),
    ov = (md && md.ov) || {},
    cnt = (mk) => Object.values(mk).filter((x) => !x.st).length;
  for (const dd of Object.keys(days)) {
    const d = +dd;
    if (d < 1 || d > N) continue;
    for (const e of days[dd]) {
      if (e[2] !== t) continue;
      let o = marks.get(e[0]);
      if (!o) {
        o = {};
        marks.set(e[0], o);
      }
      o[d] = { jam: e[1] || "", jenis: e[3] || "", st: ov[e[0] + "|" + pad(d)] || "" };
      if (!o[d].st) dayTot[d]++;
    }
  }
  const rows = [],
    seen = new Set(),
    pick = new Map();
  for (const m of master) {
    const p = pick.get(m.nik);
    if (!p || (m.tipe === tipe && p.tipe !== tipe)) pick.set(m.nik, m);
  }
  for (const m of master) {
    const has = marks.has(m.nik);
    if ((has && pick.get(m.nik) === m && !seen.has(m.nik)) || (!has && opts.all && m.tipe === tipe && !m.off && !seen.has(m.nik))) {
      seen.add(m.nik);
      const mk = marks.get(m.nik) || {};
      rows.push({ m, marks: mk, total: cnt(mk) });
    }
  }
  for (const [nik, mk] of marks) {
    if (!seen.has(nik))
      rows.push({ m: { nik, nama: "(tidak ada di master)", hp: "", tipe, doj: "", catatan: "" }, marks: mk, total: cnt(mk) });
  }
  rows.sort((a, b) => a.m.nama.localeCompare(b.m.nama));
  return { month, tipe, N, rows, dayTot, total: dayTot.reduce((a, b) => a + b, 0) };
}
function salaryRows(mx, cfg, adj) {
  adj = adj || [];
  const c = cfg[mx.tipe === "REGULER" ? "reg" : "phl"];
  return mx.rows
    .filter((r) => r.total > 0)
    .map((r) => {
      const upah = r.total * c.upah,
        bs = c.bonusMin > 0 && r.total >= c.bonusMin ? c.bonusSyarat : 0,
        bt = r.total * c.bonusPerHari,
        pot = c.potongan;
      const L = adj.filter((a) => a.nik === r.m.nik && isAdjOwner(r.m) && a.jenis === "lembur").reduce((x, a) => x + a.nominal, 0),
        D = adj.filter((a) => a.nik === r.m.nik && isAdjOwner(r.m) && a.jenis === "denda").reduce((x, a) => x + a.nominal, 0);
      return { m: r.m, hari: r.total, upah, bs, bt, pot, lem: L, den: D, total: upah + bs + bt + L - pot - D };
    });
}
function invoiceCalc(mxR, mxP, cfg) {
  const lines = [
    { label: "Tenaga kerja reguler", qty: mxR.total, tarif: cfg.reg.tarif },
    { label: "Tenaga kerja harian lepas (PHL)", qty: mxP.total, tarif: cfg.phl.tarif },
  ].map((l) => ({ ...l, jumlah: l.qty * l.tarif }));
  const sub = lines.reduce((a, l) => a + l.jumlah, 0),
    fee = Math.round((sub * cfg.feePct) / 100),
    dpp = sub + fee,
    ppn = Math.round((dpp * cfg.ppnPct) / 100);
  return { lines, sub, fee, dpp, ppn, total: dpp + ppn };
}
function terbilang(n) {
  n = Math.floor(Math.abs(n));
  const s = ["", "satu", "dua", "tiga", "empat", "lima", "enam", "tujuh", "delapan", "sembilan", "sepuluh", "sebelas"];
  const t = (n) => {
    if (n < 12) return s[n];
    if (n < 20) return t(n - 10) + " belas";
    if (n < 100) return t(Math.floor(n / 10)) + " puluh" + (n % 10 ? " " + t(n % 10) : "");
    if (n < 200) return "seratus" + (n > 100 ? " " + t(n - 100) : "");
    if (n < 1000) return t(Math.floor(n / 100)) + " ratus" + (n % 100 ? " " + t(n % 100) : "");
    if (n < 2000) return "seribu" + (n > 1000 ? " " + t(n - 1000) : "");
    if (n < 1e6) return t(Math.floor(n / 1e3)) + " ribu" + (n % 1e3 ? " " + t(n % 1e3) : "");
    if (n < 1e9) return t(Math.floor(n / 1e6)) + " juta" + (n % 1e6 ? " " + t(n % 1e6) : "");
    if (n < 1e12) return t(Math.floor(n / 1e9)) + " miliar" + (n % 1e9 ? " " + t(n % 1e9) : "");
    return t(Math.floor(n / 1e12)) + " triliun" + (n % 1e12 ? " " + t(n % 1e12) : "");
  };
  return n === 0 ? "nol" : t(n);
}
function dupGroups(master) {
  const g = new Map();
  for (const m of master) {
    const k = normName(m.nama);
    if (!k) continue;
    if (!g.has(k)) g.set(k, []);
    g.get(k).push(m);
  }
  return [...g.values()].filter((a) => a.length > 1);
}
/*PURE-END*/

/* ===== Konfigurasi bawaan (contoh, ganti di Pengaturan) ===== */
const DEF_CFG = {
  saved: false,
  klien: "SHELTER Gateway SEA",
  alamat: "",
  invPrefix: "INV",
  feePct: 0,
  ppnPct: 11,
  reg: { upah: 145000, bonusMin: 0, bonusSyarat: 0, bonusPerHari: 0, potongan: 0, tarif: 145000 },
  phl: { upah: 130000, bonusMin: 0, bonusSyarat: 0, bonusPerHari: 0, potongan: 0, tarif: 130000 },
  ker: { upah: 115000, bonusMin: 0, bonusSyarat: 0, bonusPerHari: 0, potongan: 0, tarif: 115000 },
};
const rp = (n) => "Rp " + Math.round(n || 0).toLocaleString("id-ID");
const nf = (n) => (n || 0).toLocaleString("id-ID");
const todayStr = () => {
  const d = new Date();
  return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
};
const monthOf = (ds) => ds.slice(0, 7);
const $ = (s) => document.querySelector(s);

/* ===== Penyimpanan terpusat: backend SQLite Dokumentasi Shelter ===== */
let store = null,
  MODE = "memuat",
  DL = null;
function moduleToken() {
  try {
    return sessionStorage.getItem("shelter_api_token") || parent.sessionStorage.getItem("shelter_api_token") || "";
  } catch (e) {
    return "";
  }
}
function moduleHeaders(extra = {}) {
  const t = moduleToken();
  return { ...(t ? { Authorization: "Bearer " + t } : {}), ...extra };
}
/* V30: revisi per dokumen untuk mencegah saling timpa antar pengguna/perangkat */
const docRevs = new Map();
async function moduleRequest(col, id, method = "GET", data) {
  const key = col + "--" + id,
    url = "/api/v1/shelter/module-store/absensi/" + encodeURIComponent(key);
  const body = data === undefined ? undefined : docRevs.has(key) ? { data, base_revision: docRevs.get(key) } : { data };
  const r = await fetch(url, {
    method,
    headers: moduleHeaders({ "Content-Type": "application/json" }),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!r.ok) {
    let b = {};
    try {
      b = await r.json();
    } catch (e) {}
    const err = new Error(b.detail || "HTTP " + r.status + " saat mengakses database pusat");
    err.status = r.status;
    err.docKey = key;
    throw err;
  }
  const res = await r.json();
  if (typeof res.revision === "number") docRevs.set(key, res.revision);
  return res;
}
async function initStore() {
  try {
    DL = await (window.claude && window.claude.use ? window.claude.use("downloads") : null);
  } catch (e) {
    DL = null;
  }
  /* V58: unduhan langsung lewat browser (dulu hanya tersedia di lingkungan pratinjau). */
  if (!DL)
    DL = {
      save: async ({ filename, data }) => {
        const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data])),
          a = document.createElement("a");
        a.href = url;
        a.download = filename;
        a.style.display = "none";
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
          URL.revokeObjectURL(url);
          a.remove();
        }, 4000);
      },
    };
  MODE = "server";
  const watches = new Map(),
    last = new Map(),
    timers = new Map(),
    busy = new Set();
  async function poll(module) {
    if (busy.has(module)) return;
    const entries = [...watches.entries()].filter(([k]) => k.startsWith(module + "\u0000"));
    if (!entries.length) return;
    busy.add(module);
    try {
      const ids = entries.map(([k]) => k.split("\u0000")[1]),
        url = "/api/v1/shelter/module-store/" + module + "?ids=" + ids.map(encodeURIComponent).join(",");
      const r = await fetch(url, { headers: moduleHeaders() });
      if (!r.ok) throw new Error("HTTP " + r.status + " saat membaca database pusat");
      const body = await r.json();
      if (window.__absStoreDown) {
        window.__absStoreDown = false;
        toast("Database pusat tersambung kembali.");
      }
      for (const [k, cbs] of entries) {
        const id = k.split("\u0000")[1],
          v = body.items[id]?.data ?? null,
          j = JSON.stringify(v);
        if (module === "absensi") docRevs.set(id, body.items[id]?.revision || 0);
        if (last.get(k) !== j) {
          last.set(k, j);
          cbs.forEach((cb) => cb(v, false));
        }
      }
    } catch (e) {
      /* V29: jangan kirim data kosong ke watcher saat gagal baca; data terakhir tetap dipakai */ if (!window.__absStoreDown) {
        window.__absStoreDown = true;
        toast(
          "Database pusat belum terhubung: " +
            e.message +
            ". Data terakhir tetap ditampilkan; jangan simpan perubahan sampai tersambung kembali.",
        );
      }
    } finally {
      busy.delete(module);
    }
  }
  function addWatch(module, id, cb) {
    const k = module + "\u0000" + id;
    if (!watches.has(k)) watches.set(k, new Set());
    watches.get(k).add(cb);
    poll(module);
    if (!timers.has(module)) {
      let tick = 0;
      timers.set(
        module,
        setInterval(() => {
          tick++;
          if (window.__moduleActive === false && tick % 12) return;
          poll(module);
        }, 5000),
      );
    }
    return () => {
      const set = watches.get(k);
      if (set) {
        set.delete(cb);
        if (!set.size) {
          watches.delete(k);
          last.delete(k);
        }
      }
      if (![...watches.keys()].some((x) => x.startsWith(module + "\u0000"))) {
        clearInterval(timers.get(module));
        timers.delete(module);
      }
    };
  }
  return {
    watch(col, id, cb) {
      return addWatch("absensi", col + "--" + id, cb);
    },
    async get(col, id) {
      const r = await moduleRequest(col, id);
      return r.exists ? r.data : null;
    },
    async set(col, id, data) {
      try {
        await moduleRequest(col, id, "PUT", data);
      } catch (e) {
        if (e.status === 409) {
          docRevs.delete(e.docKey);
          last.delete("absensi\u0000" + e.docKey);
          poll("absensi");
        }
        throw e;
      }
      await poll("absensi");
    },
    refresh() {
      return poll("absensi");
    },
  };
}
const wq = new Map();
function save(col, id, data) {
  const k = col + "/" + id;
  const p = (wq.get(k) || Promise.resolve()).catch(() => {}).then(() => store.set(col, id, data));
  wq.set(k, p);
  return p;
}

/* ===== State ===== */
const S = {
  tab: "input",
  month: monthOf(todayStr()),
  monthPicked: false,
  date: todayStr(),
  raw: "",
  rows: [],
  defNew: "PHL",
  replace: false,
  master: [],
  cfg: clone(DEF_CFG),
  months: [],
  docs: {},
  ready: { master: false, cfg: false, meta: false },
  q: "",
  fTipe: "",
  rekapTipe: "REGULER",
  showAll: false,
  edit: null,
  toast: "",
  busy: "",
  confirmDel: false,
  cfgDirty: false,
  proyek: [],
  focus: null,
  zoom: loadZoom(),
};
let unsubMonth = null,
  watchedMonth = "",
  rafId = 0;

function schedule() {
  if (rafId) return;
  rafId = requestAnimationFrame(() => {
    rafId = 0;
    const a = document.activeElement;
    if (a && (a.tagName === "TEXTAREA" || (a.closest && a.closest("form")))) return;
    render();
  });
}
function toast(msg) {
  S.toast = msg;
  S.toastUntil = Date.now() + 4500;
  const t = $("#toast");
  if (t) {
    t.textContent = msg;
    t.classList.add("on");
  }
  clearTimeout(toast.t);
  toast.t = setTimeout(() => {
    const t = $("#toast");
    if (t) t.classList.remove("on");
  }, 4500);
}

/* V59: dari GW.html — saat bulan diganti, tanggal input pindah ke hari terakhir yang berisi data */
function syncDate(){
  if(monthOf(S.date)===S.month)return;
  const m=S.month;
  ensureMonth(m).then(()=>{
    const ks=Object.keys((S.docs[m]&&S.docs[m].days)||{}).sort();
    S.date=m+'-'+(ks.length?ks[ks.length-1]:'01');S.confirmDel=false;render();
  });
}
function watchMonth() {
  if (watchedMonth === S.month) return;
  if (unsubMonth) unsubMonth();
  watchedMonth = S.month;
  const m = S.month;
  watchPeak(m);
  unsubMonth = store.watch("absen", m, (d) => {
    S.docs[m] = d || { days: {} };
    schedule();
  });
}
function start() {
  loadKamus();
  store.watch("config", "proyek", (d) => {
    S.proyek = (d && d.list) || [];
    schedule();
  });
  store.watch("master", "all", (d) => {
    S.master = (d && d.list) || [];
    S.ready.master = true;
    schedule();
  });
  store.watch("config", "kerdoc", (d) => {
    /* V59 (GW.html): data dokumen Excel kernet */
    S.kx = d || null;
    schedule();
  });
  store.watch("config", "tarif", (d) => {
    S.cfg = Object.assign(clone(DEF_CFG), d || {});
    S.cfg.reg = Object.assign({}, DEF_CFG.reg, (d && d.reg) || {});
    S.cfg.phl = Object.assign({}, DEF_CFG.phl, (d && d.phl) || {});
    S.cfg.ker = Object.assign({}, DEF_CFG.ker, (d && d.ker) || {});
    S.ready.cfg = true;
    schedule();
  });
  store.watch("meta", "index", (d) => {
    S.months = ((d && d.months) || []).slice().sort();
    S.ready.meta = true;
    if (!S.monthPicked) {
      const cur = monthOf(todayStr());
      S.month = S.months.includes(cur) || !S.months.length ? cur : S.months[S.months.length - 1];
    }
    watchMonth();
    syncDate();
    schedule();
  });
  watchMonth();
}
async function ensureMonth(m) {
  if (S.docs[m]) return S.docs[m];
  const d = await store.get("absen", m);
  S.docs[m] = d || { days: {} };
  return S.docs[m];
}

/* ===== Aksi data ===== */
function sampleText() {
  const reg = S.master.filter((m) => m.tipe === "REGULER").slice(0, 4),
    phl = S.master.filter((m) => m.tipe === "PHL").slice(0, 5);
  const L = ["NIK\tNAMA\tNO HP\tJAM"];
  reg.forEach((m) => L.push([m.nik, m.nama, m.hp || "", "08:00"].join("\t")));
  phl.forEach((m) => L.push([m.nik, m.nama, m.hp || "", "20:00"].join("\t")));
  if (phl[0]) L.push([phl[0].nik, phl[0].nama, phl[0].hp || "", "20:00"].join("\t"));
  if (reg[1]) L.push([reg[1].nik.slice(0, 15) + (reg[1].nik[15] === "1" ? "2" : "1"), reg[1].nama, "", "08:00"].join("\t"));
  L.push(["3500000000000000", "CONTOH KARYAWAN BARU", "081200000000", "20:00"].join("\t"));
  return L.join("\n");
}
function analyze() {
  S.rows = parseText(S.raw);
  renderPreview();
}
function currentResolve() {
  return resolveRows(S.rows, buildIndex(S.master), { date: S.date, defaultNew: S.defNew, route: routeInfo() });
}

async function commit() {
  if (S.busy) return;
  const res = currentResolve(),
    allIts = res.items.filter((i) => i.save),
    its = allIts.filter((i) => !i.target),
    fxIts = allIts.filter((i) => i.target);
  if (!allIts.length) {
    toast("Tidak ada baris yang bisa disimpan.");
    return;
  }
  S.busy = "Menyimpan…";
  renderPreview();
  try {
    const master = clone(S.master),
      byNT = new Map(master.map((m) => [m.nik + "|" + m.tipe, m]));
    let nNew = 0,
      nFill = 0;
    for (const it of its) {
      if (it.isNew && !byNT.has(it.nik + "|" + it.tipe)) {
        const m = {
          nik: it.nik,
          nama: it.row.nama || "(TANPA NAMA)",
          hp: it.row.hp || "",
          tipe: it.tipe,
          doj: it.date,
          catatan: it.row.catatan || "",
        };
        master.push(m);
        byNT.set(m.nik + "|" + m.tipe, m);
        nNew++;
      } else if (it.m) {
        const m = byNT.get(it.m.nik + "|" + it.m.tipe);
        if (m && !m.hp && it.row.hp) {
          m.hp = it.row.hp;
          nFill++;
        }
        if (m && !m.catatan && it.row.jabatan) {
          m.catatan = it.row.jabatan;
          nFill++;
        }
      }
    }
    const byMonth = {};
    for (const it of its) {
      const m = monthOf(it.date),
        dd = it.date.slice(8, 10);
      ((byMonth[m] = byMonth[m] || {})[dd] = byMonth[m][dd] || []).push(
        [it.nik, it.row.jam || "", tcode(it.tipe)].concat(it.row.jenis ? [it.row.jenis] : []),
      );
    }
    for (const m of Object.keys(byMonth)) {
      const doc = clone((await store.get("absen", m)) || { days: {} });
      doc.days = doc.days || {};
      for (const dd of Object.keys(byMonth[m])) {
        let cur = S.replace ? [] : doc.days[dd] || [];
        const add = new Map(byMonth[m][dd].map((e) => [e[0] + "|" + e[2], e]));
        cur = cur.filter((e) => !add.has(e[0] + "|" + e[2])).concat([...add.values()]);
        doc.days[dd] = cur;
      }
      if (JSON.stringify(doc).length > 6000000) throw new Error("Data bulan " + m + " terlalu besar.");
      await save("absen", m, doc);
      S.docs[m] = doc;
    }
    if (nNew || nFill) await save("master", "all", { list: master });
    const months = [...new Set(S.months.concat(Object.keys(byMonth)))].sort();
    if (months.length !== S.months.length) await save("meta", "index", { months });
    S.master = master;
    S.months = months;
    let fxMsg = "";
    if (fxIts.length) fxMsg = await commitForeign(fxIts);
    await learnFrom(allIts);
    const dates = [...new Set(allIts.map((i) => i.date))].sort();
    const msg =
      `Tersimpan: ${res.counts.reg} reguler, ${res.counts.phl} PHL${res.counts.ker ? ", " + res.counts.ker + " kernet" : ""}` +
      (nNew ? `, ${nNew} karyawan baru didaftarkan` : "") +
      (res.counts.dup ? `, ${res.counts.dup} duplikat digabung` : "") +
      (fxMsg ? ", " + fxMsg : "") +
      (dates.length > 1 ? ` (${dates.length} tanggal)` : "") +
      ".";
    S.raw = "";
    S.rows = [];
    S.busy = "";
    S.month = monthOf(dates[dates.length - 1]);
    S.monthPicked = true;
    watchMonth();
    render();
    toast(msg);
  } catch (e) {
    S.busy = "";
    renderPreview();
    toast("Gagal menyimpan: " + ((e && e.message) || e));
  }
}

/* ===== Routing shift, kamus, dan pembersihan data lama ===== */
async function mergeInto(ts, items) {
  const md = (await ts.get("master", "all")) || { list: [] },
    master = clone(md.list || []),
    byNT = new Map(master.map((m) => [m.nik + "|" + m.tipe, m]));
  let nNew = 0;
  const byMonth = {};
  for (const x of items) {
    const k = x.nik + "|" + x.tipe;
    if (!byNT.has(k)) {
      const m = { nik: x.nik, nama: x.nama || "(TANPA NAMA)", hp: x.hp || "", tipe: x.tipe, doj: x.date, catatan: x.catatan || "" };
      master.push(m);
      byNT.set(k, m);
      nNew++;
    } else {
      const m = byNT.get(k);
      if (!m.hp && x.hp) m.hp = x.hp;
      if (!m.catatan && x.catatan) m.catatan = x.catatan;
    }
    if (x.date) {
      const mo = monthOf(x.date),
        dd = x.date.slice(8, 10);
      ((byMonth[mo] = byMonth[mo] || {})[dd] = byMonth[mo][dd] || []).push(
        [x.nik, x.jam || "", tcode(x.tipe)].concat(x.jenis ? [x.jenis] : []),
      );
    }
  }
  for (const mo of Object.keys(byMonth)) {
    const doc = clone((await ts.get("absen", mo)) || { days: {} });
    doc.days = doc.days || {};
    for (const dd of Object.keys(byMonth[mo])) {
      const add = new Map(byMonth[mo][dd].map((e) => [e[0] + "|" + e[2], e]));
      doc.days[dd] = (doc.days[dd] || []).filter((e) => !add.has(e[0] + "|" + e[2])).concat([...add.values()]);
    }
    if (JSON.stringify(doc).length > 6000000) throw new Error("Data bulan " + mo + " terlalu besar.");
    await ts.set("absen", mo, doc);
  }
  if (nNew || items.some((x) => x.hp || x.catatan)) await ts.set("master", "all", { list: master });
  const mi = clone((await ts.get("meta", "index")) || { months: [] }),
    ms = [...new Set((mi.months || []).concat(Object.keys(byMonth)))].sort();
  if (ms.length !== (mi.months || []).length) await ts.set("meta", "index", { ...mi, months: ms });
  return nNew;
}
async function commitForeign(fx) {
  const g = {};
  fx.forEach((i) => (g[i.target] = g[i.target] || []).push(i));
  const out = [];
  for (const pf of Object.keys(g)) {
    const ts = window.__wrap(window.__W.real, pf);
    const items = g[pf].map((i) => ({
      nik: i.nik,
      nama: i.row.nama || (i.m && i.m.nama) || "",
      hp: i.row.hp || (i.m && i.m.hp) || "",
      tipe: i.tipe,
      date: i.date,
      jam: i.row.jam,
      jenis: i.row.jenis,
      catatan: i.row.jabatan || i.row.catatan || "",
    }));
    await mergeInto(ts, items);
    out.push(items.length + " dialihkan ke " + siteLbl(pf));
  }
  return out.join(", ");
}
async function persistKamus() {
  try {
    await window.__W.real.set("config", "kamus_jabatan", { list: S.kamusList || [] });
  } catch (e) {}
}
async function loadKamus() {
  try {
    const d = await window.__W.real.get("config", "kamus_jabatan");
    S.kamusList = ((d && d.list) || []).slice();
    resetKamus(S.kamusList);
    schedule();
  } catch (e) {
    S.kamusList = [];
  }
}
async function learnFrom(its) {
  const add = [];
  for (const i of its) for (const p of i.row.jabLearn || []) if (learnPhrase(p)) add.push(p.toUpperCase().replace(/\s+/g, " ").trim());
  if (add.length) {
    S.kamusList = [...new Set((S.kamusList || []).concat(add))].slice(-400);
    await persistKamus();
  }
}
async function saveKamus() {
  const t = $("#kamusTxt");
  if (!t) return;
  S.kamusList = [
    ...new Set(
      t.value
        .split(/\r?\n/)
        .map((x) => x.toUpperCase().replace(/\s+/g, " ").trim())
        .filter(Boolean),
    ),
  ].slice(0, 400);
  resetKamus(S.kamusList);
  await persistKamus();
  S.rows.length && analyze();
  render();
  toast("Kamus jabatan tersimpan (" + S.kamusList.length + " istilah). Dipakai mulai unggahan berikutnya.");
}
function cleanRecord(m) {
  const up = (x) =>
    String(x || "")
      .toUpperCase()
      .trim()
      .split(/\s+/)
      .filter(Boolean);
  const bad = IGN_NAME.test(
    String(m.nama || "")
      .toUpperCase()
      .trim(),
  );
  let nama = m.nama,
    jab;
  if (bad || !String(m.nama || "").trim()) {
    const sp = splitJab(up(m.catatan));
    nama = sp.nama || m.nama;
    jab = sp.jab;
  } else {
    const sp = splitJab(up(m.nama));
    nama = sp.nama || m.nama;
    const cw = up(m.catatan);
    let k = 0;
    while (k < cw.length && KW.has(cw[k])) k++;
    jab = [cw.slice(0, k).join(" "), sp.jab]
      .filter(Boolean)
      .filter((x, i, a) => a.indexOf(x) === i)
      .join(" ");
    if (!jab) jab = String(m.catatan || "");
  }
  jab = jab || "";
  return nama !== m.nama || jab !== String(m.catatan || "") ? { nama, catatan: jab } : null;
}
function cleanCount() {
  if (!S._cc || S._cc.m !== S.master || S._cc.k !== KAMUS.size)
    S._cc = { m: S.master, k: KAMUS.size, n: S.master.filter(cleanRecord).length };
  return S._cc.n;
}
function planClean() {
  const ch = [];
  for (const m of S.master) {
    const c = cleanRecord(m);
    if (c) ch.push({ nik: m.nik, tipe: m.tipe, old: m.nama, old2: m.catatan || "", nama: c.nama, catatan: c.catatan });
  }
  S.plan = { type: "clean", items: ch };
  render();
  if (!ch.length) toast("Semua nama dan jabatan sudah terpisah.");
}
async function planShift() {
  const ri = routeInfo();
  if (!ri) return;
  S.busy = "Memeriksa…";
  render();
  try {
    const items = S.master
      .filter((m) => {
        const sh = jabShift(m.catatan);
        return sh && sh !== ri.site;
      })
      .map((m) => ({ m, hari: 0 }));
    const idx = new Map(items.map((x) => [x.m.nik + "|" + tcode(x.m.tipe), x]));
    for (const mo of S.months) {
      const d = await ensureMonth(mo);
      for (const dd of Object.keys((d && d.days) || {}))
        for (const e of d.days[dd]) {
          const x = idx.get(e[0] + "|" + e[2]);
          if (x) x.hari++;
        }
    }
    S.plan = { type: "shift", items, to: ri.site === "PAGI" ? "sub_" : "sub_pagi_" };
  } catch (e) {
    toast("Gagal memeriksa: " + ((e && e.message) || e));
  }
  S.busy = "";
  render();
  if (!S.plan || !S.plan.items.length) toast("Tidak ada karyawan yang salah shift.");
}
async function applyPlan() {
  const p = S.plan;
  if (!p || !p.items.length || S.busy) return;
  S.busy = "Menerapkan…";
  render();
  try {
    if (p.type === "clean") {
      const mp = new Map(p.items.map((x) => [x.nik + "|" + x.tipe, x])),
        list = clone(S.master);
      for (const m of list) {
        const c = mp.get(m.nik + "|" + m.tipe);
        if (c) {
          m.nama = c.nama;
          m.catatan = c.catatan;
        }
      }
      await save("master", "all", { list });
      S.master = list;
      toast(p.items.length + " data dirapikan: nama dan jabatan dipisah.");
    } else {
      const ts = window.__wrap(window.__W.real, p.to),
        keys = new Map(p.items.map((x) => [x.m.nik + "|" + tcode(x.m.tipe), x.m]));
      const cm = (m) => {
        const c = cleanRecord(m);
        return c ? { nama: c.nama, catatan: c.catatan } : { nama: m.nama, catatan: m.catatan };
      };
      const mv = [];
      const docs = {};
      for (const mo of S.months) {
        const d = clone(await ensureMonth(mo));
        let ch = false;
        for (const dd of Object.keys(d.days || {})) {
          const keep = [];
          for (const e of d.days[dd]) {
            const m = keys.get(e[0] + "|" + e[2]);
            if (m) {
              mv.push({ nik: m.nik, ...cm(m), hp: m.hp, tipe: m.tipe, date: mo + "-" + dd, jam: e[1], jenis: e[3] });
              ch = true;
            } else keep.push(e);
          }
          d.days[dd] = keep;
        }
        if (ch) docs[mo] = d;
      }
      const base = p.items
        .filter((x) => !mv.some((y) => y.nik === x.m.nik && y.tipe === x.m.tipe))
        .map((x) => ({ nik: x.m.nik, ...cm(x.m), hp: x.m.hp, tipe: x.m.tipe, date: "" }));
      await mergeInto(ts, mv.concat(base));
      for (const mo of Object.keys(docs)) {
        await save("absen", mo, docs[mo]);
        S.docs[mo] = docs[mo];
      }
      const list = clone(S.master).filter(
        (m) =>
          !keys.has(m.nik + "|" + tcode(m.tipe)) ||
          keys.get(m.nik + "|" + tcode(m.tipe)) !== S.master.find((z) => z.nik === m.nik && z.tipe === m.tipe),
      );
      await save("master", "all", { list });
      S.master = list;
      toast(p.items.length + " karyawan (" + mv.length + " hari absen) dipindahkan ke " + siteLbl(p.to) + ".");
    }
    S.plan = null;
  } catch (e) {
    toast("Gagal menerapkan: " + ((e && e.message) || e));
  }
  S.busy = "";
  render();
}
function viewTools() {
  const ri = routeInfo(),
    p = S.plan,
    n = cleanCount();
  let pv = "";
  if (p && p.type === "clean")
    pv = `<p class="note">${p.items.length} data akan diubah. Contoh (maks 40):</p><div class="tw"><table class="t"><thead><tr><th>Nama lama</th><th>Catatan lama</th><th>Nama baru</th><th>Jabatan baru</th></tr></thead><tbody>${p.items
      .slice(0, 40)
      .map((x) => `<tr><td>${esc(x.old)}</td><td>${esc(x.old2)}</td><td><b>${esc(x.nama)}</b></td><td>${esc(x.catatan)}</td></tr>`)
      .join("")}</tbody></table></div>`;
  if (p && p.type === "shift")
    pv = `<p class="note">${p.items.length} karyawan akan dipindahkan ke <b>${siteLbl(p.to)}</b> beserta absennya.</p>${
      p.items.length
        ? `<div class="tw"><table class="t"><thead><tr><th>Nama</th><th>NIK</th><th>Jabatan</th><th>Hari absen</th></tr></thead><tbody>${p.items
            .slice(0, 40)
            .map(
              (x) =>
                `<tr><td>${esc(x.m.nama)}</td><td class="mono">${esc(x.m.nik)}</td><td>${esc(x.m.catatan)}</td><td>${x.hari}</td></tr>`,
            )
            .join("")}</tbody></table></div>`
        : ""
    }`;
  const act =
    p && p.items.length
      ? `<div class="row gap wrapr"><button class="btn primary" data-act="plan-apply" ${S.busy ? "disabled" : ""}>${S.busy || "Terapkan (" + p.items.length + ")"}</button><button class="btn ghost" data-act="plan-cancel">Batal</button></div>`
      : "";
  return `<section class="card"><h2>Rapikan data</h2>
  <p class="muted small">Setiap unggahan otomatis memisahkan nama dan jabatan. ${ri ? `Jabatan yang menyebut <b>SORE</b> atau <b>MALAM</b> otomatis masuk ke <b>Gateway SUB MALAM</b>, yang menyebut <b>PAGI</b> masuk ke <b>Gateway SUB PAGI</b>, walaupun file diunggah di proyek yang lain.` : ""} Tombol di bawah merapikan data yang sudah terlanjur tersimpan.</p>
  <div class="row gap wrapr"><button class="btn ghost" data-act="plan-clean">Pisahkan nama dan jabatan data lama (${n})</button>${ri ? `<button class="btn ghost" data-act="plan-shift" ${S.busy ? "disabled" : ""}>Cek PHL yang salah shift</button>` : ""}</div>
  ${pv}${act}
  <details style="margin-top:12px"><summary>Kamus jabatan (${(S.kamusList || []).length} istilah dipelajari)</summary>
  <p class="muted small">Sistem belajar sendiri dari kolom jabatan di unggahan. Tambahkan istilah jabatan baru di sini, satu per baris (misalnya STAFF GUDANG), supaya tidak ikut terbaca sebagai nama.</p>
  <textarea id="kamusTxt" rows="5" spellcheck="false">${esc((S.kamusList || []).join("\n"))}</textarea>
  <div class="row gap"><button class="btn ghost sm" data-act="kamus-save">Simpan kamus</button></div></details></section>`;
}
async function deleteDay(ds) {
  try {
    const m = monthOf(ds),
      doc = clone((await store.get("absen", m)) || { days: {} });
    delete doc.days[ds.slice(8, 10)];
    await save("absen", m, doc);
    S.docs[m] = doc;
    S.confirmDel = false;
    render();
    toast("Absen " + ds + " dihapus.");
  } catch (e) {
    toast("Gagal menghapus: " + ((e && e.message) || e));
  }
}
async function mergeNik(keep, drops) {
  S.busy = "Menggabungkan…";
  render();
  try {
    const dropSet = new Set(drops);
    for (const m of S.months) {
      const doc = clone((await store.get("absen", m)) || { days: {} });
      let ch = false;
      for (const dd of Object.keys(doc.days || {})) {
        if (!doc.days[dd].some((e) => dropSet.has(e[0]))) continue;
        ch = true;
        const seen = new Set(),
          out = [];
        for (const e of doc.days[dd]) {
          const n = dropSet.has(e[0]) ? keep : e[0];
          if (seen.has(n + e[2])) continue;
          seen.add(n + e[2]);
          out.push([n].concat(e.slice(1)));
        }
        doc.days[dd] = out;
      }
      if (ch) {
        await save("absen", m, doc);
        S.docs[m] = doc;
      }
    }
    let list = clone(S.master);
    const base = list.find((x) => x.nik === keep),
      old = list.filter((x) => dropSet.has(x.nik));
    if (!base && old[0]) {
      old[0].nik = keep;
      old.shift();
    }
    const k = list.find((x) => x.nik === keep);
    for (const o of old) {
      if (k) {
        if (!k.hp && o.hp) k.hp = o.hp;
        if (!k.doj || (o.doj && o.doj < k.doj)) k.doj = o.doj;
        if (!k.catatan && o.catatan) k.catatan = o.catatan;
      }
    }
    list = list.filter((x) => x.nik === keep || !dropSet.has(x.nik));
    await save("master", "all", { list });
    S.master = list;
    S.busy = "";
    S.edit = null;
    render();
    toast("NIK digabung menjadi satu orang.");
  } catch (e) {
    S.busy = "";
    render();
    toast("Gagal menggabung: " + ((e && e.message) || e));
  }
}
async function saveMasterEdit(form) {
  const m0 = S.master.find((m) => m.nik === S.edit || m.nik + "|" + m.tipe === S.edit);
  if (!m0) return;
  const g = (n) => form.querySelector('[name="' + n + '"]');
  const newNik = nikClean(g("nik").value);
  if (!isNik(newNik)) {
    toast("NIK harus 16 digit angka.");
    return;
  }
  const list = clone(S.master),
    m = list.find((x) => x.nik === S.edit || x.nik + "|" + x.tipe === S.edit);
  m.nama = g("nama").value.trim().toUpperCase();
  m.hp = g("hp").value.replace(/\D/g, "");
  m.tipe = g("tipe").value;
  m.doj = g("doj").value;
  m.catatan = g("catatan").value.trim().toUpperCase();
  m.off = g("off").checked || undefined;
  if (!m.off) delete m.off;
  m.tier = g("tier").value || undefined;
  m.ptkp = g("ptkp").value;
  {
    const b = g("bpjs").value;
    m.bpjs = b === "" ? undefined : b === "1";
  }
  try {
    await save("master", "all", { list });
    S.master = list;
    if (newNik !== S.edit) {
      await mergeNik(newNik, [S.edit]);
      return;
    }
    S.edit = null;
    render();
    toast("Data karyawan disimpan.");
  } catch (e) {
    toast("Gagal menyimpan: " + ((e && e.message) || e));
  }
}
async function saveCfg() {
  const c = clone(S.cfg),
    f = $("#cfgForm");
  if (!f) return;
  const num = (n) => {
    const v = f.querySelector('[name="' + n + '"]');
    return v ? Math.max(0, +String(v.value).replace(/[^\d.]/g, "") || 0) : 0;
  };
  c.klien = f.querySelector("[name=klien]").value.trim() || "KLIEN";
  c.alamat = f.querySelector("[name=alamat]").value.trim();
  c.invPrefix = f.querySelector("[name=invPrefix]").value.trim() || "INV";
  c.feePct = num("feePct");
  c.ppnPct = num("ppnPct");
  c.saved = true;
  for (const k of ["reg", "phl", "ker"])
    for (const p of ["upah", "bonusMin", "bonusSyarat", "bonusPerHari", "potongan", "tarif"]) c[k][p] = num(k + "." + p);
  try {
    await save("config", "tarif", c);
    S.cfg = c;
    S.cfgDirty = false;
    render();
    toast("Pengaturan tersimpan.");
  } catch (e) {
    toast("Gagal menyimpan: " + ((e && e.message) || e));
  }
}

/* ===== Tampilan ===== */
/* V46: tab dikelompokkan per fungsi (tampilan saja; kunci tab & perilaku tetap). */
const TAB_GROUPS = [
  ["Proyek", ["proyek"]],
  ["Operasional", ["input", "rekap", "ocr", "wa"]],
  ["Pengendalian", ["master", "kpi", "warn"]],
  ["Kompensasi", ["adj", "gaji"]],
  ["Administrasi", ["invoice", "unduh", "setelan"]],
];
const TABS = [
  ["input", "Input harian"],
  ["rekap", "Rekap absen"],
  ["ocr", "Absen OCR"],
  ["wa", "Absen WA"],
  ["master", "Pencocokan"],
  ["adj", "Denda & Lembur"],
  ["kpi", "KPI & Denda QC"],
  ["gaji", "Gaji"],
  ["invoice", "Invoice"],
  ["warn", "Peringatan"],
  ["proyek", "Proyek"],
  ["setelan", "Pengaturan"],
  ["unduh", "Unduh Excel"],
];
const mLabel = (m) => {
  const [y, mm] = m.split("-");
  return MONTHS[+mm - 1] + " " + y;
};
const chipTipe = (t) =>
  `<span class="chip ${t === "REGULER" ? "reg" : "phl"}">${t === "REGULER" ? "Reguler" : t === "KERNET" ? "Kernet" : "PHL"}</span>`;

function render() {
  const app = $("#app");
  if (!app) return;
  document.body.style.zoom = S.zoom;
  const pending = !(S.ready.master && S.ready.cfg && S.ready.meta);
  let body = "";
  if (S.tab === "input") body = viewInput();
  else if (S.tab === "rekap") body = viewRekap();
  else if (S.tab === "ocr") body = viewOcr();
  else if (S.tab === "wa") body = viewWa();
  else if (S.tab === "master") body = viewMaster();
  else if (S.tab === "adj") body = viewAdj();
  else if (S.tab === "proyek") body = viewProyek();
  else if (S.tab === "kpi") body = viewKpi();
  else if (S.tab === "warn") body = viewWarn();
  else if (S.tab === "gaji") body = viewGaji();
  else if (S.tab === "invoice") body = viewInvoice();
  else if (S.tab === "setelan") body = viewSetelan();
  else body = viewUnduh();
  app.innerHTML = `<header class="top"><div class="brand"><h1>Gateway · Absensi Reguler &amp; PHL</h1><p>${esc(S.cfg.klien)}</p></div>
  <div class="tools"><div class="zoom" title="Perbesar / perkecil tampilan"><button data-act="zoom" data-v="-1" aria-label="Perkecil">A−</button><b>${Math.round(S.zoom * 100)}%</b><button data-act="zoom" data-v="1" aria-label="Perbesar">A+</button></div><label class="mon"><span>Periode</span><input type="month" id="monthSel" value="${esc(S.month)}"></label>
  <span class="chip ${MODE === "server" ? "ok" : "warn"}" title="${MODE === "server" ? "Data tersimpan di database pusat" : "Database pusat belum tersambung"}">${MODE === "server" ? "Tersimpan di database pusat" : MODE === "lokal" ? "Mode browser saja" : "Memuat…"}</span></div></header>
  <nav class="tabs tabs-grouped" role="tablist" aria-label="Menu modul">${(() => {
    const used = new Set(TAB_GROUPS.flatMap((g) => g[1]));
    const groups = TAB_GROUPS.map((g) => [g[0], g[1].slice()]);
    TABS.forEach(([k]) => {
      if (!used.has(k)) groups[groups.length - 1][1].push(k);
    });
    const lbl = (k) => (TABS.find((t) => t[0] === k) || [k, k])[1];
    return groups
      .map(
        ([g, ks]) =>
          `<div class="tab-group" role="presentation"><span class="tab-group-label">${g}</span>${ks.map((k) => `<button role="tab" class="${S.tab === k ? "on" : ""}" data-act="tab" data-v="${k}" aria-selected="${S.tab === k}">${lbl(k)}</button>`).join("")}</div>`,
      )
      .join("");
  })()}</nav>
  ${pending ? '<p class="note">Memuat data…</p>' : ""}<main>${!window.__gwCur && !["proyek", "setelan"].includes(S.tab) ? `<section class="card warnc"><b>Belum ada proyek dibuka.</b> Data yang Anda lihat dan isi di sini memakai penyimpanan <b>${esc((window.__W || {}).LBL || "Gateway SEA")}</b> tanpa site. Untuk bekerja per proyek, buka proyeknya dulu. <button class="btn ghost sm" data-act="tab" data-v="proyek">Buka Beranda</button></section>` : ""}${body}</main><div id="toast" class="toast ${Date.now() < (S.toastUntil || 0) ? "on" : ""}" role="status">${Date.now() < (S.toastUntil || 0) ? esc(S.toast) : ""}</div>`;
  if (S.tab === "input") renderPreview();
  if (S.tab === "ocr") ocrMount();
  if (S.tab === "wa") waMount();
  // V59: isi pilihan template pada kartu Export Excel (pilihan terakhir dipertahankan antar render)
  const tplSel = document.getElementById("ex_tpl");
  if (tplSel && window.v59FillTemplateSelect && window.__G && window.__G.gw) {
    const keep = window.__exTpl || "";
    window.v59FillTemplateSelect(tplSel, "gw", window.__G.gw).then(() => {
      if (keep && [...tplSel.options].some((o) => o.value === keep)) tplSel.value = keep;
      tplSel.onchange = () => (window.__exTpl = tplSel.value);
    });
  }
}

/* ===== V60: tab "Absen OCR" (Tesseract lokal) — komponen bersama assets/v60-ocr.js ===== */
function viewOcr() {
  return `<section class="card"><div id="aoHost">${window.v60AbsenOcr ? "" : '<p class="muted">Komponen Absen OCR belum dimuat. Muat ulang halaman (Ctrl+Shift+R).</p>'}</div></section>`;
}
function ocrAdapter() {
  const nk = (v) => String(v || "").toUpperCase().replace(/[^A-Z ]+/g, "").replace(/\s+/g, " ").trim();
  const members = () => (S.master || []).filter((m) => !m.off);
  const mid = (m) => m.nik + "|" + m.tipe;
  return {
    key: "gw:" + ((window.__W && window.__W.PF) || "") + ":" + S.month,
    module: "gw",
    scope: (window.__W && window.__W.PF) || "",
    site: (window.__G && window.__G.gw) || "",
    allowNew: true,
    /* 2.0: karyawan baru dari OCR masuk ke daftar karyawan proyek Gateway (kunci NIK + jenis) → wajib NIK 16 digit */
    newNikRequired: true,
    roster: () => members().map((m) => ({ id: mid(m), nama: m.nama, nik: m.nik, tipe: m.tipe })),
    dateError: (d) => (monthOf(d) === S.month ? "" : `Tanggal ${d} bukan bulan proyek ini (${mLabel(S.month)}). Perbaiki tanggal, atau buka proyek bulan ${mLabel(monthOf(d))}.`),
    apply: async (d, rows) => {
      if (monthOf(d) !== S.month) throw new Error("Tanggal bukan bulan proyek ini.");
      const dd = pad(+d.slice(8, 10)),
        doc = clone(S.docs[S.month] || { days: {} });
      doc.days = doc.days || {};
      doc.ov = doc.ov || {};
      const list = (doc.days[dd] || []).slice(),
        skipped = [],
        seen = new Set();
      let written = 0,
        sakit = 0,
        added = 0;
      const master = clone(S.master || []);
      rows.forEach((r) => {
        const nama = r.nama || "(tanpa nama)";
        if (!r.status) return skipped.push({ nama, why: "tanpa status" });
        let m = null;
        if (r.karyawan_id === "__new") {
          /* 2.0: "+ Karyawan baru" dari Absen OCR — ditambahkan ke daftar karyawan proyek (lalu tersinkron ke Master Data) */
          const nik = String(r.nik_baru || "").replace(/\D/g, "");
          if (!r.nama) return skipped.push({ nama, why: "tanpa nama" });
          if (!/^\d{16}$/.test(nik)) return skipped.push({ nama, why: "NIK karyawan baru harus 16 digit" });
          const tipe = r.tipe_baru === "PHL" || r.tipe_baru === "KERNET" ? r.tipe_baru : r.tipe_baru === "REGULER" ? "REGULER" : /^PHL/.test(r.jenis || "") ? "PHL" : "REGULER";
          m = master.find((x) => x.nik === nik && x.tipe === tipe);
          if (!m) {
            m = { nik, nama: String(r.nama).toUpperCase(), hp: "", tipe, doj: d, catatan: "" };
            master.push(m);
            added++;
          } else if (m.off) return skipped.push({ nama, why: "NIK itu milik karyawan nonaktif di proyek, aktifkan dulu" });
        } else {
          m = members().find((x) => mid(x) === r.karyawan_id);
          if (!m) return skipped.push({ nama, why: r.karyawan_id ? "karyawan tidak ada di proyek" : "karyawan belum dipilih" });
          if (r.nama_match && nk(m.nama) !== nk(r.nama_match)) return skipped.push({ nama, why: "daftar karyawan berubah, pilih ulang" });
        }
        if (seen.has(mid(m))) skipped.push({ nama, why: "karyawan ganda di gambar (yang terakhir dipakai)" });
        seen.add(mid(m));
        const tc = tcode(m.tipe),
          k = m.nik + "|" + dd;
        /* V62: Absen WA mengirim jam masuk (stempel foto / waktu kirim); entri yang sudah ada (mis. mesin absen) tidak diubah */
        if (!list.some((e) => e[0] === m.nik && e[2] === tc)) list.push([m.nik, r.jam || "", tc, "", r.keep_extra ? "WA" : "M"]);
        /* Gateway hanya mengenal H/I/A/T/R: Sakit dicatat sebagai I (Izin) */
        const st = r.status === "S" ? "I" : r.status;
        if (r.status === "S") sakit++;
        if (st === "H") delete doc.ov[k];
        else doc.ov[k] = st;
        written++;
      });
      if (added) {
        await save("master", "all", { list: master });
        S.master = master;
      }
      if (written) {
        doc.days[dd] = list;
        await saveDoc(doc);
      }
      const notes = [];
      if (sakit) notes.push(`${sakit} baris Sakit dicatat sebagai I (Izin).`);
      if (added) notes.push(`${added} karyawan baru ditambahkan ke daftar karyawan proyek.`);
      return { written, skipped, notes };
    },
  };
}
/* ===== V62: tab "Absen WA" (extension WhatsApp) — komponen bersama assets/v62-wa.js ===== */
function viewWa() {
  return `<section class="card"><div id="awHost">${window.v62AbsenWa ? "" : '<p class="muted">Komponen Absen WA belum dimuat. Muat ulang halaman (Ctrl+Shift+R).</p>'}</div></section>`;
}
function waMount() {
  const host = document.getElementById("awHost");
  if (!host || !window.v62AbsenWa) return;
  if (!window.__gwCur) {
    host.innerHTML = '<p class="muted">Buka proyek Gateway lebih dulu (tab Beranda).</p>';
    return;
  }
  const [y, mo] = S.month.split("-").map(Number),
    last = new Date(y, mo, 0).getDate();
  window.v62AbsenWa.mount(host, {
    ...ocrAdapter(),
    key: "wa:gw:" + ((window.__W && window.__W.PF) || "") + ":" + S.month,
    start: S.month + "-01",
    end: S.month + "-" + String(last).padStart(2, "0"),
    title: "Gateway " + mLabel(S.month),
  });
}
function ocrMount() {
  const host = document.getElementById("aoHost");
  if (host && window.v60AbsenOcr && window.__gwCur) window.v60AbsenOcr.mount(host, ocrAdapter());
  else if (host && window.v60AbsenOcr) host.innerHTML = '<p class="muted">Buka proyek Gateway lebih dulu (tab Beranda).</p>';
}

function viewInput() {
  const empty = S.ready.master && !S.master.length;
  const mo = monthOf(S.date),
    N = daysIn(mo),
    doc = S.docs[mo],
    have = new Set(Object.keys((doc && doc.days) || {}));
  const strip = Array.from({ length: N }, (_, i) => {
    const d = pad(i + 1),
      ds = mo + "-" + d;
    return `<button class="day ${have.has(d) ? "has" : ""} ${ds === S.date ? "sel" : ""}" data-act="pickdate" data-v="${ds}" title="${ds}">${i + 1}</button>`;
  }).join("");
  const dd = S.date.slice(8, 10),
    exist = (doc && doc.days && doc.days[dd]) || [];
  const eR = exist.filter((e) => e[2] === "R").length,
    eP = exist.filter((e) => e[2] === "P").length;
  return `${empty ? `<section class="card hint"><h2>Mulai dari sini</h2><p>Belum ada karyawan di sistem. Tempel absen hari pertama (NIK dan nama sudah cukup). Semua NIK yang belum dikenal otomatis menjadi karyawan baru, dan Anda tinggal memilih Reguler atau PHL.</p></section>` : ""}
  <section class="card">
    <div class="row between"><h2>Absen hari ini</h2><div class="row gap">
      <label class="field"><span>Tanggal absen</span><input type="date" id="dateSel" value="${esc(S.date)}"></label>
    </div></div>
    <div class="strip" aria-label="Tanggal yang sudah terisi">${strip}</div>
    <p class="muted small">Kotak hijau sudah ada absennya (${mLabel(mo)}). Klik untuk pindah tanggal.</p>
    ${
      exist.length
        ? `<p class="note">Tanggal ${esc(S.date)} sudah tersimpan: ${eR} reguler dan ${eP} PHL. Data baru akan digabung (NIK yang sama tidak dihitung dua kali).
      ${S.confirmDel ? `<button class="btn danger sm" data-act="delday">Ya, hapus absen ${esc(S.date)}</button> <button class="btn ghost sm" data-act="delcancel">Batal</button>` : `<button class="btn ghost sm" data-act="delask">Hapus absen tanggal ini</button>`}</p>`
        : ""
    }
    <label class="field wide"><span>Tempel absen reguler dan PHL sekaligus (dari Excel, WhatsApp, atau mana saja)</span>
    <textarea id="raw" rows="8" spellcheck="false" placeholder="3525071203950001&#9;ABDILLAH ARIF&#9;085790441424&#9;20:00&#10;3578160710040003 ANDIKA RIZKI PRASTIYA 08983765593&#10;…satu orang per baris, urutan kolom bebas">${esc(S.raw)}</textarea></label>
    <div class="row gap wrapr">
      <label class="btn ghost" for="file">Unggah file .xlsx / .csv</label><input type="file" id="file" accept=".xlsx,.xlsm,.csv,.txt,.tsv" hidden>
      <button class="btn ghost" data-act="sample">Isi contoh</button>
      <button class="btn ghost" data-act="clearraw">Kosongkan</button>
      
      <label class="check"><input type="checkbox" id="replace" ${S.replace ? "checked" : ""}> Ganti seluruh absen tanggal ini</label>
    </div>
  </section>
  <div id="preview"></div>${viewTools()}`;
}

function renderPreview() {
  const el = $("#preview");
  if (!el) return;
  if (!S.rows.length) {
    el.innerHTML = S.raw.trim()
      ? '<section class="card"><p class="muted">Belum ada baris yang bisa dibaca. Pastikan ada NIK 16 digit atau nama pada tiap baris.</p></section>'
      : "";
    return;
  }
  const res = currentResolve(),
    c = res.counts;
  const need = res.items.filter((i) => i.status === "mirip" || i.status === "cek" || i.status === "error");
  const baru = res.items.filter((i) => i.status === "baru" && !i.target),
    rt = res.items.filter((i) => i.target);
  const okR = res.items.filter(
    (i) => (i.status === "cocok" || (i.m && i.status !== "baru")) && i.tipe === "REGULER" && !i.target && (i.save || i.dup),
  );
  const okP = res.items.filter(
    (i) => (i.status === "cocok" || (i.m && i.status !== "baru")) && i.tipe === "PHL" && !i.target && (i.save || i.dup),
  );
  const okK = res.items.filter(
    (i) => (i.status === "cocok" || (i.m && i.status !== "baru")) && i.tipe === "KERNET" && !i.target && (i.save || i.dup),
  );
  const needT = res.items.filter((i) => i.needType && !i.dup);
  const multi = [...new Set(res.items.map((i) => i.date))];
  const stat = (n, l, k) => `<div class="stat ${k || ""}"><b>${nf(n)}</b><span>${l}</span></div>`;
  const list = (a) =>
    a.length
      ? `<div class="tw"><table class="t"><thead><tr><th>Nama</th><th>Jabatan</th><th>NIK</th><th>Jam</th><th></th></tr></thead><tbody>${a.map((i) => `<tr class="${i.dup ? "dim" : ""}"><td>${esc(i.m ? i.m.nama : i.row.nama)}</td><td>${esc(i.row.jabatan)}</td><td class="mono">${esc(i.nik)}</td><td class="mono">${esc(i.row.jam)}</td><td>${i.dup ? '<span class="chip warn">sudah ada</span>' : ""}</td></tr>`).join("")}</tbody></table></div>`
      : '<p class="muted small">Tidak ada.</p>';
  const msg = (i) =>
    i.status === "mirip"
      ? `Nama sama dengan <b>${esc(i.cand.nama)}</b> (NIK ${esc(i.cand.nik)}), tetapi NIK berbeda. Mungkin salah ketik.`
      : i.status === "cek"
        ? `NIK tidak valid. Nama cocok dengan <b>${esc(i.cand.nama)}</b> (NIK ${esc(i.cand.nik)}).`
        : `${esc(i.row.issues.join(", ") || "NIK tidak valid")}. Perbaiki NIK atau lewati baris ini.`;
  const actSel = (i) => {
    const a = i.row.action || (i.status === "error" ? "lewati" : "gabung");
    const o = (v, l) => `<option value="${v}" ${a === v ? "selected" : ""}>${l}</option>`;
    return `<select data-bind="action" data-id="${i.id}">${i.status === "error" ? "" : o("gabung", "Pakai NIK yang ada")}${i.status === "mirip" ? o("baru", "Daftarkan sebagai orang baru") : ""}${o("lewati", "Lewati baris ini")}</select>`;
  };
  return (el.innerHTML = `
  <section class="card"><h2>Hasil pembacaan</h2>
    <div class="stats">${stat(c.total, "baris terbaca")}${stat(c.reg, "reguler", "reg")}${stat(c.phl, "PHL", "phl")}${stat(c.ker, "Kernet", "phl")}${stat(c.baru, "karyawan baru")}${c.rt ? stat(c.rt, "dialihkan ke shift lain", "warn") : ""}${stat(c.dup, "duplikat digabung")}${stat(c.cek, "perlu dicek", c.cek ? "warn" : "")}</div>
    ${(() => {
      const o = res.items.filter((i) => i.save && !(i.row.nama || "").trim() && !(i.row.jabatan || "").trim());
      return o.length
        ? `<p class="note"><b>${o.length} baris hanya berisi NIK</b> (tanpa nama dan jabatan), dibaca dari data karyawan: ${o
            .slice(0, 8)
            .map((i) => esc(i.m ? i.m.nama : "(belum dikenal)") + " [" + esc(i.tipe || "?") + "] NIK " + esc(i.nik))
            .join("; ")}. Hapus baris itu dari Excel jika memang tidak ikut absen.</p>`
        : "";
    })()}
    ${
      c.dup
        ? `<p class="note"><b>${c.dup} baris digabung karena NIK sama</b> (satu orang tertulis dua kali): ${res.items
            .filter((i) => i.dup)
            .slice(0, 8)
            .map((i) => {
              const o = res.items.find((x) => x !== i && x.nik === i.nik && !x.dup);
              return (
                esc(i.row.nama) +
                " [" +
                esc(i.row.jabatan || "-") +
                "]" +
                (o ? " = " + esc(o.row.nama) + " [" + esc(o.row.jabatan || "-") + "]" : "") +
                " NIK " +
                esc(i.nik)
              );
            })
            .join("; ")}. Jumlah orang = jumlah baris dikurangi baris gabungan ini.</p>`
        : ""
    }
    ${multi.length > 1 ? `<p class="note">Data berisi ${multi.length} tanggal berbeda. Tiap baris disimpan sesuai tanggalnya sendiri.</p>` : ""}
    <div class="row gap wrapr"><button class="btn primary" data-act="commit" ${S.busy || !(c.reg + c.phl + c.ker + (c.rt || 0)) ? "disabled" : ""}>${S.busy || "Simpan absen " + (multi.length > 1 ? multi.length + " tanggal" : esc(S.date))}</button>
    ${c.skip ? `<span class="muted small">${c.skip} baris tidak ikut disimpan.</span>` : ""}</div></section>
  ${needT.length ? `<section class="card warnc"><h2>Jenis belum diketahui (${needT.length})</h2><p class="muted small">Baris ini belum ikut disimpan karena jabatannya tidak dikenali. Pilih jenisnya, atau perbaiki tulisan jabatan, lalu baris langsung ikut terhitung.</p><div class="tw"><table class="t"><thead><tr><th>Nama</th><th>Jabatan di file</th><th>NIK</th><th>Jenis</th><th></th></tr></thead><tbody>${needT.map((i) => `<tr><td>${esc(i.row.nama)}</td><td><input data-bind="jabatan" data-id="${i.id}" value="${esc(i.row.jabatan)}"></td><td class="mono">${esc(i.nik)}</td><td><select data-bind="tipeNew" data-id="${i.id}"><option value="">— pilih —</option><option value="PHL">PHL</option><option value="REGULER">Reguler</option></select></td><td><button class="btn ghost sm" data-act="skiprow" data-id="${i.id}">Lewati</button></td></tr>`).join("")}</tbody></table></div></section>` : ""}
  ${need.length ? `<section class="card warnc"><h2>Perlu dicek (${need.length})</h2><div class="tw"><table class="t"><thead><tr><th>Nama di absen</th><th>NIK di absen</th><th>Masalah</th><th>Tindakan</th></tr></thead><tbody>${need.map((i) => `<tr><td>${esc(i.row.nama)}</td><td><input class="mono nikin" data-bind="nikEdit" data-id="${i.id}" value="${esc(i.row.nikEdit != null ? i.row.nikEdit : i.row.nik || i.row.nikBad || "")}" inputmode="numeric" maxlength="20"></td><td>${msg(i)}</td><td>${actSel(i)}</td></tr>`).join("")}</tbody></table></div></section>` : ""}
  ${baru.length ? `<section class="card"><h2>Karyawan baru (${baru.length})</h2><p class="muted small">NIK belum ada di master. Jenis diambil dari kolom Jenis Absen (REG / PHL / BACKUP). Jika kosong, pilih sendiri; baris tanpa jenis belum disimpan. Mereka otomatis masuk ke Pencocokan.</p><div class="tw"><table class="t"><thead><tr><th>Nama</th><th>Jabatan</th><th>NIK</th><th>No HP</th><th>Jenis</th><th></th></tr></thead><tbody>${baru.map((i) => `<tr class="${i.dup ? "dim" : ""}"><td><input data-bind="nama" data-id="${i.id}" value="${esc(i.row.nama)}"></td><td><input data-bind="jabatan" data-id="${i.id}" value="${esc(i.row.jabatan)}"></td><td class="mono">${esc(i.nik)}</td><td class="mono">${esc(i.row.hp)}</td><td><select data-bind="tipeNew" data-id="${i.id}"><option value="">— pilih —</option><option value="PHL" ${i.tipe === "PHL" ? "selected" : ""}>PHL</option><option value="REGULER" ${i.tipe === "REGULER" ? "selected" : ""}>Reguler</option></select></td><td>${i.dup ? '<span class="chip warn">duplikat</span>' : `<button class="btn ghost sm" data-act="skiprow" data-id="${i.id}">Lewati</button>`}</td></tr>`).join("")}</tbody></table></div></section>` : ""}
  ${rt.length ? `<section class="card warnc"><h2>Dialihkan ke shift lain (${rt.length})</h2><p class="muted small">Jabatan menyebut shift yang berbeda dari proyek ini, jadi baris ini disimpan langsung di proyek tujuan dan tidak ikut masuk ke ${esc(window.__W.LBL)}. Ubah kolom Jabatan jika salah.</p><div class="tw"><table class="t"><thead><tr><th>Nama</th><th>Jabatan</th><th>NIK</th><th>Tujuan</th></tr></thead><tbody>${rt.map((i) => `<tr><td>${esc(i.m ? i.m.nama : i.row.nama)}</td><td><input data-bind="jabatan" data-id="${i.id}" value="${esc(i.row.jabatan)}"></td><td class="mono">${esc(i.nik)}</td><td><span class="chip warn">${siteLbl(i.target)}</span></td></tr>`).join("")}</tbody></table></div></section>` : ""}
  <div class="two"><section class="card"><h2>${chipTipe("REGULER")} ${okR.filter((i) => i.save).length} orang</h2>${list(okR)}</section><section class="card"><h2>${chipTipe("PHL")} ${okP.filter((i) => i.save).length} orang</h2>${list(okP)}</section></div>${okK.length ? `<section class="card"><h2>${chipTipe("KERNET")} ${okK.filter((i) => i.save).length} orang</h2>${list(okK)}</section>` : ""}`);
}

function dayHead(mx) {
  const now = todayStr();
  let h = "";
  for (let d = 1; d <= mx.N; d++) {
    const dt = new Date(+mx.month.slice(0, 4), +mx.month.slice(5) - 1, d),
      w = dt.getDay(),
      ds = mx.month + "-" + pad(d);
    h += `<th class="dh ${w === 0 ? "sun" : ""} ${ds === now ? "today" : ""}" title="${["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"][w]} ${d}">${d}</th>`;
  }
  return h;
}
function viewRekap(){
  const t=S.rekapTipe;
  const sub=`<div class="seg">${[['REGULER','Reguler'],['PHL','PHL'],['KERNET','Kernet'],['RINGKAS','Ringkasan harian']].map(([k,l])=>`<button class="${t===k?'on':''}" data-act="rtipe" data-v="${k}">${l}</button>`).join('')}</div>`;
  if(t==='RINGKAS')return `<section class="card"><div class="row between wrapr"><h2>Rekap ${mLabel(S.month)}</h2>${sub}</div>${viewSummary()}</section>`;
  const mx=buildMatrix(S.month,t,S.master,S.docs[S.month],{all:S.showAll});
  const q=S.q.trim().toUpperCase(),rows=mx.rows.filter(r=>!q||r.m.nama.includes(q)||r.m.nik.includes(q));
  const foot=Array.from({length:mx.N},(_,i)=>`<td class="c tot">${mx.dayTot[i+1]||''}</td>`).join('');
  return `<section class="card"><div class="row between wrapr"><h2>Rekap ${mLabel(S.month)}</h2>${sub}</div>
  <div class="row gap wrapr"><input class="search" id="q" placeholder="Cari nama atau NIK" value="${esc(S.q)}"><label class="check"><input type="checkbox" id="showAll" ${S.showAll?'checked':''}> Tampilkan juga yang belum hadir bulan ini</label>
  <span class="muted small">${rows.length} orang, ${nf(mx.total)} hari kerja</span></div>
  <p class="small muted">Klik kotak tanggal mana pun, termasuk yang kosong, lalu pilih <b>H</b> hadir, <b>I</b> izin, <b>A</b> alfa, <b>T</b> tidak masuk, atau <b>R</b> resign. Selain H tidak dihitung hari kerja. Klik nama, NIK, atau No. HP untuk mengubahnya langsung (Enter = simpan, Esc = batal).</p>
  ${!mx.rows.length?`<p class="muted">Belum ada absen ${t==='REGULER'?'reguler':'PHL'} pada ${mLabel(S.month)}.</p>`:`<div class="tw mxw"><table class="mx"><thead><tr><th class="nm">Nama</th><th class="m4">NIK</th><th class="m4">Usia</th><th class="m4">No. HP</th>${dayHead(mx)}<th class="tt">Total</th></tr></thead><tbody>
  ${rows.map(r=>`<tr><td class="nm">${S.rmArm&&S.rmArm.nik===r.m.nik&&S.rmArm.tipe===t?`<span class="small"><b>Hapus ${esc(r.m.nama)}?</b> <button class="btn danger sm" data-act="rmemp-ok">Ya, hapus</button> <button class="btn ghost sm" data-act="rmemp-no">Batal</button></span>`:`<button class="xbtn" data-act="rmemp" data-nik="${r.m.nik}" data-tipe="${t}" title="Hapus karyawan ini dari ${t} bulan ini" aria-label="Hapus ${esc(r.m.nama)}">\u00d7</button> <b class="ed" data-ed="nama" data-nik="${r.m.nik}" data-tipe="${t}" title="Klik untuk ubah nama">${esc(r.m.nama)}</b>`}</td><td class="mono ed" data-ed="nik" data-nik="${r.m.nik}" data-tipe="${t}" title="Klik untuk ubah NIK">${esc(r.m.nik)}</td><td class="num">${(()=>{const n=nikInfo(r.m.nik);return n&&n.ok?n.age:''})()}</td><td class="mono ed" data-ed="hp" data-nik="${r.m.nik}" data-tipe="${t}" title="Klik untuk ubah No. HP">${esc(r.m.hp||'')||'<span class="muted">isi</span>'}</td>${Array.from({length:mx.N},(_,i)=>{const k=r.marks[i+1];return `<td class="c ${k?'h '+(k.st?'x'+k.st:(t==='REGULER'?'r':'p')):''}" data-act="cyc" data-nik="${r.m.nik}" data-tipe="${t}" data-d="${i+1}" title="${k?esc(k.jam||'')+' (klik untuk ubah)':'kosong (klik untuk isi)'}">${k?(k.st||'H'):''}</td>`}).join('')}<td class="tt">${r.total}</td></tr>`).join('')}
  </tbody><tfoot><tr><td class="nm"><b>Hadir per hari</b></td><td colspan="3"></td>${foot}<td class="tt">${mx.total}</td></tr></tfoot></table></div>`}</section>`;
}
function viewSummary() {
  const R = buildMatrix(S.month, "REGULER", S.master, S.docs[S.month]),
    P = buildMatrix(S.month, "PHL", S.master, S.docs[S.month]);
  let mxv = 1;
  for (let d = 1; d <= R.N; d++) mxv = Math.max(mxv, R.dayTot[d] + P.dayTot[d]);
  let body = "";
  for (let d = 1; d <= R.N; d++) {
    const a = R.dayTot[d],
      b = P.dayTot[d],
      ds = S.month + "-" + pad(d);
    body += `<tr><td>${d} ${MONTHS[+S.month.slice(5) - 1].slice(0, 3)}</td><td class="num">${a || ""}</td><td class="num">${b || ""}</td><td class="num"><b>${a + b || ""}</b></td><td class="barc"><div class="bar"><i class="r" style="width:${(a / mxv) * 100}%"></i><i class="p" style="width:${(b / mxv) * 100}%"></i></div></td></tr>`;
  }
  return `<div class="tw"><table class="t sumt"><thead><tr><th>Tanggal</th><th>Reguler</th><th>PHL</th><th>Total</th><th></th></tr></thead><tbody>${body}</tbody><tfoot><tr><td><b>Jumlah</b></td><td class="num"><b>${R.total}</b></td><td class="num"><b>${P.total}</b></td><td class="num"><b>${R.total + P.total}</b></td><td></td></tr></tfoot></table></div>`;
}

function hariBulan(nik) {
  let n = 0;
  const d = S.docs[S.month];
  if (!d || !d.days) return 0;
  for (const k in d.days) if (d.days[k].some((e) => e[0] === nik)) n++;
  return n;
}
function viewMaster() {
  const q = S.q.trim().toUpperCase(),
    dups = dupGroups(S.master);
  const bad = S.master.filter((m) => {
    const i = nikInfo(m.nik);
    return !i || !i.ok;
  });
  let list = S.master.filter(
    (m) =>
      (!S.fTipe || (S.fTipe === "OFF" ? m.off : m.tipe === S.fTipe)) &&
      (!q || m.nama.includes(q) || m.nik.includes(q) || (m.hp || "").includes(q)),
  );
  const cnt = (t) => S.master.filter((m) => m.tipe === t && !m.off).length;
  const stat = (n, l, k) => `<div class="stat ${k || ""}"><b>${nf(n)}</b><span>${l}</span></div>`;
  const ed = S.edit && S.master.find((m) => m.nik === S.edit || m.nik + "|" + m.tipe === S.edit);
  return `<section class="card"><h2>Pencocokan karyawan</h2>
  <p class="muted small">Setiap NIK adalah satu orang. Absen yang masuk dicocokkan ke daftar ini secara otomatis.</p>
  <div class="stats">${stat(cnt("REGULER"), "reguler aktif", "reg")}${stat(cnt("PHL"), "PHL aktif", "phl")}${stat(cnt("KERNET"), "kernet aktif", "phl")}${stat(S.master.filter((m) => m.off).length, "nonaktif")}${stat(bad.length, "NIK janggal", bad.length ? "warn" : "")}${stat(dups.length, "nama kembar, NIK beda", dups.length ? "warn" : "")}</div></section>
  ${
    dups.length
      ? `<section class="card warnc"><h2>Kemungkinan orang yang sama dengan NIK berbeda</h2><p class="muted small">Nama sama tetapi NIK lain. Bandingkan tanggal lahir di bawah NIK: jika sama, kemungkinan salah ketik, pilih NIK yang benar dan sisanya digabung beserta riwayat absennya. Jika berbeda, itu dua orang berbeda dan tidak perlu diapa-apakan.</p>
  ${dups
    .map(
      (g) =>
        `<div class="dupg">${g
          .map((m) => {
            const i = nikInfo(m.nik);
            return `<div class="dupi"><div><b>${esc(m.nama)}</b> ${chipTipe(m.tipe)}<br><span class="mono">${esc(m.nik)}</span> <span class="muted small">${i && i.ok ? "lahir " + i.dt.getDate() + "/" + (i.dt.getMonth() + 1) + "/" + i.dt.getFullYear() : "NIK janggal"}</span></div><button class="btn ghost sm" data-act="merge" data-keep="${m.nik}" data-drop="${g
              .filter((x) => x.nik !== m.nik)
              .map((x) => x.nik)
              .join(",")}" ${S.busy ? "disabled" : ""}>Pakai NIK ini</button></div>`;
          })
          .join("")}</div>`,
    )
    .join("")}</section>`
      : ""
  }
  ${
    ed
      ? `<section class="card editc"><h2>Ubah data: ${esc(ed.nama)}</h2><form id="editForm" class="grid">
    <label class="field"><span>NIK (16 digit)</span><input name="nik" class="mono" value="${esc(ed.nik)}" inputmode="numeric"></label>
    <label class="field"><span>Nama</span><input name="nama" value="${esc(ed.nama)}"></label>
    <label class="field"><span>No HP</span><input name="hp" class="mono" value="${esc(ed.hp || "")}"></label>
    <label class="field"><span>Jenis</span><select name="tipe"><option value="REGULER" ${ed.tipe === "REGULER" ? "selected" : ""}>Reguler</option><option value="PHL" ${ed.tipe === "PHL" ? "selected" : ""}>PHL</option><option value="KERNET" ${ed.tipe === "KERNET" ? "selected" : ""}>Kernet</option></select></label>
    <label class="field"><span>Tanggal masuk (DOJ)</span><input type="date" name="doj" value="${esc(ed.doj || "")}"></label>
    <label class="field"><span>Catatan</span><input name="catatan" value="${esc(ed.catatan || "")}"></label>
    <label class="field"><span>Tier tarif reguler</span><select name="tier"><option value="">(belum dipilih, dipakai A)</option><option value="A" ${ed.tier === "A" ? "selected" : ""}>A (145rb)</option><option value="B" ${ed.tier === "B" ? "selected" : ""}>B (130rb)</option></select></label><label class="field"><span>Status pajak (PTKP)</span><select name="ptkp">${["TK/0", "TK/1", "TK/2", "TK/3", "K/0", "K/1", "K/2", "K/3"].map((p) => `<option ${(ed.ptkp || "TK/0") === p ? "selected" : ""}>${p}</option>`).join("")}</select></label><label class="field"><span>BPJS JKK/JKM ditagihkan</span><select name="bpjs"><option value="">Otomatis (tidak untuk yang masuk bulan ini)</option><option value="1" ${ed.bpjs === true ? "selected" : ""}>Ya</option><option value="0" ${ed.bpjs === false ? "selected" : ""}>Tidak</option></select></label>
    <label class="check"><input type="checkbox" name="off" ${ed.off ? "checked" : ""}> Nonaktif (berhenti)</label>
    <div class="row gap"><button class="btn primary" type="submit">Simpan</button><button class="btn ghost" type="button" data-act="editcancel">Batal</button></div></form>
    <p class="muted small">Jika NIK diganti, seluruh riwayat absen ikut pindah ke NIK baru.</p></section>`
      : ""
  }
  <section class="card"><div class="row gap wrapr"><input class="search" id="q" placeholder="Cari nama, NIK, atau HP" value="${esc(S.q)}">
  <div class="seg">${[
    ["", "Semua"],
    ["REGULER", "Reguler"],
    ["PHL", "PHL"],
    ["KERNET", "Kernet"],
    ["OFF", "Nonaktif"],
  ]
    .map(([k, l]) => `<button class="${S.fTipe === k ? "on" : ""}" data-act="ftipe" data-v="${k}">${l}</button>`)
    .join("")}</div><span class="muted small">${list.length} orang</span></div>
  <div class="tw tall"><table class="t"><thead><tr><th>Nama</th><th>NIK</th><th>No HP</th><th>Usia</th><th>Jenis</th><th>Masuk</th><th>Hadir ${esc(mLabel(S.month))}</th><th></th></tr></thead><tbody>
  ${list
    .map((m) => {
      const i = nikInfo(m.nik),
        ok = i && i.ok;
      return `<tr class="${m.off ? "dim" : ""}"><td><b>${esc(m.nama)}</b>${m.catatan ? `<br><span class="muted small">${esc(m.catatan)}</span>` : ""}</td><td class="mono">${esc(m.nik)}${ok ? "" : ' <span class="chip err">janggal</span>'}</td><td class="mono">${esc(m.hp || "")}</td><td class="num">${ok ? i.age : ""}</td><td>${chipTipe(m.tipe)}</td><td class="mono small">${esc(m.doj || "")}</td><td class="num">${hariBulan(m.nik) || ""}</td><td><button class="btn ghost sm" data-act="edit" data-nik="${m.nik}${S.master.filter((z) => z.nik === m.nik).length > 1 ? "|" + m.tipe : ""}">Ubah</button></td></tr>`;
    })
    .join("")}</tbody></table></div></section>`;
}

function viewGaji() {
  const R = buildMatrix(S.month, "REGULER", S.master, S.docs[S.month]),
    P = buildMatrix(S.month, "PHL", S.master, S.docs[S.month]);
  const part = (mx, label) => {
    const rows = salaryRows(mx, S.cfg, adjOk()),
      sum = (k) => rows.reduce((a, r) => a + r[k], 0);
    return `<section class="card"><div class="row between wrapr"><h2>Gaji ${label}, ${mLabel(S.month)}</h2><span class="muted small">${rows.length} orang, ${nf(sum("hari"))} hari</span></div>
    ${
      !rows.length
        ? '<p class="muted">Belum ada absen pada periode ini.</p>'
        : `<div class="tw tall"><table class="t"><thead><tr><th>Nama</th><th class="num">Hari</th><th class="num">Upah</th><th class="num">Bonus syarat</th><th class="num">Bonus tanpa syarat</th><th class="num">Potongan</th><th class="num">Lembur</th><th class="num">Denda</th><th class="num">Diterima</th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td><b>${esc(r.m.nama)}</b><br><span class="mono small muted">${esc(r.m.nik)}</span></td><td class="num">${r.hari}</td><td class="num">${nf(r.upah)}</td><td class="num">${nf(r.bs)}</td><td class="num">${nf(r.bt)}</td><td class="num">${nf(r.pot)}</td><td class="num">${nf(r.lem)}</td><td class="num">${nf(r.den)}</td><td class="num"><b>${nf(r.total)}</b></td></tr>`).join("")}</tbody>
    <tfoot><tr><td><b>Jumlah</b></td><td class="num"><b>${nf(sum("hari"))}</b></td><td class="num"><b>${nf(sum("upah"))}</b></td><td class="num"><b>${nf(sum("bs"))}</b></td><td class="num"><b>${nf(sum("bt"))}</b></td><td class="num"><b>${nf(sum("pot"))}</b></td><td class="num"><b>${nf(sum("lem"))}</b></td><td class="num"><b>${nf(sum("den"))}</b></td><td class="num"><b>${nf(sum("total"))}</b></td></tr></tfoot></table></div>`
    }</section>`;
  };
  return `${adjNote()}${S.cfg.saved ? "" : `<p class="note">Tarif di bawah masih angka contoh. Isi tarif sebenarnya di <button class="lnk" data-act="tab" data-v="setelan">Pengaturan</button>.</p>`}${part(R, "reguler")}${part(P, "PHL")}`;
}
function viewInvoice() {
  const R = buildMatrix(S.month, "REGULER", S.master, S.docs[S.month]),
    P = buildMatrix(S.month, "PHL", S.master, S.docs[S.month]),
    v = invoiceCalc(R, P, S.cfg);
  const [y, m] = S.month.split("-"),
    N = daysIn(S.month),
    no = `${S.cfg.invPrefix}/${y}/${m}/001`;
  return `${S.cfg.saved ? "" : `<p class="note">Tarif penagihan masih angka contoh. Isi di <button class="lnk" data-act="tab" data-v="setelan">Pengaturan</button>.</p>`}
  <section class="card inv"><div class="row between wrapr"><div><h2>Invoice</h2><p class="mono">${esc(no)}</p></div><div class="right"><b>${esc(S.cfg.klien)}</b><br><span class="muted small">${esc(S.cfg.alamat)}</span></div></div>
  <p class="muted">Periode 1 sampai ${N} ${MONTHS[+m - 1]} ${y}. Dihitung dari jumlah orang hadir per hari pada rekap.</p>
  <div class="tw"><table class="t"><thead><tr><th>Uraian</th><th class="num">Orang-hari</th><th class="num">Tarif</th><th class="num">Jumlah</th></tr></thead><tbody>
  ${v.lines.map((l) => `<tr><td>${esc(l.label)}</td><td class="num">${nf(l.qty)}</td><td class="num">${nf(l.tarif)}</td><td class="num">${nf(l.jumlah)}</td></tr>`).join("")}
  <tr class="sub"><td colspan="3" class="right">Subtotal</td><td class="num">${nf(v.sub)}</td></tr>
  ${S.cfg.feePct ? `<tr><td colspan="3" class="right">Biaya manajemen ${S.cfg.feePct}%</td><td class="num">${nf(v.fee)}</td></tr>` : ""}
  ${S.cfg.ppnPct ? `<tr><td colspan="3" class="right">PPN ${S.cfg.ppnPct}%</td><td class="num">${nf(v.ppn)}</td></tr>` : ""}
  <tr class="grand"><td colspan="3" class="right"><b>Total tagihan</b></td><td class="num"><b>${rp(v.total)}</b></td></tr></tbody></table></div>
  <p class="small"><i>Terbilang: ${esc(terbilang(v.total))} rupiah</i></p></section>`;
}
function viewSetelan() {
  const c = S.cfg,
    f = (k, p, l, suf) => `<label class="field"><span>${l}</span><input name="${k}.${p}" inputmode="numeric" value="${c[k][p]}"></label>`;
  const blk = (k, t) =>
    `<fieldset class="card"><legend>${t}</legend><div class="grid">${f(k, "upah", "Upah per hari hadir (Rp)")}${f(k, "bonusMin", "Syarat bonus: minimal hari hadir (0 = tidak ada)")}${f(k, "bonusSyarat", "Bonus syarat (Rp, sekali per bulan)")}${f(k, "bonusPerHari", "Bonus tanpa syarat (Rp per hari hadir)")}${f(k, "potongan", "Potongan tetap per orang (Rp)")}${f(k, "tarif", "Tarif ditagihkan ke klien per orang-hari (Rp)")}</div></fieldset>`;
  return `<form id="cfgForm"><section class="card"><h2>Pengaturan gaji dan invoice</h2>${c.saved ? "" : '<p class="note">Angka di bawah adalah contoh supaya halaman Gaji dan Invoice terisi. Ganti dengan tarif Anda, lalu simpan.</p>'}
  <div class="grid"><label class="field"><span>Nama klien / shelter</span><input name="klien" value="${esc(c.klien)}"></label><label class="field"><span>Alamat klien</span><input name="alamat" value="${esc(c.alamat)}"></label>
  <label class="field"><span>Awalan nomor invoice</span><input name="invPrefix" value="${esc(c.invPrefix)}"></label><label class="field"><span>Biaya manajemen (%)</span><input name="feePct" value="${c.feePct}"></label><label class="field"><span>PPN (%)</span><input name="ppnPct" value="${c.ppnPct}"></label></div></section>
  ${blk("reg", "Karyawan reguler")}${blk("phl", "PHL / backup")}${blk("ker", "Kernet")}<div class="row"><button class="btn primary" type="submit">Simpan pengaturan</button></div></form>`;
}
function viewUnduh() {
  const ok = !!window.ExcelJS && !!DL;
  const card = (id, t, d) =>
    `<section class="card"><h2>${t}</h2><p class="muted">${d}</p><button class="btn primary" data-act="dl" data-v="${id}" ${ok && !S.busy ? "" : "disabled"}>${S.busy && S.busy.startsWith("dl") ? "Menyiapkan…" : "Unduh .xlsx"}</button></section>`;
  return `<section class="card"><h2>Unduh rekap ${mLabel(S.month)}</h2><p class="muted">Setiap file sudah digabung dengan gaji dan invoice. Ganti periode di pojok kanan atas.</p>
  <label class="check"><input type="checkbox" id="dlAll" ${S.showAll ? "checked" : ""}> Sertakan karyawan yang belum hadir bulan ini (seperti file asli)</label>
  ${ok ? "" : `<p class="note">${window.ExcelJS ? "Fitur unduh belum diizinkan di tampilan ini." : "Pustaka Excel belum termuat. Muat ulang halaman ini."}</p>`}</section>
  ${card("reg", "INVOICE REGULER.xlsx", "ABSENSI, SALARY, SALARY PEAKSEASON, INVOICE (rumus Excel hidup), PERINGATAN.")}
  ${card("phl", "INVOICE EVENT (PHL).xlsx", "ABSENSI, SALARY, SALARY PEAKSEASON, INVOICE (rumus Excel hidup), PERINGATAN.")}`;
}

/* ===== Denda & Lembur ===== */
const adjOk = () => ((S.docs[S.month] || {}).adj || []).filter((a) => a.conf === "ok" && a.nik && a.jenis);
function adjNote() {
  const n = ((S.docs[S.month] || {}).adj || []).filter((a) => a.conf !== "ok").length;
  return n
    ? `<p class="note">${n} data denda/lembur masih oranye dan belum dihitung. <button class="lnk" data-act="tab" data-v="adj">Cek sekarang</button></p>`
    : "";
}
async function adjDoc() {
  return clone((await ensureMonth(S.month)) || { days: {} });
}
async function saveDoc(doc) {
  if (JSON.stringify(doc).length > 6000000) throw new Error("Data bulan ini terlalu besar");
  await save("absen", S.month, doc);
  S.docs[S.month] = doc;
  if (!S.months.includes(S.month)) {
    S.months = [...S.months, S.month].sort();
    await save("meta", "index", { months: S.months });
  }
  render();
}
async function adjUpdate(id, fn) {
  const doc = await adjDoc();
  doc.adj = (doc.adj || []).map((a) => (a.id === id ? fn(a) : a)).filter(Boolean);
  await saveDoc(doc);
}
async function readSheets(f) {
  const out = [];
  if (/\.(xlsx|xlsm)$/i.test(f.name)) {
    out.push(...(await xlsxCore(f)));
  } else
    (await f.text()).split(/\r?\n/).forEach((l, i) => {
      if (l.trim()) out.push({ sheet: "CSV", n: i + 1, cells: l.split(/\t|;|,/).map((x) => x.trim()) });
    });
  return out;
}
function parseAmt(x) {
  const t = String(x == null ? "" : x).replace(/rp|\s/gi, "");
  if (/^\d{1,3}([.,]\d{3})+$/.test(t)) return { v: +t.replace(/[.,]/g, ""), ok: true };
  if (/^\d+$/.test(t)) return { v: +t, ok: true };
  if (/^\d+[.,]\d{1,2}$/.test(t)) return { v: Math.round(+t.replace(",", ".")), ok: false };
  return { v: 0, ok: false };
}
function parseAdj(rows, fname) {
  const idx = buildIndex(S.master),
    out = [];
  let hd = null,
    cols = null,
    id = Date.now();
  const cls = (h) => {
    const u = String(h).toUpperCase();
    return /NIK|KTP/.test(u)
      ? "nik"
      : /NAMA/.test(u)
        ? "nama"
        : /DENDA|POTONG|SANKSI|PELANGGARAN/.test(u)
          ? "denda"
          : /LEMBUR|OVERTIME|\bOT\b/.test(u)
            ? "lembur"
            : /NOMINAL|JUMLAH|RUPIAH|\bRP\b|BESAR|TOTAL/.test(u)
              ? "nom"
              : /JENIS|KATEGORI|TIPE/.test(u)
                ? "jenis"
                : /KET|NOTE|CATATAN|ALASAN/.test(u)
                  ? "ket"
                  : "";
  };
  for (const r of rows) {
    if (!hd || hd.sheet !== r.sheet) {
      const cl = r.cells.map(cls);
      if ((cl.includes("nik") || cl.includes("nama")) && (cl.includes("denda") || cl.includes("lembur") || cl.includes("nom"))) {
        hd = r;
        cols = cl;
      }
      continue;
    }
    const g = (k) => {
      const i = cols.indexOf(k);
      return i < 0 ? "" : String(r.cells[i] || "");
    };
    const nr = nikClean(g("nik")),
      nik = isNik(nr) ? nr : "",
      nm = normName(g("nama"));
    if (!nik && !nm) continue;
    const cands = nm ? idx.byName.get(nm) || [] : [];
    let m = (nik && idx.byNik.get(nik)) || null;
    const why = [];
    if (m) {
      if (nm && normName(m.nama) !== nm) why.push("Nama di file (" + g("nama") + ") beda dengan data karyawan (" + m.nama + ")");
    } else if (nik) why.push("NIK belum terdaftar di karyawan");
    else if (cands.length === 1) {
      m = cands[0];
      why.push("NIK kosong/rusak, dicocokkan dari nama saja");
    } else why.push(cands.length > 1 ? "Nama kembar dan NIK tidak ada" : "NIK dan nama tidak ditemukan");
    const mk = (jenis, raw) => {
      const a = parseAmt(raw);
      if (!a.v) return;
      const w = why.slice();
      if (!jenis) w.push("Jenis (denda/lembur) tidak jelas");
      if (!a.ok) w.push("Format nominal meragukan: " + raw);
      else if (a.v < 1000) w.push("Nominal kecil (" + raw + "), mungkin jam, bukan rupiah");
      out.push({
        id: "a" + id++,
        nik: m ? m.nik : nik,
        nama: m ? m.nama : g("nama"),
        jenis,
        nominal: a.v,
        ket: g("ket"),
        conf: w.length ? "warn" : "ok",
        why: w,
        src: { file: fname, sheet: r.sheet, n: r.n, head: hd.cells.map(String), cells: r.cells },
      });
    };
    for (const k of ["denda", "lembur"]) {
      const i = cols.indexOf(k);
      if (i >= 0) mk(k, r.cells[i]);
    }
    const ni = cols.indexOf("nom");
    if (ni >= 0) {
      const t = (g("jenis") + " " + g("ket") + " " + hd.cells[ni]).toUpperCase(),
        L = /LEMBUR|OVERTIME|\bOT\b/.test(t),
        D = /DENDA|POTONG|SANKSI|TELAT|RUSAK|HILANG|PELANGGARAN/.test(t);
      mk(L && !D ? "lembur" : D && !L ? "denda" : "", r.cells[ni]);
    }
  }
  return out;
}
async function addAdjFile(f) {
  try {
    const items = parseAdj(await readSheets(f), f.name);
    if (!items.length) {
      toast("Tidak ada baris terbaca. Pastikan ada kolom NIK/NAMA dan DENDA/LEMBUR/NOMINAL.");
      return;
    }
    const doc = await adjDoc();
    doc.adj = (doc.adj || []).filter((a) => !a.src || a.src.file !== f.name).concat(items);
    await saveDoc(doc);
    const w = items.filter((i) => i.conf !== "ok").length;
    toast(`${items.length} baris dibaca: ${items.length - w} yakin (hijau), ${w} perlu dicek (oranye).`);
  } catch (e) {
    toast("Gagal membaca: " + ((e && e.message) || e));
  }
}
function viewAdj() {
  const list = ((S.docs[S.month] || {}).adj || []).slice().sort((a, b) => (a.conf === "ok") - (b.conf === "ok")),
    f = list.find((a) => a.id === S.focus),
    w = list.filter((a) => a.conf !== "ok").length;
  const jopt = (v) =>
    `<option value="denda" ${v === "denda" ? "selected" : ""}>Denda</option><option value="lembur" ${v === "lembur" ? "selected" : ""}>Lembur</option>`;
  const nikSel = (v) =>
    `<select name="nik"><option value="">— pilih karyawan —</option>${S.master.map((m) => `<option value="${m.nik}" ${m.nik === v ? "selected" : ""}>${esc(m.nama)} — ${m.nik}</option>`).join("")}</select>`;
  const focus = f
    ? `<section class="card warnc" id="adjfocus"><div class="row between"><h2>Cek data sumber</h2><button class="btn ghost sm" data-act="adjclose">Tutup</button></div>
  ${f.why && f.why.length ? `<p class="note">${f.why.map(esc).join("<br>")}</p>` : '<p class="muted">Data ini sudah ditandai yakin.</p>'}
  ${f.src ? `<p class="small muted">File <b>${esc(f.src.file)}</b>, sheet <b>${esc(f.src.sheet)}</b>, baris <b>${f.src.n}</b></p><div class="tw"><table class="t"><thead><tr>${f.src.head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody><tr class="hl">${f.src.cells.map((c) => `<td>${esc(c)}</td>`).join("")}</tr></tbody></table></div>` : '<p class="muted small">Input manual, tidak ada file sumber.</p>'}
  <form id="adjEdit" class="grid" data-id="${f.id}"><label class="field"><span>Karyawan</span>${nikSel(f.nik)}</label><label class="field"><span>Jenis</span><select name="jenis"><option value="">— pilih —</option>${jopt(f.jenis)}</select></label><label class="field"><span>Nominal (Rp)</span><input name="nominal" inputmode="numeric" value="${f.nominal}"></label><div class="row gap"><button class="btn primary" type="submit">Benar, tandai hijau</button><button class="btn danger" type="button" data-act="adjdel" data-id="${f.id}">Hapus</button></div></form></section>`
    : "";
  return `${focus}<section class="card"><h2>Denda &amp; Lembur, ${mLabel(S.month)}</h2><p class="muted small">Unggah Excel denda/lembur. Hijau = sistem yakin dan langsung dihitung ke gaji. Oranye = ragu, klik untuk melihat baris sumbernya, lalu koreksi atau konfirmasi.</p>
  <div class="row gap wrapr"><label class="btn primary" for="adjFile">Unggah Excel denda/lembur</label><input type="file" id="adjFile" accept=".xlsx,.xlsm,.csv,.txt,.tsv" hidden><span class="chip ok">${list.length - w} hijau</span><span class="chip warn">${w} oranye</span></div>
  <form id="adjForm" class="grid" style="margin-top:12px"><label class="field"><span>Tambah manual: karyawan</span>${nikSel("")}</label><label class="field"><span>Jenis</span><select name="jenis">${jopt("denda")}</select></label><label class="field"><span>Nominal (Rp)</span><input name="nominal" inputmode="numeric"></label><label class="field"><span>Keterangan</span><input name="ket"></label><button class="btn ghost" type="submit">Tambah</button></form></section>
  <section class="card">${!list.length ? '<p class="muted">Belum ada data.</p>' : `<div class="tw tall"><table class="t"><thead><tr><th>Status</th><th>Nama</th><th>NIK</th><th>Jenis</th><th class="num">Nominal</th><th>Ket</th><th></th></tr></thead><tbody>${list.map((a) => `<tr><td><button class="chip ${a.conf === "ok" ? "ok" : "warn"}" style="border:0;cursor:pointer" data-act="focus" data-id="${a.id}">${a.conf === "ok" ? "Yakin" : "Cek"}</button></td><td>${esc(a.nama)}</td><td class="mono">${esc(a.nik)}</td><td>${esc(a.jenis || "?")}</td><td class="num">${nf(a.nominal)}</td><td>${esc(a.ket || "")}</td><td><button class="btn ghost sm" data-act="adjdel" data-id="${a.id}">Hapus</button></td></tr>`).join("")}</tbody></table></div>`}</section>`;
}

/* ===== Proyek ===== */
const saveProyek = async (list) => {
  await save("config", "proyek", { list });
  S.proyek = list;
  render();
};
function viewProyek() {
  return `<section class="card"><h2>Proyek yang sudah dikerjakan</h2>
  <form id="projForm" class="grid"><label class="field"><span>Nama proyek</span><input name="nama" required></label><label class="field"><span>Klien / lokasi</span><input name="klien"></label><label class="field"><span>Periode</span><input name="periode" placeholder="mis. Jan–Mar 2026"></label><label class="field"><span>Status</span><select name="status"><option>Selesai</option><option>Berjalan</option><option>Pending</option></select></label><label class="field"><span>Catatan</span><input name="catatan"></label><button class="btn primary" type="submit">Tambah proyek</button></form></section>
  <section class="card">${S.proyek.length ? `<div class="tw"><table class="t"><thead><tr><th>Proyek</th><th>Klien</th><th>Periode</th><th>Status</th><th>Catatan</th><th></th></tr></thead><tbody>${S.proyek.map((p) => `<tr><td><b>${esc(p.nama)}</b></td><td>${esc(p.klien)}</td><td>${esc(p.periode)}</td><td><span class="chip ${p.status === "Selesai" ? "ok" : p.status === "Berjalan" ? "reg" : "warn"}">${esc(p.status)}</span></td><td>${esc(p.catatan)}</td><td><button class="btn ghost sm" data-act="projdel" data-id="${p.id}">Hapus</button></td></tr>`).join("")}</tbody></table></div>` : '<p class="muted">Belum ada proyek. Tambahkan lewat form di atas.</p>'}</section>`;
}
async function rmEmp() {
  const a = S.rmArm;
  if (!a) return;
  S.rmArm = null;
  const t = tcode(a.tipe),
    m = S.month;
  try {
    const doc = clone(S.docs[m] || { days: {} });
    let n = 0;
    for (const dd of Object.keys(doc.days || {})) {
      const before = doc.days[dd].length;
      doc.days[dd] = doc.days[dd].filter((e) => !(e[0] === a.nik && e[2] === t));
      n += before - doc.days[dd].length;
      if (!doc.days[dd].length) delete doc.days[dd];
    }
    if (doc.ov)
      for (const k of Object.keys(doc.ov))
        if (
          k.startsWith(a.nik + "|") &&
          !Object.keys(doc.days || {}).some((dd) => (doc.days[dd] || []).some((e) => e[0] === a.nik) && k.endsWith("|" + dd))
        )
          delete doc.ov[k];
    if (n) await saveDoc(doc);
    // hapus catatan karyawan hanya jika tidak ada absen peran ini di bulan lain
    let other = false;
    for (const mo of S.months || []) {
      if (mo === m) continue;
      try {
        await ensureMonth(mo);
      } catch (e) {}
      const d = (S.docs[mo] && S.docs[mo].days) || {};
      if (Object.keys(d).some((dd) => d[dd].some((e) => e[0] === a.nik && e[2] === t))) {
        other = true;
        break;
      }
    }
    let rm = false;
    if (!other) {
      const list = clone(S.master),
        before = list.length,
        i = list.findIndex((x) => x.nik === a.nik && x.tipe === a.tipe);
      if (i >= 0) {
        list.splice(i, 1);
        if (list.length === before - 1 && list.length > 0) {
          await save("master", "all", { list });
          S.master = list;
          S._bk = null;
          rm = true;
        }
      }
    }
    toast(
      (rm ? "Karyawan dihapus" : "Absen dihapus") +
        " dari " +
        a.tipe +
        ": " +
        n +
        " hari absen bulan ini" +
        (rm ? ", data karyawan peran ini juga dihapus." : ". Data karyawan dipertahankan karena masih ada absen di bulan lain.") +
        " Bisa dibatalkan dengan Ctrl+Z / tombol batal.",
    );
    render();
  } catch (e) {
    toast("Gagal menghapus: " + ((e && e.message) || e));
    render();
  }
}
async function cycle(nik, d) {
  const m = S.month,
    doc = clone(S.docs[m] || { days: {} }),
    k = nik + "|" + pad(d);
  doc.ov = doc.ov || {};
  const c = doc.ov[k] || "",
    n = c === "" ? "T" : c === "T" ? "R" : "";
  if (n) doc.ov[k] = n;
  else delete doc.ov[k];
  try {
    await save("absen", m, doc);
    S.docs[m] = doc;
    render();
  } catch (e) {
    toast("Gagal: " + ((e && e.message) || e));
  }
}

/* ===== Ekspor Excel ===== */
const proyekSheet = (wb) => {
  const ws = wb.addWorksheet("PROYEK");
  ws.addRow(["NO", "PROYEK", "KLIEN", "PERIODE", "STATUS", "CATATAN"]);
  styleHead(ws.getRow(1), 1, 6);
  S.proyek.forEach((p, i) => ws.addRow([i + 1, p.nama, p.klien, p.periode, p.status, p.catatan]));
  [5, 34, 24, 18, 12, 34].forEach((w, i) => (ws.getColumn(i + 1).width = w));
};
function gajiSheet(wb, mx) {
  const ws = wb.addWorksheet("GAJI"),
    rows = salaryRows(mx, S.cfg, adjOk()),
    up = (mx.tipe === "REGULER" ? S.cfg.reg : S.cfg.phl).upah;
  ws.addRow(["NO", "NIK", "NAMA", "HARI HADIR", "UPAH", "BONUS SYARAT", "BONUS TANPA SYARAT", "LEMBUR", "POTONGAN", "DENDA", "DITERIMA"]);
  styleHead(ws.getRow(1), 1, 11);
  rows.forEach((r, i) => {
    const n = i + 2;
    ws.addRow([
      i + 1,
      r.m.nik,
      r.m.nama,
      r.hari,
      { formula: `D${n}*${up}`, result: r.upah },
      r.bs,
      r.bt,
      r.lem,
      r.pot,
      r.den,
      { formula: `E${n}+F${n}+G${n}+H${n}-I${n}-J${n}`, result: r.total },
    ]);
  });
  const L = Math.max(rows.length + 1, 2),
    T = ws.addRow([
      "",
      "",
      "JUMLAH",
      ...["hari", "upah", "bs", "bt", "lem", "pot", "den", "total"].map((k, i) => ({
        formula: `SUM(${"DEFGHIJK"[i]}2:${"DEFGHIJK"[i]}${L}))`.replace("))", ")"),
        result: rows.reduce((a, r) => a + r[k], 0),
      })),
    ]);
  T.font = { bold: true };
  [5, 19, 32, 11, 14, 14, 18, 12, 12, 12, 14].forEach((w, i) => (ws.getColumn(i + 1).width = w));
  ws.getColumn(2).numFmt = "@";
  for (let c = 5; c <= 11; c++) ws.getColumn(c).numFmt = "#,##0";
  ws.views = [{ state: "frozen", ySplit: 1 }];
}
function invoiceSheet(wb, mx) {
  const reg = mx.tipe === "REGULER",
    c = reg ? S.cfg.reg : S.cfg.phl,
    ws = wb.addWorksheet("INVOICE"),
    [y, m] = S.month.split("-"),
    sub = mx.total * c.tarif,
    fee = Math.round((sub * S.cfg.feePct) / 100),
    ppn = Math.round(((sub + fee) * S.cfg.ppnPct) / 100),
    tot = sub + fee + ppn;
  ws.addRow(["INVOICE " + (reg ? "REGULER" : "PHL")]).font = { bold: true, size: 16 };
  ws.addRow(["No", `${S.cfg.invPrefix}/${y}/${m}/${reg ? "REG" : "PHL"}`]);
  ws.addRow(["Kepada", S.cfg.klien]);
  ws.addRow(["Alamat", S.cfg.alamat]);
  ws.addRow(["Periode", `1 - ${mx.N} ${MONTHS[+m - 1]} ${y}`]);
  ws.addRow([]);
  styleHead(ws.addRow(["URAIAN", "ORANG-HARI", "TARIF", "JUMLAH"]), 1, 4);
  ws.addRow([reg ? "Tenaga kerja reguler" : "Tenaga kerja harian lepas (PHL)", mx.total, c.tarif, { formula: "B8*C8", result: sub }]);
  ws.addRow(["Biaya manajemen " + S.cfg.feePct + "%", "", "", { formula: `ROUND(D8*${S.cfg.feePct}/100,0)`, result: fee }]);
  ws.addRow(["PPN " + S.cfg.ppnPct + "%", "", "", { formula: `ROUND((D8+D9)*${S.cfg.ppnPct}/100,0)`, result: ppn }]);
  ws.addRow(["TOTAL TAGIHAN", "", "", { formula: "D8+D9+D10", result: tot }]).font = { bold: true };
  ws.addRow([]);
  ws.addRow(["Terbilang", terbilang(tot) + " rupiah"]);
  [34, 14, 14, 18].forEach((w, i) => (ws.getColumn(i + 1).width = w));
  for (const k of [2, 3, 4]) ws.getColumn(k).numFmt = "#,##0";
}
function buildWorkbook(kind, all) {
  const wb = new ExcelJS.Workbook(),
    md = S.docs[S.month],
    reg = kind === "reg",
    tp = reg ? "REGULER" : "PHL",
    X = buildMatrix(S.month, tp, S.master, md, { all }),
    X0 = buildMatrix(S.month, tp, S.master, md);
  rincianSheet(wb, "INPUT_HARIAN", S.month, tp);
  matrixSheet(wb, "REKAP ABSEN", X, "INPUT_HARIAN", reg ? "reg" : "phl");
  gajiSheet(wb, X0);
  invoiceSheet(wb, X0);
  proyekSheet(wb);
  return wb;
}
const colL = (n) => {
  let s = "";
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
};
const utcDate = (ds) => {
  const [y, m, d] = ds.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
const jamVal = (j) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(j || "");
  return m ? (+m[1] * 60 + +m[2]) / 1440 : null;
};
const NAVY = "FF16323F",
  FILL = (a) => ({ type: "pattern", pattern: "solid", fgColor: { argb: a } });
function styleHead(row, from, to) {
  for (let c = from; c <= to; c++) {
    const x = row.getCell(c);
    x.font = { bold: true, color: { argb: "FFFFFFFF" } };
    x.fill = FILL(NAVY);
    x.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
  }
}
function rincianSheet(wb,name,month,tipe){
  const ws=wb.addWorksheet(name),t=tcode(tipe),byNik=new Map(S.master.map(m=>[m.nik,m])),days=(S.docs[month]&&S.docs[month].days)||{};
  ws.addRow(['NO','NIK KTP','NAMA','NOMOR HP','JENIS ABSEN','TANGGAL','JAM','NIK+A','NOTE','STATUS']);styleHead(ws.getRow(1),1,10);
  const ent=[];
  for(const dd of Object.keys(days).sort())for(const e of days[dd])if(e[2]===t){const m=byNik.get(e[0])||{};ent.push({date:month+'-'+dd,nik:e[0],nama:m.nama||'',hp:m.hp||'',jenis:e[3]||(tipe==='PHL'?'PHL':''),jam:e[1],st:((S.docs[month]||{}).ov||{})[e[0]+'|'+dd]||''})}
  ent.sort((a,b)=>a.date.localeCompare(b.date)||a.nama.localeCompare(b.nama));
  ent.forEach((e,i)=>{const r=i+2,row=ws.addRow([i+1,e.nik,e.nama,e.hp,e.jenis,utcDate(e.date),jamVal(e.jam),{formula:'CONCATENATE(B'+r+',"A")',result:e.nik+'A'},null,e.st==='T'?'TIDAK MASUK':e.st==='I'?'IZIN':e.st==='A'?'ALFA':e.st==='R'?'RESIGN':null]);row.getCell(6).numFmt='dd/mm/yyyy';row.getCell(7).numFmt='hh:mm'});
  [6,18,32,16,14,12,8,20,24,14].forEach((w,i)=>ws.getColumn(i+1).width=w);ws.getColumn(2).numFmt='@';ws.getColumn(4).numFmt='@';ws.views=[{state:'frozen',ySplit:1}];
  return ws;
}
const BIRTH = (c) =>
  `DATE(IF(VALUE(MID(${c},11,2))>VALUE(TEXT(TODAY(),"yy")),"19","20")&MID(${c},11,2),VALUE(MID(${c},9,2)),IF(VALUE(MID(${c},7,2))>=40,VALUE(MID(${c},7,2))-40,VALUE(MID(${c},7,2))))`;
function matrixSheet(wb, name, mx, logSheet, layout) {
  const ws = wb.addWorksheet(name),
    N = mx.N,
    g0 = 7,
    gl = g0 + N - 1,
    totC = gl + 1,
    reg = layout === "reg",
    first = reg ? 5 : 3,
    dateRow = reg ? 4 : 2;
  const lastR = first + mx.rows.length - 1;
  if (reg) {
    ws.getCell("A3").value = "NO KTP";
    ws.getCell("B3").value = "TANGGAL LAHIR";
    ws.getCell("C3").value = "USIA";
    ws.getCell("D3").value = "NAMA";
    ws.getCell("E3").value = "NO HP";
    ws.getCell("F3").value = "DOJ";
    for (let d = 1; d <= N; d++) {
      const c = colL(g0 + d - 1);
      ws.getCell(c + "1").value = { formula: `${c}3-${c}2`, result: mx.dayTot[d] };
      ws.getCell(c + "2").value = { formula: `COUNTIF(${c}5:${c}9867,"&")`, result: 0 };
      ws.getCell(c + "3").value = { formula: `COUNTIF(${c}5:${c}9868,"H")+COUNTIF(${c}5:${c}9868,"&")`, result: mx.dayTot[d] };
      const h = ws.getCell(c + "4");
      h.value = utcDate(mx.month + "-" + pad(d));
      h.numFmt = "d";
    }
    ws.getCell(colL(totC) + "4").value = "TOTAL";
    ws.getCell(colL(totC + 1) + "4").value = "BONUS SYARAT";
    ws.getCell(colL(totC + 2) + "4").value = "BONUS TANPA SYARAT";
    ws.getCell(colL(totC) + "3").value = { formula: `SUM(${colL(totC)}5:${colL(totC)}1868)`, result: mx.total };
    styleHead(ws.getRow(3), 1, 6);
    styleHead(ws.getRow(4), g0, totC + 2);
  } else {
    ["TANGGAL LAHIR", "USIA", "NIK", "NAMA", "NO HP", "STATUS"].forEach((t, i) => (ws.getCell(1, i + 1).value = t));
    for (let d = 1; d <= N; d++) {
      const c = colL(g0 + d - 1);
      ws.getCell(c + "1").value = { formula: `COUNTIF(${c}3:${c}7549,"H")`, result: mx.dayTot[d] };
      const h = ws.getCell(c + "2");
      h.value = utcDate(mx.month + "-" + pad(d));
      h.numFmt = "d";
    }
    ws.getCell(colL(totC) + "2").value = "TOTAL";
    ws.getCell(colL(totC) + "1").value = { formula: `SUM(${colL(totC)}3:${colL(totC)}${Math.max(lastR, 3)})`, result: mx.total };
    styleHead(ws.getRow(1), 1, 6);
    styleHead(ws.getRow(2), g0, totC);
  }
  const cfg = S.cfg.reg;
  mx.rows.forEach((r, i) => {
    const rn = first + i,
      nikC = reg ? "A" : "C",
      info = nikInfo(r.m.nik),
      bd = info && info.ok ? new Date(Date.UTC(info.dt.getFullYear(), info.dt.getMonth(), info.dt.getDate())) : null;
    const set = (col, v) => {
      ws.getCell(col + rn).value = v;
    };
    if (reg) {
      set("A", r.m.nik);
      set("B", { formula: BIRTH("A" + rn), result: bd || undefined });
      set("C", { formula: `INT((TODAY()-B${rn})/365.25)`, result: info && info.age });
      set("D", r.m.nama);
      set("E", r.m.hp || "");
      set("F", r.m.doj ? utcDate(r.m.doj) : null);
    } else {
      set("A", { formula: BIRTH("C" + rn), result: bd || undefined });
      set("B", { formula: `INT((TODAY()-A${rn})/365.25)`, result: info && info.age });
      set("C", r.m.nik);
      set("D", r.m.nama);
      set("E", r.m.hp || "");
      set("F", r.m.catatan || "");
    }
    ws.getCell((reg ? "B" : "A") + rn).numFmt = "dd/mm/yyyy";
    if (reg) ws.getCell("F" + rn).numFmt = "dd/mm/yyyy";
    for (let d = 1; d <= N; d++) {
      const c = colL(g0 + d - 1),
        has = !!r.marks[d];
      ws.getCell(c + rn).value = {
        formula: `IF(COUNTIFS(${logSheet}!B:B,${nikC}${rn},${logSheet}!J:J,"",${logSheet}!F:F,$${c}$${dateRow})>=1,"H","")`,
        result: has ? "H" : "",
      };
      ws.getCell(c + rn).alignment = { horizontal: "center" };
    }
    const tc = colL(totC);
    ws.getCell(tc + rn).value = { formula: `COUNTIF(${colL(g0)}${rn}:${colL(gl)}${rn},"H")`, result: r.total };
    if (reg) {
      ws.getCell(colL(totC + 1) + rn).value = {
        formula: `IF(${tc}${rn}>=${cfg.bonusMin || 99999},${cfg.bonusSyarat},0)`,
        result: cfg.bonusMin > 0 && r.total >= cfg.bonusMin ? cfg.bonusSyarat : 0,
      };
      ws.getCell(colL(totC + 2) + rn).value = { formula: `${tc}${rn}*${cfg.bonusPerHari}`, result: r.total * cfg.bonusPerHari };
    }
  });
  if (mx.rows.length)
    ws.addConditionalFormatting({
      ref: `${colL(g0)}${first}:${colL(gl)}${lastR}`,
      rules: [
        {
          type: "cellIs",
          operator: "equal",
          formulae: ['"H"'],
          style: {
            fill: { type: "pattern", pattern: "solid", bgColor: { argb: "FFC6EFCE" } },
            font: { color: { argb: "FF006100" }, bold: true },
          },
        },
      ],
    });
  ws.getColumn(reg ? 1 : 3).width = 19;
  ws.getColumn(reg ? 1 : 3).numFmt = "@";
  ws.getColumn(reg ? 4 : 4).width = 30;
  ws.getColumn(reg ? 2 : 1).width = 13;
  ws.getColumn(reg ? 3 : 2).width = 6;
  ws.getColumn(5).width = 14;
  ws.getColumn(6).width = reg ? 12 : 22;
  for (let d = g0; d <= gl; d++) ws.getColumn(d).width = 3.6;
  ws.getColumn(totC).width = 8;
  if (reg) {
    ws.getColumn(totC + 1).width = 14;
    ws.getColumn(totC + 2).width = 18;
  }
  ws.views = [{ state: "frozen", xSplit: reg ? 4 : 4, ySplit: reg ? 4 : 2 }];
  return ws;
}
function rekapSheet(wb, R, P, nm) {
  const ws = wb.addWorksheet(nm || "REKAP"),
    N = R.N;
  ws.getCell("A2").value = S.cfg.klien;
  ws.getCell("A3").value = "REG";
  ws.getCell("A4").value = "PHL";
  for (let d = 1; d <= N; d++) {
    const c = colL(d + 1);
    const h = ws.getCell(c + "2");
    h.value = utcDate(R.month + "-" + pad(d));
    h.numFmt = "d";
    ws.getCell(c + "3").value = R.dayTot[d];
    ws.getCell(c + "4").value = P.dayTot[d];
    ws.getCell(c + "5").value = { formula: `SUM(${c}3:${c}4)`, result: R.dayTot[d] + P.dayTot[d] };
    ws.getColumn(d + 1).width = 5;
  }
  ws.getCell(colL(N + 2) + "2").value = "JUMLAH";
  ws.getCell(colL(N + 2) + "3").value = { formula: `SUM(B3:${colL(N + 1)}3)`, result: R.total };
  ws.getCell(colL(N + 2) + "4").value = { formula: `SUM(B4:${colL(N + 1)}4)`, result: P.total };
  ws.getCell(colL(N + 2) + "5").value = { formula: `SUM(B5:${colL(N + 1)}5)`, result: R.total + P.total };
  styleHead(ws.getRow(2), 1, N + 2);
  ws.getColumn(1).width = 20;
  ws.getColumn(N + 2).width = 9;
}
function dbSheet(wb, name, tipe) {
  const ws = wb.addWorksheet(name);
  ws.addRow(["NIK", "NAMA", "NO HP", "DOJ", "CATATAN", "BANK", "NO REKENING", "PEMILIK REKENING"]);
  styleHead(ws.getRow(1), 1, 8);
  S.master
    .filter((m) => m.tipe === tipe && !m.off)
    .forEach((m) => {
      const b = bkInfo(m.nik, m.tipe);
      ws.addRow([m.nik, m.nama, m.hp || "", m.doj ? utcDate(m.doj) : null, m.catatan || "", bankAlias(b.bank), b.rek || "", b.atas || ""]);
    });
  [19, 32, 16, 12, 30, 12, 22, 32].forEach((w, i) => (ws.getColumn(i + 1).width = w));
  ws.getColumn(7).numFmt = "@";
  ws.getColumn(1).numFmt = "@";
  ws.getColumn(3).numFmt = "@";
  ws.getColumn(4).numFmt = "dd/mm/yyyy";
}
async function doDownload(kind) {
  if (!window.ExcelJS || !DL) {
    toast("Unduhan belum tersedia di tampilan ini.");
    return;
  }
  S.busy = "dl";
  render();
  try {
    const wb = buildWorkbook(kind, S.showAll),
      buf = await wb.xlsx.writeBuffer(),
      mn = MONTHS[+S.month.slice(5) - 1].toUpperCase(),
      y = S.month.slice(0, 4);
    const name =
      kind === "reg" ? `INVOICE REG ${window.__W.LBL} PERIODE ${mn} ${y}.xlsx` : `INVOICE EVENT ${window.__W.LBL} PERIODE ${mn} ${y}.xlsx`;
    S.busy = "";
    render();
    await DL.save({ filename: name, data: new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }) });
    toast("File siap: " + name);
  } catch (e) {
    S.busy = "";
    render();
    if (!e || e.code !== "declined") toast("Gagal membuat file: " + ((e && e.message) || e));
  }
}

/* ===== Baca file ===== */
function cellText(c) {
  let v = c.value;
  if (v == null) return "";
  if (v instanceof Date) {
    return v.getUTCFullYear() < 1950 ? pad(v.getUTCHours()) + ":" + pad(v.getUTCMinutes()) : v.toISOString().slice(0, 10);
  }
  if (typeof v === "object") {
    if (v.richText) return v.richText.map((x) => x.text).join("");
    if ("result" in v) v = v.result;
    else if (v.text) v = v.text;
    else return "";
  }
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v);
}
/* V58: file Excel dibaca di server (dulu diurai manual di browser). Bentuk hasil sama: [{sheet, n, cells}] + .truncated */
async function xlsxCore(f, maxPerSheet = 2000) {
  const r = await fetch("/api/v1/xlsx/read?mode=rows&name=" + encodeURIComponent(f.name || "file.xlsx"), {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: f,
  });
  if (!r.ok) {
    let b = {};
    try {
      b = await r.json();
    } catch (e) {}
    throw new Error(b.detail || "File Excel tidak bisa dibaca (HTTP " + r.status + ")");
  }
  const d = await r.json(),
    out = d.rows || [];
  if (d.truncated) out.truncated = true;
  return out;
}

async function readFile(f) {
  if (/\.(xlsx|xlsm)$/i.test(f.name)) {
    toast("Membaca " + f.name + "\u2026");
    const rows = await xlsxCore(f);
    if (rows.truncated) toast("Satu sheet dibatasi 2.000 baris. Pastikan file hanya berisi sheet absen.");
    return rows.map((r) => r.cells.join("\t")).join("\n");
  }
  return await f.text();
}

/* ===== Event ===== */
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]");
  if (!b) return;
  const a = b.dataset.act,
    v = b.dataset.v;
  if (a === "tab") {
    S.tab = v;
    S.q = "";
    render();
  } else if (a === "pickdate") {
    S.date = v;
    S.confirmDel = false;
    ensureMonth(monthOf(v)).then(render);
    render();
  } else if (a === "sample") {
    S.raw = sampleText();
    render();
    analyze();
  } else if (a === "clearraw") {
    S.raw = "";
    S.rows = [];
    render();
  } else if (a === "commit") commit();
  else if (a === "bk-import") {
    S._impTipe = b.dataset.tipe;
    const i = $("#bkFile");
    if (i) i.click();
  } else if (a === "bk-export") exportRek();
  else if (a === "bk-backup") backupAll();
  else if (a === "bk-autofix") bkAutofix();
  else if (a === "bk-f") {
    S.bkF = S.bkF === b.dataset.v ? "" : b.dataset.v;
    render();
  } else if (a === "bk-fix") {
    const n = b.dataset.nik,
      tp = b.dataset.tipe;
    patchBank({ [bkKey(n, tp)]: { bank: b.dataset.v } })
      .then(() => {
        refreshBk(n, tp);
      })
      .catch((x) => toast("Gagal: " + ((x && x.message) || x)));
  } else if (a === "bk-report-x") {
    S.bkReport = null;
    render();
  } else if (a === "bk-save") bkSavePreview();
  else if (a === "bk-cancel") {
    S.bkPreview = null;
    toast("Import dibatalkan, tidak ada data yang diubah.");
    render();
  } else if (a === "bk-undo") bkUndo();
  else if (a === "bk-del") {
    bkDelete([bkKey(b.dataset.nik, b.dataset.tipe)], false);
  } else if (a === "bk-delall") bkDeleteAll(b.dataset.tipe);
  else if (a === "rmemp") {
    S.rmArm = { nik: b.dataset.nik, tipe: b.dataset.tipe };
    render();
  } else if (a === "rmemp-no") {
    S.rmArm = null;
    render();
  } else if (a === "rmemp-ok") rmEmp();
  else if (a === "plan-clean") planClean();
  else if (a === "plan-shift") planShift();
  else if (a === "plan-apply") applyPlan();
  else if (a === "plan-cancel") {
    S.plan = null;
    render();
  } else if (a === "kamus-save") saveKamus();
  else if (a === "skiprow") {
    const r = S.rows.find((x) => x.id === b.dataset.id);
    if (r) {
      r.action = "lewati";
      renderPreview();
    }
  } else if (a === "delask") {
    S.confirmDel = true;
    render();
  } else if (a === "delcancel") {
    S.confirmDel = false;
    render();
  } else if (a === "delday") deleteDay(S.date);
  else if (a === "rtipe") {
    S.rekapTipe = v;
    render();
  } else if (a === "ftipe") {
    S.fTipe = v;
    render();
  } else if (a === "edit") {
    S.edit = b.dataset.nik;
    render();
    const f = $("#editForm");
    if (f) f.scrollIntoView({ block: "center" });
  } else if (a === "editcancel") {
    S.edit = null;
    render();
  } else if (a === "merge") mergeNik(b.dataset.keep, b.dataset.drop.split(","));
  else if (a === "dl") doDownload(v);
  else if (a === "zoom") {
    S.zoom = Math.min(2, Math.max(0.7, Math.round((S.zoom + +v * 0.1) * 100) / 100));
    try {
      localStorage.setItem("abs-zoom", S.zoom);
    } catch (e) {}
    render();
  } else if (a === "cyc") cycle(b.dataset.nik, +b.dataset.d);
  else if (a === "focus") {
    S.focus = b.dataset.id;
    render();
    const f = $("#adjfocus");
    if (f) f.scrollIntoView({ block: "start" });
  } else if (a === "adjclose") {
    S.focus = null;
    render();
  } else if (a === "adjdel") {
    adjUpdate(b.dataset.id, () => null).then(() => {
      if (S.focus === b.dataset.id) S.focus = null;
      render();
    });
  } else if (a === "projdel") saveProyek(S.proyek.filter((p) => p.id !== b.dataset.id));
});
document.addEventListener("input", (e) => {
  const t = e.target;
  if (t.id === "raw") {
    S.raw = t.value;
    clearTimeout(input.t);
    input.t = setTimeout(analyze, 350);
  } else if (t.id === "q") {
    S.q = t.value;
    clearTimeout(input.q);
    input.q = setTimeout(() => {
      const p = t.selectionStart;
      render();
      const n = $("#q");
      if (n) {
        n.focus();
        n.setSelectionRange(p, p);
      }
    }, 200);
  } else if (t.closest("#cfgForm")) S.cfgDirty = true;
});
function input() {}
document.addEventListener("change", (e) => {
  const t = e.target;
  if (t.id === "monthSel") {
    if (/^\d{4}-\d{2}$/.test(t.value)) {
      S.month = t.value;
      S.monthPicked = true;
      watchMonth();
      syncDate();
      render();
    }
  } else if (t.id === "dateSel") {
    if (t.value) {
      S.date = t.value;
      S.confirmDel = false;
      ensureMonth(monthOf(t.value)).then(() => {
        render();
      });
      render();
    }
  } else if (t.id === "defNew") {
    S.defNew = t.value;
    renderPreview();
  } else if (t.id === "replace") {
    S.replace = t.checked;
  } else if (t.id === "showAll" || t.id === "dlAll") {
    S.showAll = t.checked;
    render();
  } else if (t.id === "adjFile") {
    const f = t.files && t.files[0];
    if (f) addAdjFile(f);
    t.value = "";
  } else if (t.id === "file") {
    const f = t.files && t.files[0];
    if (!f) return;
    readFile(f)
      .then((txt) => {
        S.raw = (S.raw.trim() ? S.raw.trimEnd() + "\n" : "") + txt;
        render();
        analyze();
        toast("File dibaca: " + f.name);
      })
      .catch((err) => toast(err.message || "File tidak bisa dibaca."));
    t.value = "";
  } else if (t.dataset && t.dataset.bind) {
    const r = S.rows.find((x) => x.id === t.dataset.id);
    if (!r) return;
    const k = t.dataset.bind;
    if (k === "nikEdit") {
      r.nikEdit = t.value;
      r.action = r.action === "lewati" ? undefined : r.action;
    } else if (k === "nama") r.nama = t.value.toUpperCase();
    else if (k === "jabatan") {
      r.jabatan = t.value.toUpperCase().trim();
      r.catatan = r.jabatan;
      r.shift = jabShift(r.jabatan);
      r.jabLearn = r.jabatan ? [r.jabatan] : [];
    } else r[k] = t.value;
    renderPreview();
  }
});
document.addEventListener("submit", (e) => {
  e.preventDefault();
  if (e.target.id === "editForm") saveMasterEdit(e.target);
  else if (e.target.id === "cfgForm") saveCfg();
  else if (e.target.id === "kxForm") saveKx(e.target);
  else if (e.target.id === "adjForm") {
    const f = e.target,
      m = S.master.find((x) => x.nik === f.nik.value),
      nom = +String(f.nominal.value).replace(/\D/g, "");
    if (!m || !nom) {
      toast("Pilih karyawan dan isi nominal.");
      return;
    }
    adjDoc()
      .then((doc) => {
        doc.adj = (doc.adj || []).concat([
          {
            id: "a" + Date.now(),
            nik: m.nik,
            nama: m.nama,
            jenis: f.jenis.value,
            nominal: nom,
            ket: f.ket.value,
            conf: "ok",
            why: [],
            src: null,
          },
        ]);
        return saveDoc(doc);
      })
      .then(() => toast("Ditambahkan."));
  } else if (e.target.id === "adjEdit") {
    const f = e.target,
      m = S.master.find((x) => x.nik === f.nik.value),
      nom = +String(f.nominal.value).replace(/\D/g, "");
    if (!m || !nom || !f.jenis.value) {
      toast("Lengkapi karyawan, jenis, dan nominal.");
      return;
    }
    adjUpdate(f.dataset.id, (a) => ({ ...a, nik: m.nik, nama: m.nama, jenis: f.jenis.value, nominal: nom, conf: "ok", why: [] })).then(
      () => {
        S.focus = null;
        render();
        toast("Ditandai yakin (hijau).");
      },
    );
  } else if (e.target.id === "projForm") {
    const f = e.target,
      nama = f.nama.value.trim();
    if (!nama) return;
    saveProyek(
      S.proyek.concat([
        {
          id: "p" + Date.now(),
          nama,
          klien: f.klien.value.trim(),
          periode: f.periode.value.trim(),
          status: f.status.value,
          catatan: f.catatan.value.trim(),
        },
      ]),
    ).then(() => toast("Proyek ditambahkan."));
  }
});

/* ===== MESIN HITUNG (meniru rumus Excel INVOICE REG & EVENT) ===== */
const XD = {
  tier: { A: { b: 145000, p1: 190000, p2: 210000 }, B: { b: 130000, p1: 180000, p2: 190000 } },
  ev: { b: 130000, p1: 180000, p2: 200000, pg: 180000, bonus: 40000, from: 4, to: 12 },
  p1: [7, 9],
  p2: [10, 13],
  std: 18,
  fee: 5.5,
  ppn: 11,
  pph: 2,
  jkk: 7135,
  jkm: 6078,
  kode: "GW SEA99A",
  pt: "PT. GLOBAL YIMI CARGO",
  vendor: "PT Shelter Indonesia Gemilang",
  dir: "HARI WAHYUDIN, S.T",
  dirJab: "Direktur Utama",
  bonusInv: false,
};
const X = () => {
  const c = S.cfg.x || {};
  return {
    ...XD,
    ...c,
    tier: { A: { ...XD.tier.A, ...((c.tier || {}).A || {}) }, B: { ...XD.tier.B, ...((c.tier || {}).B || {}) } },
    ev: { ...XD.ev, ...(c.ev || {}) },
  };
};
const hkR = (r, a, b) => {
  let n = 0;
  for (const d in r.marks) if (!r.marks[d].st && +d >= a && +d <= b) n++;
  return n;
};
const sumA = (a, k) => a.reduce((s, r) => s + (r[k] || 0), 0);
const mDoc = () => S.docs[S.month] || {};
const dendaPP = () => {
  const d = mDoc(),
    p = (d.pool || []).reduce((s, x) => s + x.v, 0);
  return d.pax > 0 ? p / d.pax : 0;
};
const nikOk = (n) => {
  const i = nikInfo(n);
  return i && i.ok && i.age >= 18 && i.age <= 50;
};
function finish(o, x) {
  o.fee = (o.base * x.fee) / 100;
  o.sub = o.base + o.fee;
  o.ppn = (o.fee * x.ppn) / 100;
  o.pph = (-o.fee * x.pph) / 100;
  o.total = o.sub + o.ppn + o.pph;
  return o;
}
function calcReg() {
  const x = X(),
    d = mDoc(),
    mx = buildMatrix(S.month, "REGULER", S.master, d),
    pp = dendaPP(),
    a = adjOk();
  const rows = mx.rows
    .filter((r) => r.total > 0)
    .map((r) => {
      const m = r.m,
        t = x.tier[m.tier] || x.tier.A,
        h1 = hkR(r, ...x.p1),
        h2 = hkR(r, ...x.p2),
        h0 = r.total - h1 - h2;
      const nj = !!m.doj && m.doj.slice(0, 7) === S.month,
        bp = m.bpjs === undefined ? !nj : !!m.bpjs,
        k = (d.kpi || {})[m.nik] || 0;
      const den = pp + a.filter((z) => z.nik === m.nik && isAdjOwner(m) && z.jenis === "denda").reduce((s, z) => s + z.nominal, 0),
        lem = a.filter((z) => z.nik === m.nik && isAdjOwner(m) && z.jenis === "lembur").reduce((s, z) => s + z.nominal, 0);
      const o0 = h0 * t.b,
        o1 = h1 * t.p1,
        o2 = h2 * t.p2,
        jkk = bp ? x.jkk : 0,
        jkm = bp ? x.jkm : 0;
      return {
        m,
        t,
        hk: r.total,
        h0,
        h1,
        h2,
        o0,
        o1,
        o2,
        jkk,
        jkm,
        k,
        lem,
        den,
        nj,
        bp,
        sub: o0 + o1 + o2 + lem + k + jkk + jkm - den,
        thp: o0 + o1 + o2 + lem + k,
      };
    });
  const o = {
    x,
    rows,
    O0: sumA(rows, "o0"),
    O1: sumA(rows, "o1"),
    O2: sumA(rows, "o2"),
    JKK: sumA(rows, "jkk"),
    JKM: sumA(rows, "jkm"),
    AL: sumA(rows, "k") + sumA(rows, "lem"),
    DEN: sumA(rows, "den"),
  };
  o.base = o.O0 + o.O1 + o.O2 + o.JKK + o.JKM + o.AL - o.DEN;
  return finish(o, x);
}
const shiftOf = (j) => (j && +String(j).slice(0, 2) < 14 ? "PG" : "ML");
/* V59: dari GW.html — tarif PHL per periode (memo peakseason bila ada) */
const isSea=()=>((window.__W&&window.__W.PF)||'')==='';
var unsubPeak=null;
function watchPeak(m){if(!isSea())return;if(unsubPeak)unsubPeak();S.peak=null;unsubPeak=store.watch('config','peak_'+m,d=>{S.peak=(d&&d.periods&&d.periods.length)?d:null;schedule()})}
/* konfigurasi event (PHL) per bulan: memo bila ada, bila tidak tarif standar dari Pengaturan */
function evCfg(pk0){
  const x=X(),e={...x.ev},pk=(pk0===undefined?S.peak:pk0);let p1=x.p1.slice(),p2=x.p2.slice(),l1='Pra Peakseason',l2='Peakseason';e.pg1=e.pg;e.pg2=e.pg;e.bp=e.b;
  if(pk&&pk.periods&&pk.periods.length){
    const ps=pk.periods.slice().sort((a,b)=>a.from-b.from).slice(-2),b=pk.base||{};if(b.phlMalam)e.b=b.phlMalam;e.bp=b.phlPagi||e.b;
    const L=ps[ps.length-1],F=ps.length>1?ps[0]:null;p2=[L.from,L.to];e.p2=L.phlMalam;e.pg2=L.phlPagi;l2=L.label||(pk.tujuan||'Peakseason');
    if(F){p1=[F.from,F.to];e.p1=F.phlMalam;e.pg1=F.phlPagi;l1=F.label||'Pra Peakseason'}else{p1=[0,0];e.p1=e.b;e.pg1=L.phlPagi}
  }
  const periods=[];if(p1[0]>0)periods.push({label:l1,from:p1[0],to:p1[1],malam:e.p1,pagi:e.pg1});periods.push({label:l2,from:p2[0],to:p2[1],malam:e.p2,pagi:e.pg2});
  return {x,e,p1,p2,periods,memo:!!(pk&&pk.periods&&pk.periods.length)};
}
function calcEv(){
  const C=evCfg(),x=C.x,e=C.e,p1=C.p1,p2=C.p2,mx=buildMatrix(S.month,'PHL',S.master,mDoc()),rows=mx.rows.filter(r=>r.total>0).map(r=>{
    const c={m:r.m,hk:r.total,b:0,p1:0,p2:0,g1:0,g2:0,gb:0,bn:0,nojam:0};
    for(const d in r.marks){const k=r.marks[d];if(k.st)continue;const n=+d,pg=shiftOf(k.jam)==='PG';if(!k.jam)c.nojam++;
      if(n>=e.from&&n<=e.to)c.bn++;const in1=n>=p1[0]&&n<=p1[1],in2=n>=p2[0]&&n<=p2[1];
      if(pg){in1?c.g1++:in2?c.g2++:c.gb++}else if(in1)c.p1++;else if(in2)c.p2++;else c.b++}
    c.o0=c.b*e.b;c.o1=c.p1*e.p1;c.o2=c.p2*e.p2;c.og=c.g1*e.pg1+c.g2*e.pg2+c.gb*e.bp;c.bonus=c.bn*e.bonus;return c});
  const o={x,p1,p2,rows,O0:sumA(rows,'o0'),O1:sumA(rows,'o1'),O2:sumA(rows,'o2'),OG:sumA(rows,'og'),BON:sumA(rows,'bonus')};
  o.C=C;o.base=o.O0+o.O1+o.O2+o.OG+(x.bonusInv?o.BON:0);return finish(o,x);
}
function evLines(E){const C=E.C,ps=C.periods,L=[['Event malam',E.O0]];if(C.p1[0]>0&&ps.length>1)L.push(['Event malam '+ps[0].label+' ('+C.p1.join('-')+')',E.O1]);const l=ps[ps.length-1];L.push(['Event malam '+l.label+' ('+C.p2.join('-')+')',E.O2]);L.push(['Event pagi',E.OG]);return L}
function warns() {
  /* V56: tanpa proyek terbuka tidak ada data yang bisa diperiksa — jangan tampilkan peringatan palsu */
  if (!S.master.length) return [];
  const W = [],
    add = (lv, t) => W.push({ lv, t }),
    x = X(),
    d = mDoc(),
    R = calcReg(),
    E = calcEv();
  const mx = buildMatrix(S.month, "REGULER", S.master, d);
  mx.rows
    .filter((r) => r.m.nama === "(tidak ada di master)")
    .forEach((r) => add("err", "NIK " + r.m.nik + " hadir tetapi tidak ada di data karyawan. Daftarkan dulu."));
  S.master
    .filter((m) => !nikOk(m.nik) && !m.off)
    .forEach((m) => {
      const i = nikInfo(m.nik);
      add(
        "warn",
        m.nama + ": " + (i && i.ok ? "usia " + i.age + ' th di luar 18-50 (kolom "lolos" di Excel = tidak lolos)' : "NIK janggal " + m.nik),
      );
    });
  dupGroups(S.master)
    .filter((g) => !(S.cfg.okNama || []).includes(normName(g[0].nama)))
    .forEach((g) => add("warn", "Nama kembar NIK beda: " + g[0].nama + ". Kemungkinan satu orang dengan NIK salah ketik."));
  R.rows.forEach((r) => {
    if (!r.m.tier) add("warn", r.m.nama + ": tier tarif (A 145rb / B 130rb) belum dipilih, dipakai A. Atur di Pencocokan > Ubah.");
    if (r.hk < x.std)
      add(
        "warn",
        r.m.nama +
          ": HK " +
          r.hk +
          " di bawah standar " +
          x.std +
          ' (Excel memberi keterangan "HK TIDAK SESUAI STD"). Pastikan memang benar.',
      );
    if (r.k > 0 && r.hk < x.std)
      add(
        "warn",
        r.m.nama + ": dapat KPI " + nf(r.k) + " padahal HK " + r.hk + " < " + x.std + ". Di Excel KPI hanya cair bila hadir ≥ 18.",
      );
    if (r.nj && r.m.bpjs === undefined)
      add("warn", r.m.nama + ": masuk bulan ini, JKK/JKM tidak ditagihkan (dugaan dari pola Excel). Konfirmasi di Ubah > BPJS.");
    if (r.sub > 5400000) add("warn", r.m.nama + ": penghasilan di atas 5,4 jt, PPh 21 TER belum dihitung sistem (di Excel 0). Cek manual.");
  });
  const pool = d.pool || [];
  if (!pool.length) add("warn", "Denda QC bulan ini belum diinput, denda per orang dihitung Rp 0.");
  else if (!(d.pax > 0))
    add("err", 'Denda QC terisi tetapi "Total pax terbobot" kosong (sel D12 di sheet DENDA QC). Denda per orang tidak bisa dihitung.');
  if (!Object.keys(d.kpi || {}).length) add("warn", "KPI belum diinput. Allowance/KPI di invoice Rp 0.");
  (d.kpiBad || []).forEach((b) => add("err", 'KPI baris tidak cocok dengan karyawan: "' + b.raw + '" (' + b.why + ")"));
  Object.keys(d.kpi || {}).forEach((n) => {
    if (!R.rows.some((r) => r.m.nik === n))
      add(
        "warn",
        "KPI untuk " + ((S.master.find((m) => m.nik === n) || {}).nama || n) + " diabaikan karena tidak ada absen reguler bulan ini.",
      );
  });
  const bad = (d.adj || []).filter((a) => a.conf !== "ok").length;
  if (bad) add("warn", bad + " data denda/lembur tambahan masih oranye, belum dihitung.");
  if (R.rows.some((r) => r.lem)) add("warn", "Ada lembur: di template invoice tidak ada baris lembur, jadi digabung ke baris Allowance.");
  E.rows.forEach((r) => {
    if (r.nojam) add("warn", r.m.nama + ": " + r.nojam + " hari tanpa jam, dianggap shift malam.");
  });
  if (E.BON > 0)
    add(
      "warn",
      "Bonus event " +
        x.ev.from +
        "-" +
        x.ev.to +
        " (Rp " +
        nf(E.BON) +
        ") ada di absensi tetapi " +
        (x.bonusInv ? "DITAGIHKAN" : "TIDAK masuk invoice, sama seperti file Excel") +
        ". Konfirmasi apakah harus ditagih (Pengaturan).",
    );
  const w = (a) => (a.lv === "err" ? 0 : 1);
  return W.sort((a, b) => w(a) - w(b));
}

/* ===== Tampilan baru: Gaji, Invoice, KPI & Denda, Peringatan ===== */
const wBadge = () => {
  const w = warns();
  return w.length
    ? `<p class="note">${w.filter((a) => a.lv === "err").length} kesalahan dan ${w.filter((a) => a.lv !== "err").length} hal meragukan. <button class="lnk" data-act="tab" data-v="warn">Lihat Peringatan</button></p>`
    : "";
};
function viewWarn() {
  const W = warns();
  return `<section class="card"><h2>Peringatan perbaikan data, ${mLabel(S.month)}</h2><p class="muted small">Sistem menandai setiap angka yang diragukan. Merah = harus diperbaiki sebelum invoice dikirim. Kuning = periksa dulu.</p>
${W.length ? `<div class="tw tall"><table class="t"><tbody>${W.map((a) => `<tr><td><span class="chip ${a.lv === "err" ? "err" : "warn"}">${a.lv === "err" ? "Perbaiki" : "Cek"}</span></td><td>${esc(a.t)}</td></tr>`).join("")}</tbody></table></div>` : '<p class="chip ok">Tidak ada data yang diragukan.</p>'}</section>`;
}

/* ===== Rekening bank karyawan ===== */
const BANKS = [
  ["BCA", [10]],
  ["BNI", [9, 10]],
  ["BRI", [15]],
  ["MANDIRI", [13]],
  ["BTN", [16]],
  ["CIMB NIAGA", [12, 13]],
  ["BSI", [10]],
  ["DANAMON", [9, 10]],
  ["PERMATA", [10]],
  ["BNI SYARIAH", [10]],
  ["BCA SYARIAH", [10]],
  ["MUAMALAT", [10]],
  ["PANIN", [10]],
  ["MAYBANK", [10, 11]],
  ["OCBC", [12]],
  ["JAGO", [12]],
  ["SEABANK", [12]],
  ["JENIUS/BTPN", [11, 12]],
  ["DBS", [10]],
];
const BANK_NAMES = BANKS.map((b) => b[0]);
const HIMBARA = ["BRI", "BNI", "MANDIRI", "BTN", "BSI"],
  ACCEPT = HIMBARA.concat(["BCA"]),
  EWALLET = ["DANA", "OVO", "GOPAY", "SHOPEEPAY", "LINKAJA", "ISAKU"],
  EW_ALIAS = {
    DANA: "DANA",
    OVO: "OVO",
    GOPAY: "GOPAY",
    GOJEK: "GOPAY",
    SHOPEEPAY: "SHOPEEPAY",
    SHOPEE: "SHOPEEPAY",
    LINKAJA: "LINKAJA",
    ISAKU: "ISAKU",
  },
  NON_HIMBARA = BANK_NAMES.filter((x) => !ACCEPT.includes(x));
const BANK_ALIAS = {
  BRI: "BRI",
  RAKYATINDONESIA: "BRI",
  BNI: "BNI",
  NEGARAINDONESIA: "BNI",
  BCA: "BCA",
  CENTRALASIA: "BCA",
  MANDIRI: "MANDIRI",
  BTN: "BTN",
  TABUNGANNEGARA: "BTN",
  CIMB: "CIMB NIAGA",
  CIMBNIAGA: "CIMB NIAGA",
  NIAGA: "CIMB NIAGA",
  BSI: "BSI",
  BSM: "BSI",
  SYARIAHINDONESIA: "BSI",
  DANAMON: "DANAMON",
  PERMATA: "PERMATA",
  BNISYARIAH: "BNI SYARIAH",
  BNISYARIAH2: "BNI SYARIAH",
  BCASYARIAH: "BCA SYARIAH",
  MUAMALAT: "MUAMALAT",
  PANIN: "PANIN",
  MAYBANK: "MAYBANK",
  OCBC: "OCBC",
  OCBCNISP: "OCBC",
  NISP: "OCBC",
  JAGO: "JAGO",
  SEABANK: "SEABANK",
  SEA: "SEABANK",
  JENIUS: "JENIUS/BTPN",
  BTPN: "JENIUS/BTPN",
  BTPNJENIUS: "JENIUS/BTPN",
  DBS: "DBS",
};
function bankAlias(x) {
  const raw = String(x || "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
  if (!raw) return "";
  if (BANK_NAMES.includes(raw)) return raw;
  let k = raw.replace(/[^A-Z0-9]/g, "");
  if (k.startsWith("BANK") && k.length > 4) k = k.slice(4);
  return BANK_ALIAS[k] || EW_ALIAS[k] || raw.replace(/^BANK /, "");
}
const detectBank = (rek) => {
  const n = String(rek || "").length;
  return BANKS.filter((b) => b[1].includes(n)).map((b) => b[0]);
};
const NM_M = new Set("MUHAMMAD MOHAMMAD MOHAMAD MUHAMAD MOCHAMMAD MUCHAMMAD MOCHAMAD MUKHAMMAD MOH MUH MOCH MUCH MD MHD M".split(" "));
const nmTok = (x) =>
  String(x || "")
    .toUpperCase()
    .replace(/[^A-Z ]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (NM_M.has(w) ? "M" : w));
function nameMatch(a, b) {
  const A = nmTok(a),
    B = nmTok(b);
  if (!A.length || !B.length) return "beda";
  if (A.join(" ") === B.join(" ")) return "ok";
  const [Sm, Lg] = A.length <= B.length ? [A, B] : [B, A],
    used = new Set();
  let ex = 0,
    fz = 0;
  for (const x of Sm) {
    let j = Lg.findIndex((y, i) => !used.has(i) && (x === y || (x.length === 1 && y[0] === x) || (y.length === 1 && x[0] === y)));
    if (j >= 0) {
      used.add(j);
      ex++;
      continue;
    }
    j = Lg.findIndex((y, i) => !used.has(i) && x.length >= 5 && ed1(x, y));
    if (j >= 0) {
      used.add(j);
      fz++;
    }
  }
  const hit = ex + fz;
  if (hit === Sm.length && !fz && A.length === B.length) return "ok";
  if (hit === Sm.length) return "mirip";
  return hit >= 2 && hit / Sm.length >= 0.6 ? "mirip" : "beda";
}
function bankCheck(b, nama) {
  b = b || {};
  const bank = bankAlias(b.bank),
    rek = String(b.rek || "").replace(/[\s.\-']/g, ""),
    atas = String(b.atas || "").trim();
  const bad = [],
    warn = [];
  let det = [],
    fix = "";
  if (!bank && !rek && !atas) return { level: "bad", bad: ["Data rekening belum diisi"], warn, det, fix, bank, rek, atas };
  if (!rek) bad.push("Nomor rekening kosong");
  else if (!/^\d+$/.test(rek)) bad.push("Nomor rekening harus angka saja");
  else if (rek.length < 8 || rek.length > 18) bad.push("Panjang rekening " + rek.length + " digit tidak wajar");
  else det = detectBank(rek);
  if (!bank)
    bad.push(
      "Nama bank kosong" +
        (det.length
          ? det.some((x) => ACCEPT.includes(x))
            ? " (cocok " + det.slice(0, 5).join("/") + ")"
            : " (" + rek.length + " digit bukan format Himbara)"
          : ""),
    );
  else {
    const known = BANK_NAMES.includes(bank),
      him = ACCEPT.includes(bank),
      ew = EWALLET.includes(bank);
    if (ew) bad.push("E-wallet " + bank + " tidak bisa diproses perusahaan, ganti ke rekening bank");
    else if (!him) bad.push("Bank " + bank + " tidak bisa diproses (hanya Himbara dan BCA)");
    if (known && det.length && !det.includes(bank)) {
      if (him)
        bad.push(
          "Bank " +
            bank +
            " tidak cocok dengan " +
            rek.length +
            " digit" +
            (det.length === 1 ? " (terdeteksi " + det[0] + ")" : " (cocok " + det.slice(0, 5).join("/") + ")"),
        );
      if (det.length === 1 && ACCEPT.includes(det[0])) fix = det[0];
    } else if (known && him && !det.length && /^\d+$/.test(rek) && rek.length >= 8 && rek.length <= 18)
      bad.push("Bank " + bank + " tidak punya rekening " + rek.length + " digit");
  }
  if (!atas) bad.push("Pemilik rekening kosong");
  else {
    const m = nameMatch(atas, nama);
    if (m === "beda") bad.push("Nama pemilik tidak sesuai: " + atas + " bukan " + nama);
    else if (m === "mirip") warn.push("Nama pemilik mirip, belum sama persis dengan " + nama);
  }
  return { level: bad.length ? "bad" : warn.length ? "warn" : "ok", bad, warn, det, fix, bank, rek, atas };
}
const bkKey = (nik, tipe) => nik + "|" + tipe;
const TLBL = { REGULER: "Reguler", PHL: "PHL", KERNET: "Kernet" };
function bkMap() {
  if (S._bk && S._bk.m === S.master) return S._bk.map;
  const map = new Map();
  for (const m of S.master) {
    if (!(m.bank || m.rek || m.atas)) continue;
    const o = {};
    for (const k of ["bank", "rek", "atas"]) if (m[k]) o[k] = m[k];
    map.set(bkKey(m.nik, m.tipe), o);
  }
  S._bk = { m: S.master, map };
  return map;
}
const bkInfo = (nik, tipe) => bkMap().get(bkKey(nik, tipe)) || {};
function bkPayees() {
  const seen = new Set(),
    out = [];
  for (const m of [].concat(S._bkR || [], S._bkE || [], S._bkK || [])) {
    const k = bkKey(m.nik, m.tipe);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(m);
  }
  return out;
}
const bkCls = (m) => {
  const l = bankCheck(bkInfo(m.nik, m.tipe), m.nama).level;
  return l === "bad" ? "bk-bad" : l === "warn" ? "bk-warn" : "";
};
function bkStatus(c, nik, tipe) {
  const del =
    c.bank || c.rek || c.atas
      ? `<button class="btn ghost sm" data-act="bk-del" data-nik="${nik}" data-tipe="${tipe}" title="Hapus data rekening orang ini">Hapus</button>`
      : "";
  if (c.level === "ok") return '<span class="chip ok">Siap</span> ' + del;
  return (
    c.bad.map((x) => `<span class="bkm">${esc(x)}</span>`).join("") +
    c.warn.map((x) => `<span class="bkm w">${esc(x)}</span>`).join("") +
    (c.fix
      ? `<button class="btn ghost sm" data-act="bk-fix" data-nik="${nik}" data-tipe="${tipe}" data-v="${esc(c.fix)}">Pakai ${esc(c.fix)}</button>`
      : "") +
    del
  );
}
function bkCells(m) {
  const b = bkInfo(m.nik, m.tipe),
    c = bankCheck(b, m.nama),
    n = m.nik,
    tp = m.tipe;
  const sel = `<select class="bks" data-bk="bank" data-nik="${n}" data-tipe="${tp}"><option value="">— pilih —</option><optgroup label="Bisa diproses (Himbara + BCA)">${ACCEPT.map((x) => `<option ${c.bank === x ? "selected" : ""}>${x}</option>`).join("")}</optgroup><optgroup label="Bank lain (tidak diproses)">${NON_HIMBARA.map((x) => `<option ${c.bank === x ? "selected" : ""}>${x}</option>`).join("")}</optgroup><optgroup label="E-wallet (tidak diproses)">${EWALLET.map((x) => `<option ${c.bank === x ? "selected" : ""}>${x}</option>`).join("")}</optgroup>${c.bank && !BANK_NAMES.includes(c.bank) && !EWALLET.includes(c.bank) ? `<option selected>${esc(c.bank)}</option>` : ""}</select>`;
  return `<td><b>${esc(m.nama)}</b><div class="muted small"><b>${esc(m.tipe || "")}</b>${((o) => (o ? " · juga tercatat " + o.tipe + " (absen dipisah per peran)" : ""))(S.master.find((x) => x.nik === m.nik && x.tipe !== m.tipe))}</div></td><td class="mono">${esc(n)}</td><td>${sel}<span class="sr">${esc(c.bank)}</span></td><td><input class="bki mono" data-bk="rek" data-nik="${n}" data-tipe="${tp}" value="${esc(b.rek || "")}" inputmode="numeric" placeholder="nomor rekening"><span class="sr">${esc(b.rek || "")}</span></td><td><input class="bki" data-bk="atas" data-nik="${n}" data-tipe="${tp}" value="${esc(b.atas || "")}" placeholder="nama pemilik rekening"><span class="sr">${esc(b.atas || "")}</span></td><td class="bks-st">${bkStatus(c, n, tp)}</td>`;
}
const BK_HEAD = ["Nama", "NIK KTP", "Bank", "No. Rekening", "Pemilik Rekening", "Status rekening"];
const bkBar = (tipe) => {
  const n = S.master.filter((m) => m.tipe === tipe && (m.bank || m.rek || m.atas)).length;
  return `<div class="row gap wrapr" style="margin:6px 0"><button class="btn primary sm" data-act="bk-import" data-tipe="${tipe}">Upload rekening ${TLBL[tipe]}</button>${n ? `<button class="btn ghost sm danger" data-act="bk-delall" data-tipe="${tipe}">Hapus semua rekening ${TLBL[tipe]} (${n})</button>` : ""}<span class="muted small">hanya berlaku untuk ${esc(window.__W.LBL)} \u00b7 ${TLBL[tipe]}</span></div>`;
};
const bkRow = (m) => `<tr class="${bkCls(m)}" data-bknik="${bkKey(m.nik, m.tipe)}">${bkCells(m)}`;
function bkPanel(){
  const ps=bkPayees(),st={ok:0,warn:0,bad:0};let fx=0,nh=0;const grp={ok:[],warn:[],bad:[],nh:[]};
  for(const m of ps){const c=bankCheck(bkInfo(m.nik,m.tipe),m.nama);st[c.level]++;grp[c.level].push([m,c]);if(c.fix)fx++;if(c.bank&&!ACCEPT.includes(c.bank)){nh++;grp.nh.push([m,c])}}
  const F0=S.bkF||'',FT={ok:'Siap diproses',warn:'Perlu dicek',bad:'Belum bisa diproses',nh:'Bank/e-wallet tidak diterima'};
  const chip=(k,n,cls)=>`<button class="chip ${cls} chipbtn ${F0===k?'on':''}" data-act="bk-f" data-v="${k}" aria-pressed="${F0===k}" title="Klik untuk menampilkan daftarnya">${n} ${({ok:'siap',warn:'perlu dicek',bad:'belum bisa diproses',nh:'bank/e-wallet tidak diterima'})[k]}</button>`;
  const lst=F0&&grp[F0]?(a=>`<div class="note" style="margin-top:10px"><div class="row between wrapr"><b>${FT[F0]}: ${a.length} orang</b><button class="lnk" data-act="bk-f" data-v="${F0}">Tutup daftar</button></div><p class="muted small" style="margin:4px 0">Untuk mengubah, isi langsung di tabel jabatan di bawah (atau gunakan tombol Upload rekening di tabel itu).</p><div class="tw" style="max-height:420px;overflow:auto"><table class="t"><thead><tr><th>No</th><th>Nama</th><th>Jabatan</th><th>NIK KTP</th><th>Bank</th><th>No. rekening</th><th>Pemilik rekening</th><th>Keterangan</th></tr></thead><tbody>${a.sort((x,y)=>x[0].nama.localeCompare(y[0].nama)).map(([m,c],i)=>`<tr><td>${i+1}</td><td><b>${esc(m.nama)}</b></td><td>${esc(TLBL[m.tipe]||m.tipe)}</td><td class="mono">${esc(m.nik)}</td><td>${esc(c.bank||'-')}</td><td class="mono">${esc(c.rek||'-')}</td><td>${esc(c.atas||'-')}</td><td class="small">${c.level==='ok'?'Siap':esc(c.bad.concat(c.warn).join('; '))}</td></tr>`).join('')}</tbody></table></div></div>`)(grp[F0].slice()):'';
  const r=S.bkReport,pv=S.bkPreview,withData=S.master.filter(m=>m.bank||m.rek||m.atas).length;
  const pvH=pv?`<div class="note" style="margin-top:10px;border-color:#c98a00"><b>Pratinjau: ${esc(pv.file)}</b> (belum disimpan)<br>Hanya untuk <b>${esc(window.__W.LBL)} \u00b7 ${esc(TLBL[pv.tipe]||pv.tipe)}</b>. Proyek dan jabatan lain tidak berubah. Dicocokkan hanya lewat NIK KTP. Akan diterapkan ke <b>${pv.n}</b> karyawan (${pv.fresh} baru, ${pv.chg} mengubah data lama, ${pv.same} sama persis).${pv.badnik.length?`<br>Dilewati karena NIK bukan 16 digit (${pv.badnik.length}): ${pv.badnik.slice(0,15).map(esc).join('; ')}${pv.badnik.length>15?' …':''}`:''}${pv.unm.length?`<br>Dilewati karena NIK tidak ada di daftar ${esc(TLBL[pv.tipe]||pv.tipe)} proyek ini (${pv.unm.length}): ${pv.unm.slice(0,15).map(esc).join('; ')}${pv.unm.length>15?' …':''}`:''}${pv.corr.length?`<br>Bank dikoreksi dari jumlah digit: ${pv.corr.length} orang`:''}${pv.ex.length?`<br>Contoh perubahan: ${pv.ex.map(esc).join('; ')}`:''}<div class="row gap" style="margin-top:8px"><button class="btn primary" data-act="bk-save">Simpan ${pv.n} rekening</button><button class="btn ghost" data-act="bk-cancel">Batal, jangan simpan</button></div></div>`:'';
  const rep0=r?`<div class="note" style="margin-top:10px"><b>${esc(r.file)}</b>: ${r.upd} karyawan diperbarui dari ${r.total} baris.${r.corr.length?`<br>Bank dikoreksi otomatis dari jumlah digit (${r.corr.length}): ${r.corr.slice(0,25).map(x=>esc(x.nama)+' '+esc(x.from||'(kosong)')+' → '+esc(x.to)).join('; ')}${r.corr.length>25?' …':''}`:''}${r.unm.length?`<br>Tidak ditemukan di data karyawan (${r.unm.length}): ${r.unm.slice(0,25).map(x=>esc(x)).join('; ')}${r.unm.length>25?' …':''}`:''} <button class="lnk" data-act="bk-report-x">Tutup</button></div>`:'';
  return `<section class="card" id="bkPanel"><div class="row between wrapr"><h2>Data rekening gaji</h2><div class="row gap wrapr">${chip('ok',st.ok,'ok')}${st.warn?chip('warn',st.warn,'warn'):''}${st.bad?chip('bad',st.bad,'err'):''}${nh?chip('nh',nh,'err'):''}</div></div>
  <p class="muted small">Yang diterima untuk diproses: <b>bank Himbara</b> (BRI, BNI, Mandiri, BTN, BSI) dan <b>BCA</b>. Bank lain dan <b>e-wallet</b> (DANA, OVO, GoPay, ShopeePay, LinkAja) tidak bisa diproses perusahaan. Baris <b style="color:#c0392b">merah</b> berarti data kurang, tidak sesuai, atau bank/e-wallet tidak diterima. Bank dicek dari jumlah digit nomor rekening, dan nama pemilik dicocokkan dengan nama karyawan. Isi langsung di tabel, atau gunakan tombol <b>Upload rekening</b> di atas tiap tabel jabatan (kolom NIK, Nama, Bank, No Rekening, Pemilik Rekening). Upload hanya berlaku untuk proyek dan jabatan itu saja.</p>
  <div class="row gap wrapr"><input type="file" id="bkFile" accept=".xlsx,.xlsm,.csv,.txt" hidden><button class="btn ghost" data-act="bk-export">Unduh daftar rekening</button><button class="btn ghost" data-act="bk-backup">Unduh cadangan semua data</button>${fx?`<button class="btn ghost" data-act="bk-autofix">Perbaiki ${fx} bank sesuai digit</button>`:''}</div>${lst}${pvH}${rep0}${S.bkLast?`<div class="row gap wrapr" style="margin-top:8px"><button class="btn ghost" data-act="bk-undo">Batalkan ${esc(S.bkLast.label)} (${S.bkLast.n} karyawan)</button></div>`:''}</section>`;
}
async function patchBank(map) {
  if (!S.master.length) throw new Error("Data karyawan belum termuat, perubahan dibatalkan.");
  const list = clone(S.master),
    before = list.length;
  let n = 0;
  for (const m of list) {
    const p = map[bkKey(m.nik, m.tipe)];
    if (!p) continue;
    n++;
    for (const k of Object.keys(p)) {
      if (p[k] === "" || p[k] == null) delete m[k];
      else m[k] = p[k];
    }
  }
  if (!n) return 0;
  if (list.length !== before) throw new Error("Jumlah karyawan berubah, perubahan dibatalkan.");
  await save("master", "all", { list });
  S.master = list;
  S._bk = null;
  return n;
}
async function bkPropagate(map) {
  const W2 = window.__W;
  if (!W2 || !W2.real) return { ws: 0, n: 0 };
  const pfs = new Set(["", "sub_", "sub_pagi_"]);
  try {
    for (const p of typeof PL !== "undefined" ? PL : []) pfs.add(wsPrefix(p.gw, p.site != null ? p.site : legacySite(p)));
  } catch (e) {}
  pfs.delete(W2.PF || "");
  let ws = 0,
    tot = 0;
  const niks = Object.keys(map);
  for (const pf of pfs) {
    const ts = window.__wrap(W2.real, pf);
    let d;
    try {
      d = await ts.get("master", "all");
    } catch (e) {
      continue;
    }
    if (!d || !Array.isArray(d.list) || !d.list.length) continue;
    const list = clone(d.list),
      before = list.length;
    let c = 0;
    for (const m of list) {
      const p = map[m.nik];
      if (!p) continue;
      let ch = false;
      for (const k of Object.keys(p)) {
        const v = p[k];
        if (v === "" || v == null) {
          if (k in m) {
            delete m[k];
            ch = true;
          }
        } else if (m[k] !== v) {
          m[k] = v;
          ch = true;
        }
      }
      if (ch) c++;
    }
    if (!c || list.length !== before) continue;
    await ts.set("master", "all", { list });
    ws++;
    tot += c;
  }
  return { ws, n: tot };
}
function refreshBk(nik, tipe) {
  const m = S.master.find((x) => x.nik === nik && x.tipe === tipe);
  if (!m) return;
  const b = bkInfo(nik, tipe),
    c = bankCheck(b, m.nama),
    ae = document.activeElement;
  $$('tr[data-bknik="' + bkKey(nik, tipe) + '"]').forEach((tr) => {
    tr.className = bkCls(m);
    const sel = tr.querySelector('select[data-bk="bank"]');
    if (sel && sel !== ae) {
      if (c.bank && !BANK_NAMES.includes(c.bank) && ![...sel.options].some((o) => o.value === c.bank)) sel.add(new Option(c.bank, c.bank));
      sel.value = c.bank || "";
    }
    tr.querySelectorAll("input[data-bk]").forEach((i) => {
      const v = b[i.dataset.bk] || "";
      if (i !== ae) i.value = v;
      const sr = i.nextElementSibling;
      if (sr) sr.textContent = v;
    });
    const bs = sel && sel.nextElementSibling;
    if (bs) bs.textContent = c.bank || "";
    const st = tr.querySelector(".bks-st");
    if (st) st.innerHTML = bkStatus(c, nik, tipe);
  });
  const p = $("#bkPanel");
  if (p) p.outerHTML = bkPanel();
}
async function editBk(t) {
  const nik = t.dataset.nik,
    tipe = t.dataset.tipe,
    f = t.dataset.bk,
    v = t.value,
    patch = {};
  if (f === "bank") patch.bank = bankAlias(v);
  else if (f === "rek") {
    patch.rek = String(v).replace(/[\s.\-']/g, "");
    const d = detectBank(patch.rek);
    if (!bkInfo(nik, tipe).bank && /^\d+$/.test(patch.rek) && d.length === 1 && ACCEPT.includes(d[0])) patch.bank = d[0];
  } else patch.atas = String(v).toUpperCase().replace(/\s+/g, " ").trim();
  try {
    await patchBank({ [bkKey(nik, tipe)]: patch });
    refreshBk(nik, tipe);
  } catch (e) {
    toast("Gagal menyimpan rekening: " + ((e && e.message) || e));
  }
}
async function bkAutofix() {
  const map = {};
  let n = 0;
  for (const m of bkPayees()) {
    const c = bankCheck(bkInfo(m.nik, m.tipe), m.nama);
    if (c.fix) {
      map[bkKey(m.nik, m.tipe)] = { bank: c.fix };
      n++;
    }
  }
  if (!n) return;
  try {
    await patchBank(map);
    toast(n + " bank diperbaiki sesuai jumlah digit rekening.");
    render();
  } catch (e) {
    toast("Gagal: " + ((e && e.message) || e));
  }
}
function bkParse(text) {
  const clean = (x) =>
    String(x == null ? "" : x)
      .replace(/^[\s'"]+|[\s"]+$/g, "")
      .trim();
  const rows = String(text || "")
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => (l.includes("\t") ? l.split("\t") : l.includes(";") ? l.split(";") : l.split(",")).map(clean));
  const col = {};
  let h = -1;
  for (let i = 0; i < Math.min(rows.length, 25) && h < 0; i++) {
    const c = {};
    rows[i].forEach((x, j) => {
      const u = x.toUpperCase();
      if (!u) return;
      if (/(PEMILIK|ATAS NAMA|^A\/?N\b|NAMA (DI )?REK|NAMA PEMILIK)/.test(u)) c.atas = c.atas ?? j;
      else if (/BANK/.test(u)) c.bank = c.bank ?? j;
      else if (/(REKENING|^REK\b|NO\.? ?REK|ACCOUNT|^NOREK)/.test(u)) c.rek = c.rek ?? j;
      else if (/^NIK/.test(u) || /KTP/.test(u)) c.nik = c.nik ?? j;
      else if (/^NAMA/.test(u)) c.nama = c.nama ?? j;
    });
    if (c.rek != null && (c.nik != null || c.nama != null)) {
      Object.assign(col, c);
      h = i;
    }
  }
  const out = [];
  for (let i = h + 1; i < rows.length; i++) {
    const r = rows[i];
    let o;
    if (h >= 0) {
      o = {
        nik: String(r[col.nik] || "").replace(/\D/g, ""),
        nama: r[col.nama] || "",
        bank: r[col.bank] || "",
        rek: String(r[col.rek] || "").replace(/[\s.\-']/g, ""),
        atas: r[col.atas] || "",
      };
    } else {
      o = { nik: "", nama: "", bank: "", rek: "", atas: "" };
      const names = [];
      for (const x of r) {
        const d = x.replace(/[\s.\-']/g, "");
        if (!o.nik && /^\d{16}$/.test(d)) {
          o.nik = d;
          continue;
        }
        if (/^\d{8,18}$/.test(d) && !o.rek) {
          o.rek = d;
          continue;
        }
        if (!o.bank && BANK_NAMES.includes(bankAlias(x))) {
          o.bank = bankAlias(x);
          continue;
        }
        if (/[A-Za-z]{3}/.test(x) && !/^\d/.test(x)) names.push(x);
      }
      o.nama = names[0] || "";
      o.atas = names[1] || "";
    }
    if (/^(NAMA|NAMA KARYAWAN)$/i.test(o.nama) && !o.nik) continue;
    if (o.nik || o.nama) out.push(o);
  }
  return { rows: out, header: h >= 0 };
}
const bkSnap = (map) => {
  const o = {};
  for (const m of S.master) {
    const k = bkKey(m.nik, m.tipe);
    if (map[k]) o[k] = { bank: m.bank || "", rek: m.rek || "", atas: m.atas || "" };
  }
  return o;
};
async function importRek(f, tipe) {
  tipe = tipe || S._impTipe;
  if (!tipe) {
    toast("Pilih tombol Upload rekening di tabel jabatan yang dituju (Reguler, PHL, atau Kernet).");
    return;
  }
  try {
    toast("Membaca " + f.name + "\u2026");
    const text = await readFile(f),
      P = bkParse(text);
    if (!P.rows.length) {
      toast("Tidak ada data rekening yang terbaca. Pastikan ada kolom NIK KTP dan No Rekening.");
      return;
    }
    const byNik = new Map();
    for (const m of S.master) if (m.tipe === tipe && !byNik.has(m.nik)) byNik.set(m.nik, m);
    const map = {},
      corr = [],
      unm = [],
      badnik = [];
    let total = 0;
    for (const o of P.rows) {
      if (!(o.bank || o.rek || o.atas)) continue;
      total++;
      if (!/^\d{16}$/.test(o.nik || "")) {
        badnik.push((o.nama || "(tanpa nama)") + " [" + (o.nik || "NIK kosong") + "]");
        continue;
      }
      const m = byNik.get(o.nik);
      if (!m) {
        unm.push((o.nama || "(tanpa nama)") + " (" + o.nik + ")");
        continue;
      }
      const key = bkKey(m.nik, tipe),
        p = map[key] || {};
      let bank = bankAlias(o.bank);
      const rek = o.rek;
      const d = /^\d{8,18}$/.test(rek) ? detectBank(rek) : [],
        cur = bank || bkInfo(m.nik, tipe).bank || "";
      if (
        rek &&
        d.length === 1 &&
        ACCEPT.includes(d[0]) &&
        (!cur || (BANK_NAMES.includes(bankAlias(cur)) && !d.includes(bankAlias(cur))))
      ) {
        corr.push({ nama: m.nama, from: bankAlias(cur), to: d[0] });
        bank = d[0];
      }
      if (bank) p.bank = bank;
      if (rek) p.rek = rek;
      if (o.atas) p.atas = o.atas.toUpperCase().replace(/\s+/g, " ").trim();
      map[key] = p;
    }
    let fresh = 0,
      chg = 0,
      same = 0;
    const ex = [];
    for (const key of Object.keys(map)) {
      const [nik] = key.split("|"),
        cur = bkInfo(nik, tipe),
        p = map[key],
        had = cur.bank || cur.rek || cur.atas;
      const diff = Object.keys(p).some((k) => (cur[k] || "") !== p[k]);
      if (!diff) same++;
      else if (had) {
        chg++;
        if (ex.length < 5) ex.push(byNik.get(nik).nama + ": " + (cur.rek || "-") + " \u2192 " + (p.rek || cur.rek || "-"));
      } else fresh++;
    }
    const n = Object.keys(map).length;
    if (!n) {
      S.bkReport = { file: f.name, total, upd: 0, corr, unm, badnik, scope: tipe };
      S.bkPreview = null;
      toast("Tidak ada baris yang NIK-nya cocok dengan daftar " + (TLBL[tipe] || tipe) + " di proyek ini.");
      render();
      return;
    }
    S.bkPreview = { file: f.name, map, n, fresh, chg, same, badnik, unm, corr, ex, total, tipe };
    toast("Pratinjau siap. Tekan Simpan untuk menerapkan, atau Batal.");
    render();
  } catch (e) {
    toast("Gagal membaca Excel: " + ((e && e.message) || e));
  }
}
async function bkSavePreview() {
  const pv = S.bkPreview;
  if (!pv) return;
  try {
    const snap = bkSnap(pv.map);
    const upd = await patchBank(pv.map);
    S.bkLast = { label: "import terakhir", n: upd, snap };
    S.bkPreview = null;
    S.bkReport = { file: pv.file, total: pv.total, upd, corr: pv.corr, unm: pv.unm.concat(pv.badnik) };
    toast(
      upd +
        " rekening disimpan dari " +
        pv.file +
        "." +
        (S._bkProp && S._bkProp.ws ? " Ikut diperbarui di " + S._bkProp.ws + " proyek lain (" + S._bkProp.n + " data)." : ""),
    );
    render();
  } catch (e) {
    toast("Gagal menyimpan: " + ((e && e.message) || e));
  }
}
async function bkUndo() {
  const L = S.bkLast;
  if (!L) return;
  try {
    const map = {};
    for (const k of Object.keys(L.snap)) map[k] = L.snap[k];
    await patchBank(map);
    S.bkLast = null;
    S.bkReport = null;
    toast("Dikembalikan ke data rekening sebelumnya (" + Object.keys(map).length + " karyawan).");
    render();
  } catch (e) {
    toast("Gagal membatalkan: " + ((e && e.message) || e));
  }
}
async function bkDelete(keys, all, tipe) {
  const map = {};
  for (const n of keys) map[n] = { bank: "", rek: "", atas: "" };
  try {
    const snap = bkSnap(map);
    const k = await patchBank(map);
    S.bkLast = { label: all ? "hapus semua rekening " + (TLBL[tipe] || "") : "hapus rekening", n: k, snap };
    S.bkPreview = null;
    toast(k + " data rekening dihapus. Bisa dibatalkan dengan tombol di panel.");
    render();
  } catch (e) {
    toast("Gagal menghapus: " + ((e && e.message) || e));
  }
}
function bkDeleteAll(tipe) {
  const keys = S.master.filter((m) => m.tipe === tipe && (m.bank || m.rek || m.atas)).map((m) => bkKey(m.nik, m.tipe));
  if (!keys.length) return;
  const arm = tipe + keys.length;
  if (S._delAllArm !== arm) {
    S._delAllArm = arm;
    toast(
      "Tekan sekali lagi untuk menghapus " +
        keys.length +
        " data rekening " +
        (TLBL[tipe] || tipe) +
        " di proyek ini. Absen tidak ikut terhapus, proyek lain tidak berubah.",
    );
    setTimeout(() => {
      S._delAllArm = "";
    }, 6000);
    return;
  }
  S._delAllArm = "";
  bkDelete(keys, true, tipe);
}
async function exportRek() {
  if (!window.ExcelJS || !DL) {
    toast("Unduhan belum tersedia di tampilan ini.");
    return;
  }
  try {
    const wb = new ExcelJS.Workbook(),
      ps = bkPayees()
        .slice()
        .sort((a, b) => a.nama.localeCompare(b.nama));
    const mk = (name, list) => {
      const ws = wb.addWorksheet(name);
      [20, 34, 16, 22, 34, 70, 12].forEach((w, i) => {
        ws.getColumn(i + 1).width = w;
      });
      ws.addRow(["NIK KTP", "NAMA", "BANK", "NO REKENING", "PEMILIK REKENING", "STATUS", "JABATAN"]);
      for (let i = 1; i <= 7; i++) {
        const c = ws.getRow(1).getCell(i);
        c.font = { name: "Arial", bold: true, color: { argb: "FFFFFFFF" } };
        c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F4E3D" } };
      }
      list.forEach((m, k) => {
        const b = bkInfo(m.nik, m.tipe),
          c = bankCheck(b, m.nama),
          n = k + 2;
        ws.addRow([
          m.nik,
          m.nama,
          c.bank,
          c.rek,
          b.atas || "",
          c.level === "ok" ? "Siap diproses" : c.bad.concat(c.warn).join("; "),
          TLBL[m.tipe] || m.tipe,
        ]);
        for (let i = 1; i <= 7; i++) {
          const x = ws.getRow(n).getCell(i);
          x.font = { name: "Arial", size: 10 };
          if (i === 1 || i === 4) x.numFmt = "@";
          if (c.level !== "ok")
            x.fill = { type: "pattern", pattern: "solid", fgColor: { argb: c.level === "bad" ? "FFFDE2DE" : "FFFFF3D1" } };
        }
        ws.getRow(n).getCell(3).dataValidation = { type: "list", allowBlank: true, formulae: ['"' + ACCEPT.join(",") + '"'] };
      });
      ws.views = [{ state: "frozen", ySplit: 1 }];
      return ws;
    };
    const okL = ps.filter((m) => bankCheck(bkInfo(m.nik, m.tipe), m.nama).level === "ok"),
      noL = ps.filter((m) => bankCheck(bkInfo(m.nik, m.tipe), m.nama).level !== "ok");
    mk("SIAP DIPROSES", okL);
    mk("PERLU DIPERBAIKI", noL);
    const buf = await wb.xlsx.writeBuffer(),
      name = `DAFTAR REKENING ${window.__W.LBL} ${MONTHS[+S.month.slice(5) - 1].toUpperCase()} ${S.month.slice(0, 4)}.xlsx`;
    await DL.save({ filename: name, data: new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }) });
    toast("File siap: " + name + " (" + okL.length + " siap, " + noL.length + " perlu diperbaiki)");
  } catch (e) {
    if (!e || e.code !== "declined") toast("Gagal membuat file: " + ((e && e.message) || e));
  }
}
async function backupAll() {
  if (!DL) {
    toast("Unduhan belum tersedia di tampilan ini.");
    return;
  }
  try {
    toast("Menyiapkan cadangan…");
    const absen = {};
    for (const mo of S.months) {
      const d = await ensureMonth(mo);
      absen[mo] = d;
    }
    const data = { app: "Absensi Salary Invoice", proyek: window.__W.LBL, dibuat: new Date().toISOString(), master: S.master, absen };
    await DL.save({
      filename: `CADANGAN ${window.__W.LBL} ${todayStr()}.json`,
      data: new Blob([JSON.stringify(data)], { type: "application/json" }),
    });
    toast("Cadangan tersimpan: " + S.master.length + " karyawan, " + S.months.length + " bulan absen.");
  } catch (e) {
    if (!e || e.code !== "declined") toast("Gagal membuat cadangan: " + ((e && e.message) || e));
  }
}
document.addEventListener("change", (e) => {
  const t = e.target;
  if (!t) return;
  if (t.id === "bkFile") {
    const f = t.files && t.files[0];
    t.value = "";
    if (f) importRek(f, S._impTipe);
    return;
  }
  if (t.dataset && t.dataset.bk) editBk(t);
});
function viewGaji() {
  const R = calcReg(),
    E = calcEv();
  S._bkR = R.rows.map((r) => r.m);
  S._bkE = E.rows.map((r) => r.m);
  const tb = (h, b, f) =>
    `<div class="tw tall"><table class="t"><thead><tr>${h.map((x) => `<th class="${BK_HEAD.includes(x) ? "" : "num"}">${x}</th>`).join("")}</tr></thead><tbody>${b}</tbody><tfoot><tr>${f}</tr></tfoot></table></div>`;
  const reg = tb(
    BK_HEAD.concat(["Tier", "HK biasa", "HK 7-9", "HK 10-13", "Upah", "KPI", "JKK+JKM", "Denda QC", "Subtotal"]),
    R.rows
      .map(
        (r) =>
          `${bkRow(r.m)}<td class="num">${r.m.tier || "A?"}</td><td class="num">${r.h0}</td><td class="num">${r.h1}</td><td class="num">${r.h2}</td><td class="num">${nf(r.o0 + r.o1 + r.o2)}</td><td class="num">${nf(r.k + r.lem)}</td><td class="num">${nf(r.jkk + r.jkm)}</td><td class="num">${nf(Math.round(r.den))}</td><td class="num"><b>${nf(Math.round(r.sub))}</b></td></tr>`,
      )
      .join(""),
    `<td><b>Jumlah</b></td><td></td><td></td><td></td><td></td><td></td><td></td><td class="num">${nf(sumA(R.rows, "h0"))}</td><td class="num">${nf(sumA(R.rows, "h1"))}</td><td class="num">${nf(sumA(R.rows, "h2"))}</td><td class="num">${nf(R.O0 + R.O1 + R.O2)}</td><td class="num">${nf(R.AL)}</td><td class="num">${nf(R.JKK + R.JKM)}</td><td class="num">${nf(Math.round(R.DEN))}</td><td class="num"><b>${nf(Math.round(R.base))}</b></td>`,
  );
  const ev = tb(
    BK_HEAD.concat(["Malam biasa", "Malam " + E.C.p1.join("-"), "Malam " + E.C.p2.join("-"), "Pagi", "Upah", "Bonus (info)"]),
    E.rows
      .map(
        (r) =>
          `${bkRow(r.m)}<td class="num">${r.b}</td><td class="num">${r.p1}</td><td class="num">${r.p2}</td><td class="num">${r.g1 + r.g2 + r.gb}</td><td class="num">${nf(r.o0 + r.o1 + r.o2 + r.og)}</td><td class="num">${nf(r.bonus)}</td></tr>`,
      )
      .join(""),
    `<td><b>Jumlah</b></td><td></td><td></td><td></td><td></td><td></td><td class="num">${nf(sumA(E.rows, "b"))}</td><td class="num">${nf(sumA(E.rows, "p1"))}</td><td class="num">${nf(sumA(E.rows, "p2"))}</td><td class="num">${nf(sumA(E.rows, "g2") + sumA(E.rows, "gb"))}</td><td class="num">${nf(E.O0 + E.O1 + E.O2 + E.OG)}</td><td class="num">${nf(E.BON)}</td>`,
  );
  return `${wBadge()}${adjNote()}${bkPanel()}<section class="card"><h2>Salary reguler, ${mLabel(S.month)} ${chipTipe("REGULER")}</h2><p class="muted small">Upah = HK x tarif tier. Subtotal = upah + KPI + JKK + JKM − denda (sama dengan kolom SUB TOTAL di Excel).</p>${bkBar("REGULER")}${R.rows.length ? reg : '<p class="muted">Belum ada absen reguler.</p>'}</section>
  <section class="card"><h2>Salary PHL event ${chipTipe("PHL")}</h2>${bkBar("PHL")}${E.rows.length ? ev : '<p class="muted">Belum ada absen PHL.</p>'}</section>`;
}
function invBox(title, lines, o, tot) {
  const L = (l, v, b) =>
    `<tr${b ? ' class="sub"' : ""}><td>${esc(l)}</td><td class="num">${v < 0 ? "(" + nf(Math.round(-v)) + ")" : nf(Math.round(v))}</td></tr>`;
  return `<section class="card inv"><h2>${title}</h2><div class="tw"><table class="t"><thead><tr><th>Keterangan</th><th class="num">Jumlah (Rp)</th></tr></thead><tbody>${lines.map((l) => L(l[0], l[1])).join("")}${L("Management Fee " + o.x.fee + "%", o.fee)}${L("Subtotal", o.sub, 1)}${L("PPN " + o.x.ppn + "%", o.ppn)}${L("PPh 23 (" + o.x.pph + "% dari fee)", o.pph)}<tr class="grand"><td><b>Total tagihan</b></td><td class="num"><b>${rp(o.total)}</b></td></tr></tbody></table></div><p class="small"><i>Terbilang: ${esc(terbilang(Math.round(o.total)))} rupiah</i></p></section>`;
}
function viewInvoice() {
  const R = calcReg(),
    E = calcEv(),
    x = R.x,
    [a, b] = x.p1,
    [c, d] = x.p2;
  return `${wBadge()}${invBox(
    "Invoice Reguler, " + mLabel(S.month),
    [
      ["Biaya tenaga kerja bongkar muat", R.O0],
      ["Peakseason (" + a + "-" + b + ")", R.O1],
      ["Peakseason (" + c + "-" + d + ")", R.O2],
      ["BPJS Ketenagakerjaan (JKK)", R.JKK],
      ["BPJS Ketenagakerjaan (JKM)", R.JKM],
      ["Allowance (KPI)", R.AL],
      ["Deduction (denda QC)", -R.DEN],
    ],
    R,
  )}
  ${invBox(
    "Invoice Event, " + mLabel(S.month),
    evLines(E).concat(x.bonusInv ? [["Bonus event", E.BON]] : []),
    E,
  )}`;
}
function viewKpi() {
  const d = mDoc(),
    pool = d.pool || [],
    kp = d.kpi || {},
    pp = dendaPP();
  return `<section class="card"><h2>Denda QC, ${mLabel(S.month)}</h2><p class="muted small">Meniru sheet DENDA QC: total semua kategori denda dibagi total pax terbobot (D12) = denda per orang. Tiap karyawan reguler yang hadir kena nilai yang sama. Denda khusus per orang masukkan di tab Denda &amp; Lembur.</p>
  <form id="poolForm"><label class="field"><span>Kategori denda, satu per baris: Nama ; Nominal (contoh: Denda PBTM ; 20080000)</span><textarea name="pool" rows="5">${esc(pool.map((p) => p.k + " ; " + p.v).join("\n"))}</textarea></label>
  <div class="row gap wrapr" style="margin-top:8px"><label class="field"><span>Total pax terbobot (sel D12)</span><input name="pax" inputmode="numeric" value="${d.pax || ""}"></label><button class="btn primary" type="submit">Simpan denda QC</button><span class="chip ${pp ? "ok" : "warn"}">Denda per orang: ${rp(pp)}</span></div></form></section>
  <section class="card"><h2>KPI per karyawan</h2><p class="muted small">Tempel atau unggah: NIK atau nama ; nominal KPI (hasil dari sheet KPI BM + KPI Leader). Yang namanya tidak cocok masuk Peringatan.</p>
  <form id="kpiForm"><label class="field"><textarea name="kpi" rows="6" placeholder="3524032507060001 ; 118000&#10;DODIK PURWANTO ; 134000"></textarea></label><div class="row gap wrapr" style="margin-top:8px"><button class="btn primary" type="submit">Simpan KPI</button><label class="btn ghost" for="kpiFile">Unggah Excel KPI</label><input type="file" id="kpiFile" accept=".xlsx,.xlsm,.csv,.txt" hidden><span class="chip ok">${Object.keys(kp).length} orang, total ${rp(Object.values(kp).reduce((a, b) => a + b, 0))}</span></div></form></section>`;
}
function parseKpi(lines) {
  const idx = buildIndex(S.master),
    kpi = {},
    bad = [];
  for (const L of lines) {
    const t = L.map((x) => String(x).trim()).filter(Boolean);
    if (t.length < 2) continue;
    let nik = "",
      nm = "",
      amt = null;
    for (const k of t) {
      const n = nikClean(k);
      if (isNik(n)) {
        nik = n;
        continue;
      }
      if (/[A-Za-z]{2,}/.test(k) && !/^(rp|nik|nama|kpi|nominal)/i.test(k)) {
        nm = nm || k;
        continue;
      }
      if (/\d/.test(k)) {
        const a = parseAmt(k);
        if (a.v) amt = a;
      }
    }
    if (!amt) continue;
    let m = nik && idx.byNik.get(nik);
    if (!m && nm) {
      const c = idx.byName.get(normName(nm)) || [];
      if (c.length === 1) m = c[0];
      else bad.push({ raw: t.join(" ; "), why: c.length ? "nama kembar" : "nama tidak ditemukan" });
    }
    if (!m && !nm && nik) bad.push({ raw: t.join(" ; "), why: "NIK belum terdaftar" });
    if (m) {
      if (kpi[m.nik]) bad.push({ raw: t.join(" ; "), why: "duplikat, nilai terakhir dipakai" });
      kpi[m.nik] = amt.v;
      if (!amt.ok) bad.push({ raw: t.join(" ; "), why: "format nominal meragukan" });
    }
  }
  return { kpi, bad };
}
async function saveKpi(lines) {
  const r = parseKpi(lines),
    doc = await adjDoc();
  doc.kpi = r.kpi;
  doc.kpiBad = r.bad;
  await saveDoc(doc);
  toast(Object.keys(r.kpi).length + " KPI tersimpan" + (r.bad.length ? ", " + r.bad.length + " perlu dicek." : "."));
}
document.addEventListener(
  "submit",
  (e) => {
    const f = e.target;
    if (f.id === "poolForm") {
      e.preventDefault();
      const pool = f.pool.value
        .split(/\n/)
        .map((l) => l.split(/;|\t/))
        .filter((a) => a.length > 1)
        .map((a) => ({ k: a[0].trim(), v: parseAmt(a[1]).v }))
        .filter((p) => p.v > 0);
      adjDoc()
        .then((doc) => {
          doc.pool = pool;
          doc.pax = +String(f.pax.value).replace(/\D/g, "") || 0;
          return saveDoc(doc);
        })
        .then(() => toast("Denda QC tersimpan."));
    } else if (f.id === "kpiForm") {
      e.preventDefault();
      saveKpi(f.kpi.value.split(/\n/).map((l) => l.split(/;|\t/)));
    } else if (f.id === "xForm") {
      e.preventDefault();
      const c = clone(S.cfg),
        x = clone(c.x || {}),
        setP = (o, p, v) => {
          const k = p.split(".");
          let t = o;
          k.slice(0, -1).forEach((q) => (t = t[q] = t[q] || {}));
          t[k[k.length - 1]] = v;
        };
      f.querySelectorAll("input[name]").forEach((i) => {
        const v = i.type === "checkbox" ? i.checked : i.dataset.t === "s" ? i.value.trim() : +String(i.value).replace(",", ".") || 0;
        setP(x, i.name, v);
      });
      x.p1 = [x.p1a, x.p1b];
      x.p2 = [x.p2a, x.p2b];
      delete x.p1a;
      delete x.p1b;
      delete x.p2a;
      delete x.p2b;
      c.x = x;
      save("config", "tarif", c).then(() => {
        S.cfg = c;
        render();
        toast("Setelan perhitungan tersimpan.");
      });
    }
  },
  true,
);
document.addEventListener("change", (e) => {
  const t = e.target;
  if (t.id === "kpiFile") {
    const f = t.files && t.files[0];
    if (f)
      readSheets(f)
        .then((rows) => saveKpi(rows.map((r) => r.cells)))
        .catch((er) => toast("Gagal membaca: " + er.message));
    t.value = "";
  }
});
const viewSetelanOld = viewSetelan;
viewSetelan = function () {
  const x = X(),
    n = (nm, l, v, s) =>
      `<label class="field"><span>${l}</span><input name="${nm}" ${s ? 'data-t="s"' : 'inputmode="decimal"'} value="${esc(v)}"></label>`;
  return (
    viewSetelanOld() +
    `<form id="xForm"><fieldset class="card"><legend>Rumus invoice (dari template Excel)</legend><div class="grid">
  ${["A", "B"].map((t) => n("tier." + t + ".b", "Tier " + t + ": tarif biasa", x.tier[t].b) + n("tier." + t + ".p1", "Tier " + t + ": peak 1", x.tier[t].p1) + n("tier." + t + ".p2", "Tier " + t + ": peak 2", x.tier[t].p2)).join("")}
  ${n("ev.b", "Event malam: biasa", x.ev.b) + n("ev.p1", "Event malam: peak 1", x.ev.p1) + n("ev.p2", "Event malam: peak 2", x.ev.p2) + n("ev.pg", "Event pagi", x.ev.pg) + n("ev.bonus", "Bonus event per hari", x.ev.bonus) + n("ev.from", "Bonus dari tanggal", x.ev.from) + n("ev.to", "Bonus sampai tanggal", x.ev.to)}
  ${n("p1a", "Peak 1 dari tgl", x.p1[0]) + n("p1b", "Peak 1 sampai tgl", x.p1[1]) + n("p2a", "Peak 2 dari tgl", x.p2[0]) + n("p2b", "Peak 2 sampai tgl", x.p2[1]) + n("std", "Standar hari kerja", x.std) + n("fee", "Management fee (%)", x.fee) + n("ppn", "PPN dari fee (%)", x.ppn) + n("pph", "PPh 23 dari fee (%)", x.pph) + n("jkk", "JKK per orang (Rp)", x.jkk) + n("jkm", "JKM per orang (Rp)", x.jkm)}
  ${n("kode", "Kode area", x.kode, 1) + n("pt", "Nama PT tagihan", x.pt, 1) + n("vendor", "Nama vendor (tanda tangan)", x.vendor, 1) + n("dir", "Nama direktur", x.dir, 1) + n("dirJab", "Jabatan", x.dirJab, 1)}
  <label class="check"><input type="checkbox" name="bonusInv" ${x.bonusInv ? "checked" : ""}> Tagihkan bonus event ke invoice (di Excel asli tidak ditagih)</label></div><div class="row"><button class="btn primary" type="submit">Simpan rumus</button></div></fieldset></form>`
  );
};

/* ===== Ekspor Excel: susunan sheet & rumus sama dengan template ===== */
const SH = [
  "NO",
  "Employee ID",
  "Name",
  "Employee Type",
  "Personal ID (KTP)",
  "TAX STATUS",
  "TAX RATE (TER)",
  "POSITION",
  "PLACEMENT",
  "JOIN DATE",
  "RESIGN DATE",
  "DAILY FEE",
  "STANDART HARI KERJA",
  "TOTAL HARI KERJA",
  "TOTAL BASIC SALARY ATTENDANCE",
  "OVERTIME",
  "TUNJANGAN (FIXED ALLOWANCE)",
  "ADDITIONAL INCENTIVE",
  "EQUIPMENT/UNIFORM",
  "JKK",
  "JKM",
  "JHT COMPANY",
  "JHT EMPLOYEE",
  "JP COMPANY",
  "JP EMPLOYEE",
  "BPJS KESEHATAN 4%",
  "BPJS KESEHATAN 1%",
  "INSURANCE",
  "DEDUCTION (BEFORE TAX)",
  "SUB TOTAL",
  "PPh 21",
  "DEDUCTION (AFTER TAX)",
  "SALARY HOLD",
  "TAKE HOME PAY",
  "MANAGEMENT FEE 5.5%",
  "PPN",
  "Pph 23",
  "TOTAL PENGHASILAN",
  "KETERANGAN",
];
const MON = () => MONTHS[+S.month.slice(5) - 1].toUpperCase(),
  YR = () => S.month.slice(0, 4);
const TERG = (p) => (/^(TK\/(0|1)|K\/0)$/.test(p) ? "A" : /^(TK\/(2|3)|K\/(1|2))$/.test(p) ? "B" : p === "K/3" ? "C" : "A");
function absSheet(wb, name, items, kind, rates) {
  const ws = wb.addWorksheet(name),
    x = X(),
    N = daysIn(S.month),
    dc = (d) => colL(10 + d),
    last = dc(N);
  [
    "NO",
    "AREA",
    "NIK KTP",
    "NAMA KARYAWAN",
    "JOIN DATE",
    "RESIGN DATE",
    "PLACEMENT",
    "COST CENTER",
    "NAMA VENDOR",
    "POSISI",
    MON(),
  ].forEach((h, i) => (ws.getCell(1, i + 1).value = h));
  for (let d = 1; d <= N; d++) ws.getCell(2, 10 + d).value = d;
  const hd =
    kind === "reg"
      ? {
          AP: "TOTAL HK",
          AQ: "TOTAL HK DILUAR PEAKSEASON",
          AR: "REGULER COST",
          AS: "PEAKSEASON HK " + x.p1.join("-"),
          AT: "PEAKSEASON COST " + x.p1.join("-"),
          AU: "PEAKSEASON HK " + x.p2.join("-"),
          AV: "PEAKSEASON COST " + x.p2.join("-"),
          AW: "STD MEMENUHI HK",
          AX: "DENDA QC",
          AY: "KPI",
        }
      : {
          AP: "TOTAL HK",
          AQ: "BONUS",
          AS: "TOTAL",
          AT: "TOTAL HK DILUAR PEAKSEASON",
          AU: "PHL EVENT COST",
          AV: "PEAKSEASON HK " + x.p1.join("-"),
          AW: "PEAKSEASON COST " + x.p1.join("-"),
          AX: "PEAKSEASON HK " + x.p2.join("-"),
          AY: "PEAKSEASON COST " + x.p2.join("-"),
        };
  for (const c in hd) ws.getCell(c + "1").value = hd[c];
  if (kind === "reg") {
    ws.getCell("AR2").value = rates[0];
    ws.getCell("AT2").value = rates[1];
    ws.getCell("AV2").value = rates[2];
  } else {
    ws.getCell("AU2").value = rates[0];
    ws.getCell("AW2").value = rates[1];
    ws.getCell("AY2").value = rates[2];
  }
  styleHead(ws.getRow(1), 1, 51);
  const rg = (a, b) => dc(a) + "#:" + dc(b) + "#";
  items.forEach((it, i) => {
    const r = i + 3,
      m = it.m,
      f = (s) => s.replace(/#/g, r),
      set = (c, v) => (ws.getCell(c + r).value = v);
    set("A", i + 1);
    set("B", "SURABAYA");
    set("C", m.nik);
    set("D", m.nama);
    set("E", m.doj ? utcDate(m.doj) : null);
    set("G", x.kode);
    set("H", "Labor Cost - Operational Outsourced");
    set("I", x.vendor);
    set("J", kind === "reg" ? "BONGKAR MUAT" : "BONGKAR MUAT EVENT");
    it.days.forEach((d) => set(dc(d), "H"));
    const all = `K${r}:${last}${r}`,
      p1 = f(rg(x.p1[0], x.p1[1])),
      p2 = f(rg(x.p2[0], x.p2[1]));
    set("AP", { formula: `COUNTIF(${all},"H")` });
    if (kind === "reg") {
      set("AQ", { formula: `AP${r}-AU${r}-AS${r}` });
      set("AR", { formula: `$AR$2*AQ${r}` });
      set("AS", { formula: `COUNTIF(${p1},"H")` });
      set("AT", { formula: `$AT$2*AS${r}` });
      set("AU", { formula: `COUNTIF(${p2},"H")` });
      set("AV", { formula: `AU${r}*$AV$2` });
      set("AW", { formula: `IF(AP${r}<${x.std},0,1)` });
      set("AX", Math.round(it.den * 100) / 100);
      set("AY", it.k);
    } else {
      set("AQ", { formula: `COUNTIF(${f(rg(x.ev.from, x.ev.to))},"H")*${x.ev.bonus}` });
      set("AS", { formula: `AQ${r}` });
      set("AT", { formula: `AP${r}-AV${r}-AX${r}` });
      set("AU", { formula: `$AU$2*AT${r}` });
      set("AV", { formula: `COUNTIF(${p1},"H")` });
      set("AW", { formula: `$AW$2*AV${r}` });
      set("AX", { formula: `COUNTIF(${p2},"H")` });
      set("AY", { formula: `$AY$2*AX${r}` });
    }
  });
  const tr = items.length + 3;
  ws.getCell("A" + tr).value = "TOTAL";
  for (let c = 42; c <= 51; c++) {
    const L = colL(c);
    if (ws.getCell(L + "1").value && !/STD/.test(ws.getCell(L + "1").value))
      ws.getCell(L + tr).value = { formula: `SUM(${L}3:${L}${tr - 1})` };
  }
  ws.getColumn(3).width = 19;
  ws.getColumn(3).numFmt = "@";
  ws.getColumn(4).width = 32;
  ws.views = [{ state: "frozen", xSplit: 4, ySplit: 2 }];
  return ws;
}
function salSheet(wb, name, rows, o) {
  const ws = wb.addWorksheet(name),
    x = X(),
    n = rows.length,
    tr = 8 + n;
  ws.getCell("A1").value = "REKAP GAJI POKOK OUTSOURCE";
  ws.getCell("A2").value = x.pt;
  ws.getCell("A3").value = `CUT OFF PERIODE  1 ${MON()} ${YR()}-${daysIn(S.month)} ${MON()} ${YR()}`;
  ws.getCell("A4").value = "KODE AREA: " + x.kode;
  SH.forEach((h, i) => (ws.getCell(6, i + 1).value = h));
  styleHead(ws.getRow(6), 1, 39);
  rows.forEach((it, i) => {
    const r = 8 + i,
      m = it.m,
      set = (c, v) => (ws.getCell(c + r).value = v),
      fm = (c, s) => set(c, { formula: s.replace(/#/g, r) }),
      pt = m.ptkp || "TK/0";
    set("A", i + 1);
    fm("B", "E#");
    set("C", m.nama);
    set("D", o.tipe);
    set("E", m.nik);
    set("F", pt);
    set("G", TERG(pt));
    set("H", o.pos);
    set("I", x.kode);
    set("J", m.doj ? utcDate(m.doj) : null);
    set("L", it.L);
    set("M", x.std);
    set("N", { formula: o.link(it) });
    fm("O", "L#*N#");
    set("P", o.main ? it.lem || 0 : 0);
    set("S", 0);
    if (o.main) {
      set("R", it.k || 0);
      set("T", it.jkk || 0);
      set("U", it.jkm || 0);
      set("AC", Math.round(it.den * 100) / 100);
    } else set("R", 0);
    fm("AD", "SUM(O#:S#)+(T#+U#+Z#+AB#-AC#)");
    set("AE", 0);
    fm("AH", "SUBTOTAL(109,O#:R#)-(AE#+AF#+W#+AG#+Y#+AA#)");
    fm("AI", "AD#*5.5%");
    fm("AJ", "AI#*11%");
    fm("AK", "-AI#*2%");
    fm("AL", "+AD#+AI#+AJ#+AK#");
    if (o.main && it.hk < x.std) set("AM", "HK TIDAK SESUAI STD");
  });
  ws.getCell("A" + tr).value = "TOTAL";
  for (const c of ["N", "O", "P", "Q", "R", "S", "T", "U", "AC", "AD", "AE", "AH", "AI", "AJ", "AK", "AL"])
    ws.getCell(c + tr).value = { formula: `SUM(${c}8:${c}${tr - 1})` };
  ws.getCell("C" + (tr + 6)).value = "Dibuat Oleh,";
  ws.getCell("AJ" + (tr + 6)).value = "Mengetahui,";
  ws.getCell("AJ" + (tr + 11)).value = x.dir;
  ws.getCell("AJ" + (tr + 12)).value = "Manager Operasional";
  for (let c = 12; c <= 38; c++) ws.getColumn(c).numFmt = "#,##0";
  ws.getColumn(3).width = 30;
  ws.getColumn(5).width = 19;
  ws.getColumn(5).numFmt = "@";
  ws.getColumn(2).numFmt = "@";
  ws.views = [{ state: "frozen", xSplit: 3, ySplit: 7 }];
  return tr;
}
function invSheet(wb, o, ev, T) {
  const ws = wb.addWorksheet("INVOICE"),
    x = X(),
    S2 = (c, v) => (ws.getCell(c).value = v);
  S2("A1", "INVOICE");
  ws.getCell("A1").font = { bold: true, size: 16 };
  S2("A3", "No. Invoice");
  S2("B3", ": ");
  S2("A4", "Tanggal");
  S2("A6", "Kepada Yth :");
  S2("B6", x.pt);
  S2("B7", "Landmark Pluit Tower B9 Lantai 11 RT. 004 RW. 010");
  S2("B8", "Pluit Penjaringan");
  S2("B9", "Kota Adm. Jakarta Utara, DKI Jakarta - 14450");
  S2("A11", "NO.");
  S2("B11", "KETERANGAN");
  S2("C11", "JUMLAH (Rp)");
  styleHead(ws.getRow(11), 1, 3);
  S2("B12", " Project Gateway J&T Cargo Surabaya (" + x.kode + ")");
  const F = (c, s) => S2(c, { formula: s }),
    [a, b] = x.p1,
    [c2, d2] = x.p2;
  if (!ev) {
    S2("A13", 1);
    S2("B13", `Reimbursement Man Power Bongkar Muat (Reguler) Periode ${MONTHS[+S.month.slice(5) - 1]} ${YR()}`);
    S2("B14", "Biaya Tenaga Kerja Bongkar Muat " + x.kode);
    F("C14", `SALARY!O${T.s}`);
    S2("B15", `Biaya Tenaga Kerja Peakseason (${a}-${b})`);
    F("C15", `'${pkName("SALARY PEAKSEASON", 1)}'!O${T.p1}`);
    S2("B16", `Biaya Tenaga Kerja Peakseason (${c2}-${d2})`);
    F("C16", `'${pkName("SALARY PEAKSEASON", 2)}'!O${T.p2}`);
    S2("A17", 2);
    S2("B17", "BPJS Ketenagakerjaan Processing (JKK )");
    F("C17", `SALARY!T${T.s}`);
    S2("A18", 3);
    S2("B18", "BPJS Ketenagakerjaan Processing (JKM)");
    F("C18", `SALARY!U${T.s}`);
    S2("A19", 4);
    S2("B19", "Allowace");
    F("C19", `SALARY!R${T.s}`);
    S2("A20", 5);
    S2("B20", "Deduction");
    F("C20", `SALARY!AC${T.s}`);
    S2("A21", 6);
    S2("B21", "Management Fee " + x.fee + "%");
    F("C21", `(C14+C15+C17+C18+C16+C19-C20)*${x.fee}%`);
    S2("B23", "Subtotal");
    F("C23", "C13+C14+C15+C17+C18+C19-C20+C21+C16");
    S2("A24", 7);
    S2("B24", "PPN ");
    F("C24", `C21*${x.ppn}%`);
    S2("A25", 8);
    S2("B25", "PPh 23 ");
    F("C25", `C21*-${x.pph}%`);
    S2("A27", "Terbilang :");
    S2("B27", "# " + terbilang(Math.round(o.total)) + " rupiah #");
    F("C27", "C23+C24+C25");
    ws.getCell("B42").value = x.vendor;
    ws.getCell("B47").value = x.dir;
    ws.getCell("B48").value = x.dirJab;
  } else {
    S2("A13", 1);
    S2("B13", `Reimbursement Man Power Bongkar Muat (Event) Malam Periode ${MONTHS[+S.month.slice(5) - 1]} ${YR()}`);
    S2("B14", "Biaya Tenaga Kerja Bongkar Muat Event " + x.kode + " Malam");
    F("C14", `'SALARY PHL EVENT MLM'!O${T.s}`);
    S2("B15", `Biaya Tenaga Kerja Event Peakseason (${a}-${b})`);
    F("C15", `'${pkName("SALARY PHL EVENT MLM", 1)}'!O${T.p1}`);
    S2("B16", `Biaya Tenaga Kerja Event Peakseason (${c2}-${d2})`);
    F("C16", `'${pkName("SALARY PHL EVENT MLM", 2)}'!O${T.p2}`);
    S2("A17", 2);
    S2("B17", `Reimbursement Man Power Bongkar Muat (Event) Pagi Periode ${MONTHS[+S.month.slice(5) - 1]} ${YR()}`);
    F("C17", `'SALARY PHL EVENT PAG'!O${T.g}`);
    S2("A18", 3);
    S2("B18", "Management Fee " + x.fee + "%");
    F("C18", `(C14+C15+C16+C17)*${x.fee}%`);
    S2("B20", "Subtotal");
    F("C20", "SUM(C13:C18)");
    S2("A21", 4);
    S2("B21", "PPN");
    F("C21", `C18*${x.ppn}%`);
    S2("A22", 5);
    S2("B22", "PPh 23 ");
    F("C22", `C18*-${x.pph}%`);
    S2("A24", "Terbilang :");
    S2("B24", "# " + terbilang(Math.round(o.total)) + " rupiah #");
    F("C24", "C20+C21+C22");
    ws.getCell("B39").value = x.vendor;
    ws.getCell("B44").value = x.dir;
    ws.getCell("B45").value = x.dirJab;
  }
  ws.getColumn(2).width = 70;
  ws.getColumn(3).width = 20;
  ws.getColumn(3).numFmt = "#,##0";
}
function warnSheet(wb) {
  const ws = wb.addWorksheet("PERINGATAN");
  ws.addRow(["TINGKAT", "CATATAN PERBAIKAN DATA"]);
  styleHead(ws.getRow(1), 1, 2);
  warns().forEach((a) => ws.addRow([a.lv === "err" ? "PERBAIKI" : "CEK", a.t]));
  ws.getColumn(1).width = 12;
  ws.getColumn(2).width = 120;
}
function buildWorkbook(kind) {
  const wb = new ExcelJS.Workbook(),
    x = X(),
    mn = MON();
  wb.calcProperties = { fullCalcOnLoad: true };
  const days = (r) =>
    Object.keys(r.marks)
      .filter((d) => !r.marks[d].st)
      .map(Number);
  if (kind === "reg") {
    const R = calcReg(),
      mx = buildMatrix(S.month, "REGULER", S.master, mDoc()),
      dm = new Map(mx.rows.map((r) => [r.m.nik, days(r)]));
    const items = R.rows.map((r) => ({ ...r, days: dm.get(r.m.nik) || [] })),
      row = (i) => items.findIndex((x) => x.m.nik === i.m.nik) + 3,
      T = {};
    absSheet(wb, "ABSENSI " + mn, items, "reg", [x.tier.A.b, x.tier.A.p1, x.tier.A.p2]);
    T.s = salSheet(
      wb,
      "SALARY",
      items.map((i) => ({ ...i, L: i.t.b })),
      { tipe: "REGULER", pos: "BONGKAR  MUAT", main: true, link: (i) => `'ABSENSI ${mn}'!AQ${row(i)}` },
    );
    const p1 = items.filter((i) => i.h1),
      p2 = items.filter((i) => i.h2);
    T.p1 = salSheet(
      wb,
      pkName("SALARY PEAKSEASON", 1),
      p1.map((i) => ({ ...i, L: i.t.p1 })),
      { tipe: "REGULER", pos: "BONGKAR  MUAT", link: (i) => `'ABSENSI ${mn}'!AS${row(i)}` },
    );
    T.p2 = salSheet(
      wb,
      pkName("SALARY PEAKSEASON", 2),
      p2.map((i) => ({ ...i, L: i.t.p2 })),
      { tipe: "REGULER", pos: "BONGKAR  MUAT", link: (i) => `'ABSENSI ${mn}'!AU${row(i)}` },
    );
    invSheet(wb, R, false, T);
  } else {
    const E = calcEv(),
      mx = buildMatrix(S.month, "PHL", S.master, mDoc()),
      dm = new Map(mx.rows.map((r) => [r.m.nik, r.marks]));
    const pick = (pg) =>
      E.rows
        .map((r) => ({
          ...r,
          days: Object.keys(dm.get(r.m.nik) || {})
            .filter((d) => {
              const k = dm.get(r.m.nik)[d];
              return !k.st && (shiftOf(k.jam) === "PG") === pg;
            })
            .map(Number),
        }))
        .filter((i) => i.days.length);
    const ml = pick(false),
      pg = pick(true),
      T = {};
    absSheet(wb, `ABSENSI ${mn} MLM`, ml, "ev", [x.ev.b, x.ev.p1, x.ev.p2]);
    absSheet(wb, `ABSENSI ${mn} PAGI`, pg, "ev", [x.ev.pg, x.ev.pg, x.ev.pg]);
    const rw = (a, i) => a.findIndex((x) => x.m.nik === i.m.nik) + 3,
      mk = (a, L) => a.map((i) => ({ ...i, L, hk: 99 }));
    T.s = salSheet(wb, "SALARY PHL EVENT MLM", mk(ml, x.ev.b), {
      tipe: "PHL Event",
      pos: "BONGKAR  MUAT EVENT",
      link: (i) => `'ABSENSI ${mn} MLM'!AT${rw(ml, i)}`,
    });
    const m1 = ml.filter((i) => i.p1),
      m2 = ml.filter((i) => i.p2);
    T.p1 = salSheet(wb, pkName("SALARY PHL EVENT MLM", 1), mk(m1, x.ev.p1), {
      tipe: "PHL Event",
      pos: "BONGKAR  MUAT EVENT",
      link: (i) => `'ABSENSI ${mn} MLM'!AV${rw(ml, i)}`,
    });
    T.p2 = salSheet(wb, pkName("SALARY PHL EVENT MLM", 2), mk(m2, x.ev.p2), {
      tipe: "PHL Event",
      pos: "BONGKAR  MUAT EVENT",
      link: (i) => `'ABSENSI ${mn} MLM'!AX${rw(ml, i)}`,
    });
    T.g = salSheet(wb, "SALARY PHL EVENT PAG", mk(pg, x.ev.pg), {
      tipe: "PHL Event",
      pos: "BONGKAR  MUAT EVENT",
      link: (i) => `'ABSENSI ${mn} PAGI'!AP${rw(pg, i)}`,
    });
    invSheet(wb, E, true, T);
  }
  warnSheet(wb);
  return wb;
}

/* ===== Perapian Excel + Unduh Rekap (v2) ===== */
const THIN = { style: "thin", color: { argb: "FF7C8E97" } },
  BORD = { top: THIN, left: THIN, bottom: THIN, right: THIN },
  LIGHT = "FFE8EEF0";
function box(ws, r1, c1, r2, c2) {
  for (let r = r1; r <= r2; r++)
    for (let c = c1; c <= c2; c++) {
      const x = ws.getCell(r, c);
      x.border = BORD;
      x.alignment = Object.assign({ vertical: "middle" }, x.alignment || {});
    }
}
function widths(ws, a, from) {
  a.forEach((w, i) => {
    ws.getColumn((from || 1) + i).width = w;
  });
}
function bandRow(ws, r, c1, c2) {
  for (let c = c1; c <= c2; c++) {
    const x = ws.getCell(r, c);
    x.font = Object.assign({ name: "Calibri", size: 11 }, x.font, { bold: true });
    x.fill = FILL(LIGHT);
  }
}
function pageFit(ws, land) {
  ws.pageSetup = {
    paperSize: 9,
    orientation: land ? "landscape" : "portrait",
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 },
  };
}
function polishAbs(ws, n) {
  const tr = n + 3;
  box(ws, 1, 1, tr, 51);
  widths(ws, [5, 11, 19, 32, 12, 12, 13, 34, 28, 20]);
  for (let d = 1; d <= 31; d++) {
    const c = ws.getColumn(10 + d);
    c.width = 4.3;
    if (d > daysIn(S.month)) c.hidden = true;
  }
  for (let c = 42; c <= 51; c++) ws.getColumn(c).width = 16;
  ws.getRow(1).height = 48;
  for (let c = 11; c <= 41; c++) {
    const x = ws.getCell(2, c);
    x.alignment = { horizontal: "center", vertical: "middle" };
    x.font = { name: "Calibri", bold: true };
    x.fill = FILL(LIGHT);
  }
  for (let r = 3; r < tr; r++) {
    for (const c of [1, 2, 5, 6, 7]) ws.getCell(r, c).alignment = { horizontal: "center", vertical: "middle" };
    for (let c = 11; c <= 41; c++) ws.getCell(r, c).alignment = { horizontal: "center", vertical: "middle" };
  }
  ws.getCell(3, 5).numFmt = "dd/mm/yyyy";
  for (let r = 3; r < tr; r++) {
    ws.getCell(r, 5).numFmt = "dd/mm/yyyy";
    ws.getCell(r, 6).numFmt = "dd/mm/yyyy";
    ws.getColumn(3).numFmt = "@";
  }
  for (let c = 42; c <= 51; c++) for (let r = 2; r <= tr; r++) ws.getCell(r, c).numFmt = "#,##0";
  bandRow(ws, tr, 1, 51);
  if (n)
    ws.addConditionalFormatting({
      ref: `K3:${colL(41)}${tr - 1}`,
      rules: [
        {
          type: "cellIs",
          operator: "equal",
          formulae: ['"H"'],
          style: {
            fill: { type: "pattern", pattern: "solid", bgColor: { argb: "FFC6EFCE" } },
            font: { color: { argb: "FF006100" }, bold: true },
          },
        },
      ],
    });
  pageFit(ws, 1);
  ws.pageSetup.printTitlesRow = "1:2";
}
function polishSal(ws, tr) {
  if (!ws) return;
  box(ws, 6, 1, 6, 39);
  box(ws, 8, 1, tr, 39);
  ws.getRow(6).height = 50;
  ws.getRow(7).height = 4;
  widths(
    ws,
    [
      5, 19, 30, 13, 19, 9, 9, 22, 12, 12, 12, 13, 10, 10, 16, 12, 14, 14, 14, 11, 11, 12, 12, 12, 12, 13, 13, 12, 14, 15, 12, 14, 12, 16,
      16, 14, 14, 18, 24,
    ],
  );
  for (const a of ["A1", "A2", "A3", "A4"]) ws.getCell(a).font = { name: "Calibri", bold: true, size: a === "A1" ? 14 : 11 };
  for (let r = 8; r < tr; r++) {
    for (const c of [1, 4, 6, 7, 9, 13]) ws.getCell(r, c).alignment = { horizontal: "center", vertical: "middle" };
    ws.getCell(r, 10).numFmt = "dd/mm/yyyy";
    ws.getCell(r, 11).numFmt = "dd/mm/yyyy";
  }
  for (let r = 8; r <= tr; r++) for (let c = 12; c <= 38; c++) if (c !== 13 && c !== 14) ws.getCell(r, c).numFmt = "#,##0";
  for (let r = 8; r <= tr; r++) for (const c of [13, 14]) ws.getCell(r, c).numFmt = "0";
  bandRow(ws, tr, 1, 39);
  for (let c = 1; c <= 39; c++)
    ws.getCell(tr, c).border = Object.assign({}, BORD, { top: { style: "medium", color: { argb: "FF16323F" } } });
  ws.views = [{ state: "frozen", xSplit: 3, ySplit: 7 }];
  pageFit(ws, 1);
  ws.pageSetup.printTitlesRow = "6:6";
}
function polishInv(ws, ev) {
  const last = ev ? 22 : 25,
    tt = ev ? 24 : 27,
    sub = ev ? 20 : 23;
  box(ws, 11, 1, last, 3);
  widths(ws, [14, 80, 22]);
  ws.getRow(11).height = 22;
  for (let r = 12; r <= tt; r++) {
    ws.getCell(r, 1).alignment = { horizontal: "center", vertical: "middle" };
    ws.getCell(r, 2).alignment = { vertical: "middle", wrapText: true };
    ws.getCell(r, 3).alignment = { horizontal: "right", vertical: "middle" };
    ws.getCell(r, 3).numFmt = "#,##0;(#,##0);0";
  }
  bandRow(ws, sub, 1, 3);
  ws.getCell(tt, 1).font = { name: "Calibri", bold: true };
  ws.getCell(tt, 2).font = { name: "Calibri", bold: true };
  ws.getCell(tt, 2).alignment = { wrapText: true, vertical: "top" };
  ws.getRow(tt).height = 36;
  const c = ws.getCell(tt, 3);
  c.font = { name: "Calibri", bold: true, size: 12 };
  c.border = BORD;
  c.fill = FILL(LIGHT);
  ws.getCell("A3").font = { name: "Calibri", bold: true };
  ws.getCell("A4").font = { name: "Calibri", bold: true };
  ws.getCell("A6").font = { name: "Calibri", bold: true };
  ws.getCell("B12").font = { name: "Calibri", bold: true };
  pageFit(ws, 0);
}
const _abs = absSheet;
absSheet = function (wb, nm, it, k, r) {
  const ws = _abs(wb, nm, it, k, r);
  polishAbs(ws, it.length);
  return ws;
};
const _sal = salSheet;
salSheet = function (wb, nm, rows, o) {
  const tr = _sal(wb, nm, rows, o);
  polishSal(wb.getWorksheet(nm), tr);
  return tr;
};
const _inv = invSheet;
invSheet = function (wb, o, ev, T) {
  _inv(wb, o, ev, T);
  polishInv(wb.getWorksheet("INVOICE"), ev);
};
const _wrn = warnSheet;
warnSheet = function (wb) {
  _wrn(wb);
  const ws = wb.getWorksheet("PERINGATAN");
  box(ws, 1, 1, ws.rowCount, 2);
  ws.getColumn(2).width = 110;
  for (let r = 2; r <= ws.rowCount; r++) ws.getCell(r, 2).alignment = { wrapText: true, vertical: "middle" };
};
/* ---- Rekap (seperti contoh REGULER.xlsx / PHL.xlsx) ---- */
function polishLog(ws) {
  box(ws, 1, 1, ws.rowCount, 10);
  widths(ws, [6, 19, 32, 16, 14, 12, 8, 20, 24, 14]);
  ws.getRow(1).height = 24;
  for (let r = 2; r <= ws.rowCount; r++) {
    for (const c of [1, 6, 7]) ws.getCell(r, c).alignment = { horizontal: "center", vertical: "middle" };
  }
  pageFit(ws, 1);
}
function polishMx(ws, mx, reg, rate) {
  const N = mx.N,
    g0 = 7,
    totC = g0 + N,
    n = mx.rows.length,
    hr = reg ? 3 : 1,
    first = reg ? 5 : 3,
    last = Math.max(first, first + n - 1),
    rc = reg ? totC + 3 : totC + 1,
    tc = colL(totC),
    rr = reg ? 3 : 1,
    hd = reg ? 4 : 2;
  for (let c = 1; c <= 6; c++) ws.mergeCells(hr, c, hr + 1, c);
  ws.getCell(hd, rc).value = "UPAH (HK x TARIF)";
  ws.getCell(rr, rc).value = rate;
  ws.getCell(rr, rc).numFmt = "#,##0";
  styleHead(ws.getRow(hd), rc, rc);
  mx.rows.forEach((r, i) => {
    const rn = first + i;
    ws.getCell(rn, rc).value = { formula: `${tc}${rn}*$${colL(rc)}$${rr}`, result: r.total * rate };
    ws.getCell(rn, rc).numFmt = "#,##0";
  });
  box(ws, hr, 1, last, rc);
  ws.getRow(hd).height = 34;
  if (reg) ws.getRow(3).height = 24;
  widths(ws, [19, 14, 7, 32, 15, 12]);
  for (let d = 0; d < N; d++) {
    ws.getColumn(g0 + d).width = 4.2;
  }
  ws.getColumn(totC).width = 9;
  if (reg) {
    ws.getColumn(totC + 1).width = 14;
    ws.getColumn(totC + 2).width = 19;
  }
  ws.getColumn(rc).width = 19;
  if (!reg) widths(ws, [14, 7, 19, 32, 15, 22]);
  for (let r = first; r <= last; r++)
    for (const c of [reg ? 3 : 2, reg ? 6 : 0].filter(Boolean)) ws.getCell(r, c).alignment = { horizontal: "center", vertical: "middle" };
  for (let c = g0; c <= totC; c++) {
    ws.getCell(reg ? 1 : 1, c).alignment = { horizontal: "center" };
    ws.getCell(reg ? 2 : 1, c).alignment = { horizontal: "center" };
  }
  pageFit(ws, 1);
}
function polishRekap(ws, R) {
  const N = R.N,
    cT = N + 3,
    cB = N + 4,
    J = colL(N + 2);
  ws.getCell(2, cT).value = "TARIF";
  ws.getCell(2, cB).value = "BIAYA";
  ws.getCell(3, cT).value = S.cfg.reg.upah;
  ws.getCell(4, cT).value = S.cfg.phl.upah;
  ws.getCell(3, cB).value = { formula: `${J}3*${colL(cT)}3`, result: R.total * S.cfg.reg.upah };
  ws.getCell(4, cB).value = { formula: `${J}4*${colL(cT)}4`, result: 0 };
  ws.getCell(5, cB).value = { formula: `SUM(${colL(cB)}3:${colL(cB)}4)`, result: 0 };
  ws.getCell("A5").value = "TOTAL";
  styleHead(ws.getRow(2), 1, cB);
  box(ws, 2, 1, 5, cB);
  ws.getRow(2).height = 24;
  for (let r = 3; r <= 5; r++) {
    for (let c = 2; c <= cB; c++) {
      ws.getCell(r, c).alignment = { horizontal: c > N + 1 ? "right" : "center", vertical: "middle" };
    }
    for (let c = cT; c <= cB; c++) ws.getCell(r, c).numFmt = "#,##0";
  }
  bandRow(ws, 5, 1, cB);
  for (let c = 1; c <= N; c++) ws.getColumn(c + 1).width = 5;
  ws.getColumn(N + 2).width = 10;
  ws.getColumn(cT).width = 12;
  ws.getColumn(cB).width = 16;
  ws.getColumn(1).width = 22;
  ws.getCell("A1").value = "REKAP KEHADIRAN " + MON() + " " + YR();
  ws.getCell("A1").font = { name: "Calibri", bold: true, size: 13 };
  pageFit(ws, 1);
}
function polishDb(ws) {
  box(ws, 1, 1, ws.rowCount, 5);
  ws.getRow(1).height = 22;
  pageFit(ws, 0);
}
function rekapWorkbook(kind) {
  const wb = new ExcelJS.Workbook(),
    md = S.docs[S.month],
    reg = kind === "rekReg",
    tp = reg ? "REGULER" : "PHL",
    X1 = buildMatrix(S.month, tp, S.master, md, { all: S.showAll }),
    mn = MON();
  wb.calcProperties = { fullCalcOnLoad: true };
  if (reg) {
    const P = buildMatrix(S.month, "PHL", S.master, md, { all: S.showAll });
    polishLog(rincianSheet(wb, "RINCIAN", S.month, "REGULER"));
    polishMx(matrixSheet(wb, "REGULER", X1, "RINCIAN", "reg"), X1, true, S.cfg.reg.upah);
    rekapSheet(wb, X1, P, "REKAP");
    const rk = wb.getWorksheet("REKAP");
    polishRekap(rk, X1);
    const pr = S.cfg.phl.upah,
      N = X1.N,
      J = colL(N + 2);
    rk.getCell(4, N + 4).value = { formula: `${J}4*${colL(N + 3)}4`, result: P.total * pr };
    rk.getCell(5, N + 4).value = { formula: `SUM(${colL(N + 4)}3:${colL(N + 4)}4)`, result: X1.total * S.cfg.reg.upah + P.total * pr };
    dbSheet(wb, "Database " + mn, "REGULER");
    polishDb(wb.getWorksheet("Database " + mn));
  } else {
    polishLog(rincianSheet(wb, "PHL", S.month, "PHL"));
    polishMx(matrixSheet(wb, "REKAP", X1, "PHL", "phl"), X1, false, S.cfg.phl.upah);
    dbSheet(wb, "DATABASE " + mn, "PHL");
    polishDb(wb.getWorksheet("DATABASE " + mn));
  }
  return wb;
}
const _bw = buildWorkbook;
buildWorkbook = function (k, a) {
  return k === "rekReg" || k === "rekPhl" ? rekapWorkbook(k) : _bw(k, a);
};
doDownload = async function (kind) {
  if (!window.ExcelJS || !DL) {
    toast("Unduhan belum tersedia di tampilan ini.");
    return;
  }
  S.busy = "dl";
  render();
  try {
    const wb = buildWorkbook(kind, S.showAll),
      buf = await wb.xlsx.writeBuffer(),
      mn = MON(),
      y = YR();
    const name = {
      reg: `INVOICE REG ${window.__W.LBL} PERIODE ${mn} ${y}.xlsx`,
      phl: `INVOICE EVENT ${window.__W.LBL} PERIODE ${mn} ${y}.xlsx`,
      rekReg: `REGULER PERIODE ${mn} ${y}.xlsx`,
      rekPhl: `PHL PERIODE ${mn} ${y}.xlsx`,
      ker: `INVOICE KERNET ${window.__W.LBL} PERIODE ${mn} ${y}.xlsx`,
      rekKer: `KERNET ${window.__W.LBL} PERIODE ${mn} ${y}.xlsx`,
    }[kind];
    S.busy = "";
    render();
    await DL.save({ filename: name, data: new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }) });
    toast("File siap: " + name);
  } catch (e) {
    S.busy = "";
    render();
    if (!e || e.code !== "declined") toast("Gagal membuat file: " + ((e && e.message) || e));
  }
};
viewUnduh = function () {
  const ok = !!window.ExcelJS && !!DL,
    card = (id, t, d) =>
      `<section class="card"><h2>${t}</h2><p class="muted">${d}</p><button class="btn primary" data-act="dl" data-v="${id}" ${ok && !S.busy ? "" : "disabled"}>${S.busy ? "Menyiapkan…" : "Unduh .xlsx"}</button></section>`;
  return `<section class="card"><h2>Unduh ${mLabel(S.month)}</h2><p class="muted">Pilih versi lengkap (absensi, salary, invoice) atau versi rekap saja seperti contoh REGULER.xlsx dan PHL.xlsx. Ganti periode di pojok kanan atas.</p>
  <label class="check"><input type="checkbox" id="dlAll" ${S.showAll ? "checked" : ""}> Sertakan karyawan yang belum hadir bulan ini</label>${ok ? "" : `<p class="note">${window.ExcelJS ? "Fitur unduh belum diizinkan di tampilan ini." : "Pustaka Excel belum termuat. Muat ulang halaman ini."}</p>`}</section>
  <h2 style="margin:16px 0 8px">A. Versi lengkap</h2>${card("reg", "INVOICE REGULER.xlsx", "ABSENSI, SALARY, SALARY PEAKSEASON, INVOICE, PERINGATAN. Tabel berborder dan rapi.")}${card("phl", "INVOICE EVENT (PHL).xlsx", "ABSENSI, SALARY, SALARY PEAKSEASON, INVOICE, PERINGATAN.")}${card("ker", "INVOICE KERNET.xlsx", `Format baku: ABSENSI (tidak masuk hitam, pencocokan admin dengan PIC), SALARY lengkap PPh 21, INVOICE, tanda tangan tertanam. Semua rumus hidup dan terhubung antar sheet. Tarif ${rp(S.cfg.ker.tarif)} per orang-hari.`)}
  <h2 style="margin:16px 0 8px">B. Versi rekap saja</h2>${card("rekReg", "REGULER.xlsx (rekap)", `Sheet RINCIAN, REGULER, REKAP, Database. Upah ${rp(S.cfg.reg.upah)} per hari hadir.`)}${card("rekPhl", "PHL.xlsx (rekap)", `Sheet PHL, REKAP, DATABASE. Upah ${rp(S.cfg.phl.upah)} per hari hadir.`)}${card("rekKer", "KERNET.xlsx (rekap)", `Sheet KERNET, REKAP, DATABASE. Upah ${rp(S.cfg.ker.upah)} per hari hadir.`)}`;
};

(async function boot() {
  render();
  store = await initStore();
  window.__absStore = store;
  if (window.__wrap) store = window.__wrap(store);
  start();
  setTimeout(() => {
    if (!(S.ready.master && S.ready.cfg && S.ready.meta)) {
      S.ready = { master: true, cfg: true, meta: true };
      render();
      toast("Database belum menjawab. Data yang tampil mungkin belum lengkap.");
    }
  }, 12000);
})();

;

(function () {
  const $$ = (s, r = document) => [...r.querySelectorAll(s)],
    J = (x) => JSON.parse(JSON.stringify(x));
  const FS = new Map();
  let fbOpen = false,
    hits = [],
    ci = 0,
    LS = 0,
    WL = [];
  /* ===== 1. Tombol Cek: langsung buka data bermasalah ===== */
  function target(t) {
    const m = S.master
        .slice()
        .sort((a, b) => b.nama.length - a.nama.length)
        .find((m) => t.includes(m.nama)),
      nik = (t.match(/NIK (\d+)/) || [])[1];
    const T = (tab, q, x) => Object.assign({ tab, q: q || "" }, x);
    if (/denda\/lembur tambahan/.test(t)) return T("adj");
    if (/Denda QC|pax/.test(t) || /^KPI/.test(t)) return T("kpi");
    if (m) {
      if (/tier|usia|janggal|BPJS|kembar/.test(t)) return T("master", m.nama, { edit: m.nik });
      if (/KPI/.test(t)) return T("kpi", m.nama);
      return T("rekap", m.nama, { tipe: m.tipe });
    }
    if (nik) return T("master", nik);
    if (/lembur|Bonus event/.test(t)) return T("gaji");
    if (/kembar/.test(t)) return T("master", (t.split(": ")[1] || "").replace(/\..*/, ""));
    return T("warn");
  }
  document.addEventListener(
    "click",
    (e) => {
      const b = e.target.closest("[data-cek]");
      if (!b) return;
      const g = target(WL[+b.dataset.cek].t);
      S.tab = g.tab;
      S.q = g.q;
      S.edit = g.edit || null;
      if (g.tipe) S.rekapTipe = g.tipe;
      FS.clear();
      render();
      setTimeout(() => {
        const Q = (g.q || "").toUpperCase(),
          el = (g.edit && $("#editForm")) || $$("table.t tbody tr").find((r) => Q && r.textContent.toUpperCase().includes(Q)) || $("#app");
        if (el) {
          el.scrollIntoView({ block: "center" });
          el.classList.add("flash");
        }
      }, 150);
    },
    true,
  );
  viewWarn = function () {
    WL = warns();
    return `<section class="card"><h2>Peringatan perbaikan data, ${mLabel(S.month)}</h2><p class="muted small">Tekan <b>Cek</b> untuk langsung membuka data yang bermasalah. Merah = perbaiki sebelum invoice dikirim. Kuning = periksa dulu.</p>${WL.length ? `<div class="tw tall"><table class="t"><thead><tr><th>Tingkat</th><th>Catatan</th><th>Tindakan</th></tr></thead><tbody>${WL.map((a, i) => `<tr><td><span class="chip ${a.lv === "err" ? "err" : "warn"}">${a.lv === "err" ? "Perbaiki" : "Cek"}</span></td><td>${esc(a.t)}</td><td><button class="btn sm" data-cek="${i}">Cek ›</button>${/^Nama kembar NIK beda:/.test(a.t) ? ` <button class="btn ghost sm" data-ok="${i}">Bukan orang sama</button>` : ""}</td></tr>`).join("")}</tbody></table></div>` : '<p class="chip ok">Tidak ada data yang diragukan.</p>'}</section>`;
  };
  /* ===== 2. Filter di setiap kolom ===== */
  function mt(x, q) {
    if (q === "kosong" || q === "-") return x === "";
    if (q === "isi") return x !== "";
    const n = parseFloat(x.replace(/\./g, "").replace(",", "."));
    let m = q.match(/^(>=|<=|>|<|=)\s*(-?\d+(?:[.,]\d+)?)$/);
    if (m) {
      const v = parseFloat(m[2].replace(",", "."));
      if (isNaN(n)) return false;
      return m[1] === ">" ? n > v : m[1] === "<" ? n < v : m[1] === ">=" ? n >= v : m[1] === "<=" ? n <= v : n === v;
    }
    m = q.match(/^(\d+)\s*-\s*(\d+)$/);
    if (m) return !isNaN(n) && n >= +m[1] && n <= +m[2];
    return x.includes(q);
  }
  function applyF(t) {
    const f = $$("[data-fk]", t.tHead)
      .map((i) => [+i.dataset.fk.split("|")[2], i.value.trim().toLowerCase()])
      .filter((x) => x[1]);
    let s = 0,
      tot = 0;
    $$("tbody tr", t).forEach((r) => {
      tot++;
      const ok = f.every(([c, q]) => mt(r.cells[c] ? r.cells[c].textContent.trim().toLowerCase() : "", q));
      r.hidden = !ok;
      if (ok) s++;
    });
    const d = t.previousElementSibling;
    if (d && d.className === "fcnt") d.textContent = f.length ? `Menampilkan ${s} dari ${tot} baris` : `${tot} baris`;
  }
  function enh() {
    const ae = document.activeElement,
      ak = ae && ae.dataset && ae.dataset.fk,
      pos = ae && ae.selectionStart;
    $$("table.t,table.mx").forEach((t, ti) => {
      const hr = t.tHead && t.tHead.rows[0];
      if (!hr || t.dataset.fx) return;
      t.dataset.fx = 1;
      const fr = document.createElement("tr");
      fr.className = "fr";
      for (let c = 0; c < hr.cells.length; c++) {
        const th = document.createElement("th"),
          i = document.createElement("input"),
          k = S.tab + "|" + ti + "|" + c;
        th.className = hr.cells[c].className;
        if (t.classList.contains("mx") && c > 3 && c < hr.cells.length - 1) {
          fr.appendChild(th);
          continue;
        }
        i.dataset.fk = k;
        i.placeholder = c < 4 && t.classList.contains("mx") ? ["cari nama", "NIK", "usia: >30", "kosong/isi"][c] : "filter";
        i.value = FS.get(k) || "";
        i.addEventListener("input", () => {
          FS.set(k, i.value);
          applyF(t);
        });
        th.appendChild(i);
        fr.appendChild(th);
      }
      t.tHead.appendChild(fr);
      fr.style.setProperty("--ft", (hr.offsetHeight || 32) + "px");
      const d = document.createElement("div");
      d.className = "fcnt";
      t.parentNode.insertBefore(d, t);
      applyF(t);
    });
    if (ak) {
      const n = $$("[data-fk]").find((x) => x.dataset.fk === ak);
      if (n) {
        n.focus();
        try {
          n.setSelectionRange(pos, pos);
        } catch (e) {}
      }
    }
    if (fbOpen) find(true);
  }
  const R0 = render;
  render = function () {
    R0.apply(this, arguments);
    enh();
  };
  const P0 = renderPreview;
  renderPreview = function () {
    P0.apply(this, arguments);
    enh();
  };
  enh();
  /* ===== 3. Cmd/Ctrl+F: cari di halaman ===== */
  const fb = document.createElement("div");
  fb.id = "fb";
  fb.hidden = true;
  fb.innerHTML =
    '<input id="fbi" placeholder="Cari di halaman…" style="font:inherit;padding:3px 6px;width:190px"><span id="fbn" class="muted small"></span><button class="fxb" id="fbu">↑</button><button class="fxb" id="fbd">↓</button><button class="fxb" id="fbx">✕</button>';
  function find(quiet) {
    const q = $("#fbi").value.toLowerCase();
    hits = [];
    if (window.CSS && CSS.highlights) CSS.highlights.clear();
    if (q) {
      const w = document.createTreeWalker($("#app"), NodeFilter.SHOW_TEXT, {
        acceptNode: (n) => (n.parentElement && n.parentElement.offsetParent && !n.parentElement.closest("script,style") ? 1 : 2),
      });
      for (let n; (n = w.nextNode()); ) {
        const s = n.data.toLowerCase();
        for (let i = s.indexOf(q); i >= 0; i = s.indexOf(q, i + q.length)) {
          const r = new Range();
          r.setStart(n, i);
          r.setEnd(n, i + q.length);
          if (hits.length < 500) hits.push(r);
        }
      }
    }
    if (window.Highlight && hits.length) CSS.highlights.set("fnd", new Highlight(...hits));
    ci = Math.min(ci, Math.max(0, hits.length - 1));
    cur(0, quiet);
  }
  function cur(d, quiet) {
    if (!hits.length) {
      $("#fbn").textContent = $("#fbi").value ? "0 hasil" : "";
      return;
    }
    ci = (ci + d + hits.length) % hits.length;
    $("#fbn").textContent = ci + 1 + " / " + hits.length;
    if (window.Highlight) CSS.highlights.set("cur", new Highlight(hits[ci]));
    if (!quiet) hits[ci].startContainer.parentElement.scrollIntoView({ block: "center" });
  }
  function closeF() {
    fbOpen = false;
    fb.hidden = true;
    if (window.CSS && CSS.highlights) CSS.highlights.clear();
  }
  $("#app");
  fb.addEventListener("input", () => {
    ci = 0;
    find();
  });
  /* ===== 4. Undo / Redo (sebelum & sesudah edit) ===== */
  const H = (window.__H = { u: [], r: [], rep: 0 }),
    raw = save,
    NULLV = { absen: { days: {} }, master: { list: [] } };
  const LBL = { absen: (i) => "Absensi " + i, master: () => "Data karyawan", config: (i) => "Pengaturan " + i, meta: () => "Indeks bulan" };
  const desc = (s) => s.e.map((x) => (LBL[x.c] || (() => x.c))(x.i)).join(", ");
  save = async function (c, i, d) {
    if (H.rep) return raw(c, i, d);
    let prev = null;
    try {
      prev = await store.get(c, i);
    } catch (e) {}
    const en = { c, i, prev: prev && J(prev), next: J(d) },
      now = Date.now(),
      l = H.u[H.u.length - 1];
    if (l && now - l.t < 1500 && !l.e.some((x) => x.c === c && x.i === i)) {
      l.e.push(en);
      l.t = now;
    } else {
      H.u.push({ t: now, e: [en] });
      if (H.u.length > 100) H.u.shift();
    }
    H.r = [];
    ui();
    return raw(c, i, d).then((r) => {
      stamp();
      return r;
    });
  };
  async function run(st, back) {
    H.rep = 1;
    try {
      for (const x of back ? st.e.slice().reverse() : st.e) {
        const v = back ? x.prev || NULLV[x.c] || {} : x.next;
        await store.set(x.c, x.i, v);
        if (x.c === "absen") S.docs[x.i] = v;
      }
    } finally {
      H.rep = 0;
    }
    stamp();
    ui();
    render();
  }
  async function undo() {
    const s = H.u.pop();
    if (!s) return toast("Tidak ada yang bisa dibatalkan.");
    H.r.push(s);
    await run(s, 1);
    toast("Dibatalkan (kembali ke sebelum): " + desc(s));
  }
  async function redo() {
    const s = H.r.pop();
    if (!s) return toast("Tidak ada yang bisa diulang.");
    H.u.push(s);
    await run(s, 0);
    toast("Diulang (sesudah): " + desc(s));
  }
  function diff(x) {
    const a = x.prev || {},
      b = x.next;
    if (x.c === "master") {
      const A = new Map((a.list || []).map((m) => [m.nik, m])),
        B = b.list || [],
        o = [];
      B.forEach((m) => {
        const p = A.get(m.nik);
        if (!p) o.push("+ " + m.nama);
        else {
          const k = Object.keys(m).filter((k) => JSON.stringify(m[k]) !== JSON.stringify(p[k]));
          if (k.length) o.push(m.nama + ": " + k.map((k) => k + " " + (p[k] ?? "∅") + " → " + (m[k] ?? "∅")).join(", "));
        }
      });
      A.forEach((m, n) => {
        if (!B.some((y) => y.nik === n)) o.push("− " + m.nama);
      });
      return o;
    }
    if (x.c === "absen") {
      const d0 = a.days || {},
        d1 = b.days || {},
        o = Object.keys({ ...d0, ...d1 })
          .filter((d) => JSON.stringify(d0[d]) !== JSON.stringify(d1[d]))
          .map((d) => "tanggal " + d + " berubah");
      if (o.length) return o;
    }
    return [...new Set([...Object.keys(a), ...Object.keys(b)])]
      .filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]))
      .map((k) => k + " berubah");
  }
  /* ===== 5. Simpan otomatis: draf tiap detik, cadangan tiap menit ===== */
  const BKEY = { toString: () => "absensi:backups" + (window.__pf ? ":" + window.__pf : "") },
    BK = () => {
      try {
        return JSON.parse(localStorage.getItem(BKEY) || "[]");
      } catch (e) {
        return [];
      }
    };
  let lastSig = "",
    ld = "";
  function backup() {
    if (!S.ready.master) return;
    const s = { master: S.master, proyek: S.proyek, cfg: S.cfg, months: S.months, docs: S.docs },
      sig = JSON.stringify(s);
    if (sig === lastSig) return;
    lastSig = sig;
    let L = BK()
      .concat([{ t: Date.now(), s }])
      .slice(-10);
    while (L.length) {
      try {
        localStorage.setItem(BKEY, JSON.stringify(L));
        break;
      } catch (e) {
        L.shift();
      }
    }
    panel();
  }
  async function restore(b) {
    if (
      !b ||
      !confirm(
        "Pulihkan data ke cadangan " + new Date(b.t).toLocaleString("id-ID") + "? Data saat ini diganti (bisa dibatalkan dengan Undo).",
      )
    )
      return;
    const e = [
      ["master", "all", { list: b.s.master }],
      ["config", "proyek", { list: b.s.proyek }],
      ["config", "tarif", b.s.cfg],
      ["meta", "index", { months: b.s.months }],
      ...Object.keys(b.s.docs)
        .filter((m) => b.s.docs[m])
        .map((m) => ["absen", m, b.s.docs[m]]),
    ];
    for (const [c, i, d] of e) await save(c, i, d);
    toast("Cadangan dipulihkan.");
  }
  function draft() {
    if (!store) return;
    const d = { raw: S.raw, date: S.date, defNew: S.defNew },
      j = JSON.stringify(d);
    if (j === ld) return;
    ld = j;
    try {
      localStorage.setItem("absensi:draft", j);
    } catch (e) {}
    store
      .set("meta", "draft", d)
      .then(stamp)
      .catch(() => {});
  }
  function stamp() {
    LS = Date.now();
    tick();
  }
  function tick() {
    const f = $("#fs");
    if (f) f.textContent = "Tersimpan otomatis · " + new Date(LS || Date.now()).toLocaleTimeString("id-ID");
  }
  setInterval(() => {
    draft();
    tick();
  }, 1000);
  setInterval(backup, 60000);
  let tr = 0;
  const w = setInterval(async () => {
    if ((store && S.ready.master) || ++tr > 60) {
      clearInterval(w);
      if (!store) return;
      let d = null;
      try {
        d = await store.get("meta", "draft");
      } catch (e) {}
      if (!d)
        try {
          d = JSON.parse(localStorage.getItem("absensi:draft"));
        } catch (e) {}
      if (d && d.raw && !S.raw) {
        S.raw = d.raw;
        if (d.date) S.date = d.date;
        if (d.defNew) S.defNew = d.defNew;
        render();
        if (S.tab === "input") analyze();
        toast("Draf input terakhir dipulihkan.");
      }
      setTimeout(backup, 3000);
    }
  }, 300);
  window.__ui = function () {
    ui();
  };
  /* ===== Antarmuka mengambang + pintasan ===== */
  const fx = document.createElement("div");
  fx.id = "fx";
  fx.innerHTML =
    '<button id="fu" title="Batalkan (Ctrl/Cmd+Z)">↶ Sebelum</button><button id="fre" title="Ulangi (Ctrl/Cmd+Shift+Z)">↷ Sesudah</button><button id="fh">Riwayat</button><span id="fs" class="muted">Tersimpan otomatis</span>';
  const hp = document.createElement("div");
  hp.id = "hp";
  hp.hidden = true;
  document.body.append(fb, fx, hp);
  function panel() {
    if (hp.hidden) return;
    hp.innerHTML =
      '<b>Riwayat perubahan</b> <span class="muted">(sebelum → sesudah)</span>' +
      (H.u.length
        ? H.u
            .slice(-20)
            .reverse()
            .map(
              (s) =>
                `<div class="h"><b>${new Date(s.t).toLocaleTimeString("id-ID")}</b> ${esc(desc(s))}<br>${s.e
                  .flatMap(diff)
                  .slice(0, 6)
                  .map((t) => "• " + esc(String(t).slice(0, 150)))
                  .join("<br>")}</div>`,
            )
            .join("")
        : '<p class="muted">Belum ada perubahan di sesi ini.</p>') +
      '<div class="h"><b>Cadangan otomatis (tiap menit)</b><br>' +
      (BK()
        .map((b, i) => `${new Date(b.t).toLocaleTimeString("id-ID")} <button class="fxb" data-bk="${i}">Pulihkan</button>`)
        .reverse()
        .join("<br>") || '<span class="muted">Belum ada.</span>') +
      "</div>";
  }
  function ui() {
    const u = $("#fu"),
      r = $("#fre");
    if (u) u.disabled = !H.u.length;
    if (r) r.disabled = !H.r.length;
    panel();
  }
  ui();
  document.addEventListener("click", (e) => {
    const t = e.target,
      id = t.id;
    if (id === "fu") undo();
    else if (id === "fre") redo();
    else if (id === "fh") {
      hp.hidden = !hp.hidden;
      panel();
    } else if (id === "fbd") cur(1);
    else if (id === "fbu") cur(-1);
    else if (id === "fbx") closeF();
    else if (t.dataset && t.dataset.bk !== undefined) restore(BK()[+t.dataset.bk]);
  });
  document.addEventListener(
    "keydown",
    (e) => {
      const k = e.key.toLowerCase(),
        m = e.metaKey || e.ctrlKey,
        tg = e.target;
      if (m && k === "f") {
        e.preventDefault();
        fbOpen = true;
        fb.hidden = false;
        const i = $("#fbi");
        i.focus();
        i.select();
        find();
        return;
      }
      if (tg.id === "fbi") {
        if (e.key === "Enter") {
          e.preventDefault();
          cur(e.shiftKey ? -1 : 1);
        } else if (e.key === "Escape") closeF();
        return;
      }
      if (/INPUT|TEXTAREA|SELECT/.test(tg.tagName) || tg.isContentEditable) return;
      if (m && k === "z") {
        e.preventDefault();
        e.shiftKey ? redo() : undo();
      } else if (m && k === "y") {
        e.preventDefault();
        redo();
      }
    },
    true,
  );
})();

;

(function () {
  const gi = (id) => document.getElementById(id),
    MN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
  const G = { gw: "SUB", ed: null, cf: null, cur: null };
  window.__G = G; // V59: dibaca render() untuk pilihan template ekspor
  let PL = [];
  const W = window.__W;
  const slug = (x) =>
    String(x || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "");
  const wsPrefix = (gw, site) => {
    site = String(site || "")
      .trim()
      .toUpperCase();
    if (gw === "SEA" && !site) return "";
    if (gw === "SUB" && (!site || site === "MALAM")) return "sub_";
    return gw.toLowerCase() + "_" + slug(site) + "_";
  };
  const wsLabel = (gw, site) => "Gateway " + gw + (site ? " " + String(site).toUpperCase() : "");
  const legacySite = (p) => (p.gw === "SUB" ? (/PAGI/i.test(p.nama || "") ? "PAGI" : "MALAM") : "");
  // Publikasikan seluruh folder GW/site dari modul Absensi, Salary & Invoice ke Master Data pusat.
  let lastPublishedEmployeeSites = "";
  function publishProjectSitesToParent() {
    try {
      if (!window.parent || window.parent === window) return;
      /* V59-DATA */ const names = ["GW SUB", "GW SEA"].concat((typeof GD !== "undefined" ? GD : []).map((g) => "GW " + g.code)); /* /V59-DATA */ // nama site Master Data (data, tidak diganti)
      for (const p of PL) {
        if (!p || !/^[A-Z0-9]{1,8}$/.test(p.gw || "")) continue;
        const site = String(p.site != null ? p.site : legacySite(p) || "")
          .trim()
          .toUpperCase();
        const label = masterSiteFromLabel(wsLabel(p.gw, site));
        if (label) names.push(label);
      }
      const sites = [
        ...new Map(names.map((n) => [n.trim().replace(/\s+/g, " ").toLocaleLowerCase("id-ID"), n.trim().replace(/\s+/g, " ")])).values(),
      ];
      const sig = JSON.stringify(sites);
      if (sig === lastPublishedEmployeeSites) return;
      lastPublishedEmployeeSites = sig;
      window.parent.postMessage({ type: "shelter-site-list", source: "absensi-salary-invoice", sites }, location.origin);
    } catch (e) {}
  }
  /* V59-DATA */
  function masterSiteFromLabel(label) {
    /* Label tampil kini "Gateway SEA …" (V59); nama site di Master Data tetap "GW SEA" (data, tidak dimigrasi). */
    const s = String(label || "")
      .trim()
      .toUpperCase();
    const m = /^(?:GW|GATEWAY) ([A-Z0-9]{1,8})\b/.exec(s);
    if (m) return "GW " + m[1];
    return s.slice(0, 120);
  }
  /* /V59-DATA */
  async function syncEmployeeItemsToCentral(list, siteName) {
    const items = (list || [])
      .map((m) => ({
        employee_name: m.nama,
        company_name: "shelter",
        employment_type: m.tipe === "PHL" ? "PHL" : m.tipe === "REGULER" ? "Reguler" : "Belum ditentukan",
        nik: m.nik,
        phone_number: m.hp || "",
        bank_name: m.bank || "",
        bank_account_number: m.rek || "",
        bank_account_holder: m.atas || "",
        site_name: siteName || "",
      }))
      .filter((x) => x.employee_name);
    if (!items.length) return { created: 0, updated: 0, skipped: 0 };
    const token = (() => {
      try {
        return sessionStorage.getItem("shelter_api_token") || parent.sessionStorage.getItem("shelter_api_token") || "";
      } catch (e) {
        return "";
      }
    })();
    const sr = await fetch("/api/v1/shelter/module-employees/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
      body: JSON.stringify({ source: "absensi-salary-invoice", items }),
    });
    if (!sr.ok) {
      let b = {};
      try {
        b = await sr.json();
      } catch (e) {}
      throw new Error(b.detail || "Sinkronisasi Master Data pusat gagal (HTTP " + sr.status + ")");
    }
    return sr.json();
  }
  window.__syncEmployeeItemsToCentral = syncEmployeeItemsToCentral;
  (window.__pendingCentralSync || []).splice(0).forEach(function (x) {
    window.__runCentralEmployeeSync(x[0], x[1]);
  });
  let siteSyncRunning = false;
  async function syncAllProjectEmployeesToCentral() {
    /* V29: backend membaca seluruh proyek GW langsung dari database pusat (termasuk data lama),
     sehingga hasilnya sama dengan sinkron yang dijalankan dari menu Master Data. */
    if (siteSyncRunning || !W.real) return;
    siteSyncRunning = true;
    try {
      const token = (() => {
        try {
          return sessionStorage.getItem("shelter_api_token") || parent.sessionStorage.getItem("shelter_api_token") || "";
        } catch (e) {
          return "";
        }
      })();
      const sr = await fetch("/api/v1/shelter/module-employees/sync-from-store", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
        body: "{}",
      });
      if (!sr.ok) {
        let b = {};
        try {
          b = await sr.json();
        } catch (e) {}
        throw new Error(b.detail || "Sinkronisasi Master Data pusat gagal (HTTP " + sr.status + ")");
      }
      const res = await sr.json();
      try {
        if (window.parent && window.parent !== window)
          window.parent.postMessage(
            { type: "shelter-employees-synced", source: "absensi-salary-invoice", mode: "full", result: res },
            location.origin,
          );
      } catch (e) {}
    } catch (err) {
      console.warn("Sinkronisasi Master Data dari proyek Gateway gagal:", err);
    } finally {
      siteSyncRunning = false;
    }
  }
  const ti = TABS.findIndex((t) => t[0] === "proyek");
  TABS.unshift(TABS.splice(ti, 1)[0]);
  TABS[0][1] = "Beranda";
  S.tab = "proyek";
  const fp = document.createElement("span");
  fp.id = "fp";
  fp.style.fontWeight = "700";
  fp.textContent = "Belum ada proyek dibuka";
  gi("fx").prepend(fp);
  async function seedCfg(pf, p) {
    const r = W.real;
    if (!r || (await r.get(pf + "config", "tarif"))) return;
    const gd = (typeof GD !== "undefined" ? GD : []).find((g) => g.code === p.gw);
    const rr = p.gw === "SUB" && String(p.site).toUpperCase() === "PAGI" ? 140000 : (gd && +gd.reg) || 145000,
      rp = (gd && +gd.phl) || 130000,
      c = clone(DEF_CFG);
    c.klien = "SHELTER " + wsLabel(p.gw, p.site);
    c.saved = true;
    c.reg = { ...c.reg, upah: rr, tarif: rr };
    c.phl = { ...c.phl, upah: rp, tarif: rp };
    c.x = {
      tier: { A: { b: rr, p1: rr, p2: rr }, B: { b: rr, p1: rr, p2: rr } },
      ev: { b: 130000, p1: 130000, p2: 130000, pg: 130000, bonus: 0, from: 0, to: 0 },
      p1: [0, 0],
      p2: [0, 0],
      jkk: 0,
      jkm: 0,
      kode: wsLabel(p.gw, p.site),
    };
    await r.set(pf + "config", "tarif", c);
  }
  function sw(pf, label) {
    if (pf === W.PF) return;
    W.subs.splice(0).forEach((u) => {
      try {
        u();
      } catch (e) {}
    });
    if (unsubMonth) unsubMonth();
    unsubMonth = null;
    watchedMonth = "";
    W.PF = pf;
    W.LBL = label;
    window.__pf = pf;
    Object.assign(S, {
      master: [],
      docs: {},
      months: [],
      proyek: [],
      cfg: clone(DEF_CFG),
      edit: null,
      q: "",
      raw: "",
      rows: [],
      ready: { master: false, cfg: false, meta: false },
    });
    if (window.__H) {
      __H.u.length = 0;
      __H.r.length = 0;
      if (window.__ui) __ui();
    }
    start();
  }
  async function openP(p) {
    const pf = wsPrefix(p.gw, p.site),
      lb = wsLabel(p.gw, p.site);
    try {
      if (pf) await seedCfg(pf, p);
    } catch (e) {}
    G.cur = p.id;
    window.__gwCur = p.id;
    S.month = p.bulan;
    S.monthPicked = true;
    S.tab = "input";
    if (pf !== W.PF) sw(pf, lb);
    else {
      W.LBL = lb;
      watchMonth();
      ensureMonth(S.month).then(render);
    }
    const [y, m] = p.bulan.split("-");
    fp.textContent = lb + " \u00b7 " + MN[+m - 1] + " " + y;
    render();
  }
  /* ===== V47: daftar GW yang bisa ditambah & diedit ===== */
  const GW_DEFAULT = [
    { code: "SUB", name: "Gateway SUB", type: "shift", shifts: ["PAGI", "MALAM"], reg: 145000, phl: 130000 },
    { code: "SEA", name: "Gateway SEA", type: "single", shifts: [], reg: 145000, phl: 130000 },
  ];
  let GD = GW_DEFAULT.map((x) => Object.assign({}, x));
  // V59 (Bagian E): nama lama berawalan "GW " tampil sebagai "Gateway …"; data config--gwdef tidak dimigrasi.
  const gwLabel = (n) => String(n || "").replace(/^GW(?= [A-Za-z])/, "Gateway");
  const gwDef = (c) => {
    const g = GD.find((x) => x.code === c) || { code: c, name: "Gateway " + c, type: "single", shifts: [] };
    return Object.assign({}, g, { name: gwLabel(g.name), rawName: g.name });
  };
  const curMonth = () => {
    const d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
  };
  /* V56: proyek bulan lalu baru masuk arsip 10 hari setelah bulannya berakhir (gaji/invoice dikerjakan awal bulan) */
  const ARC_GRACE_DAYS = 10;
  const isArchived = (p) => {
    if (!p) return false;
    const d = new Date();
    d.setDate(d.getDate() - ARC_GRACE_DAYS);
    const lim = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
    return p.bulan < lim;
  };
  const apiTok = () => {
    try {
      return sessionStorage.getItem("shelter_api_token") || parent.sessionStorage.getItem("shelter_api_token") || "";
    } catch (e) {
      return "";
    }
  };
  async function apiJ(path, opt) {
    opt = opt || {};
    const r = await fetch(
      path,
      Object.assign({}, opt, {
        headers: Object.assign(
          { "Content-Type": "application/json" },
          apiTok() ? { Authorization: "Bearer " + apiTok() } : {},
          opt.headers || {},
        ),
      }),
    );
    let b = {};
    try {
      b = await r.json();
    } catch (e) {}
    if (!r.ok) throw new Error(b.detail || "HTTP " + r.status);
    return b;
  }
  const ro = () => document.documentElement.classList.contains("ds-readonly");
  /* V57: akun yang dibatasi site hanya melihat proyek GW-nya ("Gateway SEA", "Gateway SUB", atau nama site proyek) */
  function scopeSites() {
    try {
      const u = parent.currentUser;
      if (!u || u.is_owner) return null;
      const s = (u.site_scope || []).map((x) => String(x).trim().toLowerCase()).filter(Boolean);
      return s.length ? s : null;
    } catch (e) {
      return null;
    }
  }
  function siteAllowed(p) {
    const sc = scopeSites();
    if (!sc) return true;
    const c = ["GW " + p.gw, p.site, p.site ? "GW " + p.gw + " " + p.site : ""].filter(Boolean).map((x) => String(x).trim().toLowerCase());
    return c.some((x) => sc.includes(x));
  }
  viewProyek = function () {
    const def = gwDef(G.gw),
      shiftMode = def.type === "shift";
    const all = PL.filter((p) => p.gw === G.gw && siteAllowed(p)).sort(
      (a, b) => (a.site || "").localeCompare(b.site || "") || b.bulan.localeCompare(a.bulan),
    );
    const L = all.filter((p) => !isArchived(p)),
      A = all.filter(isArchived);
    const e = G.ed,
      isNew = e === "new",
      p = isNew ? { bulan: S.month || curMonth(), site: "" } : PL.find((x) => x.id === e) || {},
      [py, pm] = (p.bulan || curMonth()).split("-");
    const sites = [
      ...new Set(
        PL.filter((x) => x.gw === G.gw && x.site)
          .map((x) => x.site.toUpperCase())
          .concat(def.shifts || []),
      ),
    ];
    const card = (p) => {
      const [y, m] = p.bulan.split("-"),
        arc = isArchived(p);
      return `<div class="card" style="min-width:250px;${G.cur === p.id ? "border-color:var(--accent)" : ""}"><b>${esc(p.nama)}</b><div class="muted small">${p.site ? '<span class="chip">' + esc(p.site) + "</span> " : ""}Periode ${MN[+m - 1]} ${y}${arc ? ' · <span class="chip warn">Arsip</span>' : ""}${G.cur === p.id ? " · sedang dibuka" : ""}</div>
    ${
      G.arc === p.id
        ? `<div style="margin-top:8px"><label class="small muted" for="arc_note">Keterangan perubahan arsip (wajib)</label><input class="search" id="arc_note" maxlength="300" placeholder="mis. koreksi absen susulan dari PIC" style="width:100%"><div class="row gap" style="margin-top:6px"><button class="btn primary sm" data-g="arcok" data-v="${p.id}">Buka &amp; catat</button><button class="btn ghost sm" data-g="arcx">Batal</button></div></div>`
        : `<div class="row gap" style="margin:8px 0 0">${arc && G.arcOpen !== p.id ? `<button class="btn primary sm" data-g="arc" data-v="${p.id}">Buka arsip</button>` : `<button class="btn primary sm" data-g="open" data-v="${p.id}">Buka proyek</button>`}<button class="btn ghost sm" data-g="${arc && G.arcOpen !== p.id ? "arc" : "ed"}" data-v="${p.id}" data-then="ed">Edit</button>${arc ? "" : G.cf === p.id ? `<button class="btn sm" data-g="del" data-v="${p.id}">Yakin hapus kartu?</button>` : `<button class="btn ghost sm" data-g="cf" data-v="${p.id}">Hapus</button>`}</div>`
    }</div>`;
    };
    const form =
      e != null
        ? `<section class="card"><h2>${isNew ? "Proyek baru" : "Edit proyek"} ${esc(def.name)}</h2><p class="muted small">${shiftMode ? `Satu proyek = satu shift (${esc((def.shifts || []).join(" / ") || "isi nama shift")}) untuk satu periode.` : "Satu proyek = satu periode. Site boleh dikosongkan."} Karyawan, absen, dan tarif tiap proyek tersimpan terpisah.${!isNew ? " Shift/site tidak dapat diubah karena menentukan tempat data karyawan dan absen." : ""}</p><div class="row gap wrapr"><input class="search" id="pf_s" placeholder="${shiftMode ? "Shift, mis. PAGI" : "Site (opsional)"}" value="${esc(p.site || "")}" ${isNew ? "" : "disabled"} style="max-width:200px">${isNew ? sites.map((x) => `<button class="btn ghost sm" data-g="site" data-v="${esc(x)}">${esc(x)}</button>`).join("") : ""}<select id="pf_m">${MN.map((n, i) => `<option value="${i + 1}" ${+pm === i + 1 ? "selected" : ""}>${n}</option>`).join("")}</select><input id="pf_y" type="number" min="2020" max="2100" value="${py}" style="width:100px"><input class="search" id="pf_n" placeholder="Nama (otomatis jika kosong)" value="${esc(p.nama || "")}"></div><div class="row gap" style="margin-top:8px"><button class="btn primary" data-g="save">Simpan</button><button class="btn ghost" data-g="x">Batal</button></div></section>`
        : "";
    const ge = G.gwEd,
      gn = ge === "new",
      gd = gn ? { code: "", name: "", type: "single", shifts: [], reg: 145000, phl: 130000 } : gwDef(ge || G.gw);
    const gwForm =
      ge != null
        ? `<section class="card"><h2>${gn ? "Tambah Gateway baru" : "Edit " + esc(gd.name)}</h2><div class="row gap wrapr" style="align-items:flex-end">
    <label class="field"><span>Kode Gateway</span><input id="gw_code" class="search" maxlength="8" value="${esc(gd.code)}" ${gn ? "" : "disabled"} placeholder="mis. BDG" style="width:120px"></label>
    <label class="field"><span>Nama tampil</span><input id="gw_name" class="search" maxlength="40" value="${esc(gd.rawName || gd.name)}" placeholder="Gateway BANDUNG"></label>
    <label class="field"><span>Jenis</span><select id="gw_type"><option value="single" ${gd.type !== "shift" ? "selected" : ""}>Satu shift (seperti Gateway SEA)</option><option value="shift" ${gd.type === "shift" ? "selected" : ""}>Per shift Pagi/Malam (seperti Gateway SUB)</option></select></label>
    <label class="field"><span>Daftar shift</span><input id="gw_shifts" class="search" value="${esc((gd.shifts || []).join(", "))}" placeholder="PAGI, MALAM"></label>
    <label class="field"><span>Tarif awal Reguler</span><input id="gw_reg" type="number" min="0" step="1000" value="${+gd.reg || 0}" style="width:130px"></label>
    <label class="field"><span>Tarif awal PHL</span><input id="gw_phl" type="number" min="0" step="1000" value="${+gd.phl || 0}" style="width:130px"></label></div>
    <p class="muted small">Kode menentukan tempat penyimpanan data dan tidak dapat diubah setelah dibuat. Tarif awal dipakai saat proyek baru dibuat; tarif per proyek tetap bisa diubah di tab Pengaturan. Karyawan tiap Gateway tersimpan terpisah.</p>
    <div class="row gap"><button class="btn primary" data-g="gwsave">Simpan Gateway</button><button class="btn ghost" data-g="gwx">Batal</button>${!gn && !GW_DEFAULT.some((x) => x.code === gd.code) ? `<button class="btn ghost" data-g="gwdel" data-v="${esc(gd.code)}">Hapus Gateway</button>` : ""}</div></section>`
        : "";
    const ex = G.exp,
      exBulan = ex ? ex.bulan : "",
      [exy, exm] = (exBulan || curMonth()).split("-");
    const expForm = ex
      ? `<section class="card"><h2>Export Excel ${esc(def.name)}</h2><p class="muted small">Mengunduh absensi <b>seluruh proyek ${esc(def.name)}</b> (${all.length} proyek) pada periode yang dipilih dalam satu file. Data Gateway lain tidak ikut. Kode A = Pagi, B = Malam. Kosongkan rentang tanggal untuk memakai bulan penuh.</p><div class="row gap wrapr" style="align-items:flex-end"><label class="field"><span>Bulan</span><select id="ex_m">${MN.map((n, i) => `<option value="${i + 1}" ${+exm === i + 1 ? "selected" : ""}>${n}</option>`).join("")}</select></label><label class="field"><span>Tahun</span><input id="ex_y" type="number" min="2020" max="2100" value="${exy}" style="width:100px"></label><label class="field"><span>Dari tanggal (opsional)</span><input id="ex_f" type="date"></label><label class="field"><span>Sampai tanggal (opsional)</span><input id="ex_t" type="date"></label><label class="field"><span>Template</span><select id="ex_tpl"><option value="">Memuat…</option></select></label></div><div class="row gap" style="margin-top:8px"><button class="btn primary" data-g="expgo" ${G.expBusy ? "disabled" : ""}>${G.expBusy ? "Menyiapkan…" : "Unduh Excel"}</button><button class="btn ghost" data-g="tplmgr">Template Ekspor</button><button class="btn ghost" data-g="expx">Batal</button></div></section>`
      : "";
    const logs = (G.arcLog || []).slice(-5).reverse();
    return `<section class="card"><div class="row gap wrapr">${GD.map((g) => `<button class="btn ${G.gw === g.code ? "primary" : "ghost"}" data-g="gw" data-v="${esc(g.code)}">${esc(gwLabel(g.name))}</button>`).join("")}<button class="btn ghost sm" data-g="gwnew">+ Tambah Gateway</button><button class="btn ghost sm" data-g="gwed">Edit ${esc(def.name)}</button><span class="muted">${L.length} proyek aktif · ${A.length} arsip</span></div><p class="muted small">${G.cur ? `Proyek terbuka: <b>${esc(W.LBL)}</b> (${S.master.length} karyawan).` : `Belum ada proyek dibuka — pilih proyek ${esc(def.name)} di bawah atau buat proyek baru.`} Jenis ${esc(def.name)}: ${def.type === "shift" ? "per shift (" + esc((def.shifts || []).join(" / ")) + ")" : "satu shift"}.</p></section>
  ${gwForm}${form}${expForm}<section class="card"><div class="row between"><h2>Proyek ${esc(def.name)}</h2><div class="row gap"><button class="btn ghost sm" data-g="dimp" title="Impor file Laporan Kehadiran mesin absen / TANGGAL … SHIFT A/B">Impor absensi harian</button><button class="btn ghost sm" data-g="exp" id="btnExportGw" title="Unduh absensi seluruh proyek ${esc(def.name)} dalam satu file Excel">Export Excel</button><button class="btn primary sm" data-g="new">+ Proyek baru</button></div></div><div class="row gap wrapr">${L.map(card).join("") || '<p class="muted">Belum ada proyek aktif. Proyek bulan lalu masuk Arsip 10 hari setelah bulannya berakhir.</p>'}</div></section>
  <section class="card"><details ${G.arcShow ? "open" : ""} id="arcBox"><summary><b>Arsip periode lalu</b> <span class="muted small">(${A.length}) · masuk otomatis 10 hari setelah bulannya berakhir; perubahan wajib diberi keterangan dan dicatat di Log Aktivitas</span></summary><div class="row gap wrapr" style="margin-top:8px">${A.map(card).join("") || '<p class="muted">Belum ada arsip.</p>'}</div>${logs.length ? `<div class="muted small" style="margin-top:8px"><b>Catatan perubahan arsip terakhir:</b><br>${logs.map((l) => `${esc(new Date(l.at).toLocaleString("id-ID"))} · ${esc(l.project)} — ${esc(l.note)}`).join("<br>")}</div>` : ""}</details></section>
  <section class="card"><h2>Tarif per hari</h2><p class="muted small">Proyek baru diisi tarif awal Gateway (Reguler Rp ${(+def.reg || 0).toLocaleString("id-ID")}, PHL Rp ${(+def.phl || 0).toLocaleString("id-ID")}). Ubah di tab <b>Pengaturan</b> setelah proyek dibuka.</p></section>`;
  };
  document.addEventListener(
    "toggle",
    (e) => {
      if (e.target && e.target.id === "arcBox") G.arcShow = e.target.open;
    },
    true,
  );
  document.addEventListener(
    "click",
    async (ev) => {
      const b = ev.target.closest("[data-g]");
      if (!b) return;
      const a = b.dataset.g,
        v = b.dataset.v;
      try {
        if (a === "site") {
          gi("pf_s").value = v;
          return;
        }
        if (a === "gw") {
          G.gw = v;
          G.ed = null;
          G.gwEd = null;
        } else if (a === "new") G.ed = "new";
        else if (a === "ed") G.ed = v;
        else if (a === "x") G.ed = null;
        else if (a === "cf") G.cf = v;
        else if (a === "gwnew") G.gwEd = "new";
        else if (a === "gwed") G.gwEd = G.gw;
        else if (a === "gwx") G.gwEd = null;
        else if (a === "arc") {
          G.arc = v;
          G.arcThen = b.dataset.then || "open";
          render();
          setTimeout(() => {
            const i = gi("arc_note");
            if (i) i.focus();
          }, 30);
          return;
        } else if (a === "arcx") G.arc = null;
        else if (a === "arcok") {
          const note = (gi("arc_note").value || "").trim();
          if (!note) return toast("Keterangan perubahan arsip wajib diisi.");
          const p = PL.find((x) => x.id === v);
          if (!p) return;
          await apiJ("/api/v1/shelter/module-archive-log", {
            method: "POST",
            body: JSON.stringify({ module: "absensi", project: p.nama, month: p.bulan, note }),
          });
          const log = (G.arcLog || []).concat([{ at: new Date().toISOString(), project: p.nama, month: p.bulan, note }]).slice(-50);
          G.arcLog = log;
          await W.real.set("config", "arsiplog", { list: log });
          G.arc = null;
          G.arcOpen = p.id;
          if (G.arcThen === "ed") {
            G.ed = p.id;
          } else {
            await openP(p);
            fp.textContent += " · ARSIP";
            toast("Arsip dibuka. Keterangan tercatat di Log Aktivitas.");
            return;
          }
        } else if (a === "exp") {
          const cp = PL.find((x) => x.id === G.cur && x.gw === G.gw),
            lp = PL.filter((x) => x.gw === G.gw)
              .map((x) => x.bulan)
              .sort()
              .pop();
          G.exp = { bulan: (cp && cp.bulan) || lp || curMonth() };
        } else if (a === "expx") {
          G.exp = null;
        } else if (a === "tplmgr" && window.v59TemplateManager) {
          window.v59TemplateManager("gw", G.gw, { targetLabel: gwDef(G.gw).name });
          return;
        } else if (a === "dimp" && window.v59GwDailyImport) {
          window.v59GwDailyImport(G.gw, gwDef(G.gw).name, () => toast("Absensi harian diterapkan. Buka ulang proyek untuk melihat data terbaru."));
          return;
        } else if (a === "expgo") {
          if (G.expBusy) return;
          const y = +gi("ex_y").value,
            m = String(gi("ex_m").value).padStart(2, "0"),
            f = gi("ex_f").value,
            t = gi("ex_t").value;
          if (!(y >= 2020 && y <= 2100)) return toast("Tahun tidak valid.");
          if (f && t && f > t) return toast("Tanggal awal tidak boleh setelah tanggal akhir.");
          if (window.v59ExportWithTemplate) {
            // V59: ekspor lewat template + progres X/N (job)
            const tpl = gi("ex_tpl") ? gi("ex_tpl").value : "";
            window.v59ExportWithTemplate({ scope: "gw", target: G.gw, title: gwDef(G.gw).name, template_id: tpl,
              month: f || t ? "" : y + "-" + m, date_from: f || t ? f || t : "", date_to: f || t ? t || f : "" });
            G.exp = null;
            render();
            return;
          }
          G.expBusy = true;
          render();
          try {
            const q = new URLSearchParams({ gw: G.gw });
            if (f || t) {
              q.set("date_from", f || t);
              q.set("date_to", t || f);
            } else q.set("month", y + "-" + m);
            const r = await fetch("/api/v1/shelter/gw/export-attendance.xlsx?" + q.toString(), {
              headers: apiTok() ? { Authorization: "Bearer " + apiTok() } : {},
            });
            if (!r.ok) {
              let d = {};
              try {
                d = await r.json();
              } catch (e) {}
              throw new Error(d.detail || "HTTP " + r.status);
            }
            const blob = await r.blob(),
              cd = r.headers.get("Content-Disposition") || "",
              mm = /filename="([^"]+)"/.exec(cd),
              name = mm ? mm[1] : "ABSENSI-GW-" + G.gw + ".xlsx";
            let dl = null;
            try {
              dl = await (window.claude && window.claude.use ? window.claude.use("downloads") : null);
            } catch (e) {
              dl = null;
            }
            if (dl && dl.save) await dl.save({ filename: name, data: blob });
            else {
              const u = URL.createObjectURL(blob),
                an = document.createElement("a");
              an.href = u;
              an.download = name;
              document.body.appendChild(an);
              an.click();
              an.remove();
              setTimeout(() => URL.revokeObjectURL(u), 4000);
            }
            G.exp = null;
            toast("File siap: " + name);
          } catch (er) {
            toast("Export gagal: " + ((er && er.message) || er));
          }
          G.expBusy = false;
          render();
          return;
        } else if (a === "open") {
          const p = PL.find((x) => x.id === v);
          if (p) await openP(p);
          return;
        } else if (a === "del") {
          PL = PL.filter((x) => x.id !== v);
          G.cf = null;
          await W.real.set("config", "proyekgw", { list: PL });
          publishProjectSitesToParent();
        } else if (a === "gwsave") {
          const gn = G.gwEd === "new",
            code = gn
              ? String(gi("gw_code").value || "")
                  .toUpperCase()
                  .replace(/[^A-Z0-9]/g, "")
              : G.gwEd;
          if (!code || code.length > 8) return toast("Kode Gateway wajib: huruf/angka, maksimal 8 karakter.");
          if (gn && GD.some((g) => g.code === code)) return toast("Kode Gateway " + code + " sudah ada.");
          const type = gi("gw_type").value === "shift" ? "shift" : "single",
            shifts = [
              ...new Set(
                String(gi("gw_shifts").value || "")
                  .toUpperCase()
                  .split(/[,;\n]/)
                  .map((x) => x.trim())
                  .filter(Boolean),
              ),
            ].slice(0, 10);
          if (shifts.some((x) => !/^[A-Z0-9][A-Z0-9 \-]{0,19}$/.test(x)))
            return toast("Nama shift hanya huruf, angka, spasi, dan strip (maksimal 20).");
          if (type === "shift" && !shifts.length) return toast("Isi daftar shift, misalnya PAGI, MALAM.");
          const d = {
            code,
            name: (gi("gw_name").value || "").trim().slice(0, 40) || "Gateway " + code,
            type,
            shifts: type === "shift" ? shifts : [],
            reg: Math.max(0, +gi("gw_reg").value || 0),
            phl: Math.max(0, +gi("gw_phl").value || 0),
          };
          const list = GD.filter((g) => g.code !== code).concat([d]);
          list.sort((x, y) => GW_DEFAULT.findIndex((g) => g.code === x.code) - GW_DEFAULT.findIndex((g) => g.code === y.code) || 0);
          const ordered = GW_DEFAULT.map((g) => list.find((x) => x.code === g.code))
            .filter(Boolean)
            .concat(list.filter((x) => !GW_DEFAULT.some((g) => g.code === x.code)));
          await W.real.set("config", "gwdef", { list: ordered });
          GD = ordered;
          G.gwEd = null;
          G.gw = code;
          publishProjectSitesToParent();
          toast(d.name + " tersimpan.");
        } else if (a === "gwdel") {
          if (PL.some((p) => p.gw === v)) return toast("Gateway masih memiliki proyek. Hapus atau arsipkan proyeknya terlebih dahulu.");
          GD = GD.filter((g) => g.code !== v);
          await W.real.set("config", "gwdef", { list: GD });
          G.gwEd = null;
          G.gw = "SUB";
          publishProjectSitesToParent();
        } else if (a === "save") {
          const def = gwDef(G.gw);
          const y = +gi("pf_y").value,
            m = String(gi("pf_m").value).padStart(2, "0");
          if (!(y >= 2020 && y <= 2100)) return toast("Tahun tidak valid.");
          const old = G.ed === "new" ? null : PL.find((x) => x.id === G.ed),
            site = old ? old.site : gi("pf_s").value.trim().toUpperCase();
          if (def.type === "shift" && !site)
            return toast("Isi shift " + def.name + ", misalnya " + ((def.shifts || [])[0] || "PAGI") + ".");
          if (site && !/^[A-Z0-9][A-Z0-9 \-]{0,19}$/.test(site))
            return toast("Nama site hanya huruf, angka, spasi, dan strip (maksimal 20).");
          const bulan = y + "-" + m,
            nama = gi("pf_n").value.trim() || `${wsLabel(G.gw, site)} ${MN[+m - 1].toUpperCase()} ${y}`;
          if (PL.some((x) => x.gw === G.gw && (x.site || "") === site && x.bulan === bulan && x.id !== G.ed))
            return toast("Proyek " + wsLabel(G.gw, site) + " untuk periode itu sudah ada.");
          const l = PL.slice();
          if (!old) l.push({ id: "p" + Date.now().toString(36), gw: G.gw, site, bulan, nama });
          else {
            const i = l.findIndex((x) => x.id === G.ed);
            l[i] = Object.assign({}, l[i], { bulan, nama });
          }
          PL = l;
          G.ed = null;
          await W.real.set("config", "proyekgw", { list: l });
          publishProjectSitesToParent();
        }
      } catch (er) {
        toast("Gagal menyimpan: " + ((er && er.message) || er));
      }
      render();
    },
    true,
  );
  const w2 = setInterval(() => {
    if (W.real) {
      clearInterval(w2);
      W.real.watch("config", "proyekgw", (d) => {
        PL = ((d && d.list) || []).map((p) => (p.site != null ? p : Object.assign({}, p, { site: legacySite(p) })));
        publishProjectSitesToParent();
        syncAllProjectEmployeesToCentral();
        render();
      });
      W.real.watch("config", "gwdef", (d) => {
        const l = d && Array.isArray(d.list) ? d.list.filter((g) => g && /^[A-Z0-9]{1,8}$/.test(g.code)) : [];
        GD = GW_DEFAULT.map((g) => Object.assign({}, g, l.find((x) => x.code === g.code) || {})).concat(
          l.filter((x) => !GW_DEFAULT.some((g) => g.code === x.code)),
        );
        render();
      });
      W.real.watch("config", "arsiplog", (d) => {
        G.arcLog = (d && d.list) || [];
      });
    }
  }, 300);
  /* ===== V47 Opsi C: Ambil dari Dokumentasi Shelter ===== */
  const curProject = () => PL.find((x) => x.id === G.cur) || null;
  window.__gwCurProject = curProject;
  const docLabel = (p) => "GW " + p.gw;
  /* V56: menu Dokumentasi Shelter disembunyikan → kartu ambil absensi ikut disembunyikan */
  function shelterOn() {
    try {
      return !!(window.parent && window.parent.SHELTER_MENU);
    } catch (e) {
      return false;
    }
  }
  function pullCard() {
    const p = curProject();
    if (!p || p.bulan !== S.month || !shelterOn()) return "";
    const P = G.pull;
    const hist = (G.pullLog || [])
      .filter((x) => x.month === S.month)
      .slice(-5)
      .reverse();
    let body = "";
    if (P && P.loading) body = '<p class="muted">Memuat absensi yang sudah disetujui…</p>';
    else if (P && P.err) body = `<p class="muted">Gagal memuat: ${esc(P.err)}</p>`;
    else if (P && P.rows) {
      const n = P.rows.filter((r) => r.pick).length,
        stc = { baru: "ok", beda: "warn", sama: "", luar: "warn" };
      body = P.rows.length
        ? `<div class="tw" style="max-height:340px;overflow:auto"><table class="t"><thead><tr><th><input type="checkbox" data-pl="all"></th><th>Tanggal</th><th>Nama</th><th>NIK</th><th>Posisi</th><th>Masuk</th><th>Pulang</th><th>Di modul</th><th>Status</th></tr></thead><tbody>${P.rows.map((r, i) => `<tr><td><input type="checkbox" data-pl="row" data-i="${i}" ${r.pick ? "checked" : ""} ${r.can ? "" : "disabled"}></td><td>${esc(r.date)}</td><td><b>${esc(r.person_name)}</b>${r.flags.length ? `<div class="small muted">⚠ ${esc(r.flag_labels.join(", "))}</div>` : ""}</td><td>${esc(r.nik || "—")}</td><td>${esc(r.tipe || "—")}</td><td>${esc(r.in_time || "—")}</td><td>${esc(r.out_time || "—")}</td><td>${esc(r.cur || "—")}</td><td><span class="chip ${stc[r.st] || ""}">${esc(r.stText)}</span></td></tr>`).join("")}</tbody></table></div>
      <div class="row gap" style="margin-top:8px"><button class="btn primary" data-pl="apply" ${n && !ro() ? "" : "disabled"}>Terapkan ${n} data terpilih</button><button class="btn ghost" data-pl="close">Tutup</button><span class="muted small">Data yang sudah sama tidak dicentang. Data lama dengan jam berbeda baru diganti bila Anda mencentangnya.</span></div>`
        : `<p class="muted">Tidak ada absensi ${esc(docLabel(p))} yang disetujui untuk ${esc(S.month)}.</p><button class="btn ghost" data-pl="close">Tutup</button>`;
    }
    return `<section class="card"><div class="row between wrapr"><div><h2 style="margin:0">Ambil dari Dokumentasi Shelter</h2><p class="muted small" style="margin:4px 0 0">Absensi berketerangan <b>${esc(docLabel(p))}</b> periode ${esc(S.month)} yang sudah disetujui di Dokumentasi Shelter. Bandingkan, centang, lalu terapkan. Setiap penerapan dicatat dan bisa dibatalkan.</p></div>${P ? "" : `<button class="btn primary" data-pl="load">Ambil dari Dokumentasi Shelter</button>`}</div>${body}
    ${hist.length ? `<div class="small muted" style="margin-top:8px"><b>Riwayat penerapan:</b>${hist.map((h) => `<div>${esc(new Date(h.at).toLocaleString("id-ID"))} · ${h.added.length + h.replaced.length} data${h.undone ? " · <i>dibatalkan</i>" : ` <button class="btn ghost sm" data-pl="undo" data-id="${esc(h.id)}" ${ro() ? "disabled" : ""}>Batalkan</button>`}</div>`).join("")}</div>` : ""}</section>`;
  }
  async function loadPull() {
    const p = curProject();
    if (!p) return;
    G.pull = { loading: true };
    render();
    try {
      const d = await apiJ("/api/v1/shelter/attendance/for-module?" + new URLSearchParams({ project_label: docLabel(p), month: S.month }));
      const shifts = (gwDef(p.gw).shifts || []).map((x) => x.toUpperCase()),
        mine = String(p.site || "").toUpperCase();
      const doc = S.docs[S.month] || { days: {} },
        byNik = new Map(S.master.map((m) => [String(m.nik || ""), m])),
        byName = new Map();
      S.master.forEach((m) => {
        const k = String(m.nama || "")
          .toUpperCase()
          .replace(/\s+/g, " ")
          .trim();
        byName.set(k, byName.has(k) ? null : m);
      });
      const rows = d.items.map((it) => {
        const m = (it.nik && byNik.get(it.nik)) || byName.get(String(it.person_name).toUpperCase().replace(/\s+/g, " ").trim()) || null;
        const tipe = m ? m.tipe : it.employment_type === "PHL" ? "PHL" : it.employment_type === "Reguler" ? "REGULER" : "";
        const dd = it.date.slice(8, 10),
          t = tipe ? tcode(tipe) : "";
        const ex = m ? (doc.days[dd] || []).find((e) => e[0] === m.nik && e[2] === t) : null;
        const jam = it.in_time || it.out_time || "";
        const its = String(it.site || "")
            .toUpperCase()
            .trim(),
          otherShift = its && shifts.includes(its) && its !== mine;
        let st,
          stText,
          can = true;
        if (otherShift) {
          st = "luar";
          stText = "Shift lain (" + its + ")";
        } else if (!m) {
          st = "luar";
          stText = "Belum ada di karyawan proyek ini";
          can = false;
        } else if (!ex) {
          st = "baru";
          stText = "Baru";
        } else if ((ex[1] || "") === jam) {
          st = "sama";
          stText = "Sudah sama";
          can = false;
        } else {
          st = "beda";
          stText = "Jam berbeda";
        }
        return Object.assign({}, it, {
          m,
          tipe,
          dd,
          t,
          jam,
          ex,
          cur: ex ? ex[1] || "hadir" : "",
          st,
          stText,
          can,
          pick: st === "baru" && !it.flags.length && !otherShift,
        });
      });
      G.pull = { rows };
    } catch (e) {
      G.pull = { err: e.message };
    }
    render();
  }
  async function applyPull() {
    const P = G.pull;
    if (!P || !P.rows) return;
    const pick = P.rows.filter((r) => r.pick && r.can);
    if (!pick.length) return;
    const doc = clone(S.docs[S.month] || { days: {} });
    doc.days = doc.days || {};
    const added = [],
      replaced = [];
    for (const r of pick) {
      const list = (doc.days[r.dd] = doc.days[r.dd] || []);
      const i = list.findIndex((e) => e[0] === r.m.nik && e[2] === r.t);
      const entry = [r.m.nik, r.jam, r.t];
      if (i >= 0) {
        replaced.push({ dd: r.dd, old: list[i], entry });
        list[i] = entry;
      } else {
        added.push({ dd: r.dd, entry });
        list.push(entry);
      }
    }
    await saveDoc(doc);
    const p = curProject(),
      id = "pl" + Date.now().toString(36);
    const log = (G.pullLog || []).concat([{ id, at: new Date().toISOString(), month: S.month, added, replaced }]).slice(-40);
    G.pullLog = log;
    await save("config", "shelterpull", { list: log });
    try {
      await apiJ("/api/v1/shelter/module-pull-log", {
        method: "POST",
        body: JSON.stringify({
          module: "absensi",
          project: p && p.nama,
          project_label: p && docLabel(p),
          month: S.month,
          count: pick.length,
          pull_id: id,
        }),
      });
    } catch (e) {}
    G.pull = null;
    toast(pick.length + " absensi dari Dokumentasi Shelter diterapkan (" + added.length + " baru, " + replaced.length + " diganti).");
    render();
  }
  async function undoPull(id) {
    const log = clone(G.pullLog || []),
      h = log.find((x) => x.id === id);
    if (!h || h.undone) return;
    await ensureMonth(h.month);
    const doc = clone(S.docs[h.month] || { days: {} });
    doc.days = doc.days || {};
    for (const a of h.added) {
      const l = doc.days[a.dd] || [];
      const i = l.findIndex((e) => e[0] === a.entry[0] && e[2] === a.entry[2] && (e[1] || "") === (a.entry[1] || ""));
      if (i >= 0) l.splice(i, 1);
      if (!l.length) delete doc.days[a.dd];
      else doc.days[a.dd] = l;
    }
    for (const a of h.replaced) {
      const l = (doc.days[a.dd] = doc.days[a.dd] || []);
      const i = l.findIndex((e) => e[0] === a.entry[0] && e[2] === a.entry[2]);
      if (i >= 0) l[i] = a.old;
      else l.push(a.old);
    }
    if (h.month === S.month) await saveDoc(doc);
    else {
      await save("absen", h.month, doc);
      S.docs[h.month] = doc;
    }
    h.undone = new Date().toISOString();
    G.pullLog = log;
    await save("config", "shelterpull", { list: log });
    const p = curProject();
    try {
      await apiJ("/api/v1/shelter/module-pull-log", {
        method: "POST",
        body: JSON.stringify({
          module: "absensi",
          undo: true,
          project: p && p.nama,
          month: h.month,
          count: h.added.length + h.replaced.length,
          pull_id: id,
        }),
      });
    } catch (e) {}
    toast("Penerapan dibatalkan.");
    render();
  }
  async function loadPullLog() {
    try {
      const d = await store.get("config", "shelterpull");
      G.pullLog = (d && d.list) || [];
    } catch (e) {
      G.pullLog = [];
    }
  }
  document.addEventListener(
    "click",
    async (ev) => {
      const b = ev.target.closest("[data-pl]");
      if (!b) return;
      const a = b.dataset.pl;
      try {
        if (a === "load") {
          await loadPullLog();
          await loadPull();
        } else if (a === "close") {
          G.pull = null;
          render();
        } else if (a === "apply") {
          b.disabled = true;
          await applyPull();
        } else if (a === "undo") await undoPull(b.dataset.id);
      } catch (e) {
        toast("Gagal: " + ((e && e.message) || e));
        render();
      }
    },
    true,
  );
  document.addEventListener(
    "change",
    (ev) => {
      const b = ev.target.closest("[data-pl]");
      if (!b || !G.pull || !G.pull.rows) return;
      if (b.dataset.pl === "all")
        G.pull.rows.forEach((r) => {
          if (r.can) r.pick = b.checked;
        });
      else {
        const r = G.pull.rows[+b.dataset.i];
        if (r) r.pick = b.checked;
      }
      render();
    },
    true,
  );
  {
    const _vi = viewInput;
    viewInput = function () {
      return pullCard() + _vi();
    };
  }
  const _openP = openP;
  openP = async function (p) {
    G.pull = null;
    await _openP(p);
    loadPullLog().then(render);
  };
  /* V47: kirim ringkasan angka proyek yang sedang dibuka ke menu Ringkasan (tanpa data pribadi) */
  let sumSig = "",
    sumT = null;
  let nmCache = { sig: "", n: 0 };
  async function unknownCount(names) {
    const sig = names.join("|");
    if (nmCache.sig === sig) return nmCache.n;
    try {
      const r = await apiJ("/api/v1/shelter/module-names-check", { method: "POST", body: JSON.stringify({ names }) });
      nmCache = { sig, n: r.count || 0 };
    } catch (e) {
      return 0;
    }
    return nmCache.n;
  }
  async function postSummary() {
    try {
      const p = curProject();
      if (!p || p.bulan !== S.month || !(S.ready && S.ready.master && S.ready.cfg)) return;
      const md = S.docs[S.month];
      if (!md) return;
      const mxR = buildMatrix(S.month, "REGULER", S.master, md),
        mxP = buildMatrix(S.month, "PHL", S.master, md),
        iv = invoiceCalc(mxR, mxP, S.cfg);
      /* V57: angka kesehatan proyek untuk menu Peringatan (tanpa nama/NIK/rekening) */
      const now = new Date(),
        td = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0");
      const [yy, mm] = S.month.split("-").map(Number),
        nd = new Date(yy, mm, 0).getDate();
      let miss = 0;
      for (let d = 1; d <= nd; d++) {
        const ds = S.month + "-" + String(d).padStart(2, "0");
        if (ds > td) break;
        if (new Date(yy, mm - 1, d).getDay() === 0) continue;
        const v = (md.days || {})[String(d).padStart(2, "0")];
        if (!(v && v.length)) miss++;
      }
      const worked = [...mxR.rows, ...mxP.rows].filter((r) => r.total > 0);
      let rekBad = 0;
      try {
        rekBad = worked.filter((r) => bankCheck(bkInfo(r.m.nik, r.m.tipe), r.m.nama).level === "bad").length;
      } catch (e) {}
      const unk = await unknownCount([...new Set(worked.map((r) => r.m.nama).filter(Boolean))].sort());
      const item = {
        key: p.id,
        name: p.nama,
        period: p.bulan,
        group: "GW " + p.gw,
        site: "GW " + p.gw,
        archived: isArchived(p),
        hc: S.master.filter((m) => !m.off).length,
        hadir_reg: mxR.total,
        hadir_phl: mxP.total,
        hadir: mxR.total + mxP.total,
        upah: Math.round(mxR.total * (+S.cfg.reg.upah || 0) + mxP.total * (+S.cfg.phl.upah || 0)),
        tagihan: Math.round(iv.total || 0),
        days_missing: miss,
        rek_bad: rekBad,
        unknown_names: unk,
      };
      const sig = JSON.stringify(item);
      if (sig === sumSig) return;
      sumSig = sig;
      apiJ("/api/v1/shelter/module-summary", { method: "POST", body: JSON.stringify({ module: "absensi", items: [item] }) }).catch(() => {
        sumSig = "";
      });
    } catch (e) {}
  }
  {
    const _rn = render;
    render = function () {
      const r = _rn.apply(this, arguments);
      clearTimeout(sumT);
      sumT = setTimeout(postSummary, 3000);
      return r;
    };
  }
  /* Excel kernet */
  function kerRekap() {
    const wb = new ExcelJS.Workbook(),
      X1 = buildMatrix(S.month, "KERNET", S.master, S.docs[S.month], { all: S.showAll }),
      mn = MON();
    wb.calcProperties = { fullCalcOnLoad: true };
    polishLog(rincianSheet(wb, "KERNET", S.month, "KERNET"));
    polishMx(matrixSheet(wb, "REKAP", X1, "KERNET", "phl"), X1, false, S.cfg.ker.upah);
    dbSheet(wb, "DATABASE " + mn, "KERNET");
    polishDb(wb.getWorksheet("DATABASE " + mn));
    return wb;
  }
  function kerFull() {
    const wb = new ExcelJS.Workbook(),
      mx = buildMatrix(S.month, "KERNET", S.master, S.docs[S.month]),
      K = calcKer(),
      x = K.x,
      c = S.cfg.ker,
      N = mx.N,
      n = K.rows.length,
      tr = n + 2,
      last = Math.max(n + 1, 2),
      tc = colL(7 + N);
    wb.calcProperties = { fullCalcOnLoad: true };
    polishLog(rincianSheet(wb, "INPUT_HARIAN", S.month, "KERNET"));
    polishMx(matrixSheet(wb, "REKAP ABSEN", mx, "INPUT_HARIAN", "phl"), mx, false, c.upah);
    const g = wb.addWorksheet("GAJI");
    g.addRow(["NO", "NIK", "NAMA", "HARI HADIR", "UPAH PER HARI", "UPAH"]);
    styleHead(g.getRow(1), 1, 6);
    K.rows.forEach((r, i) => {
      const rn = i + 2;
      g.addRow([
        i + 1,
        r.m.nik,
        r.m.nama,
        { formula: `IFERROR(INDEX('REKAP ABSEN'!${tc}:${tc},MATCH(B${rn},'REKAP ABSEN'!C:C,0)),0)`, result: r.hk },
        c.upah,
        { formula: `D${rn}*E${rn}`, result: r.up },
      ]);
    });
    g.addRow([
      "",
      "",
      "JUMLAH",
      { formula: `SUM(D2:D${last})`, result: K.hk },
      "",
      { formula: `SUM(F2:F${last})`, result: sumA(K.rows, "up") },
    ]);
    widths(g, [5, 19, 32, 12, 15, 16]);
    g.getColumn(2).numFmt = "@";
    for (const k of [4, 5, 6]) g.getColumn(k).numFmt = "#,##0";
    box(g, 1, 1, tr, 6);
    bandRow(g, tr, 1, 6);
    pageFit(g, 0);
    const v = wb.addWorksheet("INVOICE"),
      [yy, mm] = S.month.split("-"),
      S2 = (a, val) => {
        v.getCell(a).value = val;
      };
    S2("A1", "INVOICE KERNET");
    v.getCell("A1").font = { bold: true, size: 16 };
    S2("A2", "No");
    S2("B2", `${S.cfg.invPrefix}/${yy}/${mm}/KER`);
    S2("A3", "Kepada");
    S2("B3", S.cfg.klien);
    S2("A4", "Alamat");
    S2("B4", S.cfg.alamat);
    S2("A5", "Periode");
    S2("B5", `1 - ${N} ${MONTHS[+mm - 1]} ${yy}`);
    ["URAIAN", "ORANG-HARI", "TARIF", "JUMLAH"].forEach((h, i) => {
      v.getCell(7, i + 1).value = h;
    });
    styleHead(v.getRow(7), 1, 4);
    S2("A8", "Biaya tenaga kerja kernet");
    S2("B8", { formula: `GAJI!D${tr}`, result: K.hk });
    S2("C8", c.tarif);
    S2("D8", { formula: "B8*C8", result: K.base });
    S2("A9", "Management Fee " + x.fee + "%");
    S2("D9", { formula: `D8*${x.fee}/100`, result: K.fee });
    S2("A10", "Subtotal");
    S2("D10", { formula: "D8+D9", result: K.sub });
    S2("A11", "PPN " + x.ppn + "%");
    S2("D11", { formula: `D9*${x.ppn}/100`, result: K.ppn });
    S2("A12", "PPh 23 (" + x.pph + "% dari fee)");
    S2("D12", { formula: `-D9*${x.pph}/100`, result: K.pph });
    S2("A13", "TOTAL TAGIHAN");
    S2("D13", { formula: "D10+D11+D12", result: K.total });
    v.getRow(13).font = { bold: true };
    S2("A15", "Terbilang");
    S2("B15", terbilang(Math.round(K.total)) + " rupiah");
    widths(v, [44, 14, 14, 18]);
    for (const k of [2, 3, 4]) v.getColumn(k).numFmt = "#,##0";
    box(v, 7, 1, 13, 4);
    bandRow(v, 10, 1, 4);
    pageFit(v, 0);
    return wb;
  }
  /* ===== V59: disalin dari GW.html (acuan) — Excel kernet baku (kerFull2 + data dokumen), memo peakseason, Excel PHL SEA/SUB, payroll PHL 2 periode & payroll Reguler ===== */
/* ===== Excel KERNET format baku (meniru INVOICE_KERNET_PERIODE contoh) ===== */
const KX_SIG1="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAALwAAAC6CAYAAAAUECe2AAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAAFxEAABcRAcom8z8AABr+SURBVHhe7d0HlGRbVcbxXV1veqZ6RkUJRjAHDJgwiwEwIgbADAKKYnzmhGLOophFRDGiomJAxYwSVBQQE4oiiPrMYngqiuBz/R7nuO46VlXfW11163b1/q/Vq2e6qrvSvufs8O19IpIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZJk4swi4jYR8eoRcaW9MUkOkftFxOMj4t3aG5LkULgWEV8TEd8cEU+JiBdFxL3bOyXJIfBSEfGoiLgpIv4wIl4YEf8ZEfdp75gkh8CHFmN/SMSVV42IT42I/yrfk+SgeJmyut84n1+uPvsdIuJvI+LTm/smybnnFSPiSS8x+OP3KD97u4j4xzT45BB5hYj4jYj4j4h494g4eolrE/8TEZ/U3jlJzjuvHBF/FRG/GRGvUQz+cyLivyPik9s7J8l557YR8eclJVl5i4j4+3RpkkOkGvxXdX52x4j4mzT45BCpBv8VnZ9Z4f86Ij6j87MkOQgYvNX8iRFxt4i4LiLeMiL+PSI+q71zkpx3bhkRP1cKTz9UJAbvXCqu8vFJclBQRz6wyAk+svzs+oh4bHO/s/LmEfEO7Q8njGxVcqC8ZzH4h5YL4DuLWnJbHzpD/52I+IuI+IDyGFNG9flTIuJd2huSw2ARET8bEb9a/v3kiPj1LRim31e1/e3iMvl69jlwle4cEc+PiG9pb0gOh++OiGdExBcVw7TCnZV5RDy6/L3vK9JjorT7tnecEHa1by/P2XuRHCifGxEvKDr4PyrB7DawW1jhX75kgH4hIn4/Im7R3nECXCq1B6s7g89K8wHDwJ9bjFEefhvwgaU8u5qcryu+/Ct1fjYVBNYkFYydlijl0QfMm0TE30XEj0bE1fbGDeES/HP52+DTf2NEPKeoNKeEHchuJB3708XgP629U3IY3L64MVY2FdYqEz4r3CTCtKkbPPeKRFqXl4zVJ5b3IqUVB4jJBIJV8oJvKzr4e7Z32hAG7wJ60/L/qRq8IJqBM3TP8fPT4A+Xjy7b9ztGxBsWScGHtHfakGUG/w0TM3hxxj+VDFLlW9PgDw/G92ElTViFY3LmDP4HI+LlmvtvQmvwkNvWPjgFg3/7iPiTIoV+rfIzmaQ0+ANE48eNEfHUjvG5COTLnxcRr9PcfxOWGfxPFu3OSedn+8CO9g/Fb39YJ02aBn+A8Nu/o7gyH9PcRl4gNfdxW5AWVIOvQasKq+B4WzHCWfixiPizoh/q7jZp8AcIV8YHyp9uXZf3ioh/LdXGbRn8G5f/G+zkInvf5n5jIyj1PFzULWnwB4YUpKCRdsYAphZbuwIU1+Ol2xsHUg3+9YsLQ36sYdzsyn2hb9cF/ZiIuFV7Yxr84UH2K1BdlWs/LsagYLTqPn1h8IJgu4bpCApbdo59YTf75RKkvkF7Y4HB8+kZfBaezjnSjf9WSuaEXauQqhPQnnW25McXw/mSiHi/MgqE8e8LKdgXF73/qtfP4Kt4LFsczzG2csaufH5aSvAuHUO93N44gDsVLc3TSrD6uC1IjjflnTquDKNehbjFBVH7A5JziA9RU4c03Fu1Ny6BroQe/g86+elNcLHQ5rh4fGkd3Adev5iFaE2t4TSkZMU5qYc/hzA6VUQG9+XtjWv40oj4y4h4vfaGAZDbVn+YpEB8sA/EItwpLk0fXi0intVUX5NzQnVP6GSGaNzNqRHcfsQZ0pPcF4/r8fsa27aRiaLBpxHqK3vm/v1xGvz5w7E1v1fEYbdubzwFxSE+v8qrlXoTjN6WFVmV8x4D74E4glRZ+2If0uDPKV9ftvIPbm/ogRw8bTitCVHZJphRWf33z25vHAm5dH20pwXqXdLgzyH3iIh/iYiv3tAlkcn4pmKsX3hKZmMZZs1rlZOZESx2Z1eOBXfm6SVL9LLtjWuoBi/uSM4BqqV/WlKBZxGByegoFnGLhmRrXGDGclBFKvCYTKy1b2xc9NwyupmhBi9o3WeRLBmAD5or8+MDP+gWq/ojyk7R90Q/v2NHIECT6ZEl0idrpxkb+fQ6JWFVoWkZDP53S/P5kAs92QN0Kj9SXBEr7Lu2dxgINaVJBnLSfdKKb1se+4dLo7b+WIZDQyO/PyYqvdyqt2lvOIXXLAZPgkBGnEwUq6vqIANldD8fEbdr7zQQmRbukULUaZMGiLF+LSJ+qxMkyox8cXk+ThgZEy17gu43am84Bc9docru0HdnS/aABmQNDTUz4uias8Ifp5ykQVmX7eE6/WJxpUwf7mK8HrdobIOnhTFgahPo5L2X79PekEyHXyruA8MjIzir2hGKRwyWwX/ZmozPh5eLzAya1l8mWmPwZ3WvhsLgv6f9YU9o9j3nNPgJwrf+2pJZMO+dbuaZEfEq7R03hLxApZJfuyzrw89lHKqqrbGDwRNuje0ecGlo+2sDyhAU3jznNPgJws/24fiQiKOstLTcZ1E6duGHS9GRDLdG6wIQHEtdrmrscPAx9aFm8W09pz58bHkvZIu0NQ4hDX7CMDQTb2sZXSpxaKHoNMyQ59bI1nRL9NoErf7rlJDy+RrD1QXOkiYdiljihuLiDX3cNPiJYy4ig9JGt4tVtBZjui16jsTpExy7+L63VC/bHtpdY2wet2aItABp8BPGgQOyIz+wJqjcBgpZCkpWbCs+Y1fFPC316TnZdWhzHDYwJnY+7tRXDnRr3r+4cPvs0EqWwGdX/n/Ujlb2Lh9YRmrTxdDKWz1PM3YIZL+rrLSn5fK3jYDee0OxOWS1luJVtBJ/JBPB5CxN0gYbLcuObBtuDSGYwpZiVN/mEKlNByy4WIzIGBsLgcovA25rBKuwEzkRRZp32XSHZGQMNTKZ1xBU5fwx4Ac/pRg82e2Q/lQXh8FHBkDtA6cTKqDZDWVv+owEpxYVbJu4kOyZh5cPb8yDt/jDVngKRO7NEKRO+fBy9fuirvRiD8a87hQScYeMFC392BqgpOEzy4dGozIWAlW7ieDYCi9AHrLVS5lOoU/Uyq590YX7hIi4a3uHQtfgV9UXkhHgSjB223OfgHEb+MAZiO2dxsQAVpXcvj48+P/Spj8xMFuyKwx4FXiLK8iI22C6Gjzx2bIJZckI1JXd9DAuwljQtwuOq/iLIXgen9Dcbx1aBv2e3WFsEdkqqCi9l9KWmlQYftd9oTxVVDPTJhkZQqhq7MZIjIUpZR63e6IdA7Ayyq0PSYWaPia3PYXpwV2I2szPoQcSZ9jF3iwivr+89ge1v5DsllrR5MaMubJXYzetqztYVdbCVs8leOvOz0+jKhDv3t4wAVSDXch6cO1mmj9qX4Edbgpu2IVgXyv7B5XHZQD87y7Gdhh7YbVeFfQtw8ou6FWlHZLSHBvVVRMXVJYZPT2OphZ9uSQcAngTkZMtY7QFo/PGj7myy77waXU5ya4s4z5FTMbV6Tu3Ru1AsCtbM7amZhM0oPPhjd2zuwraFa/sUr5oiOy+Dy59AGb/CHa5edsW7x083ZV9TGNXYdTepki0aqQ05OQZg0FLQ7IYZq8znKFirn3gfee2kTVzaejq9fiqGptmRhZNneq7z8qkBula4wXJLzbR4V9I9rWy89OlDW3jZAvroFFxYaj29hlQWjEciqbmPFQvuXLcGe5bi+Ya7o3jfO5YFigBr8+tfunvHfLeXEiqCnHMPDv41E7v89guuD5b8heU+y8ziGV4DJ1ZKrUyNlOHwbug++p/Xre4OOoUdjGHSijW5Uq/Au6EEdW/MnKACm16fHIy2r4zGI3gI2/oO2SpGnzNfEwR7ll10Ri8I3vUP/ysr0BPQc6qr+vMa9XvmzQI4qjzzjotbBNszXxVu0ofUVVFBdYKKMA1y6UPn1eMQKfU1CAwo/URhMIO6/WRF/hshh7G5jX63bE/z8mj/Yw/zF906NiYkMsKukgHhg5Nlc0RpBln0bdRQkHHNm8q8dSop3JrVhc73eboaE4dWn3yeoBzHxSzhrh7Fwoleu7EmMpHMD6GbhV77/bGnmiQ8MEapdfnsGHBqmzGI9sbRsLissw14caRLnstz1ssFlySS4vFVQI90gM/1wx+GqZGmJYggyUmGrJjXghE8XK6dCZ9AsVtYWXnf/NRz1L5pEfRDGJCb5+xIE4A11QhnXnWYzGH4nUazORCb3GAm0ljN52c3OLZi8Xi5sMTLl++ahGSe2fw69SpdgQ6e5kZ9zUPp2994sKgLM+dULrvszpuC26TLMJZjb1iJeOr9vHjvU6BsR3NgKeKgF1McNpF7/eX9e2Kgbyfq35f3t9FyRjbCWoKRopsN8xms+ff8pa3fu511113s8Efzxd2Pm6O33t8cfs8V1p6v6d6bECVw+LcR5HKYXApRWioklurY1u63zWaH3Tkb8PYYasnJrPC9cFsG49f/X4pSoZiqoGpC6tW/nqxOP+1q8WX/RFQquA6ZXyZy+I5MkjxhrRht1jGuDWn3//y5ctPuHr12g0Rl+wCl2azuaFWVn41Ed9d2AzfDsU1q7uk7+QIfS76C4ncLiPZ1HfeFIIwDc0UgdtCClUcYBtftcJ2YfDEWQ8oRiIvb/ArY2d4qsvLmkuqnIHhdncHpfxaQ7CALDM6f9MqLIVqDGEdg+1isUKrLN9+Nps9eTabSR5ILboQuTOqqXYIF5PG9Z/pfPkZ+QXfPVmBN9KHo5N/2Wq0K+g9GNS2z1uy8nIXGE2fJml+sVXRauv5KNao3Aoc64mDZty3kPAyRo9lla4jP/yueTluo3TsXgxQNa5js43940bWeMP7T9/DkE9ms9ljZ7OZ53W72WxWdwWCN1KKZAN8SE8suetVwqxdYFa6ld33XWD1tWOZ53IaVnhVSCu7ynIXRmlF9R51ffXXLi6P+9/76OjoxfP5/OZhsfP5/M7z+fxZ8/n87kdHR08qxl8XEoGjPlaHMvj33UoGpRaDzPTxeFXv7/2xA1jtf6qMGHT/HNexISZwycosyxTsCheZ1c8KuSsYEnfD7rFO+sv9ESBaObkYbYO0YI+ex6rbPWbT8ZkMU3Ho+sVicdNisbj5VJErV648dLFYCMKvLBYL76/iXT21UCDrsVR4IS2pmk32DO6Mi6/KfRm2x7HSew4+J/9vA91dwZU7mFNHvPm23FrJG4M6noJvu079eFYYjIKSgG6VEpKfS1duJ3ABEpG1qUz+uNQht4J/DHHBo0s2a3bt2rV7nJyc3HhycuKkk1gsFg+5cuUKN+fq8fHxI+bz+QuPjo7qiqxryU5SYyXZHBeav8UVEnzyxevsSS6ZncRFcv9ygVqgxjJ4u754pK9+Z7J4IwV23txVWYhtw9itZHzWMQRMZLGCUVKFFquWCcMueMbDb2f0rcHXefTuV08Ol0VxAVAkxrVr1251+fLlpx0fXzZR7OqlS8fPOT4+Vsc4ms+P7zmfz18wn89v/n+ZTMA/r/6+7y4eq7ZYijF3s0tcIfl22Ri+vy4oGaVlMcUu8PoF1i64MRfGreKNt7IJnPqeBn1WVPi4BtJlywxwFzhtm6EShrVuDT+ayyMzA9VlKy8fukWGxG4hnw0rHq1PFdRZpe0kTz0+Pma0XBLBaL1NCrH65Z6P7q2K52XkHkMnIeC2tIE2N4sr4z0kEdDZxSUaq5CkOCcoZy/nUl6s1OyNHzq8aFP4gQIuO8oYK3vFziUX7rG7aUWBrFVS40SljhuxK7RU94j82IqresmIa5me4XlPuUYCTHqXbgKAvy9n7kKgUW/PePI8aYA8PrdoXSrV+A7NHnYuhrhtvD4XslqM1yClKo6hwfH87GKrXMRJIur3xAVHYyBF6EOUkVm2eu4SBsn4rJ71uJ17dWTH3VXfKq4R3PThFrEGg+f2yNpYYblB3d+/U0ltem+5L12MHhQfuM3QpWUrsyDbRSRb0+5GLf6G53OWZhyP4cvfsCup0Npp+OreM0UswbT4wb+5e56/C1c6+VygHcyTtkLsYnVo4Z8yII+pGrlu5doFHo8bQWzFIK2sctjLTuGWgZGt4V+3UgEGz4WR6pTC1B/Qxj3EXdWoVY67r9Xfo40RrLfuSsXKKlDtM2ZENojBD2nIsUr7zK3YMldO9fYlbcqVs+PZgSwGdioXLztx8dr1vCaxBC3+5I/O9GbWlV0FUSfMrhGg2v48poLJvlR6gjyrkqqr+EFpfhmkFTTmPui2nZDBK2IJUtUrlh1qzKA0WHDblg129f9tjcjTrN3X4AXnJBsucs+di+czYeACYdky7oodUObIfe9SfPXz0Ni+FD4X31LxRMFkDGzjVIhchzGFaC3kv1YxH7J8+KpUqJWVrMAK18oc/I7tver0V82+UZlVAd2WYa+CwXsey1wa+X4XrHiDkUtOcMG8fsYtLapx3bx5wXC3tnAweBOsOsZSjIXtmb9rpd8nDF4q0AdudV93ercYgxJRkNmFwUth+hs0MPu8gMGQidvqe+sC42bYYZwfVacW+G4nsDNJY2rwvjCM7T9PAb5z1cLQyDD4dTJZRiP11mp7+P5cAf6/9OWYeqNl6HQSYDu4jfhObYPcwOt0wcpKCT5Jh2uFNzlwaoM2F0WgJR0o9bduhWdAAjereHerV5HlDgpcTfndF3Yr7gq5ggtY8Ut6WWwiqJT79xou4uJ24ZG6s+LVjAxfVoptXZ+sIFBpX0DXNjpL43IRxjR4OxTXUBDpotVnLP8u68TI/V+Q2VaHkwuGLJTUmhW9NlZwUxhK65+3CPYYdhvcy8EzMunHMXBhmqjAqLkpdirpQ2leyQDFr1bollxA5JoJtxRPuhVBAZvil5Ha6wJpBi+j1aZuZWYMhNrlauq5E5nZTerUMGlSu47As1ZouS/PGCEblEwcvraqINelPUGDtICWR9ZiVWoSUpLy9suKU7sIVhWwGPL9Sh3ALsSlkgaVdZHebX1ynVhPP28l/mS7COjIbLkyqzRC3BLGrGLaVlMrLhqrp1V1V3hshq5qKwClnbeauxgF2oRi62ZdEq+lwV9w6mEJjHqZVgVUilKLDGZVLp0hUj6STW8buw51KvWmv0/jw83yfLgsfWe8uz+3bd1FkRwwpg1wA04bsWeUhdXbwcmr/Pg6YtAKui2D4puTKvu7Al8XJikw3Y7c/1BXicF7HbnCX0Dq8ZX05nLQp0FLJChddTAYX9/YPb70fdsbB0A4Z96OQpWe1ppK5LIQ8bn4Wr1NX8gDyAXa5vDkwJGWU2W0YurKWeXKdLEb8OMFhMuoM2UUdLp6+T4ILqUtZVr45tKbvqzmBHTrdp8hqLR6zWoNyQWBYerxtHKqgNLt9EF+nTErv69K65HwKvD0HeTk7zD0qlNXAeWb2ynsJKvihU3RecXgCfOSC4LV1ChpxRgNCW3qbhV2ATpwmhnu0DJcPAzeSIx1+nSdQVwWgi2yYMUhGheGv8pl2gZ1Ps2Q6cHJOUdqz4HC9CPrjHIZegMYp8zIMm2N6qwRIlbqZTn7auiKW1Zy99PcoVtp1TTgbZIGnwyCZl0Ayf+v0wNapDkpEGuqUPZG1xSJQp3Rzj8nX9CeN/SiOwtp8MkguD91Itgq+WydqS7zYyehYZHdsaLXLiEr/T46udLgk8EYriR4XTaKj0uijY+rIh/vfvL8DihQvGqFZWOTBp8MRlZFwNud3sCfF8hKcdYZ7DJAtCtjqST7kAafDEYVVWM2t0bJ33Cohxa/XJ6eoVvZZWo2LRDtijT4ZCOMDmHcOpz0iDIiOhpNFYJVTd+mHew66zKUNPhkEJordO5b4RmOFKVGb/55TVP6TmqsjL8sdblP0uCTXmgC4baQEPvSTWTcBcNuj/mhmiQJUC2dmsFXaUEafPL/0KEkEDWxQO79RUWaazWXW6d50bjdHvJbDX6KLo0agdeRWprk/6BvMWaP2yLjosnCWGrCrq6GRvbF7e2sTapJXUckx3VK8FRQ/dX6Vw9VSC4wFJSUkHVwEt34g8oUApPBWnQ4KSjx6bt6HAYvgFVoqqOvp4IMkzmW3LPkgqIZgojMii4IZfCmrbXjNlq4NVZxBtQ99offTpVIjUmVOSU0lHidafAXEO4Jw+ZvW9EFoNr8hlRDje4w2KhtqDAPRhtePXBsKlSDN2MyuSAoFlEs1gZoBs/w2/EafagzJVVU69lKIBYT0E7R4M1rN0+++3yTA8SKbj6MYx+rj07mO2RFX4YjcFw03eFGNO0uhHqY2VTgvgmo7T6OwEkOEKva9SVvXld0welpPnpfZHA0cXTPn6KUFLSaMtCnfXAspEwfWaQPY5+cnuwY8l0ruhWt+uhcl7Ou6C0GMDEgst8Kt4la0mNv68LaFmbrUHCmwR8IjI0mvfroXBcr+rYNveLCkqmhlOxi9J6Vvz2IbN84kykN/kBw0l/No9dgdFeGXhEbGPVBStBFapIbtazVb5/Q8fPhneSRnFOMon54yUBQLxqTsWtDr5APOHhYuq+bj1eBZfBmzEwJKVQ1ggeuGRuYTBQG5qQOUl2iLlXPffjMdYKZ4xsrlIk6n5zCNyXDMpdSA4uT9rY1IS3ZMdSL2uaMxFAdpUsn6uoeIjwmdPBmT35Up+mD7y6OkKNfd1zO2HiPNKFLz/Y5zS/ZI/UYTYo/K7oZi7boVQ3VY8CAZINums1mjzs5OamrpiFKpAeKPMu0OPvErHtnTy07zS+ZAAzGSIt6qp7vDH3f54E6hdscGu6M52Uy722vXr16m8XimmZucxynqIs3iIq7NbVKcFLSaBourOrGX/DZ9+GnL0NAyqDr0TIuRBXXO1y6dMnoPBeBsR6byBZ2iViDH++9nFrf7YVFus+Bv4xGPtuHQ6MyJX8YBjIJWlVzGZLV3AUp/++5q7g+oP2lPSPY12y+bt59MhLcFO7KM0tQquPI8S1TcwvWIdaQ75YJsfobcz0FPC+NLE4mtCMx+j6jwpMd4dTnx3Rmu/A1p7aiD4GORxPIVIpPGlVMNpZR8v6KMe7V3inZPeafKxZZcXwQvnwopx0VmQzHAqLoROvjfTZyZEoCt4PGtF2Nxc4OlTWoxi6gevAe8+oXAXUCcy+d6TrmQNcLi9z5wzpGXr9ss/khjAO5sCN0kh2j26Yau9XcGAyj6hwa5tzRzBwkB4WStslc5rzQZ9+1aDxMAkiSg0OxQ4Fm1VlJSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkyVL+F/2E3zcdEFg0AAAAAElFTkSuQmCC",KX_SIG2="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAKIAAACECAYAAAATB/AwAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAAIdUAACHVAQSctJ0AABjASURBVHhe7Z0JcFPV28YrorIpCC10oxslbVMKKTTFtqEodWlRGZYKKjCgoIwiIMKngPJXGFkUnXFBHUcRkVEh4AJaFXQUHVED7gY3VFBHXEAHcdgh95vfmZzO5fS2TbolTc4zcyZpc5PcnPvcd3/PiYnR0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NCIOCxbtsxus9mccjz44IN29RgNjWaFzWar6N27t7t79+6e2NhYD49ZWVnurKysymuuuUYTUqP5AQm7d+9edcYZZxg9evQwsrOzjaysLCM2NpbhTU5OdhcUFFSo79PQaDKUl5fbkYRt27Y1evfubYwdO9YAPp/PuP/++40BAwYIQvbq1asqIyNDk7E1Iz4+3p6cnOxMT08Xw2yH5ebm1joqKyubXSVyDqmpqZ6zzz7buOCCC4wTJ04IEjJOnjwp/p45c6bRs2dPhiZja0JKSko18bCx/LYWNpcnJSXF06tXrxrDZrNVj+zsbPFYXFzszsvLq3Q4HE4G0kv9rsaCc0xISPAkJiYaa9asqZaG6li5ciVS0UhJSalClaufoxFmSEpKqkhNTXXHxcV5GO3bt/e2a9fOYLRv395A8qDqUlJSxIW12WzCJrPb7UZOTo74Oz093UhKShL2Wvfu3b04DpC1b9++1cREYk6bNq3RxJRETEtLM37//XchBSEeMD/n8YEHHjBSU1OFmi4pKdFkDFdAQtQXRv9pp51mdOjQASIJw3/gwIFGaWmpUVZWZlx88cXG7bffbrjdbuOdd94xvvjiC+PLL780tm/fbrz00kvCNhs3bpw4bsiQIUZJSYnRt29fQdyMjAwvxOnTp4+nqKjIXVRUVEnYRT2XQCGJmJGRYezYseMU8kmY1fTEiRON+Ph4bh53YWFhg79Xo5mAOm7btq0bAmL4I2EgEGTavHmzuJjS/lIljdkmk4/yNfm4b98+44UXXjCuv/56w+VyGX369DESEhIYXknIzMxMS2K899579gULFjinT5/uHDFihJCm0kbNyMiYkJKS4kUCc5Ns2bLF+Omnn4xjx46J82XI85KD709NTfW6XK5K9bs0Qgy/Xbiybdu2Xgz7Sy655BSicUHNEsaKiFaQpATm47Zt22ZcffXVRlFRkZCUEAPvF5vU7Aw5HI7K8847z3A4HEZubq4wA/COUf+YB6jaLl26CLMBOxFCchPxmZgL/fv3N6ZNm2YcOXJEnAvj77//Fp+DVBw2bJgl+TVCjJKSkntKSkp2mYlT31BJZobVsZIQjLfffltIXaQvpDr33HOFnQnZULeSVDhAubm5HofD4bbb7dVkRTU7HI4JnTt39ubn5xsFBQXG4MGDBdF4L6YFtutff/11ikRfunQpxPUOGDBAS8Vwgs/ns588eXLliRMnvKoqq2vURjg5zGpa/s34888/jWeffdaYMWOG0a9fP0k8L145BME5ys7O3uVwOP7H+c2ZM8c5f/58J2paPXc8fOxEYoY4LPJ7/v33X+EtY8eiquV3A0jpdDqxf6t0sDuM4PP5Kk+ePOmVF1ElVEOHvPhc+FdffdWYP3++CDpffvnl2InezMxMvOlqjxoph3qGJKhZJJt6rirwvvPz890cr9qFqkkhpSKP69atE99RUFDgnjVrVg2Ca7Qw/NLQLaVFXRKuvmFWuwyk0eTJk4XKROXabDYvHjMxRhyU8vJyZ0FBgVMlgsvlskNI7EBs1vpif9iSSFKIbpZ8QJKR8zP/Pv7PeSUmJno4B/UzNVoYZmkYzDAT1iz5Vq1aJZwdQj7+2KIXGw/JA/kmTpzofPnllwOSQBAwOzt7Zc+ePe/KyclJVV+XWLFihT0jI8ONXWnlKdc2nnvuOW0rhgN8Pl/FyZMnq9QLVN+QJJSSZ+fOncbUqVNFaAR16lernoEDBxKvq0TizJ07NyDyqbD7of5fBaodUj399NPi3KQarm9MmDCBnLS7MfFMjUagISQEUtrwuH79ehG0JkxCSCUtLc1rJp+qcpsTa9eutefl5QlbUYZr1PO3Ghs2bNBSMVRoCAkZXNzDhw8bjz76qDlMIlSvy+USBJwyZUqLkU/FqFGjKhITE6vy8vKM/fv31zh/q/HZZ58JCY5UbKjU1mgA6iKh2Zg324AM1O/IkSOF7UfaD9sPbxVHgfxxS1TbBAKpoglwFxYWitCNas8CVPfRo0eFOUEIKTk52Tt27NgJ+/btC4vfEdGoi4RmIprVmsfjMcrLyw0yHHiwXDCpfsMxXyvjijExMcbpp58uwkbm3yN/H2nH5ORk46yzzhK/C+LecMMN4pjjx4/X6aVrNAL1kdA8kBaoLAhIiAPy9ezZs9r5cDgcYUdACUnENm3aiKohsjbmm4vH48ePC6lOXh3C8ggRly9fbpaelYS21M/XaAQCJSEEpJqG2B8qC4mRnJxchSGP80F8T/3scANEJDYIEakkIk8tA92SZBdeeKF47cwzzzQ4DsmJvcvvVqUnc6d+h0YDIEloutPViRaPpMRmz54tJAjxuPT0dC+xv9aWAuOGgYhIOlkX+fPPP1cTbNeuXaJQAvIhFamxRD1jeowaNUrkpdV5QjoeOXJE3IQU+JIBat++vRidOnUK+5sz5ICEPp9PkNCKiJKEBKGRElS4oIZzc3PdSMFwtAEDQUZGhgeikc0ZNGiQKD/btGmT8cgjj4jiCqQgqpiCi27duhmdOnUSz7ERCUnVNlcej2cWVTsdOnTwMGJiYhgrCXeq56Dhh1kS1kbEX375xaioqBBNRhjsEJDsR2sloMy+0KoA2SCiLNyNi4sTpWPUXEK+//77T9RIUvFD1fnQoUNF/vnFF1+s9qzV+SovL99FwTCfgcT1D8ioU4RWsCKhOrEPP/ywiAWihv1xtLB2QuoDhbVZWVl3ZWdn/y87O9sLWfhtkOqTTz4Rapj/UbtItTlzgDmCauYm/OOPP4y9e/caX331VQ0CyoEdCcG7dOnibdOmjZaIdcHKMZH2Efj666/F3Y8RDwGJobU2O9AKpOjIbUM4Mj2oZtQvJge1ijgmkBBpSLEs8UVaHvg/72F+8KY//fRTy6zMG2+8IaQnfTzZ2dkTunXr5mRoElpAJaFZCuI1YiPRdonKwlZCMpSWlrZ6EkoQXKdhC0JCRMI3/E7pIdM7c8899xhz5swxlixZIn4/r5GJgXwyakCg23zz8jh8+HDh1GAj0mKrfreGH8S81LtY2jpM7KRJk0RpPr0ilNEjKWbMmBExJASk6CAKnjLSDzWKOoZskBOJxzh06JDwkGmk4jVsZHmzfv/996KdwDyPsmQMlUx5mvq9Gib4fD6nFRHpbsMjRBpAwuLiYuGgPPTQQxFFQglaCZCKsp8FdYqqltU4UsLhrKC6ISskk6/jwDHM6pnXaPiKj4+nZ1s7JnXBioiELOhuo++DHg6es/LBhx9+GJEkBFRssygAjgqVQbJ9QJLQbK5IBwayvvLKK4JwtDDgOZuPx57E44aIdBGq36lhAkSUE8fdTI8xNhAeId4eUnHjxo2onYgloQQRADoDX3vttRqZEiClHM4a4RiHw+FF7V577bVizi677LJqCcn7f/zxR6HG6anRRKwHkohM3JNPPmmcf/75IkWHSh42bJjxzTffUKcX8SQEXq/XTlboqquuqqGS5WA+UN0QEC8YR4d0Jo1cxBxlYJv5ZDEBpCZEJIWofp+GCceOHXMeOHBAeIOkq/yxQePmm28WEx8tJJRAKiLF6JuBTGpIZt68ebIfuppc69atq8jMzKxCSuLYyffde++9IvtCr42u5K4HXq+3knJ96gUxwiHjwoULxaRHY1kTjVlUjbP8iVSxUjLynJw6HnOXLl1OkXLz5s0TZCTbsnjxYvEeqpCQnGSdTv0WjVOwadOmisrKyurwDJ4xa9BEKwnBxo0bnbSl4j3Logf6tk+cOOFhjBs3ztOuXTsWmlqpxgUpdYuLi2MBKZGrZj5ZiVar5Tqwbds2QUKpjinfIn3nj5lFJQnBwYMHK4mVcmNeccUVELHq+PHj1Bg69+/fL0ZRUZGza9euNVTtm2++6ezfv79o2kcy4vBBRFaWUI/V8BvlNKxz12JgIxFXr14t7n4mXT0+WsANeOjQoaq1a9eKiAFpzD179gQ8H3v27HHu2LHD89FHH4kbHJuRZZBpQ1CP1YiJiRk9erQT7xhJiG2IOjaFKKLy7lXTnATvae5iyRL12Npw8OBB52+//eYhfoizg63pTxFWDR8+PGq1jCUWLVpkHzRo0ARUD3f8XXfdpYYoAp74SIFKQsZ9990niEhjv3p8bYCIhw8f9si2VBICVOkQ7mF5lDvvvLOGOo9KbNy4sYI7nZgXxawsQGkuhY9GIlqREBLRPNW3b9+gPF7sR4hIThpHh6wKmSlisnjPWkXHxMTs2LGjgrUFkYIY0WRMzJMfjarZioRyLj7//HMxV0iyxx57LCBJBhF37tzpoV4RIhMOQyri/PjX46F3OnpV9IEDB+yLFi0SaShUMo/UF1qQ0BMtRKyvJ4e2UZw4Vh3DS1bfb4W9e/c6b7nlFg/9KwsWLBA2OLnrZ555RqxoRpaFVSWidjOh1atXszq/iI0RWmD9PzMBzYgGItbXkwNQz9Rg0scS6KpfEHHw4MGeDz74wCA0hkTEYZHdgNQvRrWKZiKpJcReofVR5lGtyBjpRFRJ6P/NNQbg5qUrkUC1+jlW+Pbbb52FhYUeHB2q2SUR5WeiognpIBVba39PoyCrSpgI6unMBFTJGMlEtCKh/zfXGOC6664TqpUQVyDqdPfu3XZsyttuu02EfyAi9rhceZaqHvLYlIVFXZCbvhK73V5F2goDXJ3waCFibSQEVvMBcbCr8XhRqYGqZ6Qn5WAQEQeFqm/6WdBCMqQTdURk9XvKmrgL6b1VK0mihYh1kRBYzQePBKW5gcmyBEpEFpZCClZUVOxCmnbu3Fn0uwDmn9BZ1BGRGBieG94fcS11wqOBiPWREFjNB4+U/vsXEQ3YYfGvocN7aE+tIrNCKpXPoz6R19idKyqIyBJpkydPFoubc1cSuDYTzmriTa9FzAQFQkJgNR9IL8DKsBCRTYPUz7cCREQD8Zw+mA4dOojuwCuvvFKUkHXs2FEQMeJ7WChkpdCVgDWV1vQhX3TRRafc6epQLkpETFCgJATqfJgHy6qMHz/es2bNmoDmJT4+3oldKJ937NjRA/nIZFFgwgpiCQkJkd1aKltDiezj6XXt2lVUCKOe33rrrVonXrkoAU14uCNQEgJ1PsyDxZfWr1/vIWuifocVIB/q1/9ctKnSKy1bVOPi4qri4+MjO7tC2T+Td+utt4r41TnnnCOqiTGQMbxrm3TlogQ04eGKYCShhDofKhFff/11DwUN6ndZwUxEkJOTUxEXFyd3bkUSRjYJAak84oRkBKj64C5EGprzylYTr1yUgCY8HNEQEgJ1PlQibtiwISgiEj80V2VTRMsyI1bFtBGLESNGVLJQulxIkgJNdQWCutBaidhQEtYGOU/fffedUM2BEhFvmPBNVHjFdYH+2aSkJA8qGalINkW9y+tCayRiU5MQyLliabpVq1Z5yCOr32sFCEhOP+qJSMggKSmJxm8R2ZdtoZFKxOYgIZBzRdvA9OnTPVu2bAloXlDJ5PSjmoj+zZbchG3wmAndsH5fpBKxOUkICIMRR6QhatasWQHNCwTEUYxqIqKWc3JyPFTaIBHLysrqJZ6K1kLEhpLQaj6sblQeyc2TlSKgHWhNIgTUEtFuF9t5kaSnt1buKB8MWgMRG0rC2mBFRDIrdDZSvxlMik8T0Q/WYrHb7V5Se7IxKhiEOxGbmoRAJSIDIlIGRnoO1ayJGCSo/qCqGPuQzXeCRTgTsaEkNKvjYFQzhbHY20VFRQGX92si+iGJSIJdJu6DQbgSsaEkDARWRGTuCH0RgQimk08T0Q9/PZyHxSbNExsowpGIzUlCoBIRErImNo4KMdlAHRWQkpJiT0tL+z8e1deiCjTmsPkOaiUSiNjcJAQqEQHrAGEfUrQQyAbkZqSlpYl9W6IWTBg9E6SY6GE2LzYZKMKJiC1BQqASEYlIxIF9V4JRyxp+oJYJNVDafscdd7RqidhSJAQqESkcYVOjYNWyhh/SPmSFAtbClpMcDMKBiC1JQqAS8fHHHxdZKYfDQfQh5PPR6kCsC4nIDuxbt26tnuRgEGoitjQJgUpEWd3OPtNDhgwJyj7U8BORJTIo/WIDmmBJCEJJxFCQEJhJ+PHHH8vFSwNurNdQwPrPrDQwcuRI0YEmJzcYqJ/ZUmhOEqoST4X8P07KjTfeaGRmZgppGKy3rOEHFSIlJSUeVr6XKzpYTbwV1M9qSTQnCUEgRATMGQuYZmZmamnYGCxbtkwQkW0VzFXZgUD9rJZCc5MQ1EdEiSeeeEJsWUbhCDvOq+eqESAkEVkqozUQsSVICOojIvFW5gtp2KdPH+/gwYO1NGwMJBHvvvvu6oLYQPLNPp/P6/P5WnTyW4qEQCWiOpgjKpUon0Maak+5kYCILpdLENFqU8O6ACkgh/qZzYGWJCFQiacOdmJFGmZkZHhZOU09X40gMX36dEHE2bNnB62aQUuQsaVJCFTiqWPMmDFilS4WrIrKdQubGqWlpWLDGcI3SMRA1LKK5iRjKEgIVOKZB1kU9l3W0rAJQV40Ly9PBLTZRTMYaWhGc5AxVCQEKvnkYI7IKdMQr6VhEwIiZmZmii242PxbTnhD0JRkDCUJgUpANMU///wjUnn0IBcUFFSxoKl63hoNBCk+VDOrnC5fvrx60huKpiBjqEkIrIg4evRow2azsUqXJmFTY8qUKXaXy+Vm0aU5c+ZUb+bTGDSGjOFAQqAScdKkSWKZOJvNpknYXHC5XJW9e/f24rA0FRpCxuYkoUqsQAZS8PDhw8ZNN90k4oWQMKo332lu0E6am5vrZcndxqhlFcGQsTlJCFSS1TekZkASsvgAi9trEjYjHA6H3eFwuLERKeyUDktTAXKZv4+SMYvB3sbNRkKgEq2+wdIh48ePF3nkrKwsTcLmBkSkZ4UyJmygqVOnqtew0fCnA9kqrbbhVd/T1FCJVtf44YcfhHeclZWlSdiSQDVTxkS7AGGc7du3n3LxrC5kqNFU56N+DhszlpWViR23NAlbGEjFzMxMN2oIyThz5swaF1m9YKFGU54PdjGfsWTJEqO4uFismAsJS0pKNAlbGvQ2k7IiddW/f3/j/fffr75AViPUaIrz4X38Rnp1Lr30UuEZs+1bcXGxW5MwRKDEXUpFkvk020cyEeX72OGJKhqyJXl5eVX0JOty/xCDlWMTEhK89DiTQVi8eHGNC97QC9+cUM9NHebj5M1VVVUl9pIhUpCSkuIlcqClYJgASZCbm+vGUGe7BbkNl9UIN9R2fpJ8koAULRCWociDZZr79etXRa8JdrI6HxohBF5iWlpaFUvpsihTfRc6XKCenySeBPsKzp07V6hh0plIQbruBg4cqKVguIJcKmSUO9db2Yqhhir11CH/T4vs0qVLjdLSUrFAEqlMCKilYCuBJCPhjM2bN1tedPPfoYB6g0jw/N133xWbKlI7iM2blZWF7SsIyFbA6u/VCGNgvJNjJZyzbNkyyzy0SoKWgvlGAJKUTz31lFiViyVUWIo5PT3dO2jQIDeFHS6XSxOwtUKSkcQ/aa/nn3++euk6K2nUUjB/N/uasAM8GZH8/HyDJfZY77GwsFBIwMrKSk3ASAAGPWRky1Z2MK2oqBCro4aKiEePHhWpOPYzIQSD9MMDxgHJz89nQSlBQF3GH4GAjBj5iYmJYvcBSsaQkCtWrKgOj6g2m5mkVmRVSWx+v/o/7FQKMiAejgcbnBPrhHw2m62afCwJp3uMIxxIGL+kqSIfS6wRQqASycQsXLhQEEZ2A6qEUv+nkpXSKzbMQdpBcALqxPz4fKQeGR/SkL169WI3dw+2H+dDu4P2gKMQY8aMqZAOAcFvSImUJFfL/9idgG13IRASjGMhqnnwPwZSlWM4FkmHpCXfTX1kXl6elw5DiMdA6tG+CfEYWvJpxPz666+Va9asEcUCbOlAmIQyMgiJpIyNjRV7+3Xr1k3saNWjRw/xiJ3JazzK57Gxsd7Y2FhPWVmZB+IxZKxPko6hbT6NGmDne7NtuHPnTrGq/rBhw4yhQ4cKKUdmBoIykHRs/YCzg9QkPokELC0tJbwywUw4hl5ZSyMg+Ev8T7HzVDuQ54R6Dh06JNYRxHak+pnB8iZ4v7t37/Zs3bo1ZCvOarRyWBHR7JjUBXmsn7y0CmgiajQMkEclmJmAKjGtyKmJqNFoWBGxNphJaQVNRI0GIxgi1gdNRI0Goz4i0iKK2lWHbCFVjtUeskbDUBcR/Ss80DSvNtJbDU1CjYajNiIGs8yIhkajYUVETUKNFodKRE1CjZAA204hoiahRmgAGbXDoaGhoaGhoaHRYvh/irO3yQYKcD8AAAAASUVORK5CYII=";
const KX_TER={"A": [[0, 5400000, 0], [5400001, 5650000, 0.0025], [5650001, 5950000, 0.005], [5950001, 6300000, 0.0075], [6300001, 6750000, 0.01], [6750001, 7500000, 0.0125], [7500001, 8550000, 0.015000000000000001], [8550001, 9650000, 0.0175], [9650001, 10050000, 0.02], [10050001, 10350000, 0.0225], [10350001, 10700000, 0.024999999999999998], [10700001, 11050000, 0.03], [11050001, 11600000, 0.035], [11600001, 12500000, 0.04], [12500001, 13750000, 0.05], [13750001, 15100000, 0.060000000000000005], [15100001, 16950000, 0.07], [16950001, 19750000, 0.08], [19750001, 24150000, 0.09], [24150001, 26450000, 0.09999999999999999], [26450001, 28000000, 0.10999999999999999], [28000001, 30050000, 0.11999999999999998], [30050001, 32400000, 0.12999999999999998], [32400001, 35400000, 0.13999999999999999], [35400001, 39100000, 0.15], [39100001, 43850000, 0.16], [43850001, 47800000, 0.17], [47800001, 51400000, 0.18000000000000002], [51400001, 56300000, 0.19000000000000003], [56300001, 62200000, 0.20000000000000004], [62200001, 68600000, 0.21000000000000005], [68600001, 77500000, 0.22000000000000006], [77500001, 89000000, 0.23000000000000007], [89000001, 103000000, 0.24000000000000007], [103000001, 125000000, 0.25000000000000006], [125000001, 157000000, 0.26000000000000006], [157000001, 206000000, 0.2700000000000001], [206000001, 337000000, 0.2800000000000001], [337000001, 454000000, 0.2900000000000001], [454000001, 550000000, 0.3000000000000001], [550000001, 695000000, 0.3100000000000001], [695000001, 910000000, 0.3200000000000001], [910000001, 1400000000, 0.3300000000000001], [1400000001, 1400000000, 0.34000000000000014]], "B": [[0, 6200000, 0], [6200001, 6500000, 0.0025], [6500001, 6850000, 0.005], [6850001, 7300000, 0.0075], [7300001, 9200000, 0.01], [9200001, 10750000, 0.015], [10750001, 11250000, 0.02], [11250001, 11600000, 0.025], [11600001, 12600000, 0.030000000000000002], [12600001, 13600000, 0.04], [13600001, 14950000, 0.05], [14950001, 16400000, 0.060000000000000005], [16400001, 18450000, 0.07], [18450001, 21850000, 0.08], [21850001, 26000000, 0.09], [26000001, 27700000, 0.09999999999999999], [27700001, 29350000, 0.10999999999999999], [29350001, 31450000, 0.11999999999999998], [31450001, 33950000, 0.12999999999999998], [33950001, 37100000, 0.13999999999999999], [37100001, 41100000, 0.15], [41100001, 45800000, 0.16], [45800001, 49500000, 0.17], [49500001, 53800000, 0.18000000000000002], [53800001, 58500000, 0.19000000000000003], [58500001, 64000000, 0.20000000000000004], [64000001, 71000000, 0.21000000000000005], [71000001, 80000000, 0.22000000000000006], [80000001, 93000000, 0.23000000000000007], [93000001, 109000000, 0.24000000000000007], [109000001, 129000000, 0.25000000000000006], [129000001, 163000000, 0.26000000000000006], [163000001, 211000000, 0.2700000000000001], [211000001, 374000000, 0.2800000000000001], [374000001, 459000000, 0.2900000000000001], [459000001, 555000000, 0.3000000000000001], [555000001, 704000000, 0.3100000000000001], [704000001, 957000000, 0.3200000000000001], [957000001, 1405000000, 0.3300000000000001], [1405000001, 1405000000, 0.34000000000000014]], "C": [[0, 6600000, 0], [6600001, 6950000, 0.0025], [6950001, 7350000, 0.005], [7350001, 7800000, 0.0075], [7800001, 8850000, 0.01], [8850001, 9800000, 0.0125], [9800001, 10950000, 0.015000000000000001], [10950001, 11200000, 0.0175], [11200001, 12050000, 0.02], [12050001, 12950000, 0.03], [12950001, 14150000, 0.04], [14150001, 15500000, 0.05], [15500001, 17050000, 0.060000000000000005], [17050001, 19500000, 0.07], [19500001, 22700000, 0.08], [22700001, 26600000, 0.09], [26600001, 28100000, 0.09999999999999999], [28100001, 30100000, 0.10999999999999999], [30100001, 32600000, 0.11999999999999998], [32600001, 35400000, 0.12999999999999998], [35400001, 38900000, 0.13999999999999999], [38900001, 43000000, 0.15], [43000001, 47400000, 0.16], [47400001, 51200000, 0.17], [51200001, 55800000, 0.18000000000000002], [55800001, 60400000, 0.19000000000000003], [60400001, 66700000, 0.20000000000000004], [66700001, 74500000, 0.21000000000000005], [74500001, 83200000, 0.22000000000000006], [83200001, 95600000, 0.23000000000000007], [95600001, 110000000, 0.24000000000000007], [110000001, 134000000, 0.25000000000000006], [134000001, 169000000, 0.26000000000000006], [169000001, 221000000, 0.2700000000000001], [221000001, 390000000, 0.2800000000000001], [390000001, 463000000, 0.2900000000000001], [463000001, 561000000, 0.3000000000000001], [561000001, 709000000, 0.3100000000000001], [709000001, 965000000, 0.3200000000000001], [965000001, 1419000000, 0.3300000000000001]]};
const KXD={area:'SURABAYA',kode:'DSO SUB001D',cost:'Labor Cost - DSO Outsourced',vendor:'PT SHELTER INDONESIA GEMILANG ',
 judul:'REKAP GAJI POKOK OUTSOURCE',persh:'PT. GLOBAL YIMI CARGO',std:17,
 proyek:' Project Gateway J&T Cargo Surabaya (DSO SUB001D)',uraian:'Biaya Tenaga Driver Kernet (PHL EVENT) SUB001D',
 noInv:'',tglInv:'',kpd1:'PT. Global Yimi Cargo ',kpd2:'Landmark Pluit Tower B9 Lantai 11 RT. 004 RW. 010',kpd3:'Pluit Penjaringan',kpd4:'Kota Adm. Jakarta Utara, DKI Jakarta - 14450',
 rekAtas:'PT SHELTER INDONESIA GEMILANG ',rekBank:'Mandiri Cabang KPC Rungkut Megah Raya , Bank MANDIRI IDR:',rekNo:'1420000202308',email:'ar2.shelter@gmail.com',wa:'082245341198',
 perTtd:'PT Shelter Indonesia Gemilang ',dirut:'HARI WAHYUDIN, S.T',dirutJab:'Direktur Utama',
 dibuat:'Mardiah Dwi Kaharisma',dibuatJab:'RO Mobile',tahu:'Kukuh Amirudin ',tahuJab:'Manager Operasional',ttd:true};
const KXF=[['judul','Judul rekap gaji'],['persh','Nama perusahaan di rekap gaji'],['area','Area'],['kode','Kode area (placement)'],['cost','Cost center'],['vendor','Nama vendor'],['std','Standar hari kerja'],
 ['proyek','Judul proyek di invoice'],['uraian','Uraian biaya di invoice (periode ditambahkan otomatis)'],['noInv','Nomor invoice (boleh kosong)'],['tglInv','Tanggal invoice (boleh kosong)'],
 ['kpd1','Kepada Yth, baris 1'],['kpd2','Kepada Yth, baris 2'],['kpd3','Kepada Yth, baris 3'],['kpd4','Kepada Yth, baris 4'],
 ['rekAtas','Rekening atas nama'],['rekBank','Bank dan cabang'],['rekNo','Nomor rekening'],['email','Email konfirmasi'],['wa','WhatsApp konfirmasi'],
 ['perTtd','Nama perusahaan di tanda tangan invoice'],['dirut','Penandatangan invoice'],['dirutJab','Jabatan penandatangan invoice'],
 ['dibuat','Dibuat oleh (rekap gaji)'],['dibuatJab','Jabatan pembuat'],['tahu','Mengetahui (rekap gaji)'],['tahuJab','Jabatan mengetahui']];
const KXS={kode:'GW SEA99A',cost:'Labor Cost - Operational Outsourced',std:18,proyek:' Project Gateway J&T Cargo Surabaya (GW SEA99A)'};
const KX=()=>Object.assign({},KXD,isSea()?KXS:{},S.kx||{});
function viewKx(){const k=KX();return `<form id="kxForm"><section class="card"><h2>Data dokumen Excel kernet</h2><p class="muted small">Dipakai pada file INVOICE KERNET (absensi, salary, invoice). Tanda tangan Mardiah Dwi Kaharisma dan Kukuh Amirudin sudah tertanam otomatis.</p>
 <div class="grid">${KXF.map(([n,l])=>`<label class="field"><span>${l}</span><input name="${n}" value="${esc(k[n])}"></label>`).join('')}
 <label class="check"><input type="checkbox" name="ttd" ${k.ttd?'checked':''}> Cetak tanda tangan di rekap gaji</label></div>
 <div class="row"><button class="btn primary" type="submit">Simpan data dokumen</button></div></section></form>`}
async function saveKx(f){const o={};for(const [n] of KXF){o[n]=f.querySelector('[name="'+n+'"]').value;if(n==='std')o[n]=+String(o[n]).replace(/\D/g,'')||17}
 o.ttd=f.querySelector('[name=ttd]').checked;try{await save('config','kerdoc',o);S.kx=o;render();toast('Data dokumen kernet tersimpan.')}catch(e){toast('Gagal menyimpan: '+(e&&e.message||e))}}
const _vs3=viewSetelan;viewSetelan=function(){return _vs3()+viewKx()};
const KX_MAP={'TK/0':'A','TK/1':'A','K/0':'A','TK/2':'B','K/1':'B','TK/3':'B','K/2':'B','K/3':'C'};
function kxTer(st,gross){const m=KX_MAP[st];if(!m)return 0;let r=0;for(const x of KX_TER[m]){if(gross>=x[0])r=x[2]}return r}
function kerFull2(){
  const k=KX(),x=X(),c=S.cfg.ker,mx=buildMatrix(S.month,'KERNET',S.master,S.docs[S.month]),rows=mx.rows.filter(r=>r.total>0),n=rows.length,N=mx.N;
  const wb=new ExcelJS.Workbook();wb.calcProperties={fullCalcOnLoad:true};
  const mn=MON(),yr=YR(),aN='ABSENSI '+mn,q="'"+aN+"'!",first=3,lastR=first+Math.max(n,1)-1,dC0=11,dCL=dC0+N-1,totC=dCL+1,tL=colL(totC),d0=colL(dC0),dL=colL(dCL);
  const cap=mn.charAt(0)+mn.slice(1).toLowerCase(),BD={left:{style:'thin'},right:{style:'thin'},top:{style:'thin'},bottom:{style:'thin'}};
  const FN=(sz,b,o)=>Object.assign({name:'Calibri',size:sz||11,bold:!!b},o||{});
  /* === 1. ABSENSI === */
  const a=wb.addWorksheet(aN,{views:[{state:'frozen',xSplit:4,ySplit:2,zoomScale:80}]});
  ['NO','AREA','NIK KTP','NAMA KARYAWAN','JOIN DATE','RESIGN DATE','PLACEMENT','COST CENTER','NAMA VENDOR','POSISI'].forEach((h,i)=>{a.mergeCells(1,i+1,2,i+1);a.getCell(1,i+1).value=h});
  a.mergeCells(1,dC0,1,dCL);a.getCell(1,dC0).value=mn;a.mergeCells(1,totC,2,totC);a.getCell(1,totC).value='TOTAL HK';
  for(let d=1;d<=N;d++)a.getCell(2,dC0+d-1).value=d;
  for(let r=1;r<=2;r++)for(let cc=1;cc<=totC;cc++){const z=a.getCell(r,cc);z.border=BD;z.font=FN(11);z.alignment={horizontal:'center',vertical:'middle'}}
  rows.forEach((r,i)=>{const m=r.m,R=first+i;
    const put=(cc,v,o)=>{const z=a.getCell(R,cc);z.value=v;z.border=BD;z.font=FN(11);if(o)Object.assign(z,o)};
    put(1,i+1,{alignment:{horizontal:'center'}});put(2,k.area);put(3,String(m.nik),{numFmt:'@'});put(4,m.nama,{font:FN(10),alignment:{vertical:'middle',wrapText:true}});
    put(5,m.doj?utcDate(m.doj):'',{numFmt:'[$-409]d\\-mmm\\-yy;@',alignment:{horizontal:'center',vertical:'middle',wrapText:true}});put(6,'');put(7,k.kode);put(8,k.cost);put(9,k.vendor);put(10,'KERNET',{alignment:{horizontal:'center'}});
    for(let d=1;d<=N;d++)put(dC0+d-1,(r.marks[d]&&!r.marks[d].st)?'H':'',{numFmt:'@',alignment:{horizontal:'center'}});
    put(totC,{formula:`COUNTIF(${d0}${R}:${dL}${R},"*H*")`,result:r.total},{alignment:{horizontal:'center'}})});
  const A1=lastR+1,P1=lastR+3,S1=lastR+4;
  a.getCell(A1,9).value='TOTAL ADMIN (SISTEM)';a.getCell(P1,9).value='TOTAL PIC MITRA (ISI MANUAL)';a.getCell(S1,9).value='SELISIH (ADMIN - PIC)';
  for(const rr of [A1,P1,S1]){const z=a.getCell(rr,9);z.font=FN(11,true);z.alignment={horizontal:'right'}}
  for(let d=1;d<=N;d++){const L=colL(dC0+d-1),cA=a.getCell(A1,dC0+d-1),cP=a.getCell(P1,dC0+d-1),cS=a.getCell(S1,dC0+d-1);
    cA.value={formula:`COUNTIF(${L}${first}:${L}${lastR},"H")`,result:rows.filter(r=>r.marks[d]&&!r.marks[d].st).length};
    cS.value={formula:`IF(${L}${P1}="","",${L}${A1}-${L}${P1})`,result:''};
    for(const z of [cA,cP,cS]){z.border=BD;z.font=FN(11);z.alignment={horizontal:'center'}}
    cP.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFFF2CC'}}}
  const tA=a.getCell(A1,totC),tP=a.getCell(P1,totC),tS=a.getCell(S1,totC);
  tA.value={formula:`SUM(${d0}${A1}:${dL}${A1})`,result:rows.reduce((s0,r)=>s0+r.total,0)};tP.value={formula:`IF(COUNT(${d0}${P1}:${dL}${P1})=0,"",SUM(${d0}${P1}:${dL}${P1}))`,result:''};tS.value={formula:`IF(${tL}${P1}="","",${tL}${A1}-${tL}${P1})`,result:''};
  for(const z of [tA,tP,tS]){z.border=BD;z.font=FN(11,true);z.alignment={horizontal:'center'}}tP.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFFF2CC'}};
  a.getCell(P1+3,9).value='Isi baris kuning dengan total hadir per tanggal dari PIC mitra. Angka admin otomatis merah bila berbeda dari PIC.';a.getCell(P1+3,9).font=FN(9,false,{italic:true,color:{argb:'FF595959'}});
  const blk=(f)=>({fill:{type:'pattern',pattern:'solid',bgColor:{argb:f}}});
  a.addConditionalFormatting({ref:`${d0}${first}:${dL}${lastR}`,rules:[
    {type:'expression',priority:1,formulae:[`LEN(TRIM(${d0}${first}))=0`],style:blk('FF0C0C0C')},
    {type:'expression',priority:2,formulae:[`${d0}${first}="I"`],style:blk('FFFFFF00')},{type:'expression',priority:3,formulae:[`${d0}${first}="S"`],style:blk('FF00B0F0')},
    {type:'expression',priority:4,formulae:[`${d0}${first}="A"`],style:blk('FF92D050')},{type:'expression',priority:5,formulae:[`${d0}${first}="OFF"`],style:blk('FFFF0000')}]});
  a.addConditionalFormatting({ref:`${d0}${A1}:${tL}${A1}`,rules:[{type:'expression',priority:6,formulae:[`AND(${d0}${P1}<>"",${d0}${A1}<>${d0}${P1})`],style:{fill:{type:'pattern',pattern:'solid',bgColor:{argb:'FFFF0000'}},font:{color:{argb:'FFFFFFFF'},bold:true}}}]});
  a.addConditionalFormatting({ref:`${d0}${S1}:${tL}${S1}`,rules:[{type:'expression',priority:7,formulae:[`AND(${d0}${S1}<>"",${d0}${S1}<>0)`],style:{font:{color:{argb:'FFFF0000'},bold:true}}}]});
  [3.9,11.2,18.1,32.1,11.5,13.2,12.3,25.5,30.6,7.2].forEach((w,i)=>a.getColumn(i+1).width=w);for(let cc=dC0;cc<=dCL;cc++)a.getColumn(cc).width=3.8;a.getColumn(totC).width=9;
  a.pageSetup={paperSize:9,orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0};
  /* === 2. SALARY === */
  const s=wb.addWorksheet('SALARY',{views:[{state:'frozen',xSplit:3,ySplit:7,zoomScale:80}]});
  s.getCell('A1').value=k.judul;s.getCell('A2').value=k.persh;s.getCell('A3').value=`CUT OFF PERIODE  1 ${mn} ${yr}- ${N} ${mn} ${yr}`;s.getCell('A4').value='KODE AREA: '+k.kode;
  ['A1','A2','A3'].forEach(z=>{s.getCell(z).font=FN(16,true);s.getCell(z).alignment={horizontal:'left',vertical:'middle'}});s.getCell('A4').font=FN(11,true);
  [1,2,3].forEach(r=>s.getRow(r).height=26.25);
  const H=['NO','Employee ID','Name','Employee Type','Personal ID (KTP)','TAX STATUS','TAX RATE (TER)','POSITION','PLACEMENT','JOIN DATE','RESIGN DATE','DAILY FEE','STANDART HARI KERJA','TOTAL HARI KERJA','TOTAL BASIC SALARY ATTENDANCE','OVERTIME','TUNJANGAN (FIXED ALLOWANCE)','ADDITIONAL INCENTIVE','EQUIPMENT/UNIFORM'];
  H.forEach((h,i)=>{s.mergeCells(6,i+1,7,i+1);s.getCell(6,i+1).value=h});
  s.mergeCells('T6:Y6');s.getCell('T6').value='BPJS KETENAGAKERJAAN\n(BPU/PU) *IF ANY';
  ['JKK\n(0.24%/0.54%/0.89%/1.27%/1.74%) atau BPU','JKM\n(0.3% / BPU)','JHT COMPANY','JHT EMPLOYEE','JP COMPANY','JP EMPLOYEE'].forEach((h,i)=>s.getCell(7,20+i).value=h);
  s.mergeCells('Z6:AA6');s.getCell('Z6').value='BPJS KESEHATAN *IF ANY';s.getCell('Z7').value=0.04;s.getCell('AA7').value=0.01;s.getCell('Z7').numFmt='0%';s.getCell('AA7').numFmt='0%';
  [['AB','INSURANCE'],['AC','DEDUCTION (BEFORE TAX)'],['AD','SUB TOTAL'],['AE','PPh 21'],['AF','DEDUCTION (AFTER TAX)'],['AG','SALARY HOLD'],['AH','TAKE HOME PAY'],['AI',`MANAGEMENT FEE (${x.fee}%)`],['AJ','PPN'],['AK','Pph 23'],['AL','TOTAL PENGHASILAN'],['AM','KETERANGAN']].forEach(([L,h])=>{s.mergeCells(L+'6:'+L+'7');s.getCell(L+'6').value=h});
  for(let r=6;r<=7;r++)for(let cc=1;cc<=39;cc++){const z=s.getCell(r,cc);z.font=FN(11,true);z.border=BD;z.alignment={horizontal:'center',vertical:'middle',wrapText:true}}
  s.getRow(6).height=41.5;s.getRow(7).height=51;
  const NUM='_-* #,##0_-;\\-* #,##0_-;_-* "-"_-;_-@_-',ACC='_(* #,##0_);_(* \\(#,##0\\);_(* "-"??_);_(@_)',DTF='[$-409]d\\-mmm\\-yy;@',F0=8,FL=F0+Math.max(n,1)-1,TR=FL+1;
  let tO=0,tTax=0;
  rows.forEach((r,i)=>{const R=F0+i,AR=first+i,m=r.m,ptkp=m.ptkp||'TK/0',hk=r.total,L=c.tarif,O=L*hk;
    const ter=kxTer(ptkp,O),tax=O*ter,fee=O*x.fee/100,ppn=fee*x.ppn/100,pph=-fee*x.pph/100;tO+=O;tTax+=tax;
    const set=(col,v,o)=>{const z=s.getCell(col+R);z.value=v;z.border=BD;z.font=FN(11);z.alignment={horizontal:'center',vertical:'middle'};if(o)Object.assign(z,o);return z};
    set('A',i+1);set('B',{formula:`E${R}`,result:String(m.nik)},{alignment:{vertical:'middle',horizontal:'left'}});
    set('C',{formula:`${q}D${AR}`,result:m.nama},{font:FN(10),alignment:{vertical:'middle',wrapText:true,horizontal:'left'}});
    set('D','PHL EVENT',{font:FN(10),alignment:{horizontal:'center',vertical:'middle',wrapText:true}});
    set('E',{formula:`${q}C${AR}`,result:String(m.nik)},{font:FN(10),numFmt:'@',alignment:{horizontal:'center',vertical:'middle',wrapText:true}});
    set('F',ptkp,{font:FN(10)});
    set('G',{formula:`VLOOKUP($F${R},'Pegawai Tetap'!$S$8:$T$15,2,0)`,result:KX_MAP[ptkp]||'A'},{font:FN(10)});
    set('H','KERNET',{font:FN(10)});set('I',k.kode,{font:FN(10)});
    set('J',{formula:`IF(${q}E${AR}="","",${q}E${AR})`,result:m.doj?utcDate(m.doj):''},{numFmt:DTF});set('K','',{numFmt:DTF});
    set('L',L,{numFmt:ACC,alignment:{horizontal:'right',vertical:'middle'}});set('M',k.std);
    set('N',{formula:`${q}${tL}${AR}`,result:hk},{numFmt:'0'});
    set('O',{formula:`L${R}*N${R}`,result:O},{numFmt:NUM});
    for(const col of ['P','Q','R','S','T','U','AC'])set(col,0,{numFmt:NUM});
    for(const col of ['V','W','X','Y','Z','AA','AB','AF','AG'])set(col,null,{numFmt:NUM});
    set('AD',{formula:`SUM(O${R}:S${R})+(T${R}+U${R}+Z${R}+AB${R}-AC${R})`,result:O},{numFmt:NUM});
    set('AE',{formula:`IFERROR(IF($G${R}="A",VLOOKUP($AD${R},'Pegawai Tetap'!$B$8:$E$51,4,TRUE),IF($G${R}="B",VLOOKUP($AD${R},'Pegawai Tetap'!$H$8:$K$47,4,TRUE),IF($G${R}="C",VLOOKUP($AD${R},'Pegawai Tetap'!$N$8:$Q$47,4,TRUE),""))),"")*$AD${R}`,result:tax},{numFmt:NUM});
    set('AH',{formula:`SUBTOTAL(109,O${R}:R${R})-(AE${R}+AF${R}+W${R}+AG${R}+Y${R}+AA${R})`,result:O-tax},{numFmt:NUM});
    set('AI',{formula:`AD${R}*${x.fee}%`,result:fee},{numFmt:ACC});set('AJ',{formula:`+AI${R}*${x.ppn}%`,result:ppn},{numFmt:ACC});set('AK',{formula:`-AI${R}*${x.pph}%`,result:pph},{numFmt:ACC});
    set('AL',{formula:`+AD${R}+AI${R}+AJ${R}+AK${R}`,result:O+fee+ppn+pph},{numFmt:NUM});set('AM',null,{alignment:{vertical:'middle'}});
    s.getRow(R).height=33});
  s.mergeCells(`A${TR}:J${TR}`);s.getCell('A'+TR).value='TOTAL';
  const cA=rows.reduce((q2,r)=>q2+r.total,0),fee_=tO*x.fee/100,ppn_=fee_*x.ppn/100,pph_=-fee_*x.pph/100;
  const tres={N:cA,O:tO,AD:tO,AE:tTax,AH:tO-tTax,AI:fee_,AJ:ppn_,AK:pph_,AL:tO+fee_+ppn_+pph_};
  for(let cc=1;cc<=39;cc++){const z=s.getCell(TR,cc);z.font=FN(12,true);z.border=BD;z.alignment={horizontal:cc===1?'right':'center',vertical:'middle'};z.numFmt=NUM}
  for(const L of ['N','O','P','Q','R','S','T','U','V','W','X','Y','Z','AA','AB','AC','AD','AE','AF','AG','AH','AI','AJ','AK','AL'])s.getCell(L+TR).value={formula:`SUM(${L}${F0}:${L}${FL})`,result:tres[L]||0};
  s.getCell('N'+TR).numFmt='0';s.getRow(TR).height=27;
  const W=[4.4,18.4,27.6,14.3,18,11.4,11.4,9.5,11.7,10,14.8,10.8,11.2,9.2,13.5,16.8,28.6,33.6,24,25.8,11.4,14.4,15.4,14.6,11.6,11,9.8,15.5,15.5,13.6,13,17.8,13,13,14,12.8,12.8,12.8,56.5];
  for(let i=1;i<=39;i++)s.getColumn(i).width=W[i-1]||11;s.getColumn(39).hidden=true;
  const SG=TR+4;
  s.getCell('C'+SG).value='Dibuat Oleh,';s.getCell('AJ'+SG).value='Mengetahui,';
  s.getCell('C'+(SG+5)).value=k.dibuat;s.getCell('C'+(SG+6)).value=k.dibuatJab;s.getCell('AJ'+(SG+5)).value=k.tahu;s.getCell('AJ'+(SG+6)).value=k.tahuJab;
  for(const z of ['C'+SG,'AJ'+SG,'C'+(SG+5),'C'+(SG+6),'AJ'+(SG+5),'AJ'+(SG+6)]){s.getCell(z).font=FN(11,true,(z==='C'+(SG+5)||z==='AJ'+(SG+5))?{underline:'single'}:{});s.getCell(z).alignment={horizontal:'center'}}
  if(k.ttd){try{const i1=wb.addImage({base64:KX_SIG1,extension:'png'}),i2=wb.addImage({base64:KX_SIG2,extension:'png'});
    s.addImage(i1,{tl:{col:2.15,row:SG-0.9},ext:{width:112,height:110}});s.addImage(i2,{tl:{col:35.05,row:SG-0.7},ext:{width:92,height:75}})}catch(e){console.error('ttd',e)}}
  s.pageSetup={paperSize:9,orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0};
  /* === 3. INVOICE === */
  const v=wb.addWorksheet('INVOICE'),T=(sz,b,o)=>Object.assign({name:'Times New Roman',size:sz,bold:!!b},o||{}),AC2=ACC;
  v.getColumn(1).width=12.5;v.getColumn(2).width=81.7;v.getColumn(3).width=16;v.getColumn(4).width=11;
  v.mergeCells('A1:C1');v.getCell('A1').value='INVOICE';v.getCell('A1').font=T(20,true);v.getCell('A1').alignment={horizontal:'center'};v.getRow(1).height=25;
  v.getCell('A3').value='No. Invoice';v.getCell('B3').value=': '+k.noInv;v.getCell('A4').value='Tanggal';v.getCell('B4').value=': '+k.tglInv;
  for(const z of ['A3','B3','A4','B4'])v.getCell(z).font=T(12);
  v.getCell('A6').value='Kepada Yth :';[k.kpd1,k.kpd2,k.kpd3,k.kpd4].forEach((t,i)=>{if(t)v.getCell('B'+(6+i)).value=t});
  for(const z of ['A6','B6','B7','B8','B9'])v.getCell(z).font=T(12,true);
  ['NO.','KETERANGAN','JUMLAH (Rp)'].forEach((h,i)=>{const z=v.getCell(11,i+1);z.value=h;z.font=T(10,true);z.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFD8D8D8'}};z.border=BD;z.alignment={horizontal:'center',vertical:'middle',wrapText:true}});v.getRow(11).height=26;
  v.getCell('B12').value=k.proyek;v.getCell('B12').font=T(10,true);
  const items=[[1,`${k.uraian} Periode ${cap} ${yr}`,{formula:'SALARY!O'+TR,result:tO}],[2,'BPJS Ketenagakerjaan Processing (JKK )',{formula:'SALARY!T'+TR,result:0}],[3,'BPJS Ketenagakerjaan Processing (JKM)',{formula:'SALARY!U'+TR,result:0}],[4,`Management Fee ${x.fee}%`,{formula:`(C13+C14+C15)*${x.fee}%`,result:fee_}]];
  items.forEach((it,i)=>{const R=13+i;v.getCell('A'+R).value=it[0];v.getCell('B'+R).value=it[1];v.getCell('C'+R).value=it[2];v.getCell('A'+R).font=T(12);v.getCell('B'+R).font=T(12);v.getCell('C'+R).font=T(12);v.getCell('C'+R).numFmt=AC2;v.getCell('A'+R).alignment={vertical:'middle',horizontal:'center'}});
  const sub=tO+fee_,tot=sub+ppn_+pph_;
  v.getCell('B18').value='Subtotal';v.getCell('C18').value={formula:'SUM(C13:C16)',result:sub};
  v.getCell('A19').value=5;v.getCell('B19').value='PPN ';v.getCell('C19').value={formula:`C16*${x.ppn}%`,result:ppn_};
  v.getCell('A20').value=6;v.getCell('B20').value='PPh 23 ';v.getCell('C20').value={formula:`C16*-${x.pph}%`,result:pph_};
  for(const z of ['B18','C18'])v.getCell(z).font=T(12,true);v.getCell('B18').alignment={horizontal:'center'};
  for(const z of ['A19','B19','C19','A20','B20'])v.getCell(z).font=T(12);v.getCell('C20').font=T(12,false,{color:{argb:'FFFF0000'}});v.getCell('A19').alignment={horizontal:'center'};v.getCell('A20').alignment={horizontal:'center'};
  for(const z of ['C18','C19','C20'])v.getCell(z).numFmt=AC2;
  v.mergeCells('A22:A23');v.mergeCells('B22:B23');v.mergeCells('C22:C23');
  v.getCell('A22').value='Terbilang :';v.getCell('B22').value='# '+terbilang(Math.round(tot))+' rupiah #';v.getCell('C22').value={formula:'C18+C19+C20',result:tot};
  v.getCell('A22').font=T(11,true,{italic:true});v.getCell('A22').alignment={horizontal:'left',vertical:'top',wrapText:true};v.getCell('B22').font=T(11,true,{italic:true});v.getCell('B22').alignment={horizontal:'left',vertical:'middle',wrapText:true};
  v.getCell('C22').font=T(12,true);v.getCell('C22').alignment={vertical:'middle',wrapText:true};v.getCell('C22').numFmt=AC2;
  for(let R=12;R<=21;R++)for(const cc of [1,3]){const z=v.getCell(R,cc);z.border={left:{style:'thin'},right:{style:'thin'}}}
  for(const cc of [1,2,3]){v.getCell(18,cc).border=BD;for(const R of [22,23])v.getCell(R,cc).border=BD}
  v.getCell('A26').value='Catatan  :';v.getCell('A26').font=T(11,true);
  [[27,'Pembayaran bisa di transfer ke rekening atas nama :'],[28,k.rekAtas],[29,k.rekBank],[30,'A/N '+k.rekNo],[33,'Mohon di cantumkan no invoice pada saat pembayaran '],[34,`dan diemail ke :${k.email} atau Wa: ${k.wa}`]].forEach(([R,t])=>{v.getCell('B'+R).value=t;v.getCell('B'+R).font=T(11,true)});
  v.getCell('B37').value=k.perTtd;v.getCell('B37').font=FN(11);v.getCell('B42').value=k.dirut;v.getCell('B42').font=T(12,true,{underline:'single'});v.getCell('B43').value=k.dirutJab;v.getCell('B43').font=T(12);
  v.pageSetup={paperSize:9,orientation:'portrait',fitToPage:true,fitToWidth:1,fitToHeight:1};
  /* === 4. Pegawai Tetap (tabel TER PPh 21, tersembunyi) === */
  const p=wb.addWorksheet('Pegawai Tetap',{state:'hidden'});
  p.getCell('A1').value='TER A';p.getCell('G1').value='TER B';p.getCell('M1').value='TER C';
  [['A','B','C','D','E','A'],['G','H','I','J','K','B'],['M','N','O','P','Q','C']].forEach(([cn,cl,cs,ch,cr,key])=>{
    p.getCell(cn+'7').value='No';p.getCell(cl+'7').value='Lapisan Penghasilan bruto (Rp.)';p.getCell(cr+'7').value='TER '+key;
    KX_TER[key].forEach((t,i)=>{const R=8+i;p.getCell(cn+R).value=i+1;p.getCell(cl+R).value=t[0];p.getCell(cs+R).value='s.d';p.getCell(ch+R).value=t[1];p.getCell(cr+R).value=t[2];p.getCell(cr+R).numFmt='0.00%'})});
  p.getCell('S7').value='Tax Status ';p.getCell('T7').value='TER';
  [['TK/0','A'],['TK/1','A'],['K/0','A'],['TK/2','B'],['K/1','B'],['TK/3','B'],['K/2','B'],['K/3','C']].forEach(([a1,b1],i)=>{p.getCell('S'+(8+i)).value=a1;p.getCell('T'+(8+i)).value=b1});
  return wb;
}

/* patched sea */

/* ===================== Gateway SEA: memo peakseason + Excel PHL event format baku ===================== */
const MEMO_KEYS=[['phlMalam','PHL Malam/Sore'],['phlPagi','PHL Pagi'],['regMalam','Reguler Malam'],['regPagi','Reguler Pagi']];
/* ---- kartu memo di Input harian ---- */
const rpn=n=>n?('Rp '+Math.round(n).toLocaleString('id-ID')):'-';
function memoSummary(pk){
  const b=pk.base||{};
  return `<div class="muted small" style="margin:6px 0">${pk.nomor?'No. '+esc(pk.nomor)+' · ':''}${esc(pk.perihal||'')}${pk.tujuan?' · Tujuan: '+esc(pk.tujuan):''}</div>
  <div class="tw"><table class="t"><thead><tr><th>Periode</th>${MEMO_KEYS.map(([k,l])=>`<th>${l}</th>`).join('')}</tr></thead><tbody>
  <tr><td>Hari biasa (tarif dasar)</td>${MEMO_KEYS.map(([k])=>`<td class="num">${rpn(b[k])}</td>`).join('')}</tr>
  ${pk.periods.map(p=>`<tr><td><b>${esc(p.label||'Peakseason')}</b> tgl ${p.from}-${p.to}</td>${MEMO_KEYS.map(([k])=>`<td class="num">${rpn(p[k])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
function memoForm(d){
  const inp=(f,l,v,ex)=>`<label class="field"><span>${l}</span><input data-md="${f}" value="${esc(v==null?'':v)}" ${ex||''}></label>`;
  return `<div class="card" style="margin-top:10px;border-color:var(--accent)"><h3 style="margin:0 0 6px">Periksa isi memo, ubah bila perlu, lalu simpan</h3>
  ${S.mnote?`<p class="note">${esc(S.mnote)}</p>`:''}
  <div class="grid">${inp('nomor','Nomor memo',d.nomor)}${inp('perihal','Perihal',d.perihal)}${inp('tujuan','Tujuan (contoh: Peak Season 11.11)',d.tujuan)}
  <label class="field"><span>Berlaku untuk bulan</span><input type="month" data-md="bulan" value="${esc(d.bulan)}"></label></div>
  <h4 style="margin:10px 0 4px">Tarif hari biasa (basic daily fee)</h4><div class="grid">${MEMO_KEYS.map(([k,l])=>inp('base.'+k,l,d.base[k],'inputmode="numeric"')).join('')}</div>
  ${d.periods.map((p,i)=>`<h4 style="margin:12px 0 4px">Periode ${i+1} <button class="btn ghost sm" type="button" data-mm="delper" data-i="${i}">Hapus periode</button></h4>
  <div class="grid">${inp('p'+i+'.label','Nama periode',p.label)}${inp('p'+i+'.from','Dari tanggal',p.from,'inputmode="numeric"')}${inp('p'+i+'.to','Sampai tanggal',p.to,'inputmode="numeric"')}${inp('p'+i+'.bonFrom','Bonus payroll dari tgl (kosong = sama)',p.bonFrom||'','inputmode="numeric"')}${inp('p'+i+'.bonTo','Bonus payroll sampai tgl',p.bonTo||'','inputmode="numeric"')}</div>
  <div class="grid">${MEMO_KEYS.map(([k,l])=>inp('p'+i+'.'+k,l+' (total per hari)',p[k],'inputmode="numeric"')).join('')}</div>`).join('')}
  <div class="row gap wrapr" style="margin-top:10px">${d.periods.length<2?'<button class="btn ghost" type="button" data-mm="addper">Tambah periode</button>':''}<button class="btn primary" type="button" data-mm="save">Simpan memo</button><button class="btn ghost" type="button" data-mm="cancel">Batal</button></div></div>`;
}
function memoCard(){
  const pk=S.peak,has=pk&&pk.periods&&pk.periods.length;
  return `<section class="card" id="memoCard"><div class="row between wrapr"><h2>Memo peakseason ${esc(mLabel(S.month))}</h2><div class="row gap wrapr">
  <label class="btn primary" for="memoFile">Unggah memo (PDF / foto)</label><input type="file" id="memoFile" accept="application/pdf,image/*,.txt" hidden>
  <button class="btn ghost" data-mm="new">Isi manual</button>${has?'<button class="btn ghost" data-mm="edit">Ubah</button><button class="btn ghost" data-mm="del">Hapus</button>':''}</div></div>
  ${S.mbusy?`<p class="note">${esc(S.mbusy)}</p>`:''}
  ${has?memoSummary(pk):'<p class="muted small">Belum ada memo untuk bulan ini. Selama belum ada, sistem memakai tarif standar di tab Pengaturan. Unggah memo dari mitra (PDF atau foto): sistem membacanya, Anda cek, lalu tarif peakseason dipakai di Gaji, Invoice, dan Excel.</p>'}
  ${S.mdraft?memoForm(S.mdraft):''}</section>`;
}
{const _vi0=viewInput;viewInput=function(){const h=_vi0();if(!isSea())return h;const i=h.indexOf('</section>');return i<0?memoCard()+h:h.slice(0,i+10)+memoCard()+h.slice(i+10)}}
function memoDraftFrom(pk){const b=pk&&pk.base||{};return {nomor:pk?pk.nomor||'':'',perihal:pk?pk.perihal||'':'',tujuan:pk?pk.tujuan||'':'',bulan:(pk&&pk.bulan)||S.month,
  base:{phlMalam:b.phlMalam||130000,phlPagi:b.phlPagi||130000,regMalam:b.regMalam||145000,regPagi:b.regPagi||140000},
  periods:(pk&&pk.periods||[]).map(p=>({...p}))}}
const numOnly=v=>+String(v).replace(/\D/g,'')||0;
document.addEventListener('input',e=>{const t=e.target,f=t&&t.dataset&&t.dataset.md;if(!f||!S.mdraft)return;const d=S.mdraft,v=t.value;
  if(f==='nomor'||f==='perihal'||f==='tujuan'||f==='bulan')d[f]=v;
  else if(f.startsWith('base.'))d.base[f.slice(5)]=numOnly(v);
  else{const m=/^p(\d)\.(.+)$/.exec(f);if(m){const p=d.periods[+m[1]];if(p)p[m[2]]=m[2]==='label'?v:numOnly(v)}}});
document.addEventListener('click',async e=>{const b=e.target.closest('[data-mm]');if(!b)return;const a=b.dataset.mm;
  if(a==='new'){S.mnote='';S.mdraft=memoDraftFrom(null);S.mdraft.periods=[{label:'Peakseason',from:10,to:13,phlMalam:200000,phlPagi:180000,regMalam:0,regPagi:0}];render()}
  else if(a==='edit'){S.mnote='';S.mdraft=memoDraftFrom(S.peak);render()}
  else if(a==='cancel'){S.mdraft=null;S.mnote='';render()}
  else if(a==='addper'){S.mdraft.periods.push({label:'Peakseason',from:1,to:1,phlMalam:0,phlPagi:0,regMalam:0,regPagi:0});render()}
  else if(a==='delper'){S.mdraft.periods.splice(+b.dataset.i,1);render()}
  else if(a==='save')await memoSave();
  else if(a==='del'){if(!confirm('Hapus memo peakseason bulan ini? Tarif kembali ke standar Pengaturan.'))return;try{await save('config','peak_'+S.month,{periods:[],dihapus:true});toast('Memo dihapus.')}catch(er){toast('Gagal menghapus: '+(er&&er.message||er))}}
});
async function memoSave(){
  const d=S.mdraft;if(!d)return;const dim=daysIn(d.bulan||S.month);
  const ps=d.periods.map(p=>({label:(p.label||'Peakseason').trim(),from:+p.from,to:+p.to,phlMalam:+p.phlMalam||0,phlPagi:+p.phlPagi||0,regMalam:+p.regMalam||0,regPagi:+p.regPagi||0,bonFrom:+p.bonFrom||0,bonTo:+p.bonTo||0}));
  if(!ps.length){toast('Tambahkan minimal satu periode.');return}
  for(const p of ps){if(!(p.from>=1&&p.to>=p.from&&p.to<=dim)){toast('Tanggal periode "'+p.label+'" tidak valid untuk bulan ini.');return}if(!p.phlMalam||!p.phlPagi){toast('Isi tarif PHL Malam dan PHL Pagi untuk "'+p.label+'".');return}}
  if(ps.length===2&&ps[0].to>=ps[1].from){toast('Periode 1 dan 2 tidak boleh bertumpuk.');return}
  const doc={nomor:d.nomor||'',perihal:d.perihal||'',tujuan:d.tujuan||'',bulan:d.bulan||S.month,base:{...d.base},periods:ps,diubah:new Date().toISOString()};
  try{await save('config','peak_'+doc.bulan,doc);S.mdraft=null;S.mnote='';if(doc.bulan!==S.month){toast('Memo disimpan untuk '+mLabel(doc.bulan)+'. Pilih periode itu di kanan atas untuk melihatnya.')}else toast('Memo peakseason tersimpan dan dipakai di Gaji, Invoice, dan Excel.');render()}catch(er){toast('Gagal menyimpan memo: '+(er&&er.message||er))}
}
/* ---- membaca memo: PDF/foto/teks -> Claude (capability sample) ---- */
/* V59: loadPdfJs (pdf.js dari CDN) dihapus — memo dibaca di server */
/* V59: pdfToImages (pdf.js dari CDN) dihapus — memo dibaca di server */
const MEMO_PROMPT=`Anda membaca HR memo harga dari mitra logistik (Indonesia) tentang tarif peak season harian untuk tenaga outsourcing.
Ekstrak datanya dan balas HANYA dengan JSON valid, tanpa teks lain, dengan bentuk:
{"nomor":"nomor memo","perihal":"perihal","tujuan":"tujuan, contoh Peak Season 11.11","periods":[{"label":"nama periode, contoh Peakseason 11.11","mulai":"YYYY-MM-DD","selesai":"YYYY-MM-DD","tarif":[{"status":"PHL Pagi","basic":130000,"tambahan":60000,"total":190000}]}]}
Aturan: satu objek di "periods" untuk setiap periode berbeda dalam memo (misalnya pra peakseason dan peakseason). Setiap baris tabel tarif ("PHL Pagi","PHL Malam/Sore","Reguler Pagi","Reguler Malam") menjadi satu objek di "tarif". Semua angka berupa bilangan bulat rupiah tanpa titik. Jika "total" tidak tertulis, hitung basic + tambahan. Tahun dan bulan diambil dari memo. Jangan menebak angka yang tidak terlihat; bila tidak terbaca isi 0.`;
async function memoRead(file){
  /* V59: dibaca di server — PDF berteks seperti pembaca PKHL, OCR bila scan/foto; Claude API bila dikonfigurasi.
     Hasil hanya mengisi formulir memo untuk diperiksa (tidak langsung disimpan), sama seperti GW.html. */
  if(!file)return;
  S.mbusy='Membaca memo… (PDF/foto hasil scan memakai OCR, bisa 10–60 detik)';S.mdraft=null;render();
  try{
    const fd=new FormData();fd.append('file',file);
    const r=await fetch('/api/v1/gw/memo/read',{method:'POST',headers:moduleHeaders(),body:fd});
    let b={};try{b=await r.json()}catch(e){}
    if(!r.ok)throw new Error(b.detail||('HTTP '+r.status));
    S.mdraft=memoFromJson(b.memo||{});
    const extra=(b.notes||[]).join(' ');
    S.mnote=[S.mnote,extra,b.parser==='claude'?'Dibaca dengan Claude API.':'Dibaca dengan pembaca aturan (Claude API tidak aktif).'].filter(Boolean).join(' ');
    S.mbusy='';render();toast('Memo terbaca. Periksa angkanya sebelum disimpan.');
  }catch(er){S.mbusy='';S.mdraft=null;render();toast('Memo tidak terbaca otomatis ('+((er&&er.message)||'galat')+'). Coba file yang lebih jelas, atau isi manual.')}
}
function memoFromJson(j){
  const d=memoDraftFrom(null),notes=[],cls=s=>{s=String(s||'').toUpperCase();const pg=/PAGI/.test(s),ml=/MALAM|SORE|NIGHT/.test(s),reg=/REG/.test(s);return (reg?'reg':'phl')+(pg?'Pagi':ml?'Malam':'')};
  d.nomor=String(j.nomor||'');d.perihal=String(j.perihal||'');d.tujuan=String(j.tujuan||'');
  const ps=(j.periods||[]).slice(0,2);
  ps.forEach((p,i)=>{const o={label:String(p.label||j.tujuan||'Peakseason'),from:0,to:0,phlMalam:0,phlPagi:0,regMalam:0,regPagi:0};
    const m1=/^(\d{4})-(\d{2})-(\d{2})$/.exec(p.mulai||''),m2=/^(\d{4})-(\d{2})-(\d{2})$/.exec(p.selesai||'');
    if(m1){o.from=+m1[3];if(i===0)d.bulan=m1[1]+'-'+m1[2]}if(m2)o.to=+m2[3];
    for(const t of (p.tarif||[])){const k=cls(t.status);if(!d.base.hasOwnProperty(k))continue;const basic=+t.basic||0,tam=+t.tambahan||0,tot=+t.total||basic+tam;
      if(basic&&tam&&Math.abs(basic+tam-tot)>1)notes.push(t.status+': basic + tambahan tidak sama dengan total di memo, cek.');
      if(basic&&i===0)d.base[k]=basic;o[k]=tot}
    d.periods.push(o)});
  if(!d.periods.length)notes.push('Tidak ada periode terbaca. Isi manual.');
  S.mnote=notes.join(' ');return d;
}
document.addEventListener('change',e=>{const t=e.target;if(t&&t.id==='memoFile'){const f=t.files&&t.files[0];t.value='';memoRead(f)}});

/* ---- Excel Gateway SEA (PHL event): ABSENSI MLM/PAGI, SALARY per periode, INVOICE ---- */
function seaTerSheet(wb){
  const p=wb.addWorksheet('Pegawai Tetap',{state:'hidden'});
  p.getCell('A1').value='TER A';p.getCell('G1').value='TER B';p.getCell('M1').value='TER C';
  [['A','B','C','D','E','A'],['G','H','I','J','K','B'],['M','N','O','P','Q','C']].forEach(([cn,cl,cs,ch,cr,key])=>{
    p.getCell(cn+'7').value='No';p.getCell(cl+'7').value='Lapisan Penghasilan bruto (Rp.)';p.getCell(cr+'7').value='TER '+key;
    KX_TER[key].forEach((t,i)=>{const R=8+i;p.getCell(cn+R).value=i+1;p.getCell(cl+R).value=t[0];p.getCell(cs+R).value='s.d';p.getCell(ch+R).value=t[1];p.getCell(cr+R).value=t[2];p.getCell(cr+R).numFmt='0.00%'})});
  p.getCell('S7').value='Tax Status ';p.getCell('T7').value='TER';
  [['TK/0','A'],['TK/1','A'],['K/0','A'],['TK/2','B'],['K/1','B'],['TK/3','B'],['K/2','B'],['K/3','C']].forEach(([a1,b1],i)=>{p.getCell('S'+(8+i)).value=a1;p.getCell('T'+(8+i)).value=b1});
}
const SEA_BD={left:{style:'thin'},right:{style:'thin'},top:{style:'thin'},bottom:{style:'thin'}};
const seaFN=(sz,b,o)=>Object.assign({name:'Calibri',size:sz||11,bold:!!b},o||{});
/* sheet absensi satu shift. items: [{m,days:[..]}]; hasil: info kolom untuk sheet salary */
function seaAbsen(wb,name,items,shift,C,k){
  const N=daysIn(S.month),mn=MON(),e=C.e,x=C.x,pagi=shift==='PG',bonus=pagi&&!k.noBonus,a=wb.addWorksheet(name,{views:[{state:'frozen',xSplit:4,ySplit:2,zoomScale:80}]}),first=3,n=items.length,lastR=first+Math.max(n,1)-1;
  const dC0=11,dCL=10+N,tot=dCL+1,d0=colL(dC0),dL=colL(dCL),tL=colL(tot);
  let cc=tot+1;const col={};
  if(bonus){col.bonus=cc++;col.kurang=cc++;col.tbonus=cc++}
  col.out=cc++;col.outC=cc++;col.per=C.periods.map(p=>({hk:cc++,cost:cc++}));const lastC=cc-1;
  const H=(c,t)=>{a.getCell(1,c).value=t};
  ['NO','AREA','NIK KTP','NAMA KARYAWAN','JOIN DATE','RESIGN DATE','PLACEMENT','COST CENTER','NAMA VENDOR','POSISI'].forEach((h,i)=>{a.mergeCells(1,i+1,2,i+1);H(i+1,h)});
  a.mergeCells(1,dC0,1,dCL);H(dC0,mn);for(let d=1;d<=N;d++)a.getCell(2,dC0+d-1).value=d;
  a.mergeCells(1,tot,2,tot);H(tot,'TOTAL HK');
  if(bonus){H(col.bonus,`BONUS ${e.from}-${e.to}`);H(col.kurang,'KEKURANGAN BONUS');H(col.tbonus,'TOTAL BONUS');for(const c2 of [col.bonus,col.kurang,col.tbonus])a.mergeCells(1,c2,2,c2)}
  a.mergeCells(1,col.out,2,col.out);H(col.out,'TOTAL HK DILUAR PEAKSEASON');H(col.outC,`PHL EVENT COST 01-${N} `);a.getCell(2,col.outC).value=pagi?e.bp:e.b;
  C.periods.forEach((p,i)=>{const c=col.per[i];a.mergeCells(1,c.hk,2,c.hk);H(c.hk,`PEAKSEASON HK ${p.from}-${p.to}`);H(c.cost,`PEAKSEASON COST ${p.from}-${p.to}`);a.getCell(2,c.cost).value=pagi?p.pagi:p.malam});
  for(let r=1;r<=2;r++)for(let c2=1;c2<=lastC;c2++){const z=a.getCell(r,c2);z.border=SEA_BD;z.font=seaFN(11);z.alignment={horizontal:'center',vertical:'middle',wrapText:true}}
  const rateC=[col.outC,...col.per.map(p=>p.cost)];for(const c2 of rateC)a.getCell(2,c2).numFmt='#,##0';
  const clip=(f,t)=>[Math.max(1,f),Math.min(N,t)];
  items.forEach((it,i)=>{const R=first+i,m=it.m,ds=new Set(it.days);
    const put=(c2,v,o)=>{const z=a.getCell(R,c2);z.value=v;z.border=SEA_BD;z.font=seaFN(11);if(o)Object.assign(z,o)};
    put(1,i+1,{alignment:{horizontal:'center'}});put(2,k.area);put(3,String(m.nik),{numFmt:'@'});put(4,m.nama,{font:seaFN(10),alignment:{vertical:'middle',wrapText:true}});
    put(5,m.doj?utcDate(m.doj):'',{numFmt:'[$-409]d\\-mmm\\-yy;@',alignment:{horizontal:'center',vertical:'middle',wrapText:true}});put(6,'');put(7,k.kode);put(8,k.cost);put(9,k.vendor);put(10,'BONGKAR MUAT EVENT');
    for(let d=1;d<=N;d++)put(dC0+d-1,ds.has(d)?'H':'',{numFmt:'@',alignment:{horizontal:'center'}});
    const tl=ds.size,pk=C.periods.map(p=>{const [f,t]=clip(p.from,p.to);let c2=0;for(let d=f;d<=t;d++)if(ds.has(d))c2++;return c2}),out=tl-pk.reduce((s0,v)=>s0+v,0);it.hk={tot:tl,out,per:pk};
    put(tot,{formula:`COUNTIF(${d0}${R}:${dL}${R},"*H*")`,result:tl},{alignment:{horizontal:'center'}});
    const rt=(c2)=>`$${colL(c2)}$2`;
    if(bonus){let bn=0;for(let d=e.from;d<=Math.min(e.to,N);d++)if(ds.has(d))bn++;const f=colL(dC0+e.from-1),t=colL(dC0+Math.min(e.to,N)-1);
      put(col.bonus,{formula:`COUNTIF(${f}${R}:${t}${R},"H")*${e.bonus}`,result:bn*e.bonus},{numFmt:'#,##0'});put(col.kurang,null,{numFmt:'#,##0'});put(col.tbonus,{formula:`${colL(col.bonus)}${R}+${colL(col.kurang)}${R}`,result:bn*e.bonus},{numFmt:'#,##0'});it.bonus=bn*e.bonus}
    put(col.out,{formula:`${tL}${R}-${col.per.map(p=>colL(p.hk)+R).join('-')||'0'}`,result:out},{alignment:{horizontal:'center'}});
    put(col.outC,{formula:`${rt(col.outC)}*${colL(col.out)}${R}`,result:out*(pagi?e.bp:e.b)},{numFmt:'#,##0'});
    C.periods.forEach((p,j)=>{const c=col.per[j],[f,t]=clip(p.from,p.to);put(c.hk,{formula:`COUNTIF(${colL(dC0+f-1)}${R}:${colL(dC0+t-1)}${R},"H")`,result:pk[j]},{alignment:{horizontal:'center'}});
      put(c.cost,{formula:`${rt(c.cost)}*${colL(c.hk)}${R}`,result:pk[j]*(pagi?p.pagi:p.malam)},{numFmt:'#,##0'})})});
  const TR=lastR+1,AR=TR+1,PR=TR+3,SR=TR+4;
  a.mergeCells(TR,1,TR,dCL);a.getCell(TR,1).value='TOTAL';
  const sums={};const sumCols=[tot,...(bonus?[col.bonus,col.kurang,col.tbonus]:[]),col.out,col.outC,...col.per.flatMap(p=>[p.hk,p.cost])];
  const rate=c2=>(c2===col.outC?(pagi?e.bp:e.b):(()=>{const i=col.per.findIndex(p=>p.cost===c2);return i<0?0:(pagi?C.periods[i].pagi:C.periods[i].malam)})());
  const tv=c2=>{if(c2===tot)return items.reduce((s0,i)=>s0+i.hk.tot,0);if(c2===col.out)return items.reduce((s0,i)=>s0+i.hk.out,0);if(c2===col.outC)return items.reduce((s0,i)=>s0+i.hk.out,0)*rate(c2);
    const j=col.per.findIndex(p=>p.hk===c2);if(j>=0)return items.reduce((s0,i)=>s0+i.hk.per[j],0);const j2=col.per.findIndex(p=>p.cost===c2);if(j2>=0)return items.reduce((s0,i)=>s0+i.hk.per[j2],0)*rate(c2);
    if(bonus&&(c2===col.bonus||c2===col.tbonus))return items.reduce((s0,i)=>s0+(i.bonus||0),0);return 0};
  for(let c2=1;c2<=lastC;c2++){const z=a.getCell(TR,c2);z.border=SEA_BD;z.font=seaFN(11,true);z.alignment={horizontal:c2===1?'center':'center',vertical:'middle'};if(sumCols.includes(c2)){z.value={formula:`SUM(${colL(c2)}${first}:${colL(c2)}${lastR})`,result:tv(c2)};if(c2===col.outC||col.per.some(p=>p.cost===c2)||c2===col.bonus||c2===col.tbonus||c2===col.kurang)z.numFmt='#,##0'}}
  a.getCell(AR,9).value='TOTAL ADMIN (SISTEM)';a.getCell(PR,9).value='TOTAL PIC MITRA (ISI MANUAL)';a.getCell(SR,9).value='SELISIH (ADMIN - PIC)';
  for(const rr of [AR,PR,SR]){const z=a.getCell(rr,9);z.font=seaFN(11,true);z.alignment={horizontal:'right'}}
  const dayCnt=Array(N+1).fill(0);items.forEach(it=>it.days.forEach(d=>dayCnt[d]++));
  for(let d=1;d<=N;d++){const L=colL(dC0+d-1),cA=a.getCell(AR,dC0+d-1),cP=a.getCell(PR,dC0+d-1),cS=a.getCell(SR,dC0+d-1);
    cA.value={formula:`COUNTIF(${L}${first}:${L}${lastR},"H")`,result:dayCnt[d]};cS.value={formula:`IF(${L}${PR}="","",${L}${AR}-${L}${PR})`,result:''};
    for(const z of [cA,cP,cS]){z.border=SEA_BD;z.font=seaFN(11);z.alignment={horizontal:'center'}}cP.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFFF2CC'}}}
  const tA=a.getCell(AR,tot),tP=a.getCell(PR,tot),tS=a.getCell(SR,tot);
  tA.value={formula:`SUM(${d0}${AR}:${dL}${AR})`,result:tv(tot)};tP.value={formula:`IF(COUNT(${d0}${PR}:${dL}${PR})=0,"",SUM(${d0}${PR}:${dL}${PR}))`,result:''};tS.value={formula:`IF(${tL}${PR}="","",${tL}${AR}-${tL}${PR})`,result:''};
  for(const z of [tA,tP,tS]){z.border=SEA_BD;z.font=seaFN(11,true);z.alignment={horizontal:'center'}}tP.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFFF2CC'}};
  a.getCell(PR+3,9).value='Isi baris kuning dengan total hadir per tanggal dari PIC mitra. Angka admin otomatis merah bila berbeda dari PIC.';a.getCell(PR+3,9).font=seaFN(9,false,{italic:true,color:{argb:'FF595959'}});
  const blk=f=>({fill:{type:'pattern',pattern:'solid',bgColor:{argb:f}}});
  try{
    a.addConditionalFormatting({ref:`${d0}${first}:${dL}${lastR}`,rules:[{type:'expression',priority:1,formulae:[`LEN(TRIM(${d0}${first}))=0`],style:blk('FF0C0C0C')},{type:'expression',priority:2,formulae:[`${d0}${first}="I"`],style:blk('FFFFFF00')},{type:'expression',priority:3,formulae:[`${d0}${first}="S"`],style:blk('FF00B0F0')},{type:'expression',priority:4,formulae:[`${d0}${first}="A"`],style:blk('FF92D050')},{type:'expression',priority:5,formulae:[`${d0}${first}="OFF"`],style:blk('FFFF0000')}]});
    a.addConditionalFormatting({ref:`${d0}${AR}:${tL}${AR}`,rules:[{type:'expression',priority:6,formulae:[`AND(${d0}${PR}<>"",${d0}${AR}<>${d0}${PR})`],style:{fill:{type:'pattern',pattern:'solid',bgColor:{argb:'FFFF0000'}},font:{color:{argb:'FFFFFFFF'},bold:true}}}]});
    a.addConditionalFormatting({ref:`${d0}${SR}:${tL}${SR}`,rules:[{type:'expression',priority:7,formulae:[`AND(${d0}${SR}<>"",${d0}${SR}<>0)`],style:{font:{color:{argb:'FFFF0000'},bold:true}}}]});
  }catch(er){console.error('cf',er)}
  [3.8,11.2,18.2,37.3,11.5,13.2,12.3,31.7,30.7,23.7].forEach((w,i)=>a.getColumn(i+1).width=w);for(let c2=dC0;c2<=dCL;c2++)a.getColumn(c2).width=4.2;a.getColumn(tot).width=9;
  for(let c2=tot+1;c2<=lastC;c2++)a.getColumn(c2).width=13.5;
  a.pageSetup={paperSize:9,orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0};
  return {name,first,col,items,tot};
}
/* sheet salary: rows [{m,ptkp,hk,cF,eF,jF,nF}] */
function seaSalary(wb,name,rows,rateF,rateV,k,x,sigIds){
  const N=daysIn(S.month),mn=MON(),yr=YR(),s=wb.addWorksheet(name,{views:[{state:'frozen',xSplit:3,ySplit:7,zoomScale:80}]});
  s.getCell('A1').value=k.judul;s.getCell('A2').value=k.persh;s.getCell('A3').value=`CUT OFF PERIODE  1 ${mn} ${yr}- ${N} ${mn} ${yr}`;s.getCell('A4').value='KODE AREA: '+k.kode;
  ['A1','A2','A3'].forEach(z=>{s.getCell(z).font=seaFN(16,true);s.getCell(z).alignment={horizontal:'left',vertical:'middle'}});s.getCell('A4').font=seaFN(11,true);[1,2,3].forEach(r=>s.getRow(r).height=26.25);
  const H=['NO','Employee ID','Name','Employee Type','Personal ID (KTP)','TAX STATUS','TAX RATE (TER)','POSITION','PLACEMENT','JOIN DATE','RESIGN DATE','DAILY FEE','STANDART HARI KERJA','TOTAL HARI KERJA','TOTAL BASIC SALARY ATTENDANCE','OVERTIME','TUNJANGAN (FIXED ALLOWANCE)','ADDITIONAL INCENTIVE','EQUIPMENT/UNIFORM'];
  H.forEach((h,i)=>{s.mergeCells(6,i+1,7,i+1);s.getCell(6,i+1).value=h});
  s.mergeCells('T6:Y6');s.getCell('T6').value='BPJS KETENAGAKERJAAN\n(BPU/PU) *IF ANY';
  ['JKK\n(0.24%/0.54%/0.89%/1.27%/1.74%) atau BPU','JKM\n(0.3% / BPU)','JHT COMPANY','JHT EMPLOYEE','JP COMPANY','JP EMPLOYEE'].forEach((h,i)=>s.getCell(7,20+i).value=h);
  s.mergeCells('Z6:AA6');s.getCell('Z6').value='BPJS KESEHATAN *IF ANY';s.getCell('Z7').value=0.04;s.getCell('AA7').value=0.01;s.getCell('Z7').numFmt='0%';s.getCell('AA7').numFmt='0%';
  [['AB','INSURANCE'],['AC','DEDUCTION (BEFORE TAX)'],['AD','SUB TOTAL'],['AE','PPh 21'],['AF','DEDUCTION (AFTER TAX)'],['AG','SALARY HOLD'],['AH','TAKE HOME PAY'],['AI',`MANAGEMENT FEE ${x.fee}%`],['AJ','PPN'],['AK','Pph 23'],['AL','TOTAL PENGHASILAN'],['AM','KETERANGAN']].forEach(([L,h])=>{s.mergeCells(L+'6:'+L+'7');s.getCell(L+'6').value=h});
  for(let r=6;r<=7;r++)for(let c2=1;c2<=39;c2++){const z=s.getCell(r,c2);z.font=seaFN(11,true);z.border=SEA_BD;z.alignment={horizontal:'center',vertical:'middle',wrapText:true}}
  s.getRow(6).height=41.5;s.getRow(7).height=51;
  const NUM='_-* #,##0_-;\\-* #,##0_-;_-* "-"_-;_-@_-',ACC='_(* #,##0_);_(* \\(#,##0\\);_(* "-"??_);_(@_)',DTF='[$-409]d\\-mmm\\-yy;@',F0=8,n=rows.length,FL=F0+Math.max(n,1)-1,TR=FL+1;
  let tO=0,tTax=0,tHK=0;
  rows.forEach((r,i)=>{const R=F0+i,m=r.m,ptkp=m.ptkp||'TK/0',hk=r.hk,L=rateV,O=L*hk,ter=kxTer(ptkp,O),tax=O*ter,fee=O*x.fee/100,ppn=fee*x.ppn/100,pph=-fee*x.pph/100;tO+=O;tTax+=tax;tHK+=hk;
    const set=(col,v,o)=>{const z=s.getCell(col+R);z.value=v;z.border=SEA_BD;z.font=seaFN(11);z.alignment={horizontal:'center',vertical:'middle'};if(o)Object.assign(z,o);return z};
    set('A',i+1);set('B',{formula:`E${R}`,result:String(m.nik)},{alignment:{vertical:'middle',horizontal:'left'}});
    set('C',{formula:r.cF,result:m.nama},{font:seaFN(10),alignment:{vertical:'middle',wrapText:true,horizontal:'left'}});
    set('D','PHL Event',{font:seaFN(10),alignment:{horizontal:'center',vertical:'middle',wrapText:true}});
    set('E',{formula:r.eF,result:String(m.nik)},{font:seaFN(10),numFmt:'@',alignment:{horizontal:'center',vertical:'middle',wrapText:true}});
    set('F',ptkp,{font:seaFN(10)});set('G',{formula:`VLOOKUP($F${R},'Pegawai Tetap'!$S$8:$T$15,2,0)`,result:KX_MAP[ptkp]||'A'},{font:seaFN(10)});
    set('H','BONGKAR  MUAT EVENT',{font:seaFN(10)});set('I',k.kode,{font:seaFN(10)});
    set('J',{formula:r.jF,result:m.doj?utcDate(m.doj):''},{numFmt:DTF});set('K','',{numFmt:DTF});
    set('L',{formula:rateF,result:L},{numFmt:ACC,alignment:{horizontal:'right',vertical:'middle'}});set('M',k.std);
    set('N',{formula:r.nF,result:hk},{numFmt:'0'});set('O',{formula:`L${R}*N${R}`,result:O},{numFmt:NUM});
    for(const col of ['P','Q','R','S','T','U','AC'])set(col,0,{numFmt:NUM});
    for(const col of ['V','W','X','Y','Z','AA','AB','AF','AG'])set(col,null,{numFmt:NUM});
    set('AD',{formula:`SUM(O${R}:S${R})+(T${R}+U${R}+Z${R}+AB${R}-AC${R})`,result:O},{numFmt:NUM});
    set('AE',{formula:`IFERROR(IF($G${R}="A",VLOOKUP($AD${R},'Pegawai Tetap'!$B$8:$E$51,4,TRUE),IF($G${R}="B",VLOOKUP($AD${R},'Pegawai Tetap'!$H$8:$K$47,4,TRUE),IF($G${R}="C",VLOOKUP($AD${R},'Pegawai Tetap'!$N$8:$Q$47,4,TRUE),""))),"")*$AD${R}`,result:tax},{numFmt:NUM});
    set('AH',{formula:`SUBTOTAL(109,O${R}:R${R})-(AE${R}+AF${R}+W${R}+AG${R}+Y${R}+AA${R})`,result:O-tax},{numFmt:NUM});
    set('AI',{formula:`AD${R}*${x.fee}%`,result:fee},{numFmt:ACC});set('AJ',{formula:`+AI${R}*${x.ppn}%`,result:ppn},{numFmt:ACC});set('AK',{formula:`-AI${R}*${x.pph}%`,result:pph},{numFmt:ACC});
    set('AL',{formula:`+AD${R}+AI${R}+AJ${R}+AK${R}`,result:O+fee+ppn+pph},{numFmt:NUM});set('AM',null);s.getRow(R).height=33});
  s.mergeCells(`A${TR}:J${TR}`);s.getCell('A'+TR).value='TOTAL';
  const fee_=tO*x.fee/100,ppn_=fee_*x.ppn/100,pph_=-fee_*x.pph/100,tres={N:tHK,O:tO,AD:tO,AE:tTax,AH:tO-tTax,AI:fee_,AJ:ppn_,AK:pph_,AL:tO+fee_+ppn_+pph_};
  for(let c2=1;c2<=39;c2++){const z=s.getCell(TR,c2);z.font=seaFN(12,true);z.border=SEA_BD;z.alignment={horizontal:c2===1?'right':'center',vertical:'middle'};z.numFmt=NUM}
  for(const L of ['N','O','P','Q','R','S','T','U','V','W','X','Y','Z','AA','AB','AC','AD','AE','AF','AG','AH','AI','AJ','AK','AL'])s.getCell(L+TR).value={formula:`SUM(${L}${F0}:${L}${FL})`,result:tres[L]||0};
  s.getCell('N'+TR).numFmt='0';s.getRow(TR).height=27;
  const W=[4.4,18.4,27.6,14.3,18,11.4,11.4,9.5,11.7,10,14.8,10.8,11.2,9.2,13.5,16.8,28.6,33.6,24,25.8,11.4,14.4,15.4,14.6,11.6,11,9.8,15.5,15.5,13.6,13,17.8,13,13,14,12.8,12.8,12.8,56.5];
  for(let i=1;i<=39;i++)s.getColumn(i).width=W[i-1]||11;s.getColumn(39).hidden=true;
  const SG=TR+4;s.getCell('C'+SG).value='Dibuat Oleh,';s.getCell('AJ'+SG).value='Mengetahui,';s.getCell('C'+(SG+5)).value=k.dibuat;s.getCell('C'+(SG+6)).value=k.dibuatJab;s.getCell('AJ'+(SG+5)).value=k.tahu;s.getCell('AJ'+(SG+6)).value=k.tahuJab;
  for(const z of ['C'+SG,'AJ'+SG,'C'+(SG+5),'C'+(SG+6),'AJ'+(SG+5),'AJ'+(SG+6)]){s.getCell(z).font=seaFN(11,true,(z==='C'+(SG+5)||z==='AJ'+(SG+5))?{underline:'single'}:{});s.getCell(z).alignment={horizontal:'center'}}
  if(k.ttd&&sigIds){try{s.addImage(sigIds[0],{tl:{col:2.15,row:SG-0.9},ext:{width:112,height:110}});s.addImage(sigIds[1],{tl:{col:35.05,row:SG-0.7},ext:{width:92,height:75}})}catch(er){console.error('ttd',er)}}
  s.pageSetup={paperSize:9,orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0};
  return {TR,O:tO};
}
function seaFull(src){
  const isSub=!!src,k=isSub?Object.assign({},KX(),{kode:'GW SUB99A',std:14,noBonus:true,proyek:' Project Gateway J&T Cargo Surabaya (GW SUB99A)'}):KX(),C=evCfg(isSub?src.memo:undefined),x=C.x,e=C.e,mx=isSub?src.mxML:buildMatrix(S.month,'PHL',S.master,S.docs[S.month]),mn=MON(),mon3=mn.slice(0,3),Bln=MONTHS[+S.month.slice(5)-1],yr=YR();
  const wb=new ExcelJS.Workbook();wb.calcProperties={fullCalcOnLoad:true};
  const ml=[],pg=[];
  if(isSub){for(const [mxx,arr] of [[src.mxML,ml],[src.mxPG,pg]])for(const r of mxx.rows){const ds=[];for(const d in r.marks)if(!r.marks[d].st)ds.push(+d);if(ds.length)arr.push({m:r.m,days:ds.sort((a,b)=>a-b)})}}
  else for(const r of mx.rows){const dm=[],dp=[];for(const d in r.marks){const kk=r.marks[d];if(kk.st)continue;(shiftOf(kk.jam)==='PG'?dp:dm).push(+d)}if(dm.length)ml.push({m:r.m,days:dm.sort((a,b)=>a-b)});if(dp.length)pg.push({m:r.m,days:dp.sort((a,b)=>a-b)})}
  let sigIds=null;if(k.ttd){try{sigIds=[wb.addImage({base64:KX_SIG1,extension:'png'}),wb.addImage({base64:KX_SIG2,extension:'png'})]}catch(er){console.error('ttd',er)}}
  const inv=[];/* {head, lines:[{text,ref,val}]} */
  const doShift=(items,shift)=>{
    if(!items.length)return;const pagi=shift==='PG',tag=pagi?'PAGI':'MLM',aName=isSub?`ABSENSI ${mn} ${pagi?'PAGI':'MALAM'}`:`ABSENSI ${mn} ${tag}`,A=seaAbsen(wb,aName,items,shift,C,k),q="'"+aName+"'!",lines=[];
    const mk=(sfx,hkCol,costCol,rate,pick,label)=>{const rows=A.items.map((it,i)=>({it,R:A.first+i})).filter(z=>pick(z.it)>0).map(z=>({m:z.it.m,hk:pick(z.it),cF:`${q}D${z.R}`,eF:`${q}C${z.R}`,jF:`IF(${q}E${z.R}="","",${q}E${z.R})`,nF:`${q}${colL(hkCol)}${z.R}`}));
      if(!rows.length)return;let nm=isSub?`SALARY PHL ${pagi?'PAGI':'MALAM'}${sfx.replace(/(MLM|NOV|DES|OKT|[A-Z]{3})\)/,')')}`:`SALARY PHL EVENT ${pagi?'PAG':'MLM'}${sfx}`;if(nm.length>31)nm=nm.slice(0,31);
      const r=seaSalary(wb,nm,rows,`${q}$${colL(costCol)}$2`,rate,k,x,sigIds);lines.push({label,ref:`'${nm}'!O${r.TR}`,val:r.O})};
    mk('',A.col.out,A.col.outC,pagi?e.bp:e.b,it=>it.hk.out,'');
    C.periods.forEach((p,j)=>mk(` (${p.from}-${p.to}${pagi?'':mon3})`,A.col.per[j].hk,A.col.per[j].cost,pagi?p.pagi:p.malam,it=>it.hk.per[j],p));
    inv.push({pagi,lines});
  };
  doShift(ml,'ML');doShift(pg,'PG');
  /* INVOICE */
  const v=wb.addWorksheet('INVOICE'),T=(sz,b,o)=>Object.assign({name:'Times New Roman',size:sz,bold:!!b},o||{}),AC2='_(* #,##0_);_(* \\(#,##0\\);_(* "-"??_);_(@_)';
  v.getColumn(1).width=12.5;v.getColumn(2).width=81.7;v.getColumn(3).width=16;v.getColumn(4).width=11;
  v.mergeCells('A1:C1');v.getCell('A1').value='INVOICE';v.getCell('A1').font=T(20,true);v.getCell('A1').alignment={horizontal:'center'};v.getRow(1).height=25;
  v.getCell('A3').value='No. Invoice';v.getCell('B3').value=': '+k.noInv;v.getCell('A4').value='Tanggal';v.getCell('B4').value=': '+k.tglInv;for(const z of ['A3','B3','A4','B4'])v.getCell(z).font=T(12);
  v.getCell('A6').value='Kepada Yth :';[k.kpd1,k.kpd2,k.kpd3,k.kpd4].forEach((t,i)=>{if(t)v.getCell('B'+(6+i)).value=t});for(const z of ['A6','B6','B7','B8','B9'])v.getCell(z).font=T(12,true);
  ['NO.','KETERANGAN','JUMLAH (Rp)'].forEach((h,i)=>{const z=v.getCell(11,i+1);z.value=h;z.font=T(10,true);z.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFD8D8D8'}};z.border=SEA_BD;z.alignment={horizontal:'center',vertical:'middle',wrapText:true}});v.getRow(11).height=26;
  v.getCell('B12').value=k.proyek;v.getCell('B12').font=T(10,true);
  let R=13,no=0;const refs=[],cells=[];let tO=0;const periodTxt=p=>`${p.label||'Peakseason'} (${p.from}-${p.to} ${Bln})`;
  const put=(r,no2,text,f,val)=>{if(no2){v.getCell('A'+r).value=no2;v.getCell('A'+r).alignment={vertical:'middle',horizontal:'center'}}v.getCell('B'+r).value=text;if(f){v.getCell('C'+r).value={formula:f,result:val};v.getCell('C'+r).numFmt=AC2}
    for(const c2 of ['A','B','C'])v.getCell(c2+r).font=T(12)};
  if(isSub&&inv.length){put(R,++no,`Reimbursement Man Power Bongkar Muat (Event ) Periode ${Bln} ${yr}`);R++;
    for(const g of inv){const sh=g.pagi?'Pagi':'Malam';for(const l of g.lines){put(R,0,l.label?`Biaya Tenaga Kerja Bongkar Muat Event ${k.kode} ${periodTxt(l.label)} ${sh}`:`Biaya Tenaga Kerja Bongkar Muat Event ${k.kode} (${sh})`,l.ref,l.val);refs.push('C'+R);tO+=l.val;R++}}}
  for(const g of (isSub?[]:inv)){no++;const sh=g.pagi?'Pagi':'Malam';
    if(g.lines.length===1&&g.pagi){const l=g.lines[0];put(R,no,`Reimbursement Man Power Bongkar Muat (Event ) ${sh} Periode ${Bln} ${yr}${l.label?' ('+l.label.from+'-'+l.label.to+' '+Bln+')':''}`,l.ref,l.val);refs.push('C'+R);tO+=l.val;R++}
    else{put(R,no,`Reimbursement Man Power Bongkar Muat (Event ) ${sh} Periode ${Bln} ${yr}`);R++;
      for(const l of g.lines){put(R,0,l.label?`Biaya Tenaga Kerja Bongkar Muat Event ${k.kode} ${periodTxt(l.label)} ${sh}`:`Biaya Tenaga Kerja Bongkar Muat Event ${k.kode} ${sh}`,l.ref,l.val);refs.push('C'+R);tO+=l.val;R++}}}
  if(!inv.length){put(R,1,'Belum ada absensi PHL pada periode ini.');R++}
  const feeR=R,fee=tO*x.fee/100,ppn=fee*x.ppn/100,pph=-fee*x.pph/100,sub=tO+fee,tot=sub+ppn+pph;
  put(feeR,++no,`Management Fee ${x.fee}%`,`(${refs.length?refs.join('+'):'0'})*${x.fee}%`,fee);
  const subR=feeR+2,ppnR=subR+1,pphR=subR+2,terR=subR+4;
  v.getCell('B'+subR).value='Subtotal';v.getCell('C'+subR).value={formula:`SUM(C13:C${feeR})`,result:sub};v.getCell('B'+subR).font=T(12,true);v.getCell('C'+subR).font=T(12,true);v.getCell('B'+subR).alignment={horizontal:'center'};v.getCell('C'+subR).numFmt=AC2;
  put(ppnR,++no,'PPN',`C${feeR}*${x.ppn}%`,ppn);v.getCell('C'+ppnR).numFmt=AC2;put(pphR,++no,'PPh 23 ',`C${feeR}*-${x.pph}%`,pph);v.getCell('C'+pphR).numFmt=AC2;v.getCell('C'+pphR).font=T(12,false,{color:{argb:'FFFF0000'}});
  v.mergeCells(`A${terR}:A${terR+1}`);v.mergeCells(`B${terR}:B${terR+1}`);v.mergeCells(`C${terR}:C${terR+1}`);
  v.getCell('A'+terR).value='Terbilang :';v.getCell('B'+terR).value='# '+terbilang(Math.round(tot))+' rupiah #';v.getCell('C'+terR).value={formula:`C${subR}+C${ppnR}+C${pphR}`,result:tot};
  v.getCell('A'+terR).font=T(11,true,{italic:true});v.getCell('A'+terR).alignment={horizontal:'left',vertical:'top',wrapText:true};v.getCell('B'+terR).font=T(11,true,{italic:true});v.getCell('B'+terR).alignment={horizontal:'left',vertical:'middle',wrapText:true};
  v.getCell('C'+terR).font=T(12,true);v.getCell('C'+terR).alignment={vertical:'middle',wrapText:true};v.getCell('C'+terR).numFmt=AC2;
  for(let r=12;r<=terR-2;r++)for(const c2 of [1,3]){const z=v.getCell(r,c2);z.border={left:{style:'thin'},right:{style:'thin'}}}
  for(const c2 of [1,2,3]){v.getCell(subR,c2).border=SEA_BD;for(const r of [terR,terR+1])v.getCell(r,c2).border=SEA_BD}
  const cr=terR+4;v.getCell('A'+cr).value='Catatan  :';v.getCell('A'+cr).font=T(11,true);
  [[cr+1,'Pembayaran bisa di transfer ke rekening atas nama :'],[cr+2,k.rekAtas],[cr+3,k.rekBank],[cr+4,'A/N '+k.rekNo],[cr+7,'Mohon di cantumkan no invoice pada saat pembayaran '],[cr+8,`dan diemail ke :${k.email} atau Wa: ${k.wa}`]].forEach(([r,t])=>{v.getCell('B'+r).value=t;v.getCell('B'+r).font=T(11,true)});
  v.getCell('B'+(cr+11)).value=k.perTtd;v.getCell('B'+(cr+11)).font=seaFN(11);v.getCell('B'+(cr+16)).value=k.dirut;v.getCell('B'+(cr+16)).font=T(12,true,{underline:'single'});v.getCell('B'+(cr+17)).value=k.dirutJab;v.getCell('B'+(cr+17)).font=T(12);
  v.pageSetup={paperSize:9,orientation:'portrait',fitToPage:true,fitToWidth:1,fitToHeight:1};
  seaTerSheet(wb);
  return wb;
}


/* V59: payroll di GW.html hanya mengenal Gateway SEA (prefiks '') dan SUB (prefiks 'sub_' + 'sub_pagi_'); Gateway lain belum punya kode area & aturan payroll. */
const gwPayKnown=()=>['','sub_','sub_pagi_'].includes((window.__W&&window.__W.PF)||'');
const gwPayNote=()=>`<section class="card"><h2>Payroll Gateway</h2><p class="muted">Payroll PHL & Reguler (mengikuti GW.html) saat ini hanya untuk Gateway SEA dan Gateway SUB. Untuk ${esc((window.__W||{}).LBL||'Gateway ini')}, gunakan Excel absensi & invoice di atas.</p></section>`;
/* ===================== PAYROLL PHL 2 PERIODE (1-15 dan 16-akhir) ===================== */
const PAYSIGN_SEA={tahu:'Kukuh Amirudin',img:1},PAYSIGN_SUB={tahu:'M Effendi Pratama',img:-1};
const payHalf=h=>{const N=daysIn(S.month);return h===1?[1,15]:[16,N]};
const payMon=()=>MONTHS[+S.month.slice(5)-1];
async function payLoad(pf){const ts=window.__wrap(window.__W.real,pf),[m,d]=await Promise.all([ts.get('master','all'),ts.get('absen',S.month)]);return {master:(m&&m.list)||[],doc:d||{days:{}}}}
async function payMemo(){try{const d=await window.__wrap(window.__W.real,'').get('config','peak_'+S.month);return d&&d.periods&&d.periods.length?d:null}catch(e){return null}}
/* periode bonus dari memo: tarif total peak - tarif dasar, per shift */
function payBonusPeriods(memo,shift){
  if(!memo)return [];const b=memo.base||{},key=shift==='PG'?'phlPagi':'phlMalam';
  return memo.periods.map(p=>({label:p.label||'Peakseason',from:+(p.bonFrom||p.from),to:+(p.bonTo||p.to),rate:Math.max(0,(+p[key]||0)-(+b[key]||0))})).filter(p=>p.rate>0&&p.from>0&&p.to>=p.from);
}
function payUnits(dataByPf,byJamPagi){
  const pf=window.__W.PF;
  if(pf==='')return [{pf:'',lab:'SEA',rk:'REKAP PHL SEA MALAM',pk:'PAYROLL PHL MALAM',sh:'ML',byJam:true,sign:PAYSIGN_SEA},...(byJamPagi?[{pf:'',lab:'SEA',rk:'REKAP PHL SEA PAGI',pk:'PAYROLL PHL PAGI',sh:'PG',byJam:true,sign:PAYSIGN_SEA}]:[])];
  return [{pf:'sub_',lab:'SUB',rk:'REKAP PHL SUB MALAM',pk:'PAYROLL PHL MALAM',sh:'ML',byJam:false,sign:PAYSIGN_SUB},{pf:'sub_pagi_',lab:'SUB',rk:'REKAP PHL SUB PAGI',pk:'PAYROLL PHL PAGI',sh:'PG',byJam:false,sign:PAYSIGN_SUB}];
}
function payRows(mx,u,a,b){
  const out=[];for(const r of mx.rows){const ds=[];for(const d in r.marks){const k=r.marks[d],n=+d;if(k.st||n<a||n>b)continue;if(u.byJam&&shiftOf(k.jam)!==u.sh)continue;ds.push(n)}if(ds.length)out.push({m:r.m,days:new Set(ds)})}
  return out.sort((x,y)=>x.m.nama.localeCompare(y.m.nama));
}
const PBD={left:{style:'thin'},right:{style:'thin'},top:{style:'thin'},bottom:{style:'thin'}};
const PF_=(sz,b,o)=>Object.assign({name:'Calibri',size:sz||11,bold:!!b},o||{});
function payRekap(wb,u,rows,a,b,bon,rateF){
  const N=b-a+1,mn=payMon(),yr=YR(),ws=wb.addWorksheet(u.rk,{views:[{state:'frozen',xSplit:4,ySplit:7,zoomScale:80}]});
  const d0=5,dL=d0+N-1,tot=dL+1,bonC=bon.map((p,i)=>tot+1+i),lastC=bon.length?bonC[bon.length-1]:tot,first=8,n=rows.length,last=first+Math.max(n,1)-1;
  const rng=(f,t,R)=>`${colL(d0+f-a)}${R}:${colL(d0+t-a)}${R}`;
  const per=`${String(a).padStart(2,'0')}-${String(b).padStart(2,'0')} ${mn} ${yr}`;
  ws.mergeCells(1,1,2,lastC);ws.getCell(1,1).value=`ABSENSI KARYAWAN J&T CARGO OSOWILANGUN PERIODE ${per}`;ws.getCell(1,1).font=PF_(14,true);ws.getCell(1,1).alignment={horizontal:'center',vertical:'middle'};
  ws.mergeCells(3,1,3,lastC);ws.getCell(3,1).value='( PHL )';ws.getCell(3,1).font=PF_(12,true);ws.getCell(3,1).alignment={horizontal:'center'};
  [['NO',1],['NIK',2],['NAMA',3],['NO HP ',4]].forEach(([t,c])=>{ws.mergeCells(5,c,7,c);ws.getCell(5,c).value=t});
  ws.mergeCells(5,d0,5,dL);ws.getCell(5,d0).value=`${mn} ${yr}`;
  for(let d=a;d<=b;d++){const c=d0+d-a;ws.getCell(6,c).value=utcDate(S.month+'-'+String(d).padStart(2,'0'));ws.getCell(6,c).numFmt='d';ws.getCell(7,c).value={formula:`CHOOSE(WEEKDAY(${colL(c)}6),"MN","SN","SL","RB","KM","JM","SB")`,result:['MN','SN','SL','RB','KM','JM','SB'][new Date(Date.UTC(+S.month.slice(0,4),+S.month.slice(5)-1,d)).getUTCDay()]}}
  ws.mergeCells(5,tot,7,tot);ws.getCell(5,tot).value='TOTAL HADIR PHL HARIAN';
  bon.forEach((p,i)=>{const c=bonC[i];ws.mergeCells(5,c,7,c);ws.getCell(5,c).value=`BONUS EVENT ${p.from}-${p.to}`;ws.getCell(4,c).value=p.rate;ws.getCell(4,c).numFmt='#,##0';ws.getCell(4,c).font=PF_(10,true);ws.getCell(4,c).alignment={horizontal:'center'}});
  if(bon.length){ws.getCell(4,tot).value='Bonus/hari';ws.getCell(4,tot).font=PF_(9,false,{italic:true});ws.getCell(4,tot).alignment={horizontal:'right'}}
  for(let r=5;r<=7;r++)for(let c=1;c<=lastC;c++){const z=ws.getCell(r,c);z.font=PF_(11,true);z.border=PBD;z.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFD9D9D9'}};z.alignment={horizontal:'center',vertical:'middle',wrapText:true}}
  const bonVals=[];
  rows.forEach((r,i)=>{const R=first+i,m=r.m,set=(c,v,o)=>{const z=ws.getCell(R,c);z.value=v;z.border=PBD;z.font=PF_(11);if(o)Object.assign(z,o)};
    set(1,i+1,{alignment:{horizontal:'center'}});set(2,String(m.nik),{numFmt:'@'});set(3,m.nama);set(4,m.hp?String(m.hp):'',{numFmt:'@'});
    for(let d=a;d<=b;d++)set(d0+d-a,r.days.has(d)?'H':'',{alignment:{horizontal:'center'}});
    set(tot,{formula:`COUNTIF(${colL(d0)}${R}:${colL(dL)}${R},"H")`,result:r.days.size},{alignment:{horizontal:'center'},font:PF_(11,true)});
    let bv=0;bon.forEach((p,j)=>{const f=Math.max(a,p.from),t=Math.min(b,p.to);let c2=0;for(let d=f;d<=t;d++)if(r.days.has(d))c2++;bv+=c2*p.rate;
      set(bonC[j],{formula:f<=t?`COUNTIF(${rng(f,t,R)},"H")*${colL(bonC[j])}$4`:'0',result:c2*p.rate},{numFmt:'#,##0'})});r.bon=bv;r.hk=r.days.size});
  const TR=last+1,AR=TR,PR=TR+1,SR=TR+2;
  ws.mergeCells(TR,1,TR,4);ws.getCell(TR,1).value='TOTAL PHL BACKUP PER HARI';
  const cnt=Array(b+1).fill(0);rows.forEach(r=>r.days.forEach(d=>cnt[d]++));
  for(let d=a;d<=b;d++){const c=d0+d-a;ws.getCell(AR,c).value={formula:`COUNTIF(${colL(c)}${first}:${colL(c)}${last},"H")`,result:cnt[d]}}
  ws.getCell(AR,tot).value={formula:`SUM(${colL(d0)}${AR}:${colL(dL)}${AR})`,result:rows.reduce((s,r)=>s+r.hk,0)};
  bon.forEach((p,j)=>{ws.getCell(AR,bonC[j]).value={formula:`SUM(${colL(bonC[j])}${first}:${colL(bonC[j])}${last})`,result:rows.reduce((s,r)=>{const f=Math.max(a,p.from),t=Math.min(b,p.to);let c2=0;for(let d=f;d<=t;d++)if(r.days.has(d))c2++;return s+c2*p.rate},0)};ws.getCell(AR,bonC[j]).numFmt='#,##0'});
  ws.mergeCells(PR,1,PR,4);ws.getCell(PR,1).value='TOTAL PIC MITRA (ISI MANUAL)';ws.mergeCells(SR,1,SR,4);ws.getCell(SR,1).value='SELISIH (ADMIN - PIC)';
  for(let d=a;d<=b;d++){const c=d0+d-a,L=colL(c);ws.getCell(SR,c).value={formula:`IF(${L}${PR}="","",${L}${AR}-${L}${PR})`,result:''};ws.getCell(PR,c).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFFF2CC'}}}
  ws.getCell(PR,tot).value={formula:`IF(COUNT(${colL(d0)}${PR}:${colL(dL)}${PR})=0,"",SUM(${colL(d0)}${PR}:${colL(dL)}${PR}))`,result:''};ws.getCell(PR,tot).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFFF2CC'}};
  ws.getCell(SR,tot).value={formula:`IF(${colL(tot)}${PR}="","",${colL(tot)}${AR}-${colL(tot)}${PR})`,result:''};
  for(const R of [AR,PR,SR])for(let c=1;c<=lastC;c++){const z=ws.getCell(R,c);z.border=PBD;z.font=PF_(11,true);z.alignment={horizontal:c<=4?'right':'center'}}
  const blk={fill:{type:'pattern',pattern:'solid',bgColor:{argb:'FF0C0C0C'}}};
  try{ws.addConditionalFormatting({ref:`${colL(d0)}${first}:${colL(dL)}${last}`,rules:[{type:'expression',priority:1,formulae:[`LEN(TRIM(${colL(d0)}${first}))=0`],style:blk}]});
    ws.addConditionalFormatting({ref:`${colL(d0)}${AR}:${colL(tot)}${AR}`,rules:[{type:'expression',priority:2,formulae:[`AND(${colL(d0)}${PR}<>"",${colL(d0)}${AR}<>${colL(d0)}${PR})`],style:{fill:{type:'pattern',pattern:'solid',bgColor:{argb:'FFFF0000'}},font:{color:{argb:'FFFFFFFF'},bold:true}}}]})}catch(er){console.error('cf',er)}
  ws.getColumn(1).width=5;ws.getColumn(2).width=20;ws.getColumn(3).width=34;ws.getColumn(4).width=15;for(let c=d0;c<=dL;c++)ws.getColumn(c).width=4.3;ws.getColumn(tot).width=13;bonC.forEach(c=>ws.getColumn(c).width=15);
  ws.pageSetup={paperSize:9,orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0};
  return {ws,first,last,tot,bonC,TR};
}
function payRoll(wb,u,rows,a,b,rk,base,sigIds,mkDate){
  const mn=payMon(),yr=YR(),ws=wb.addWorksheet(u.pk,{views:[{state:'frozen',xSplit:3,ySplit:8,zoomScale:90}]}),q="'"+u.rk+"'!",first=9,n=rows.length,last=first+Math.max(n,1)-1,TR=last+1;
  const per=`${String(a).padStart(2,'0')}-${String(b).padStart(2,'0')} ${mn} ${yr}`;
  ws.getCell('A1').value='PT. SHELTER INDONESIA GEMILANG';ws.getCell('A1').font=PF_(14,true);ws.getCell('A2').value='Jl. Semampir Selatan 5A / 18 - Surabaya';ws.getCell('A3').value='REKAPITULASI GAJI HARIAN LEPAS PT. SIG SITE J&T CARGO';ws.getCell('A3').font=PF_(12,true);ws.getCell('A4').value='Periode : '+per;ws.getCell('A4').font=PF_(11,true);
  ws.getCell('G3').value='UPAH BACKUP 12 JAM';ws.getCell('K3').value=140000;ws.getCell('G4').value='UPAH PHL 12 JAM';ws.getCell('K4').value=base;
  for(const z of ['G3','G4'])ws.getCell(z).font=PF_(11,true);for(const z of ['K3','K4']){ws.getCell(z).numFmt='#,##0';ws.getCell(z).font=PF_(11,true);ws.getCell(z).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFFF2CC'}}}
  ws.mergeCells('G3:J3');ws.mergeCells('G4:J4');
  const H=['NO','NIK','NAMA','BANK','NO REKENING','NAMA REKENING','PHL ','UPAH BACKUP','BONUS EVENT ','Pot. Pulang Cepat','TOTAL','GAJI POKOK','KETERANGAN REKENING'];
  H.forEach((h,i)=>{ws.mergeCells(7,i+1,8,i+1);ws.getCell(7,i+1).value=h});
  for(let r=7;r<=8;r++)for(let c=1;c<=13;c++){const z=ws.getCell(r,c);z.font=PF_(11,true);z.border=PBD;z.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFD9D9D9'}};z.alignment={horizontal:'center',vertical:'middle',wrapText:true}}
  const NUM='_-* #,##0_-;\\-* #,##0_-;_-* "-"_-;_-@_-';let sH=0,sB=0,sK=0,sG=0;
  rows.forEach((r,i)=>{const R=first+i,RR=rk.first+i,m=r.m,bk=rk.bk(m),c=bankCheck(bk,m.nama),hv=r.hk*base,kv=hv+r.bon;sG+=r.hk;sH+=hv;sB+=r.bon;sK+=kv;
    const set=(col,v,o)=>{const z=ws.getCell(col+R);z.value=v;z.border=PBD;z.font=PF_(11);if(o)Object.assign(z,o)};
    set('A',i+1,{alignment:{horizontal:'center'}});set('B',{formula:`${q}B${RR}`,result:String(m.nik)},{numFmt:'@'});set('C',{formula:`${q}C${RR}`,result:m.nama});
    set('D',c.bank||bk.bank||'');set('E',c.rek||bk.rek||'',{numFmt:'@'});set('F',bk.atas||'');
    set('G',{formula:`${q}${colL(rk.tot)}${RR}`,result:r.hk},{alignment:{horizontal:'center'}});set('H',{formula:`G${R}*$K$4`,result:hv},{numFmt:NUM});
    if(rk.bonC.length)set('I',{formula:rk.bonC.map(cc=>`${q}${colL(cc)}${RR}`).join('+'),result:r.bon},{numFmt:NUM});else set('I',null,{numFmt:NUM});
    set('J',null,{numFmt:NUM});set('K',{formula:`H${R}+I${R}+J${R}`,result:kv},{numFmt:NUM,font:PF_(11,true)});set('L',{formula:'$K$4',result:base},{numFmt:NUM});
    set('M',c.level==='ok'?'SIAP':c.bad.concat(c.warn).join('; '),{font:PF_(9)});
    if(c.level!=='ok')for(const col of 'DEFM')ws.getCell(col+R).fill={type:'pattern',pattern:'solid',fgColor:{argb:c.level==='bad'?'FFFDE2DE':'FFFFF3D1'}}});
  ws.mergeCells(`A${TR}:F${TR}`);ws.getCell('A'+TR).value='TOTAL';
  const tv={G:sG,H:sH,I:sB,J:0,K:sK};
  for(let c=1;c<=13;c++){const z=ws.getCell(TR,c);z.border=PBD;z.font=PF_(12,true);z.alignment={horizontal:c===1?'right':'center'};z.numFmt=NUM}
  for(const L of 'GHIJK'){ws.getCell(L+TR).value={formula:`SUM(${L}${first}:${L}${last})`,result:tv[L]};}ws.getCell('G'+TR).numFmt='0';
  const SG=TR+2;ws.getCell('B'+SG).value=mkDate;ws.getCell('B'+(SG+1)).value='Dibuat Oleh,';ws.getCell('H'+(SG+1)).value='Mengetahui,';
  ws.getCell('B'+(SG+5)).value='Mardiah';ws.getCell('B'+(SG+6)).value='RO Mobile';ws.getCell('H'+(SG+5)).value=u.sign.tahu;ws.getCell('H'+(SG+6)).value='Manager Operasional';
  for(const z of ['B'+SG,'B'+(SG+1),'H'+(SG+1),'B'+(SG+5),'H'+(SG+5),'B'+(SG+6),'H'+(SG+6)]){ws.getCell(z).font=PF_(11,z.endsWith(String(SG+5))||z.endsWith(String(SG+1)),z.endsWith(String(SG+5))?{underline:'single'}:{})}
  if(sigIds){try{ws.addImage(sigIds[0],{tl:{col:1.1,row:SG+0.2},ext:{width:105,height:104}});if(u.sign.img===1&&sigIds[1])ws.addImage(sigIds[1],{tl:{col:7.1,row:SG+0.5},ext:{width:90,height:72}})}catch(er){console.error('ttd',er)}}
  [5,20,34,14,20,30,9,16,16,16,16,12,44].forEach((w,i)=>ws.getColumn(i+1).width=w);
  ws.pageSetup={paperSize:9,orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0};
  return {sK,sB,sG};
}
async function payrollWb(kind){
  const h=kind==='payB'?2:1,[a,b]=payHalf(h),memo=await payMemo(),wb=new ExcelJS.Workbook();wb.calcProperties={fullCalcOnLoad:true};
  const pfs=window.__W.PF===''?['']:['sub_','sub_pagi_'],data={};for(const pf of pfs)data[pf]=await payLoad(pf);
  const mx={};for(const pf of pfs)mx[pf]=buildMatrix(S.month,'PHL',data[pf].master,data[pf].doc);
  const hasPg=window.__W.PF===''&&mx[''].rows.some(r=>Object.values(r.marks).some(k=>!k.st&&shiftOf(k.jam)==='PG'));
  const units=payUnits(data,hasPg);let sigIds=null;try{sigIds=[wb.addImage({base64:KX_SIG1,extension:'png'}),wb.addImage({base64:KX_SIG2,extension:'png'})]}catch(er){console.error('ttd',er)}
  const t=new Date(),mkDate=`Surabaya,  ${t.getDate()} ${MONTHS[t.getMonth()]} ${t.getFullYear()}`,res=[];
  for(const u of units){
    const rows=payRows(mx[u.pf],u,a,b),bk0=new Map();for(const m of data[u.pf].master){if(m.bank||m.rek||m.atas)bk0.set(m.nik+'|'+m.tipe,{bank:m.bank,rek:m.rek,atas:m.atas})}
    const bon=payBonusPeriods(memo,u.sh).filter(p=>p.from<=b&&p.to>=a),base=memo&&memo.base?(+(u.sh==='PG'?memo.base.phlPagi:memo.base.phlMalam)||(S.cfg.phl&&S.cfg.phl.upah)||130000):((S.cfg.phl&&S.cfg.phl.upah)||130000);
    const rk=payRekap(wb,u,rows,a,b,bon);rk.bk=m=>bk0.get(m.nik+'|PHL')||{};
    res.push({u,...payRoll(wb,u,rows,a,b,rk,base,sigIds,mkDate)});
  }
  if(!res.length)wb.addWorksheet('KOSONG').getCell('A1').value='Tidak ada data PHL pada periode ini.';
  return wb;
}
window.__payrollWb=payrollWb;
function payName(kind){const [a,b]=payHalf(kind==='payB'?2:1);return `PAYROLL PHL ${window.__W.PF===''?'Gateway SEA':'Gateway SUB'} Periode ${String(a).padStart(2,'0')}-${String(b).padStart(2,'0')} ${payMon()} ${YR()}.xlsx`}
{const _dd=doDownload;doDownload=async function(kind){
  if(!/^pay[AB]$/.test(kind))return _dd(kind);
  if(!window.ExcelJS||!DL){toast('Unduhan belum tersedia di tampilan ini.');return}
  S.busy='dl';render();
  try{const wb=await payrollWb(kind),buf=await wb.xlsx.writeBuffer(),name=payName(kind);S.busy='';render();await DL.save({filename:name,data:new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})});toast('File siap: '+name)}
  catch(e){S.busy='';render();if(!e||e.code!=='declined')toast('Gagal membuat payroll: '+(e&&e.message||e))}}}
{const _vu=viewUnduh;viewUnduh=function(){const ok=!!window.ExcelJS&&!!DL,sea=window.__W.PF==='',N=daysIn(S.month),card=(id,t,d)=>`<section class="card"><h2>${t}</h2><p class="muted">${d}</p><button class="btn primary" data-act="dl" data-v="${id}" ${ok&&!S.busy?'':'disabled'}>${S.busy?'Menyiapkan…':'Unduh .xlsx'}</button></section>`;
  if(!gwPayKnown())return _vu()+gwPayNote();
  return _vu()+`<h2 style="margin:16px 0 8px">C. Payroll PHL (gajian 2 kali sebulan)</h2>${card('payA',`PAYROLL PHL Periode 01-15 ${payMon()}.xlsx`,sea?'Rekap absensi (tidak masuk hitam) dan payroll PHL Gateway SEA, lengkap rekening. Bonus event terisi otomatis bila tanggalnya masuk memo peakseason.':'Gateway SUB MALAM dan PAGI dalam satu file: REKAP dan PAYROLL tiap shift, data dibaca otomatis dari dua proyek. Bonus event dari memo peakseason.')}${card('payB',`PAYROLL PHL Periode 16-${N} ${payMon()}.xlsx`,'Periode kedua dengan format yang sama. Kolom bonus kosong bila tanggalnya di luar peakseason.')}`}}


async function subEvWb(){const memo=await payMemo(),d={};for(const pf of ['sub_','sub_pagi_'])d[pf]=await payLoad(pf);
  return seaFull({memo,mxML:buildMatrix(S.month,'PHL',d.sub_.master,d.sub_.doc),mxPG:buildMatrix(S.month,'PHL',d.sub_pagi_.master,d.sub_pagi_.doc)})}
window.__subEvWb=subEvWb;
{const _dd2=doDownload;doDownload=async function(kind){
  if(kind!=='phl'||window.__W.PF==='')return _dd2(kind);
  if(!window.ExcelJS||!DL){toast('Unduhan belum tersedia di tampilan ini.');return}
  S.busy='dl';render();
  try{const wb=await subEvWb(),buf=await wb.xlsx.writeBuffer(),name=`INVOICE EVENT Gateway SUB PERIODE ${MON()} ${YR()}.xlsx`;S.busy='';render();await DL.save({filename:name,data:new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})});toast('File siap: '+name)}
  catch(e){S.busy='';render();if(!e||e.code!=='declined')toast('Gagal membuat invoice: '+(e&&e.message||e))}}}

/* ===================== PAYROLL REGULER Gateway SUB (PAGI + MALAM) ===================== */
const RS={rates:{ML:145000,PG:140000}};
const rsSea=()=>isSea(),rsKey=m=>(rsSea()?'regsea_':'regsub_')+(m||S.month),RK=()=>rsSea()?'GW SEA99A':'GW SUB99A',RL=()=>rsSea()?'Gateway SEA':'Gateway SUB',SHN=p=>rsSea()?'':(p?' PAGI':' MALAM'),SHT=sh=>rsSea()?'Reguler':(sh==='ML'||sh===false?'Malam':'Pagi');
const rsNew=()=>({v:1,qc:{per:0,pax:0,cut:21,off:[]},cfg:{jkk:7135,jkm:6078,feePhl:130000,minReg:18,minNew:7},kpi:{},man:{}});
S.rs={key:'',loading:false,data:null,doc:rsNew(),alias:{},kpiRows:null,open:false};
const rsReal=()=>window.__W&&window.__W.real;
function rsMerge(d){const b=rsNew(),o=d||{};return {v:1,qc:Object.assign(b.qc,o.qc||{},{off:Array.isArray((o.qc||{}).off)?o.qc.off.slice():[]}),cfg:Object.assign(b.cfg,o.cfg||{}),kpi:Object.assign({},o.kpi||{}),man:Object.assign({},o.man||{})}}
async function rsLoad(force){
  const R=S.rs,mo=S.month;if(!rsReal()||!window.__wrap)return;if(R.loading)return;if(!force&&R.key===mo&&R.data)return;R.loading=true;
  try{
    const real=rsReal();let d=null,al=null;try{d=await real.get('config',rsKey(mo))}catch(e){}try{al=await real.get('config','kpialias')}catch(e){}
    const doc=rsMerge(d&&(d.data||d)),emps=[],pool=new Map(),rate={};
    for(const [pf,sh] of (rsSea()?[['','ML']]:[['sub_','ML'],['sub_pagi_','PG']])){
      const L=await payLoad(pf),mx=buildMatrix(mo,'REGULER',L.master,L.doc);
      let tf=null;try{const t=await window.__wrap(real,pf).get('config','tarif');tf=t&&(t.data||t)}catch(e){}
      rate[sh]=(tf&&tf.reg&&+tf.reg.tarif)||(sh==='ML'?145000:140000);
      for(const m of L.master)if(m.tipe==='REGULER'&&/^\d{16}$/.test(m.nik)&&!pool.has(m.nik))pool.set(m.nik,{nik:m.nik,nama:m.nama,doj:m.doj||'',sh});
      for(const r of mx.rows){if(r.total<=0||r.m.nama==='(tidak ada di master)')continue;const ds=[];for(const x in r.marks)if(!r.marks[x].st)ds.push(+x);emps.push({sh,pf,m:r.m,hk:ds.length,days:ds.sort((a,b)=>a-b)})}
    }
    const by=new Map();for(const e of emps){const o=by.get(e.m.nik);if(!o||e.hk>o.hk||(e.hk===o.hk&&e.sh==='ML'&&o.sh==='PG'))by.set(e.m.nik,e)}
    for(const e of emps)e.owner=by.get(e.m.nik)===e;
    for(const e of emps)if(!e.owner&&!(e.m.nik in (R.dupSeen||{})))void 0;
    emps.sort((a,b)=>a.m.nama.localeCompare(b.m.nama));
    const memo=await payMemo();
    R.data={emps,pool:[...pool.values()],rate,memo};R.doc=doc;R.alias=(al&&(al.data||al).map)||{};R.key=mo;
  }catch(e){console.error('rsLoad',e);R.data=null}
  R.loading=false;schedule();
}
let rsT=null;
function rsSave(){clearTimeout(rsT);rsT=setTimeout(async()=>{try{await rsReal().set('config',rsKey(),S.rs.doc)}catch(e){toast('Gagal menyimpan data payroll: '+(e&&e.message||e))}},350)}
const rsNum=v=>{const t=String(v==null?'':v).replace(/rp|\s/gi,'').replace(/\.(?=\d{3}(\D|$))/g,'').replace(',','.');const n=parseFloat(t);return isFinite(n)?n:NaN};
const rsMin=m=>{const c=S.rs.doc.cfg,d=m.doj||'',mo=S.month;return (d.slice(0,7)===mo&&d>=mo+'-21')?(+c.minNew||7):(+c.minReg||18)};
const rsFee=(m,sh,hk)=>{const g=(S.rs.doc.man[m.nik]||{}).fee;if(+g>0)return +g;return hk<rsMin(m)?(+S.rs.doc.cfg.feePhl||130000):S.rs.data.rate[sh]};
const rsMan=nik=>S.rs.doc.man[nik]||(S.rs.doc.man[nik]={});
/* periode peak reguler dari memo: {label,from,to,delta} per shift */
function rsPeaks(sh){
  const memo=S.rs.data&&S.rs.data.memo,key=sh==='PG'?'regPagi':'regMalam',out={ps:[],miss:[],base:0};
  const base=(memo&&memo.base&&+memo.base[key])||S.rs.data.rate[sh];out.base=base;
  if(!memo)return out;
  for(const p of memo.periods.slice().sort((a,b)=>a.from-b.from)){const r=+p[key]||0;if(r<=0){out.miss.push(p);continue}
    out.ps.push({label:p.label||'Peakseason',from:+(p.bonFrom||p.from),to:+(p.bonTo||p.to),rate:r,delta:Math.max(0,r-base)})}
  return out;
}
/* ---- KPI dari PIC ---- */
function rsParseKpi(rows){
  const out=[],hdr={};
  for(const r of rows){
    const c=r.cells.map(x=>String(x==null?'':x));
    if(!hdr[r.sheet]){const ni=c.findIndex(x=>/SCANNER|^NAMA\b/i.test(x)),k0=c.findIndex(x=>/KEHADIRAN/i.test(x)),k1=c.findIndex(x=>/HARI AKTUAL|AKTUAL MASUK/i.test(x)),rw=c.findIndex(x=>/REWARD EXC/i.test(x)),ki=k0>=0?k0:k1,fi=k0>=0?k0+1:rw;if(ni>=0&&ki>=0&&fi>=0){hdr[r.sheet]={ni,ki,fi,bi:c.findIndex(x=>/^BONUS/i.test(x.trim())),ti:c.findIndex(x=>/^(TIM|TEAM)\b/i.test(x.trim())),si:c.findIndex(x=>/^STATUS/i.test(x.trim()))}}continue}
    const h=hdr[r.sheet],nm=(c[h.ni]||'').replace(/\s+/g,' ').trim();if(!nm||!/[A-Za-z]{2}/.test(nm))continue;
    const st=h.si>=0?c[h.si]:'';if(st&&!/OS|OUTSOURC|SHELTER/i.test(st))continue;
    const num=x=>{const n=rsNum(x);return isFinite(n)?n:0};
    const fin=num(c[h.fi]),att=num(c[h.ki]);
    out.push({sheet:r.sheet,name:nm.toUpperCase(),team:h.ti>=0?c[h.ti]:'',att,bonus:h.bi>=0?num(c[h.bi]):0,amt:Math.max(0,Math.round(fin*100)/100),dash:/^-?$/.test((c[h.fi]||'').trim()),key:normName(nm)});
  }
  return out;
}
function rsMatchKpi(rows){
  const pool=S.rs.data.pool,idx=new Map();for(const p of pool){const k=normName(p.nama);if(!idx.has(k))idx.set(k,[]);idx.get(k).push(p)}
  const tok=s=>new Set(s.split(' ').filter(x=>x.length>1));
  const cp=s=>s.replace(/[^A-Z0-9]/gi,'').toUpperCase(),cidx=new Map();for(const p of pool){const k=cp(normName(p.nama));if(!cidx.has(k))cidx.set(k,[]);cidx.get(k).push(p)}
  const lev=(x,y)=>{if(Math.abs(x.length-y.length)>2)return 9;let pr=Array.from({length:y.length+1},(_,j)=>j);for(let i=1;i<=x.length;i++){const cu=[i];for(let j=1;j<=y.length;j++)cu[j]=Math.min(pr[j]+1,cu[j-1]+1,pr[j-1]+(x[i-1]===y[j-1]?0:1));pr=cu}return pr[y.length]};
  return rows.map((r,i)=>{
    const al=S.rs.alias[r.key],cands=idx.get(r.key)||[];let st='tidak',sel='',sug=[];
    if(al&&pool.some(p=>p.nik===al)){st='alias';sel=al}
    else if(cands.length===1){st='pasti';sel=cands[0].nik}
    else if(cands.length>1){st='ganda';sug=cands}
    else if((cidx.get(cp(r.key))||[]).length===1){st='pasti';sel=cidx.get(cp(r.key))[0].nik}
    else{const a=tok(r.key),ck=cp(r.key);for(const p of pool){const b=tok(normName(p.nama));let n=0;a.forEach(x=>{if(b.has(x))n++});const sc=n/Math.max(1,Math.min(a.size,b.size));if((n>=2&&sc>=.67)||lev(ck,cp(normName(p.nama)))<=2)sug.push({...p,sc:Math.max(sc,.9)})}sug.sort((x,y)=>y.sc-x.sc);sug=sug.slice(0,6)}
    return {...r,id:i,st,sel,sug,use:st==='pasti'||st==='alias'};
  });
}
async function rsKpiFile(f){
  if(!f)return;if(!S.rs.data){toast('Data karyawan belum termuat, coba lagi sebentar.');return}
  try{const rows=await readSheets(f),k=rsParseKpi(rows);if(!k.length){toast('Tidak ada baris KPI terbaca. Pastikan ada kolom "Scanner" dan "Jlh Kehadiran".');return}S.rs.kpiRows=rsMatchKpi(k);S.rs.kpiFile=f.name;render()}catch(e){toast('Gagal membaca KPI: '+(e&&e.message||e))}
}
async function rsKpiApply(){
  const R=S.rs,rows=(R.kpiRows||[]).filter(r=>r.use&&r.sel);if(!rows.length){toast('Belum ada baris KPI yang dipilih.');return}
  const kpi={},al=Object.assign({},R.alias);
  for(const r of rows){const o=kpi[r.sel]||(kpi[r.sel]={amt:0,nm:[]});o.amt=Math.round((o.amt+r.amt)*100)/100;o.nm.push(r.name+' ('+r.sheet+')');if(r.st!=='pasti')al[r.key]=r.sel}
  R.doc.kpi=kpi;R.alias=al;rsSave();try{await rsReal().set('config','kpialias',{map:al})}catch(e){}
  toast('KPI diterapkan ke '+Object.keys(kpi).length+' karyawan.');render();
}
/* ---- kartu di tab Unduh ---- */
function rsEligible(e){const q=S.rs.doc.qc,d=e.m.doj;if(!d)return false;const lim=S.month+'-'+String(q.cut||21).padStart(2,'0');return d<lim&&!q.off.includes(e.m.nik)}
function rsCard(){
  const R=S.rs,D=R.data,doc=R.doc;
  if(!D)return `<h2 style="margin:16px 0 8px">D. Payroll Reguler ${RL()}</h2><section class="card"><p class="muted">${R.loading?'Memuat data karyawan reguler…':'Data belum termuat.'} <button class="btn ghost" data-rs="reload">Muat ulang</button></p></section>`;
  const E=D.emps,ml=E.filter(e=>e.sh==='ML'),pg=E.filter(e=>e.sh==='PG'),pk={ML:rsPeaks('ML'),PG:rsPeaks('PG')},ok=!!window.ExcelJS&&!!DL;
  const elig=E.filter(e=>e.owner&&rsEligible(e)).length,q=doc.qc,pax=+q.pax||0;
  const memoTxt=sh=>{const p=pk[sh];return p.ps.length?p.ps.map(x=>`${x.from}-${x.to} (${nf(x.rate)}, bonus ${nf(x.delta)}/hari)`).join('; '):'tidak ada peakseason'};
  const warn=[];
  if(D.memo){for(const sh of ['ML','PG'])if(pk[sh].miss.length)warn.push(`Memo belum mencantumkan tarif reguler ${sh==='ML'?'malam':'pagi'} untuk ${pk[sh].miss.map(p=>p.from+'-'+p.to).join(', ')}. Shift itu dihitung tarif biasa.`)}
  else warn.push('Belum ada memo peakseason bulan ini: semua hari dihitung tarif biasa.');
  if(pax&&pax!==elig)warn.push(`Jumlah yang kena denda QC di sistem ${elig} orang, di PIC ${pax} orang. Periksa tanggal masuk (DOJ).`);
  if(!(+q.per>0))warn.push('Denda QC per orang belum diisi: potongan denda QC = 0.');
  const inp=(id,val,w)=>`<input data-rs="${id}" value="${esc(val)}" style="width:${w||120}px;text-align:right">`;
  const kr=R.kpiRows,sel=(r)=>{const opts=(r.st==='ganda'?r.sug:r.sug).map(p=>`<option value="${p.nik}" ${r.sel===p.nik?'selected':''}>${esc(p.nama)} · …${p.nik.slice(-4)} · DOJ ${esc(p.doj||'-')} · ${SHT(p.sh)}</option>`).join('');
    const al=r.st==='alias'||r.st==='pasti'?(()=>{const p=D.pool.find(x=>x.nik===r.sel);return p?`<option value="${p.nik}" selected>${esc(p.nama)} · …${p.nik.slice(-4)}</option>`:''})():'';
    return `<select data-rs="kpisel" data-i="${r.id}"><option value="">— pilih karyawan —</option>${al}${opts}</select> <input data-rs="kpinik" data-i="${r.id}" placeholder="atau ketik NIK 16 digit" style="width:150px">`};
  const lbl={pasti:'<b style="color:#1b7f3b">cocok persis</b>',alias:'<b style="color:#1b7f3b">dari pilihan sebelumnya</b>',ganda:'<b style="color:#b36b00">nama ganda, pilih</b>',tidak:'<b style="color:#c0392b">tidak ketemu</b>'};
  const kpiBlock=kr?`<div class="small" style="margin:6px 0">File ${esc(R.kpiFile||'')}: ${kr.length} baris. Hijau = nama sama persis dengan satu karyawan. Nama ganda atau tidak ketemu harus dipilih manual (tidak ada tebakan otomatis).</div>
    <div style="max-height:360px;overflow:auto"><table class="mx"><thead><tr><th>Pakai</th><th>Nama di KPI</th><th>Sumber</th><th>Hadir</th><th>KPI (Rp)</th><th>Status</th><th>Karyawan (NIK)</th></tr></thead><tbody>${kr.map(r=>`<tr><td><input type="checkbox" data-rs="kpiuse" data-i="${r.id}" ${r.use?'checked':''} ${r.sel?'':'disabled'}></td><td>${esc(r.name)}</td><td>${esc(r.sheet)}</td><td class="num">${r.att}</td><td class="num">${nf(r.amt)}</td><td>${lbl[r.st]}</td><td>${sel(r)}</td></tr>`).join('')}</tbody></table></div>
    <p><button class="btn primary" data-rs="kpiapply">Terapkan KPI yang dicentang (${kr.filter(r=>r.use&&r.sel).length})</button> <span class="small muted">Menggantikan KPI yang tersimpan bulan ini.</span></p>`:'';
  const rows=E.map(e=>{const m=e.m,man=doc.man[m.nik]||{},kp=doc.kpi[m.nik],fee=rsFee(m,e.sh,e.hk),pic=man.pic;
    const ex=!e.owner?'<span class="muted small">ganda shift</span>':`<input type="checkbox" data-rs="qcon" data-nik="${m.nik}" ${rsEligible(e)?'checked':''} ${m.doj&&m.doj<S.month+'-'+String(q.cut||21).padStart(2,'0')?'':'disabled'}>`;
    return `<tr><td>${SHT(e.sh)}</td><td>${esc(m.nama)}</td><td class="muted small">${m.nik}</td><td>${esc(m.doj||'—')}</td><td class="num">${e.hk}</td>
    <td>${inp('fee:'+m.nik,man.fee?man.fee:'',90)}</td><td class="num">${e.owner&&kp?nf(kp.amt):'<span class="muted">0</span>'}</td><td>${inp('alpa:'+m.nik,man.alpa||'',90)}</td><td>${inp('pic:'+m.nik,pic==null?'':pic,60)}</td><td class="num ${pic!=null&&pic!==''&&+pic!==e.hk?'bad':''}">${pic==null||pic===''?'':e.hk-pic}</td><td style="text-align:center"><input type="checkbox" data-rs="nobpjs" data-nik="${m.nik}" ${man.nobpjs?'':'checked'}></td><td style="text-align:center">${ex}</td></tr>`}).join('');
  return `<h2 style="margin:16px 0 8px">D. Payroll Reguler ${RL()}${rsSea()?'':' (Pagi + Malam)'}</h2>
  <section class="card"><p class="muted">Satu file: ABSENSI + SALARY tiap shift (tidak masuk = hitam), cek admin vs PIC, DATA REKENING, INVOICE gabungan, PERINGATAN. Semua rumus aktif. Data dibaca otomatis dari dua proyek (NIK sebagai kunci).</p>
  <p class="small">${rsSea()?`<b>Reguler:</b> ${ml.length} orang, tarif ${nf(pk.ML.base)}/hari, peak: ${memoTxt('ML')}.`:`<b>Malam:</b> ${ml.length} orang, tarif ${nf(pk.ML.base)}/hari, peak: ${memoTxt('ML')}.<br><b>Pagi:</b> ${pg.length} orang, tarif ${nf(pk.PG.base)}/hari, peak: ${memoTxt('PG')}.`}</p>
  ${warn.map(w=>`<p class="note">${esc(w)}</p>`).join('')}
  <div class="row gap wrapr" style="align-items:flex-end">
   <label class="field"><span>Denda QC per orang (Rp)</span>${inp('qcper',q.per||'',130)}</label>
   <label class="field"><span>Jumlah orang kena denda (PIC)</span>${inp('qcpax',q.pax||'',90)}</label>
   <label class="field"><span>Kena bila masuk sebelum tgl</span>${inp('qccut',q.cut||21,60)}</label>
   <label class="field"><span>JKK/orang</span>${inp('jkk',doc.cfg.jkk,80)}</label><label class="field"><span>JKM/orang</span>${inp('jkm',doc.cfg.jkm,80)}</label><label class="field"><span>Fee PHL (HK kurang)</span>${inp('feePhl',doc.cfg.feePhl,80)}</label><label class="field"><span>Min HK reguler</span>${inp('minReg',doc.cfg.minReg,60)}</label><label class="field"><span>Min HK naik tgl 21</span>${inp('minNew',doc.cfg.minNew,60)}</label></div>
  <p class="small muted">Kena denda QC di sistem: ${elig} orang. Total potongan = ${nf(Math.round(elig*(+q.per||0)))}. Denda QC hanya memotong gaji karyawan, tidak masuk invoice.</p>
  <h3 style="margin:10px 0 4px">KPI dari PIC</h3>
  <p class="small muted">Unggah file KPI (sheet Tonase BM dan/atau AWB Sort). Yang dipakai adalah kolom hasil akhir (bonus bila hadir ≥ 18 hari).</p>
  <input type="file" accept=".xlsx,.xlsm" data-rs="kpifile"> ${Object.keys(doc.kpi).length?`<span class="small">KPI tersimpan: ${Object.keys(doc.kpi).length} karyawan, total ${nf(Math.round(Object.values(doc.kpi).reduce((s,x)=>s+x.amt,0)))} <button class="lnk" data-rs="kpiclear">hapus semua KPI</button></span>`:''}
  ${kpiBlock}
  <details style="margin-top:10px" ${R.open?'open':''}><summary><b>Data tambahan per karyawan</b> (fee khusus, denda alpa, HK versi PIC, BPJS, denda QC)</summary>
   <div style="max-height:420px;overflow:auto"><table class="mx"><thead><tr><th>Shift</th><th>Nama</th><th>NIK</th><th>DOJ</th><th>HK</th><th>Fee/hari khusus</th><th>KPI</th><th>Denda alfa (Rp)</th><th>HK PIC</th><th>Selisih</th><th>BPJS</th><th>Denda QC</th></tr></thead><tbody>${rows}</tbody></table></div></details>
  <p style="margin-top:12px"><button class="btn primary" data-act="dl" data-v="regSub" ${ok&&!S.busy?'':'disabled'}>${S.busy?'Menyiapkan…':'Unduh PAYROLL REGULER ${RL()} .xlsx'}</button> <button class="btn ghost" data-rs="reload">Muat ulang data</button></p></section>`;
}
document.addEventListener('change',async ev=>{
  const t=ev.target.closest&&ev.target.closest('[data-rs]');if(!t)return;const a=t.dataset.rs,R=S.rs,doc=R.doc;
  if(a==='kpifile'){const f=t.files&&t.files[0];await rsKpiFile(f);t.value='';return}
  if(a==='kpisel'){const r=R.kpiRows[+t.dataset.i];r.sel=t.value;r.use=!!t.value;if(t.value&&r.st!=='pasti')r.st='alias';render();return}
  if(a==='kpinik'){const r=R.kpiRows[+t.dataset.i],n=t.value.replace(/\D/g,'');if(!/^\d{16}$/.test(n)){toast('NIK harus 16 digit.');return}if(!R.data.pool.some(p=>p.nik===n)){toast('NIK itu tidak ada di data karyawan reguler.');return}r.sel=n;r.use=true;r.st='alias';if(!r.sug.some(p=>p.nik===n)){const p=R.data.pool.find(x=>x.nik===n);r.sug=[p,...r.sug]}render();return}
  if(a==='kpiuse'){R.kpiRows[+t.dataset.i].use=t.checked;render();return}
  if(a==='qcon'){const n=t.dataset.nik,o=doc.qc.off,i=o.indexOf(n);if(t.checked&&i>=0)o.splice(i,1);if(!t.checked&&i<0)o.push(n);rsSave();R.open=true;render();return}
  if(a==='nobpjs'){const m=rsMan(t.dataset.nik);if(t.checked)delete m.nobpjs;else m.nobpjs=true;rsSave();R.open=true;render();return}
  const num=rsNum(t.value);
  if(a==='qcper'){doc.qc.per=isFinite(num)&&num>=0?num:0}
  else if(a==='qcpax'){doc.qc.pax=isFinite(num)&&num>=0?Math.round(num):0}
  else if(a==='qccut'){doc.qc.cut=num>=1&&num<=31?Math.round(num):21}
  else if(a==='jkk'){doc.cfg.jkk=isFinite(num)&&num>=0?num:0}
  else if(a==='jkm'){doc.cfg.jkm=isFinite(num)&&num>=0?num:0}
  else if(a==='feePhl'){doc.cfg.feePhl=isFinite(num)&&num>0?num:130000}
  else if(a==='minReg'){doc.cfg.minReg=isFinite(num)&&num>0?Math.round(num):18}
  else if(a==='minNew'){doc.cfg.minNew=isFinite(num)&&num>0?Math.round(num):7}
  else if(/^(fee|alpa|pic):/.test(a)){const [k,nik]=a.split(':'),m=rsMan(nik);if(t.value.trim()===''||!isFinite(num))delete m[k];else m[k]=k==='pic'?Math.round(num):num;if(!Object.keys(m).length)delete doc.man[nik];R.open=true}
  else return;
  rsSave();render();
},true);
document.addEventListener('click',async ev=>{
  const t=ev.target.closest&&ev.target.closest('[data-rs]');if(!t||t.tagName==='INPUT'||t.tagName==='SELECT')return;const a=t.dataset.rs;
  if(a==='reload'){S.rs.data=null;await rsLoad(true);render()}
  else if(a==='kpiapply')await rsKpiApply();
  else if(a==='kpiclear'){if(confirm('Hapus semua KPI bulan ini?')){S.rs.doc.kpi={};rsSave();render()}}
},true);
{const _vu2=viewUnduh;viewUnduh=function(){const base=_vu2();if(!gwPayKnown())return base;if(!S.rs.data&&!S.rs.loading||(S.rs.key!==S.month&&!S.rs.loading))setTimeout(()=>rsLoad(true),0);return base+rsCard()}}
/* ---- Excel ---- */
function rsAbsen(wb,name,items,sh,pk,rate,C){
  const N=daysIn(S.month),mn=MON(),y=+S.month.slice(0,4),mo=+S.month.slice(5),a=wb.addWorksheet(name,{views:[{state:'frozen',xSplit:4,ySplit:2,zoomScale:80}]}),first=3,n=items.length,lastR=first+Math.max(n,1)-1;
  const dC0=11,dCL=10+N,fee=dCL+1,tot=dCL+2,pic=dCL+3,sel=dCL+4,out=dCL+5,outC=dCL+6;let cc=outC+1;const per=pk.ps.map(()=>({hk:cc++,cost:cc++}));
  const bonus=cc++,kpi=cc++,bebas=cc++,qc=cc++,regc=cc++,phlc=cc++,minc=cc++,khc=cc++,lastC=khc;
  const d0=colL(dC0),dL=colL(dCL),F=colL(fee),T=colL(tot),O=colL(out),OC=colL(outC);
  const H=(c,t)=>{a.getCell(1,c).value=t};
  ['NO','AREA','NIK KTP','NAMA KARYAWAN','JOIN DATE','RESIGN DATE','PLACEMENT','COST CENTER','NAMA VENDOR','POSISI'].forEach((h,i)=>{a.mergeCells(1,i+1,2,i+1);H(i+1,h)});
  a.mergeCells(1,dC0,1,dCL);H(dC0,mn);for(let d=1;d<=N;d++)a.getCell(2,dC0+d-1).value=d;
  for(const [c,t] of [[fee,'DAILY FEE'],[tot,'TOTAL HK'],[out,'TOTAL HK DILUAR PEAKSEASON'],[bonus,'BONUS PEAKSEASON (selisih tarif x HK)'],[kpi,'KPI'],[bebas,'BEBAS DENDA QC (isi 1)'],[pic,'HK PIC MITRA (ISI MANUAL)'],[sel,'SELISIH HK (ADMIN - PIC)'],[regc,'FEE REGULER (HK cukup)'],[phlc,'FEE PHL (HK kurang)'],[minc,'MINIMAL HK (18; naik tgl 21 = 7)'],[khc,'FEE KHUSUS (isi manual, kosong = otomatis)']]){a.mergeCells(1,c,2,c);H(c,t)}
  H(outC,`REGULER COST 01-${N}`);a.mergeCells(1,outC,2,outC);
  pk.ps.forEach((p,i)=>{a.mergeCells(1,per[i].hk,2,per[i].hk);H(per[i].hk,`PEAKSEASON HK ${p.from}-${p.to}`);H(per[i].cost,`PEAKSEASON COST ${p.from}-${p.to} (fee + bonus/hari, isi baris 2)`);a.getCell(2,per[i].cost).value=p.delta;a.getCell(2,per[i].cost).numFmt='#,##0'});
  H(qc,'DENDA QC (per orang, isi baris 2)');a.getCell(2,qc).value=+S.rs.doc.qc.per||0;a.getCell(2,qc).numFmt='#,##0';
  for(let r=1;r<=2;r++)for(let c=1;c<=lastC;c++){const z=a.getCell(r,c);z.border=SEA_BD;z.font=seaFN(11,true);z.alignment={horizontal:'center',vertical:'middle',wrapText:true}}
  a.getRow(1).height=62;
  const clip=(f,t)=>[Math.max(1,f),Math.min(N,t)],cut=+S.rs.doc.qc.cut||21,yel={type:'pattern',pattern:'solid',fgColor:{argb:'FFFFF2CC'}};
  items.forEach((it,i)=>{const R=first+i,m=it.m,ds=new Set(it.days),man=S.rs.doc.man[m.nik]||{};
    const put=(c,v,o)=>{const z=a.getCell(R,c);z.value=v;z.border=SEA_BD;z.font=seaFN(11);if(o)Object.assign(z,o)};
    put(1,i+1,{alignment:{horizontal:'center'}});put(2,'SURABAYA');put(3,String(m.nik),{numFmt:'@'});put(4,m.nama,{font:seaFN(10),alignment:{vertical:'middle',wrapText:true}});
    put(5,m.doj?utcDate(m.doj):'',{numFmt:'[$-409]d\\-mmm\\-yy;@',alignment:{horizontal:'center',vertical:'middle'}});put(6,'');put(7,RK());put(8,'Labor Cost - Operational Outsourced');put(9,'PT SHELTER INDONESIA GEMILANG ');put(10,'BONGKAR MUAT');
    for(let d=1;d<=N;d++)put(dC0+d-1,ds.has(d)?'H':'',{numFmt:'@',alignment:{horizontal:'center'}});
    const tl=ds.size,hp=pk.ps.map(p=>{const [f,t]=clip(p.from,p.to);let c2=0;for(let d=f;d<=t;d++)if(ds.has(d))c2++;return c2}),ou=tl-hp.reduce((s,v)=>s+v,0);
    const bn=pk.ps.reduce((s,p,j)=>s+p.delta*hp[j],0),kv=it.owner&&S.rs.doc.kpi[m.nik]?S.rs.doc.kpi[m.nik].amt:0,bb=man.bebas?1:'',elig=it.owner&&m.doj&&m.doj<S.month+'-'+String(cut).padStart(2,'0')&&!S.rs.doc.qc.off.includes(m.nik),qv=elig?(+S.rs.doc.qc.per||0):0;
    const fv=rsFee(m,sh,tl),mh=rsMin(m),cg=S.rs.doc.cfg;
    Object.assign(it,{fee:fv,tl,ou,hp,bn,kv,qv,mh,phl:fv===(+cg.feePhl||130000)&&!(man.fee>0)&&tl<mh});
    put(regc,rate,{numFmt:'#,##0',font:seaFN(11,false,{color:{argb:'FF0000FF'}})});put(phlc,+cg.feePhl||130000,{numFmt:'#,##0',font:seaFN(11,false,{color:{argb:'FF0000FF'}})});
    put(minc,{formula:`IF(AND(ISNUMBER($E${R}),$E${R}>=DATE(${y},${mo},21),$E${R}<=DATE(${y},${mo},${N})),${+cg.minNew||7},${+cg.minReg||18})`,result:mh},{alignment:{horizontal:'center'}});
    put(khc,man.fee>0?+man.fee:null,{numFmt:'#,##0',font:seaFN(11,false,{color:{argb:'FF0000FF'}})});
    put(fee,{formula:`IF(${colL(khc)}${R}<>"",${colL(khc)}${R},IF(${colL(tot)}${R}<${colL(minc)}${R},${colL(phlc)}${R},${colL(regc)}${R}))`,result:fv},{numFmt:'#,##0'});
    put(tot,{formula:`COUNTIF(${d0}${R}:${dL}${R},"*H*")`,result:tl},{alignment:{horizontal:'center'}});
    put(out,{formula:`${T}${R}-${per.map(p=>colL(p.hk)+R).join('-')||'0'}`,result:ou},{alignment:{horizontal:'center'}});
    put(outC,{formula:`${F}${R}*${O}${R}`,result:fv*ou},{numFmt:'#,##0'});
    pk.ps.forEach((p,j)=>{const [f,t]=clip(p.from,p.to);put(per[j].hk,{formula:`COUNTIF(${colL(dC0+f-1)}${R}:${colL(dC0+t-1)}${R},"H")`,result:hp[j]},{alignment:{horizontal:'center'}});
      put(per[j].cost,{formula:`(${F}${R}+${colL(per[j].cost)}$2)*${colL(per[j].hk)}${R}`,result:(fv+p.delta)*hp[j]},{numFmt:'#,##0'})});
    put(bonus,{formula:pk.ps.map((p,j)=>`${colL(per[j].hk)}${R}*${colL(per[j].cost)}$2`).join('+')||'0',result:bn},{numFmt:'#,##0'});
    put(kpi,kv||null,{numFmt:'#,##0',font:seaFN(11,false,{color:{argb:'FF0000FF'}})});
    put(bebas,bb,{alignment:{horizontal:'center'},font:seaFN(11,false,{color:{argb:'FF0000FF'}})});
    put(qc,{formula:`IF(AND(ISNUMBER($E${R}),$E${R}<DATE(${y},${mo},${cut}),${colL(bebas)}${R}<>1),${colL(qc)}$2,0)`,result:qv},{numFmt:'#,##0'});
    put(pic,man.pic==null?null:man.pic,{fill:yel,alignment:{horizontal:'center'}});
    put(sel,{formula:`IF(${colL(pic)}${R}="","",${T}${R}-${colL(pic)}${R})`,result:man.pic==null?'':tl-man.pic},{alignment:{horizontal:'center'}})});
  const TR=lastR+1,AR=TR+1;
  a.mergeCells(TR,1,TR,dCL);a.getCell(TR,1).value='TOTAL';
  const sums={[tot]:'tl',[out]:'ou',[outC]:null,[bonus]:'bn',[kpi]:'kv',[qc]:'qv'},tv=(c)=>{if(c===tot)return items.reduce((s,i)=>s+i.tl,0);if(c===out)return items.reduce((s,i)=>s+i.ou,0);if(c===outC)return items.reduce((s,i)=>s+i.fee*i.ou,0);
    const j=per.findIndex(p=>p.hk===c);if(j>=0)return items.reduce((s,i)=>s+i.hp[j],0);const j2=per.findIndex(p=>p.cost===c);if(j2>=0)return items.reduce((s,i)=>s+(i.fee+pk.ps[j2].delta)*i.hp[j2],0);
    if(c===bonus)return items.reduce((s,i)=>s+i.bn,0);if(c===kpi)return items.reduce((s,i)=>s+i.kv,0);if(c===qc)return items.reduce((s,i)=>s+i.qv,0);return 0};
  const sumCols=[tot,out,outC,...per.flatMap(p=>[p.hk,p.cost]),bonus,kpi,qc];
  for(let c=1;c<=lastC;c++){const z=a.getCell(TR,c);z.border=SEA_BD;z.font=seaFN(11,true);z.alignment={horizontal:'center',vertical:'middle'};if(sumCols.includes(c)){z.value={formula:`SUM(${colL(c)}${first}:${colL(c)}${lastR})`,result:tv(c)};if(![tot,out].includes(c)&&!per.some(p=>p.hk===c))z.numFmt='#,##0'}}
  const PR=AR+1,SR=AR+2,tL=colL(tot);
  a.getCell(AR,9).value='TOTAL ADMIN (SISTEM)';a.getCell(PR,9).value='TOTAL PIC MITRA (ISI MANUAL)';a.getCell(SR,9).value='SELISIH (ADMIN - PIC)';
  for(const rr of [AR,PR,SR]){const z=a.getCell(rr,9);z.font=seaFN(11,true);z.alignment={horizontal:'right'}}
  const cnt=Array(N+1).fill(0);items.forEach(it=>it.days.forEach(d=>cnt[d]++));
  for(let d=1;d<=N;d++){const L=colL(dC0+d-1),cA=a.getCell(AR,dC0+d-1),cP=a.getCell(PR,dC0+d-1),cS=a.getCell(SR,dC0+d-1);
    cA.value={formula:`COUNTIF(${L}${first}:${L}${lastR},"H")`,result:cnt[d]};cS.value={formula:`IF(${L}${PR}="","",${L}${AR}-${L}${PR})`,result:''};
    for(const z of [cA,cP,cS]){z.border=SEA_BD;z.font=seaFN(11);z.alignment={horizontal:'center'}}cP.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFFF2CC'}}}
  {const tA=a.getCell(AR,tot),tP=a.getCell(PR,tot),tS=a.getCell(SR,tot);
   tA.value={formula:`SUM(${d0}${AR}:${dL}${AR})`,result:items.reduce((x,i2)=>x+i2.tl,0)};tP.value={formula:`IF(COUNT(${d0}${PR}:${dL}${PR})=0,"",SUM(${d0}${PR}:${dL}${PR}))`,result:''};tS.value={formula:`IF(${tL}${PR}="","",${tL}${AR}-${tL}${PR})`,result:''};
   for(const z of [tA,tP,tS]){z.border=SEA_BD;z.font=seaFN(11,true);z.alignment={horizontal:'center'}}tP.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFFF2CC'}}}
  a.getCell(PR+3,9).value='Isi baris kuning dengan total hadir per tanggal dari PIC mitra (atau kolom kuning HK PIC per orang). Angka admin otomatis merah bila berbeda dari PIC.';a.getCell(PR+3,9).font=seaFN(9,false,{italic:true,color:{argb:'FF595959'}});
  const blk=f=>({fill:{type:'pattern',pattern:'solid',bgColor:{argb:f}}});
  try{
    a.addConditionalFormatting({ref:`${d0}${first}:${dL}${lastR}`,rules:[{type:'expression',priority:1,formulae:[`LEN(TRIM(${d0}${first}))=0`],style:blk('FF0C0C0C')},{type:'expression',priority:2,formulae:[`${d0}${first}="I"`],style:blk('FFFFFF00')},{type:'expression',priority:3,formulae:[`${d0}${first}="S"`],style:blk('FF00B0F0')},{type:'expression',priority:4,formulae:[`${d0}${first}="A"`],style:blk('FF92D050')}]});
    a.addConditionalFormatting({ref:`${d0}${AR}:${tL}${AR}`,rules:[{type:'expression',priority:6,formulae:[`AND(${d0}${PR}<>"",${d0}${AR}<>${d0}${PR})`],style:{fill:{type:'pattern',pattern:'solid',bgColor:{argb:'FFFF0000'}},font:{color:{argb:'FFFFFFFF'},bold:true}}}]});
    a.addConditionalFormatting({ref:`${d0}${SR}:${tL}${SR}`,rules:[{type:'expression',priority:7,formulae:[`AND(${d0}${SR}<>"",${d0}${SR}<>0)`],style:{font:{color:{argb:'FFFF0000'},bold:true}}}]});
    const sc=colL(sel);a.addConditionalFormatting({ref:`${sc}${first}:${sc}${lastR}`,rules:[{type:'expression',priority:5,formulae:[`AND(${sc}${first}<>"",${sc}${first}<>0)`],style:{fill:{type:'pattern',pattern:'solid',bgColor:{argb:'FFFF0000'}},font:{color:{argb:'FFFFFFFF'},bold:true}}}]})
  }catch(er){console.error('cf',er)}
  [3.8,11.2,18.2,37.3,11.5,13.2,12.3,31.7,30.7,18].forEach((w,i)=>a.getColumn(i+1).width=w);for(let c=dC0;c<=dCL;c++)a.getColumn(c).width=4.2;
  for(let c=fee;c<=lastC;c++)a.getColumn(c).width=14.5;
  a.pageSetup={paperSize:9,orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0};
  return {name,first,last:lastR,TR,col:{fee,tot,out,outC,per,bonus,kpi,qc,pic,sel},items,pk};
}
function rsSalary(wb,name,A,sh,sigIds,x,k){
  const items=A.items,q="'"+A.name+"'!",N=daysIn(S.month),mn=MON(),yr=YR(),doc=S.rs.doc,s=wb.addWorksheet(name,{views:[{state:'frozen',xSplit:3,ySplit:7,zoomScale:80}]});
  s.getCell('A1').value=k.judul;s.getCell('A2').value=k.persh;s.getCell('A3').value=`CUT OFF PERIODE  1 ${mn} ${yr}-${N} ${mn} ${yr}`;s.getCell('A4').value='KODE AREA: '+k.kode;
  ['A1','A2','A3'].forEach(z=>{s.getCell(z).font=seaFN(16,true);s.getCell(z).alignment={horizontal:'left',vertical:'middle'}});s.getCell('A4').font=seaFN(11,true);[1,2,3].forEach(r=>s.getRow(r).height=26.25);
  s.getCell('V4').value='JKK/orang';s.getCell('W4').value=+doc.cfg.jkk||0;s.getCell('W5').value='JKM/orang';s.getCell('X5').value=+doc.cfg.jkm||0;s.getCell('X4').value='(ubah di sel kuning)';
  s.getCell('W4').fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFFF2CC'}};s.getCell('X5').fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFFF2CC'}};
  const H=['NO','Employee ID','Name','BANK','NO REKENING','ATAS NAMA ','Employee Type','Personal ID (KTP)','TAX STATUS','TAX RATE (TER)','POSITION','PLACEMENT','JOIN DATE','RESIGN DATE','DAILY FEE','STANDART HARI KERJA','TOTAL HARI KERJA'+(A.pk.ps.length?' (DILUAR PEAKSEASON)':''),'TOTAL BASIC SALARY ATTENDANCE','OVERTIME','BONUS EVENT ','KPI','EQUIPMENT/UNIFORM'];
  H.forEach((h,i)=>{s.mergeCells(6,i+1,7,i+1);s.getCell(6,i+1).value=h});
  s.mergeCells('W6:AB6');s.getCell('W6').value='BPJS KETENAGAKERJAAN\n(BPU/PU) *IF ANY';
  ['JKK\n(0.24%/0.54%/0.89%/1.27%/1.74%) atau BPU','JKM\n(0.3% / BPU)','JHT COMPANY','JHT EMPLOYEE','JP COMPANY','JP EMPLOYEE'].forEach((h,i)=>s.getCell(7,23+i).value=h);
  s.mergeCells('AC6:AD6');s.getCell('AC6').value='BPJS KESEHATAN *IF ANY';s.getCell('AC7').value=0.04;s.getCell('AD7').value=0.01;s.getCell('AC7').numFmt='0%';s.getCell('AD7').numFmt='0%';
  [['AE','INSURANCE'],['AF','DEDUCTION (BEFORE TAX)'],['AG','SUB TOTAL'],['AH','PPh 21'],['AI','DENDA QC'],['AJ','DENDA ALPA'],['AK','TAKE HOME PAY'],['AL',`MANAGEMENT FEE ${x.fee}%`],['AM','PPN'],['AN','Pph 23'],['AO','TOTAL PENGHASILAN'],['AP','KETERANGAN']].forEach(([L,h])=>{s.mergeCells(L+'6:'+L+'7');s.getCell(L+'6').value=h});
  for(let r=6;r<=7;r++)for(let c=1;c<=42;c++){const z=s.getCell(r,c);z.font=seaFN(11,true);z.border=SEA_BD;z.alignment={horizontal:'center',vertical:'middle',wrapText:true}}
  s.getRow(6).height=41.5;s.getRow(7).height=51;
  const NUM='_-* #,##0_-;\\-* #,##0_-;_-* "-"_-;_-@_-',ACC='_(* #,##0_);_(* \\(#,##0\\);_(* "-"??_);_(@_)',DTF='[$-409]d\\-mmm\\-yy;@',F0=8,n=items.length,FL=F0+Math.max(n,1)-1,TR=FL+1;
  const look=(col,R)=>`INDEX(${q}$${colL(col)}:$${colL(col)},MATCH($B${R},${q}$C:$C,0))`,cl=A.col;
  const tot={Q:0,R:0,T:0,U:0,W:0,X:0,AF:0,AG:0,AH:0,AI:0,AJ:0,AK:0,AL:0,AM:0,AN:0,AO:0},warn=[];
  items.forEach((it,i)=>{const R=F0+i,AR_=A.first+i,m=it.m,ptkp=m.ptkp||'TK/0',bk=bankCheck({bank:m.bank,rek:m.rek,atas:m.atas},m.nama),man=doc.man[m.nik]||{},bp=!(man.nobpjs||m.bpjs===false),jk=bp?(+doc.cfg.jkk||0):0,jm=bp?(+doc.cfg.jkm||0):0,al=+man.alpa||0;
    const bas=it.fee*it.ou,ag=bas+it.kv+jk+jm,ter=kxTer(ptkp,ag),tax=ag*ter,thp=bas+it.kv-(tax+it.qv+al),mf=ag*x.fee/100,ppn=mf*x.ppn/100,pph=-mf*x.pph/100;
    Object.assign(it,{bas,ag,tax,thp,jk,jm,al,bk});
    const set=(col,v,o)=>{const z=s.getCell(col+R);z.value=v;z.border=SEA_BD;z.font=seaFN(11);z.alignment={horizontal:'center',vertical:'middle'};if(o)Object.assign(z,o);return z};
    set('A',i+1);set('B',{formula:`H${R}`,result:String(m.nik)},{alignment:{vertical:'middle',horizontal:'left'}});
    set('C',{formula:`${q}D${AR_}`,result:m.nama},{font:seaFN(10),alignment:{vertical:'middle',wrapText:true,horizontal:'left'}});
    set('D',bk.bank||m.bank||'',{font:seaFN(10)});set('E',bk.rek||m.rek||'',{numFmt:'@',font:seaFN(10)});set('F',m.atas||'',{font:seaFN(10),alignment:{horizontal:'left',vertical:'middle',wrapText:true}});
    set('G','REGULER',{font:seaFN(10)});set('H',{formula:`${q}C${AR_}`,result:String(m.nik)},{numFmt:'@',font:seaFN(10)});
    set('I',ptkp,{font:seaFN(10)});set('J',{formula:`VLOOKUP($I${R},'Pegawai Tetap'!$S$8:$T$15,2,0)`,result:KX_MAP[ptkp]||'A'},{font:seaFN(10)});
    set('K','BONGKAR  MUAT',{font:seaFN(10)});set('L',RK(),{font:seaFN(10)});set('M',{formula:`IF(${q}E${AR_}="","",${q}E${AR_})`,result:m.doj?utcDate(m.doj):''},{numFmt:DTF});set('N','',{numFmt:DTF});
    set('O',{formula:look(cl.fee,R),result:it.fee},{numFmt:ACC,alignment:{horizontal:'right',vertical:'middle'}});set('P',k.std);set('Q',{formula:look(cl.out,R),result:it.ou},{numFmt:'0'});
    set('R',{formula:`O${R}*Q${R}`,result:bas},{numFmt:NUM});set('S',0,{numFmt:NUM});set('T',0,{numFmt:NUM});set('U',{formula:look(cl.kpi,R),result:it.kv},{numFmt:NUM});set('V',0,{numFmt:NUM});
    set('W',bp?{formula:'$W$4',result:jk}:0,{numFmt:NUM});set('X',bp?{formula:'$X$5',result:jm}:0,{numFmt:NUM});
    for(const c of ['Y','Z','AA','AB','AC','AD','AE','AF'])set(c,null,{numFmt:NUM});
    set('AG',{formula:`SUM(R${R}:V${R})+(W${R}+X${R}+AC${R}+AE${R}-AF${R})`,result:ag},{numFmt:NUM});
    set('AH',{formula:`IFERROR(IF($J${R}="A",VLOOKUP($AG${R},'Pegawai Tetap'!$B$8:$E$51,4,TRUE),IF($J${R}="B",VLOOKUP($AG${R},'Pegawai Tetap'!$H$8:$K$47,4,TRUE),IF($J${R}="C",VLOOKUP($AG${R},'Pegawai Tetap'!$N$8:$Q$47,4,TRUE),""))),"")*$AG${R}`,result:tax},{numFmt:NUM});
    set('AI',{formula:look(cl.qc,R),result:it.qv},{numFmt:NUM});set('AJ',al||null,{numFmt:NUM,font:seaFN(11,false,{color:{argb:'FF0000FF'}})});
    set('AK',{formula:`SUBTOTAL(109,R${R}:U${R})-(AH${R}+AI${R}+Z${R}+AJ${R}+AB${R}+AD${R})`,result:thp},{numFmt:NUM,font:seaFN(11,true)});
    set('AL',{formula:`AG${R}*${x.fee}%`,result:mf},{numFmt:ACC});set('AM',{formula:`AL${R}*${x.ppn}%`,result:ppn},{numFmt:ACC});set('AN',{formula:`-AL${R}*${x.pph}%`,result:pph},{numFmt:ACC});
    set('AO',{formula:`+AG${R}+AL${R}+AM${R}+AN${R}`,result:ag+mf+ppn+pph},{numFmt:NUM});
    const kt=[];if(bk.level!=='ok')kt.push('REKENING: '+bk.bad.concat(bk.warn).join('; '));if(it.phl)kt.push('HK '+it.tl+' kurang dari minimal '+it.mh+': digaji tarif PHL '+nf(it.fee)+(it.kv>0?' (ada KPI, cek)':''));if(!m.doj)kt.push('DOJ kosong');
    set('AP',kt.join(' | ')||'SIAP',{font:seaFN(9),alignment:{horizontal:'left',vertical:'middle',wrapText:true}});
    if(bk.level!=='ok')for(const c of ['D','E','F'])s.getCell(c+R).fill={type:'pattern',pattern:'solid',fgColor:{argb:bk.level==='bad'?'FFFDE2DE':'FFFFF3D1'}};
    s.getRow(R).height=33;
    tot.Q+=it.ou;tot.R+=bas;tot.U+=it.kv;tot.W+=jk;tot.X+=jm;tot.AG+=ag;tot.AH+=tax;tot.AI+=it.qv;tot.AJ+=al;tot.AK+=thp;tot.AL+=mf;tot.AM+=ppn;tot.AN+=pph;tot.AO+=ag+mf+ppn+pph});
  s.mergeCells(`A${TR}:J${TR}`);s.getCell('A'+TR).value='TOTAL';
  for(let c=1;c<=42;c++){const z=s.getCell(TR,c);z.font=seaFN(12,true);z.border=SEA_BD;z.alignment={horizontal:c===1?'right':'center',vertical:'middle'};z.numFmt=NUM}
  for(const L of ['Q','R','S','T','U','V','W','X','Y','Z','AA','AB','AC','AD','AE','AF','AG','AH','AI','AJ','AK','AL','AM','AN','AO'])s.getCell(L+TR).value={formula:`SUM(${L}${F0}:${L}${FL})`,result:tot[L]||0};
  s.getCell('Q'+TR).numFmt='0';s.getRow(TR).height=27;
  const W=[4.4,18.4,27.6,10,18,22,10,18,9,9,12,11.7,10,10,10.8,10,9.2,13.5,10,13,13,12,11,11,9,9,9,9,9,9,9,9,15.5,13,13,13,15.5,15.5,13.6,13,17.8,40];
  for(let i=1;i<=42;i++)s.getColumn(i).width=W[i-1]||11;
  const SG=TR+4;s.getCell('C'+SG).value='Dibuat Oleh,';s.getCell('AM'+SG).value='Mengetahui,';s.getCell('C'+(SG+5)).value=k.dibuat;s.getCell('C'+(SG+6)).value=k.dibuatJab;s.getCell('AM'+(SG+5)).value=(k.tahu||'').trim();s.getCell('AM'+(SG+6)).value=k.tahuJab;
  for(const z of ['C'+SG,'AM'+SG,'C'+(SG+5),'C'+(SG+6),'AM'+(SG+5),'AM'+(SG+6)]){s.getCell(z).font=seaFN(11,true,(z==='C'+(SG+5)||z==='AM'+(SG+5))?{underline:'single'}:{});s.getCell(z).alignment={horizontal:'center'}}
  if(sigIds){try{s.addImage(sigIds[0],{tl:{col:2.15,row:SG-0.9},ext:{width:112,height:110}});s.addImage(sigIds[1],{tl:{col:38.05,row:SG-0.7},ext:{width:92,height:75}})}catch(er){console.error('ttd',er)}}
  s.pageSetup={paperSize:9,orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0};
  return {name,TR,tot,first:F0,last:FL};
}
function rsPeakSheet(wb,name,A,j,sigIds,x,k){
  const items=A.items.filter(i=>i.hp[j]>0),p=A.pk.ps[j],q="'"+A.name+"'!",mn=MON(),yr=YR(),s=wb.addWorksheet(name,{views:[{state:'frozen',xSplit:3,ySplit:7,zoomScale:80}]});
  s.getCell('A1').value=k.judul;s.getCell('A2').value=k.persh;s.getCell('A3').value=`PEAKSEASON ${p.label||''} TANGGAL ${p.from}-${p.to} ${mn} ${yr}`;s.getCell('A4').value='KODE AREA: '+k.kode;
  ['A1','A2','A3'].forEach(z=>{s.getCell(z).font=seaFN(16,true);s.getCell(z).alignment={horizontal:'left',vertical:'middle'}});s.getCell('A4').font=seaFN(11,true);[1,2,3].forEach(r=>s.getRow(r).height=26.25);
  const H=['NO','Employee ID','Name','Employee Type','Personal ID (KTP)','TAX STATUS','TAX RATE (TER)','POSITION','PLACEMENT','JOIN DATE','RESIGN DATE','DAILY FEE PEAKSEASON','STANDART HARI KERJA','TOTAL HARI KERJA PEAKSEASON','TOTAL BASIC SALARY ATTENDANCE','OVERTIME','TUNJANGAN (FIXED ALLOWANCE)','ADDITIONAL INCENTIVE','EQUIPMENT/UNIFORM'];
  H.forEach((h,i)=>{s.mergeCells(6,i+1,7,i+1);s.getCell(6,i+1).value=h});
  s.mergeCells('T6:Y6');s.getCell('T6').value='BPJS KETENAGAKERJAAN\n(BPU/PU) *IF ANY';
  ['JKK','JKM','JHT COMPANY','JHT EMPLOYEE','JP COMPANY','JP EMPLOYEE'].forEach((h,i)=>s.getCell(7,20+i).value=h);
  s.mergeCells('Z6:AA6');s.getCell('Z6').value='BPJS KESEHATAN *IF ANY';
  [['AB','INSURANCE'],['AC','DEDUCTION (BEFORE TAX)'],['AD','SUB TOTAL'],['AE','PPh 21'],['AF','DEDUCTION (AFTER TAX)'],['AG','SALARY HOLD'],['AH','TAKE HOME PAY'],['AI',`MANAGEMENT FEE ${x.fee}%`],['AJ','PPN'],['AK','Pph 23'],['AL','TOTAL PENGHASILAN'],['AM','KETERANGAN']].forEach(([L,h])=>{s.mergeCells(L+'6:'+L+'7');s.getCell(L+'6').value=h});
  for(let r=6;r<=7;r++)for(let c=1;c<=39;c++){const z=s.getCell(r,c);z.font=seaFN(11,true);z.border=SEA_BD;z.alignment={horizontal:'center',vertical:'middle',wrapText:true}}
  s.getRow(6).height=41.5;s.getRow(7).height=40;
  const NUM='_-* #,##0_-;\\-* #,##0_-;_-* "-"_-;_-@_-',ACC='_(* #,##0_);_(* \\(#,##0\\);_(* "-"??_);_(@_)',DTF='[$-409]d\\-mmm\\-yy;@',F0=8,n=items.length,FL=F0+Math.max(n,1)-1,TR=FL+1;
  const look=(col,R)=>`INDEX(${q}$${colL(col)}:$${colL(col)},MATCH($B${R},${q}$C:$C,0))`,cl=A.col,tot={N:0,O:0,AD:0,AE:0,AH:0,AI:0,AJ:0,AK:0,AL:0};
  items.forEach((it,i)=>{const R=F0+i,AR_=A.first+A.items.indexOf(it),m=it.m,ptkp=m.ptkp||'TK/0',hk=it.hp[j],fee=it.fee+p.delta,bas=fee*hk,ter=kxTer(ptkp,bas),tax=bas*ter,thp=bas-tax,mf=bas*x.fee/100,ppn=mf*x.ppn/100,pph=-mf*x.pph/100;
    (it.pp||(it.pp=[]))[j]={bas,tax,thp};
    const set=(col,v,o)=>{const z=s.getCell(col+R);z.value=v;z.border=SEA_BD;z.font=seaFN(11);z.alignment={horizontal:'center',vertical:'middle'};if(o)Object.assign(z,o);return z};
    set('A',i+1);set('B',{formula:`E${R}`,result:String(m.nik)},{alignment:{vertical:'middle',horizontal:'left'}});
    set('C',{formula:`${q}D${AR_}`,result:m.nama},{font:seaFN(10),alignment:{vertical:'middle',wrapText:true,horizontal:'left'}});
    set('D','REGULER',{font:seaFN(10)});set('E',{formula:`${q}C${AR_}`,result:String(m.nik)},{numFmt:'@',font:seaFN(10)});
    set('F',ptkp,{font:seaFN(10)});set('G',{formula:`VLOOKUP($F${R},'Pegawai Tetap'!$S$8:$T$15,2,0)`,result:KX_MAP[ptkp]||'A'},{font:seaFN(10)});
    set('H','BONGKAR  MUAT',{font:seaFN(10)});set('I',RK(),{font:seaFN(10)});set('J',{formula:`IF(${q}E${AR_}="","",${q}E${AR_})`,result:m.doj?utcDate(m.doj):''},{numFmt:DTF});set('K','',{numFmt:DTF});
    set('L',{formula:`${look(cl.fee,R)}+${q}$${colL(cl.per[j].cost)}$2`,result:fee},{numFmt:ACC,alignment:{horizontal:'right',vertical:'middle'}});set('M',k.std);
    set('N',{formula:look(cl.per[j].hk,R),result:hk},{numFmt:'0'});set('O',{formula:`L${R}*N${R}`,result:bas},{numFmt:NUM});
    for(const c of ['P','Q','R','S','T','U','V','W','X','Y','Z','AA','AB','AC','AF','AG'])set(c,null,{numFmt:NUM});
    set('AD',{formula:`SUM(O${R}:S${R})+(T${R}+U${R}+Z${R}+AB${R}-AC${R})`,result:bas},{numFmt:NUM});
    set('AE',{formula:`IFERROR(IF($G${R}="A",VLOOKUP($AD${R},'Pegawai Tetap'!$B$8:$E$51,4,TRUE),IF($G${R}="B",VLOOKUP($AD${R},'Pegawai Tetap'!$H$8:$K$47,4,TRUE),IF($G${R}="C",VLOOKUP($AD${R},'Pegawai Tetap'!$N$8:$Q$47,4,TRUE),""))),"")*$AD${R}`,result:tax},{numFmt:NUM});
    set('AH',{formula:`SUBTOTAL(109,O${R}:R${R})-(AE${R}+AF${R}+AG${R}+W${R}+Y${R}+AA${R})`,result:thp},{numFmt:NUM,font:seaFN(11,true)});
    set('AI',{formula:`AD${R}*${x.fee}%`,result:mf},{numFmt:ACC});set('AJ',{formula:`AI${R}*${x.ppn}%`,result:ppn},{numFmt:ACC});set('AK',{formula:`-AI${R}*${x.pph}%`,result:pph},{numFmt:ACC});
    set('AL',{formula:`+AD${R}+AI${R}+AJ${R}+AK${R}`,result:bas+mf+ppn+pph},{numFmt:NUM});
    set('AM',`PEAKSEASON ${p.from}-${p.to}`,{font:seaFN(9),alignment:{horizontal:'left',vertical:'middle'}});
    s.getRow(R).height=26;
    tot.N+=hk;tot.O+=bas;tot.AD+=bas;tot.AE+=tax;tot.AH+=thp;tot.AI+=mf;tot.AJ+=ppn;tot.AK+=pph;tot.AL+=bas+mf+ppn+pph});
  s.mergeCells(`A${TR}:K${TR}`);s.getCell('A'+TR).value='TOTAL';
  for(let c=1;c<=39;c++){const z=s.getCell(TR,c);z.font=seaFN(12,true);z.border=SEA_BD;z.alignment={horizontal:c===1?'right':'center',vertical:'middle'};z.numFmt=NUM}
  for(const L of ['N','O','P','Q','R','S','T','U','V','W','X','Y','Z','AA','AB','AC','AD','AE','AF','AG','AH','AI','AJ','AK','AL'])s.getCell(L+TR).value={formula:`SUM(${L}${F0}:${L}${FL})`,result:tot[L]||0};
  s.getCell('N'+TR).numFmt='0';s.getRow(TR).height=27;
  const W=[5,19,30,13,19,10,10,16,13,12,10,14,10,14,16,10,12,12,12,10,10,10,10,10,10,10,10,10,10,15,13,13,13,15,15,15,15.5,14,28];
  for(let c=1;c<=39;c++)s.getColumn(c).width=W[c-1]||11;
  const SG=TR+4;s.getCell('C'+SG).value='Dibuat Oleh,';s.getCell('AL'+SG).value='Mengetahui,';s.getCell('C'+(SG+5)).value=k.dibuat;s.getCell('C'+(SG+6)).value=k.dibuatJab;s.getCell('AL'+(SG+5)).value=(k.tahu||'').trim();s.getCell('AL'+(SG+6)).value=k.tahuJab;
  for(const z of ['C'+SG,'AL'+SG,'C'+(SG+5),'C'+(SG+6),'AL'+(SG+5),'AL'+(SG+6)]){s.getCell(z).font=seaFN(11,true,(z==='C'+(SG+5)||z==='AL'+(SG+5))?{underline:'single'}:{});s.getCell(z).alignment={horizontal:'center'}}
  s.pageSetup={paperSize:9,orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0};
  return {name,TR,tot,first:F0,last:FL,n};
}
async function regSubWb(){
  await rsLoad(true);const R=S.rs,D=R.data;if(!D)throw new Error('Data karyawan reguler belum termuat.');
  const x=Object.assign({},X(),{fee:5.5,ppn:11,pph:2}),k=Object.assign({},KX(),{kode:RK(),std:18,proyek:' Project Gateway J&T Cargo Surabaya ('+RK()+')',judul:'REKAP GAJI POKOK OUTSOURCE',persh:'PT. GLOBAL YIMI CARGO',tahu:'Kukuh Amirudin ',tahuJab:'Manager Operasional'});
  const mn=MON(),Bln=MONTHS[+S.month.slice(5)-1],yr=YR(),wb=new ExcelJS.Workbook();wb.calcProperties={fullCalcOnLoad:true};
  let sigIds=null;try{sigIds=[wb.addImage({base64:KX_SIG1,extension:'png'}),wb.addImage({base64:KX_SIG2,extension:'png'})]}catch(er){console.error('ttd',er)}
  const res=[],wr=[];
  for(const sh of ['PG','ML']){
    const items=D.emps.filter(e=>e.sh===sh).map(e=>({m:e.m,days:e.days,owner:e.owner}));if(!items.length)continue;
    const pk=rsPeaks(sh),pagi=sh==='PG',an=`ABSENSI ${mn}${SHN(pagi)}`,A=rsAbsen(wb,an,items,sh,pk,D.rate[sh]),S2=rsSalary(wb,`SALARY${SHN(pagi)}`,A,sh,sigIds,x,k);
    const PS=pk.ps.map((p,j)=>rsPeakSheet(wb,`SALARY PEAKSEASON (${p.from}-${p.to})${SHN(pagi)}`,A,j,sigIds,x,k));res.push({sh,pagi,pk,A,S2,items,PS});
    if(D.memo&&pk.miss.length)wr.push(`Memo belum mencantumkan tarif reguler ${pagi?'pagi':'malam'} untuk periode ${pk.miss.map(p=>p.from+'-'+p.to).join(', ')}. Hari itu dihitung tarif biasa. Isi tarif di memo bila ada.`);
  }
  if(!res.length)throw new Error('Tidak ada absensi reguler '+RL()+' pada bulan ini.');
  /* DATA REKENING */
  const dr=wb.addWorksheet('DATA REKENING');
  dr.addRow(['NO','SHIFT','NIK KTP','NAMA','NAMA BANK','NOMOR REKENING','ATAS NAMA','STATUS REKENING','TAKE HOME PAY']);
  let n0=0;const THIN_=SEA_BD;
  for(const r of res)for(const it of r.items){n0++;const m=it.m,R0=dr.rowCount+1,bk=it.bk,sn=`'SALARY${SHN(r.pagi)}'!`;
    dr.addRow([n0,rsSea()?'REGULER':(r.pagi?'PAGI':'MALAM'),String(m.nik),m.nama,bk.bank||m.bank||'',bk.rek||m.rek||'',m.atas||'',bk.level==='ok'?'SIAP DIPROSES':bk.bad.concat(bk.warn).join('; '),{formula:`INDEX(${sn}$AK:$AK,MATCH($C${R0},${sn}$B:$B,0))`+r.PS.map(P=>`+IFERROR(INDEX('${P.name}'!$AH:$AH,MATCH($C${R0},'${P.name}'!$B:$B,0)),0)`).join(''),result:it.thp+(it.pp||[]).reduce((a,z)=>a+(z?z.thp:0),0)}]);
    if(bk.level!=='ok')for(let c=1;c<=9;c++)dr.getRow(R0).getCell(c).fill={type:'pattern',pattern:'solid',fgColor:{argb:bk.level==='bad'?'FFFDE2DE':'FFFFF3D1'}};
    if(it.ag!==undefined&&!it.owner)wr.push(`${m.nama} (NIK ${m.nik}) hadir di pagi dan malam. KPI dan denda QC hanya dipotong di shift dengan HK terbanyak.`)}
  for(let c=1;c<=9;c++){const z=dr.getRow(1).getCell(c);z.font=seaFN(11,true);z.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFD9D9D9'}};z.border=SEA_BD;z.alignment={horizontal:'center',vertical:'middle',wrapText:true}}
  [5,10,20,34,13,22,32,60,16].forEach((w,i)=>dr.getColumn(i+1).width=w);for(const c of [3,6])dr.getColumn(c).numFmt='@';dr.getColumn(9).numFmt='#,##0';dr.views=[{state:'frozen',ySplit:1}];
  const rtot=dr.rowCount+1;dr.getCell('H'+rtot).value='TOTAL';dr.getCell('I'+rtot).value={formula:`SUM(I2:I${rtot-1})`,result:res.reduce((s,r)=>s+r.items.reduce((a,i)=>a+i.thp+(i.pp||[]).reduce((b,z)=>b+(z?z.thp:0),0),0),0)};dr.getCell('I'+rtot).font=seaFN(11,true);dr.getCell('H'+rtot).font=seaFN(11,true);
  /* INVOICE */
  const v=wb.addWorksheet('INVOICE'),T=(sz,b,o)=>Object.assign({name:'Times New Roman',size:sz,bold:!!b},o||{}),AC2='_(* #,##0_);_(* \\(#,##0\\);_(* "-"??_);_(@_)';
  v.getColumn(1).width=12.5;v.getColumn(2).width=81.7;v.getColumn(3).width=16;v.getColumn(4).width=11;
  v.mergeCells('A1:C1');v.getCell('A1').value='INVOICE';v.getCell('A1').font=T(20,true);v.getCell('A1').alignment={horizontal:'center'};v.getRow(1).height=25;
  v.getCell('A3').value='No. Invoice';v.getCell('B3').value=': '+k.noInv;v.getCell('A4').value='Tanggal';v.getCell('B4').value=': '+k.tglInv;for(const z of ['A3','B3','A4','B4'])v.getCell(z).font=T(12);
  v.getCell('A6').value='Kepada Yth :';[k.kpd1,k.kpd2,k.kpd3,k.kpd4].forEach((t,i)=>{if(t)v.getCell('B'+(6+i)).value=t});for(const z of ['A6','B6','B7','B8','B9'])v.getCell(z).font=T(12,true);
  ['NO.','KETERANGAN','JUMLAH (Rp)'].forEach((h,i)=>{const z=v.getCell(11,i+1);z.value=h;z.font=T(10,true);z.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFD8D8D8'}};z.border=SEA_BD;z.alignment={horizontal:'center',vertical:'middle',wrapText:true}});v.getRow(11).height=26;
  v.getCell('B12').value=k.proyek;v.getCell('B12').font=T(10,true);
  let r0=13,no=0;const refs=[];let base=0;
  const put=(r,no2,text,f,val)=>{if(no2){v.getCell('A'+r).value=no2;v.getCell('A'+r).alignment={vertical:'middle',horizontal:'center'}}v.getCell('B'+r).value=text;if(f){v.getCell('C'+r).value={formula:f,result:val};v.getCell('C'+r).numFmt=AC2}for(const c2 of ['A','B','C'])v.getCell(c2+r).font=T(12)};
  for(const r of res){const sn=`'${r.A.name}'!`,sh=rsSea()?'':(r.pagi?' Pagi':' Malam'),TRr=r.A.TR,c=r.A.col;
    put(r0,++no,`Reimbursement Man Power Bongkar Muat${sh} (Reguler ) Periode ${Bln} ${yr}`);r0++;
    const oc=r.items.reduce((s,i)=>s+i.fee*i.ou,0);put(r0,0,`Biaya Tenaga Kerja Bongkar Muat ${k.kode}${r.pk.ps.length?' (di luar peakseason)':' '}`,`${sn}${colL(c.outC)}${TRr}`,oc);refs.push('C'+r0);base+=oc;r0++;
    r.pk.ps.forEach((p,j)=>{const pv=r.items.reduce((s,i)=>s+(i.fee+p.delta)*i.hp[j],0);put(r0,0,`Biaya Tenaga Kerja Bongkar Muat ${k.kode}${sh} ${p.label} (${p.from}-${p.to} ${Bln})`,`'${r.PS[j].name}'!O${r.PS[j].TR}`,pv);refs.push('C'+r0);base+=pv;r0++})}
  const sP=res.map(r=>`'SALARY${SHN(r.pagi)}'!`),sum=(col,key)=>({f:sP.map(p=>`${p}${col}${res[sP.indexOf(p)].S2.TR}`).join('+'),v:res.reduce((s,r)=>s+r.S2.tot[key||col],0)});
  const L2=[['BPJS Ketenagakerjaan Processing (JKK )','W'],['BPJS Ketenagakerjaan Processing (JKM)','X'],['Allowace','U'],['Deduction','AF']];
  for(const [t,col] of L2){const o=sum(col);const sg=col==='AF'?-1:1;put(r0,++no,t,o.f,o.v);refs.push((sg<0?'-':'')+'C'+r0);base+=sg*o.v;r0++}
  const feeR=r0,fee=base*x.fee/100,ppn=fee*x.ppn/100,pph=-fee*x.pph/100,sub=base+fee,tot=sub+ppn+pph;
  const sumRef=refs.map((z,i)=>i?(z[0]==='-'?z:'+'+z):z).join('');
  put(feeR,++no,`Management Fee ${x.fee}%`,`(${sumRef})*${x.fee}%`,fee);
  const subR=feeR+2,ppnR=subR+1,pphR=subR+2,terR=subR+4;
  v.getCell('B'+subR).value='Subtotal';v.getCell('C'+subR).value={formula:`${refs.map(z=>z[0]==='-'?z:'+'+z).join('').replace(/^\+/,'')}+C${feeR}`,result:sub};v.getCell('B'+subR).font=T(12,true);v.getCell('C'+subR).font=T(12,true);v.getCell('B'+subR).alignment={horizontal:'center'};v.getCell('C'+subR).numFmt=AC2;
  put(ppnR,++no,'PPN',`C${feeR}*${x.ppn}%`,ppn);put(pphR,++no,'PPh 23 ',`C${feeR}*-${x.pph}%`,pph);v.getCell('C'+pphR).font=T(12,false,{color:{argb:'FFFF0000'}});
  v.mergeCells(`A${terR}:A${terR+1}`);v.mergeCells(`B${terR}:B${terR+1}`);v.mergeCells(`C${terR}:C${terR+1}`);
  v.getCell('A'+terR).value='Terbilang :';v.getCell('B'+terR).value='# '+terbilang(Math.round(tot))+' rupiah #';v.getCell('C'+terR).value={formula:`C${subR}+C${ppnR}+C${pphR}`,result:tot};
  v.getCell('A'+terR).font=T(11,true,{italic:true});v.getCell('A'+terR).alignment={horizontal:'left',vertical:'top',wrapText:true};v.getCell('B'+terR).font=T(11,true,{italic:true});v.getCell('B'+terR).alignment={horizontal:'left',vertical:'middle',wrapText:true};
  v.getCell('C'+terR).font=T(12,true);v.getCell('C'+terR).alignment={vertical:'middle',wrapText:true};v.getCell('C'+terR).numFmt=AC2;
  for(let r=12;r<=terR-2;r++)for(const c2 of [1,3]){v.getCell(r,c2).border={left:{style:'thin'},right:{style:'thin'}}}
  for(const c2 of [1,2,3]){v.getCell(subR,c2).border=SEA_BD;for(const r of [terR,terR+1])v.getCell(r,c2).border=SEA_BD}
  const cr=terR+4;v.getCell('A'+cr).value='Catatan  :';v.getCell('A'+cr).font=T(11,true);
  [[cr+1,'Pembayaran bisa di transfer ke rekening atas nama :'],[cr+2,k.rekAtas],[cr+3,k.rekBank],[cr+4,'A/N '+k.rekNo],[cr+7,'Mohon di cantumkan no invoice pada saat pembayaran '],[cr+8,`dan diemail ke :${k.email} atau Wa: ${k.wa}`]].forEach(([r,t])=>{v.getCell('B'+r).value=t;v.getCell('B'+r).font=T(11,true)});
  v.getCell('B'+(cr+11)).value=k.perTtd;v.getCell('B'+(cr+11)).font=seaFN(11);v.getCell('B'+(cr+16)).value=k.dirut;v.getCell('B'+(cr+16)).font=T(12,true,{underline:'single'});v.getCell('B'+(cr+17)).value=k.dirutJab;v.getCell('B'+(cr+17)).font=T(12);
  v.pageSetup={paperSize:9,orientation:'portrait',fitToPage:true,fitToWidth:1,fitToHeight:1};
  /* CEK silang */
  const ck=wb.addWorksheet('CEK'),cr1=[['PEMERIKSAAN SILANG (harus selisih 0)',''],['',''],['Jumlah baris invoice sebelum fee (C13 s/d sebelum Management Fee)',{formula:`${sumRef.replace(/^-/,'-')}`,result:base}]];
  let tr=5;ck.getCell('A1').value='PEMERIKSAAN SILANG (selisih harus 0)';ck.getCell('A1').font=seaFN(12,true);
  const rowsCk=[['Total SUB TOTAL gaji (SALARY kolom AG + SALARY PEAKSEASON kolom AD) semua shift',res.map(r=>[`'SALARY${SHN(r.pagi)}'!AG${r.S2.TR}`,...r.PS.map(P=>`'${P.name}'!AD${P.TR}`)].join('+')).join('+'),res.reduce((s,r)=>s+r.S2.tot.AG+r.PS.reduce((a,P)=>a+P.tot.AD,0),0)],
    ['Total invoice sebelum Management Fee',`${sumRef}`,base]];
  ck.getCell('A3').value='Keterangan';ck.getCell('B3').value='Nilai';ck.getCell('A3').font=seaFN(11,true);ck.getCell('B3').font=seaFN(11,true);
  rowsCk.forEach(([t,f,val],i)=>{ck.getCell('A'+(4+i)).value=t;ck.getCell('B'+(4+i)).value={formula:f.replace(/C(\d+)/g,"INVOICE!C$1"),result:val};ck.getCell('B'+(4+i)).numFmt='#,##0'});
  ck.getCell('A6').value='SELISIH (gaji vs invoice)';ck.getCell('B6').value={formula:'B4-B5',result:res.reduce((s,r)=>s+r.S2.tot.AG+r.PS.reduce((a,P)=>a+P.tot.AD,0),0)-base};ck.getCell('B6').numFmt='#,##0';ck.getCell('A6').font=seaFN(11,true);ck.getCell('B6').font=seaFN(11,true);
  ck.getCell('A8').value='Total HK semua shift (SALARY + SALARY PEAKSEASON)';ck.getCell('B8').value={formula:res.map(r=>[`'SALARY${SHN(r.pagi)}'!Q${r.S2.TR}`,...r.PS.map(P=>`'${P.name}'!N${P.TR}`)].join('+')).join('+'),result:res.reduce((s,r)=>s+r.S2.tot.Q+r.PS.reduce((a,P)=>a+P.tot.N,0),0)};
  ck.getCell('A9').value='Total HK di ABSENSI';ck.getCell('B9').value={formula:res.map(r=>`'${r.A.name}'!${colL(r.A.col.tot)}${r.A.TR}`).join('+'),result:res.reduce((s,r)=>s+r.items.reduce((a,i)=>a+i.tl,0),0)};
  ck.getCell('A10').value='SELISIH HK';ck.getCell('B10').value={formula:'B8-B9',result:0};ck.getCell('A10').font=seaFN(11,true);
  ck.getColumn(1).width=70;ck.getColumn(2).width=20;
  /* PERINGATAN */
  const pw=wb.addWorksheet('PERINGATAN');pw.addRow(['NO','CATATAN']);
  const W2=[...wr];
  if(D.memo){for(const [sh,rk,pk2,nm] of [['ML','regMalam','phlMalam','malam'],['PG','regPagi','phlPagi','pagi']])for(const p of D.memo.periods){const b=D.memo.base||{},dr=(+p[rk]||0)-(+b[rk]||0),dp=(+p[pk2]||0)-(+b[pk2]||0);if((+p[rk]||0)>0&&(+p[pk2]||0)>0&&dr!==dp&&res.some(r=>r.items.some(i=>i.phl)))W2.push(`Memo ${nm} periode ${p.from}-${p.to}: tambahan fee PHL (${dp}) berbeda dari reguler (${dr}). Karyawan yang digaji tarif PHL tetap memakai tambahan reguler. Sesuaikan manual bila perlu.`)}}
  const q=R.doc.qc;if(!(+q.per>0))W2.push('Denda QC per orang belum diisi, potongan denda QC = 0.');
  const eligN=D.emps.filter(e=>e.owner&&rsEligible(e)).length;if(+q.pax&&+q.pax!==eligN)W2.push(`Kena denda QC di sistem ${eligN} orang, di PIC ${q.pax} orang. Periksa DOJ.`);
  if(res.some(r=>r.PS.length))W2.push('Sesuai payroll Oktober: sheet SALARY hanya berisi HK di luar peakseason, HK peakseason ada di sheet SALARY PEAKSEASON (tarif harian = fee + tambahan memo). PPh21 dihitung per sheet. KPI, BPJS, denda QC dan denda alfa hanya di SALARY. THP total per orang ada di DATA REKENING.');
  if(!Object.keys(R.doc.kpi).length)W2.push('KPI belum diunggah dari PIC: kolom KPI = 0.');
  const bad=res.reduce((s,r)=>s+r.items.filter(i=>i.bk.level==='bad').length,0);if(bad)W2.push(`${bad} karyawan rekeningnya belum siap diproses (merah di DATA REKENING). Lengkapi sebelum transfer.`);
  const lowHk=res.reduce((s,r)=>s+r.items.filter(i=>i.phl).length,0);if(lowHk)W2.push(`${lowHk} karyawan HK di bawah minimal (18, atau 7 untuk yang naik tgl 21) sehingga digaji tarif PHL (lihat kolom KETERANGAN di SALARY).`);
  const noDoj=res.reduce((s,r)=>s+r.items.filter(i=>!i.m.doj).length,0);if(noDoj)W2.push(`${noDoj} karyawan DOJ kosong: tidak dikenai denda QC.`);
  const kn=Object.keys(R.doc.kpi).filter(n=>!D.emps.some(e=>e.m.nik===n));if(kn.length)W2.push(`${kn.length} NIK punya KPI tetapi tidak ada absensi reguler bulan ini (KPI tidak dibayarkan).`);
  const fo=Object.keys(R.doc.man).filter(n=>R.doc.man[n].fee).length;if(fo)W2.push(`${fo} karyawan memakai fee harian khusus (bukan tarif standar).`);
  const picN=Object.keys(R.doc.man).filter(n=>R.doc.man[n].pic!=null).length;W2.push(picN?`HK PIC terisi untuk ${picN} karyawan. Selisih merah di kolom SELISIH pada ABSENSI.`:'HK PIC mitra belum diisi: isi kolom kuning pada sheet ABSENSI untuk mencocokkan dengan admin.');
  if(!W2.length)W2.push('Tidak ada peringatan.');
  W2.forEach((t,i)=>pw.addRow([i+1,t]));pw.getColumn(1).width=6;pw.getColumn(2).width=120;for(let r=1;r<=pw.rowCount;r++){pw.getCell(r,2).alignment={wrapText:true,vertical:'middle'};pw.getCell(r,1).border=SEA_BD;pw.getCell(r,2).border=SEA_BD}pw.getRow(1).font=seaFN(11,true);
  seaTerSheet(wb);
  return wb;
}
window.__regSubWb=regSubWb;window.__rsDbg={load:rsLoad,peaks:rsPeaks,S:()=>S.rs,fee:rsFee,X:X,parse:rsParseKpi,match:rsMatchKpi};
{const _dd3=doDownload;doDownload=async function(kind){
  if(kind!=='regSub')return _dd3(kind);
  if(!window.ExcelJS||!DL){toast('Unduhan belum tersedia di tampilan ini.');return}
  S.busy='dl';render();
  try{const wb=await regSubWb(),buf=await wb.xlsx.writeBuffer(),name=`PAYROLL REGULER ${RL()} Periode ${MON()} ${YR()}.xlsx`;S.busy='';render();await DL.save({filename:name,data:new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})});toast('File siap: '+name)}
  catch(e){S.busy='';render();if(!e||e.code!=='declined')toast('Gagal membuat payroll reguler: '+(e&&e.message||e))}}}


  const _bw2 = buildWorkbook;
  buildWorkbook = function (k, a) {
    return k === "rekKer" ? kerRekap() : k === "ker" ? kerFull2() : k === "phl" && isSea() ? seaFull() : _bw2(k, a);
  };
  function payeeSheet(wb, kind) {
    const tp = /ker/i.test(kind) ? "KERNET" : /phl/i.test(kind) ? "PHL" : "REGULER";
    const mx = buildMatrix(S.month, tp, S.master, S.docs[S.month], { all: S.showAll }),
      rows = mx.rows
        .filter((r) => r.total > 0)
        .slice()
        .sort((a, b) => a.m.nama.localeCompare(b.m.nama));
    const ws = wb.addWorksheet("DATA PEMBAYARAN");
    ws.addRow(["NO", "NIK KTP", "NAMA", "NO HP", "BANK", "NO REKENING", "PEMILIK REKENING", "STATUS REKENING", "HARI HADIR"]);
    styleHead(ws.getRow(1), 1, 9);
    rows.forEach((r, i) => {
      const m = r.m,
        b = bkInfo(m.nik, m.tipe),
        c = bankCheck(b, m.nama);
      ws.addRow([
        i + 1,
        m.nik,
        m.nama,
        m.hp || "",
        c.bank || "",
        c.rek || "",
        b.atas || "",
        c.level === "ok" ? "SIAP DIPROSES" : c.bad.concat(c.warn).join("; "),
        r.total,
      ]);
      if (c.level !== "ok")
        for (let k = 1; k <= 9; k++)
          ws.getRow(i + 2).getCell(k).fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: c.level === "bad" ? "FFFDE2DE" : "FFFFF3D1" },
          };
    });
    [5, 19, 32, 16, 12, 22, 32, 60, 11].forEach((w, i) => {
      ws.getColumn(i + 1).width = w;
    });
    for (const k of [2, 4, 6]) ws.getColumn(k).numFmt = "@";
    ws.views = [{ state: "frozen", ySplit: 1 }];
  }
  const _bw3 = buildWorkbook;
  buildWorkbook = function (k, a) {
    const wb = _bw3(k, a);
    try {
      payeeSheet(wb, k);
    } catch (e) {
      console.error(e);
    }
    return wb;
  };
  document.addEventListener(
    "click",
    async (ev) => {
      const b = ev.target.closest("[data-ok]");
      if (!b) return;
      const w = WL[+b.dataset.ok],
        mm = w && w.t.match(/^Nama kembar NIK beda: (.*)\. Kemungkinan/);
      if (!mm) return;
      try {
        const c = clone(S.cfg);
        c.okNama = [...new Set([...(c.okNama || []), normName(mm[1])])];
        await save("config", "tarif", c);
        S.cfg = c;
        toast("Dicatat: " + mm[1] + " adalah orang yang berbeda.");
      } catch (er) {
        toast("Gagal menyimpan: " + ((er && er.message) || er));
      }
      render();
    },
    true,
  );
  /* kernet: gaji & invoice sederhana (hari x tarif) */
  const calcKer = () => {
    const x = X(),
      c = S.cfg.ker || DEF_CFG.ker,
      mx = buildMatrix(S.month, "KERNET", S.master, mDoc()),
      rows = mx.rows.filter((r) => r.total > 0).map((r) => ({ m: r.m, hk: r.total, up: r.total * c.upah }));
    return finish({ x, rows, hk: mx.total, base: mx.total * c.tarif }, x);
  };
  const _vg = viewGaji;
  viewGaji = function () {
    const K = calcKer();
    S._bkK = K.rows.map((r) => r.m);
    return (
      _vg() +
      `<section class="card"><h2>Salary kernet ${chipTipe("KERNET")}</h2>${bkBar("KERNET")}${K.rows.length ? `<div class="tw tall"><table class="t"><thead><tr>${BK_HEAD.map((x) => `<th>${x}</th>`).join("")}<th class="num">HK</th><th class="num">Upah</th></tr></thead><tbody>${K.rows.map((r) => `${bkRow(r.m)}<td class="num">${r.hk}</td><td class="num">${nf(r.up)}</td></tr>`).join("")}</tbody><tfoot><tr><td><b>Jumlah</b></td><td></td><td></td><td></td><td></td><td></td><td class="num">${nf(K.hk)}</td><td class="num"><b>${nf(sumA(K.rows, "up"))}</b></td></tr></tfoot></table></div>` : '<p class="muted">Belum ada absen kernet.</p>'}</section>`
    );
  };
  const _vi = viewInvoice;
  viewInvoice = function () {
    const K = calcKer();
    return (
      _vi() +
      (K.hk ? invBox("Invoice Kernet, " + mLabel(S.month), [["Biaya tenaga kerja kernet (" + nf(K.hk) + " orang-hari)", K.base]], K) : "")
    );
  };
  /* jenis massal untuk karyawan baru */
  const P1 = renderPreview;
  renderPreview = function () {
    P1.apply(this, arguments);
    const h = [...document.querySelectorAll("#preview h2")].find((x) => x.textContent.startsWith("Karyawan baru"));
    if (h && !gi("bulkTipe")) {
      const d = document.createElement("div");
      d.className = "row gap wrapr";
      d.style.margin = "8px 0";
      d.innerHTML =
        '<b>Jenis untuk semua yang belum dipilih:</b><select id="bulkTipe"><option value="">\u2014 pilih \u2014</option><option value="REGULER">REGULER</option><option value="PHL">PHL</option><option value="KERNET">KERNET</option></select>';
      h.after(d);
    }
  };
  document.addEventListener("change", (e) => {
    if (e.target.id !== "bulkTipe" || !e.target.value) return;
    currentResolve()
      .items.filter((i) => i.status === "baru" && !i.tipe)
      .forEach((i) => {
        i.row.tipeNew = e.target.value;
      });
    renderPreview();
    toast("Jenis diisi untuk semua karyawan baru yang belum dipilih. Periksa lagi sebelum menyimpan.");
  });
  /* V59: dari GW.html */
/* popup pilihan absensi: semua kotak (termasuk kosong) bisa diisi H / I / A / T / R */
const ST_LBL={H:'Hadir',I:'Izin',A:'Alfa',T:'Tidak masuk',R:'Resign'};
cycle=function(nik,d,tipe){
  const c=document.querySelector(`[data-act="cyc"][data-nik="${nik}"][data-d="${d}"]`)||document.body,r=c.getBoundingClientRect(),tp=tipe||c.dataset.tipe||S.rekapTipe,tc=tcode(tp),m=S.month,dd=pad(d);
  const doc0=S.docs[m]||{days:{}},arr0=(doc0.days&&doc0.days[dd])||[],ent=arr0.find(e=>e[0]===nik&&e[2]===tc),cur=ent?((doc0.ov&&doc0.ov[nik+'|'+dd])||'H'):'',who=(S.master.find(x=>x.nik===nik&&x.tipe===tp)||S.master.find(x=>x.nik===nik)||{}).nama||nik;
  let p=gi('pp');if(p)p.remove();p=document.createElement('div');p.id='pp';
  p.style.cssText=`position:fixed;z-index:70;left:${Math.max(8,Math.min(r.left,innerWidth-350))}px;top:${Math.min(r.bottom+4,innerHeight-120)}px;max-width:340px;background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:10px;box-shadow:0 4px 18px #0004`;
  const btn=(v,l,cl)=>`<button class="btn ${cur===v?'primary':'ghost'}" data-pp="${v}" style="${cl||''}">${l}</button>`;
  p.innerHTML=`<div class="small muted" style="margin-bottom:6px"><b style="color:var(--ink)">${esc(who)}</b> · tanggal ${d} ${esc(MONTHS[+m.slice(5)-1])}${ent?'':' · <i>belum ada data</i>'}</div><div style="display:flex;gap:6px;flex-wrap:wrap">${['H','I','A','T','R'].map(v=>btn(v,v+' '+ST_LBL[v])).join('')}${ent&&ent[4]==='M'?btn('DEL','Kosongkan'):''}</div>`;
  p.addEventListener('click',async e=>{const b=e.target.closest('[data-pp]');if(!b)return;e.stopPropagation();const v=b.dataset.pp,doc=clone(S.docs[m]||{days:{}}),k=nik+'|'+dd;doc.days=doc.days||{};doc.ov=doc.ov||{};
    const list=(doc.days[dd]||[]).slice(),i=list.findIndex(x=>x[0]===nik&&x[2]===tc);
    if(v==='DEL'){if(i>=0&&list[i][4]==='M')list.splice(i,1);delete doc.ov[k]}
    else{if(i<0)list.push([nik,'',tc,'','M']);if(v==='H')delete doc.ov[k];else doc.ov[k]=v}
    if(list.length)doc.days[dd]=list;else delete doc.days[dd];
    p.remove();
    try{await saveDoc(doc);render()}catch(er){toast('Gagal: '+(er&&er.message||er))}});
  p.style.width='max-content';p.style.maxHeight=(innerHeight-16)+'px';p.style.overflowY='auto';p.style.boxSizing='border-box';
  document.body.appendChild(p);
  {const put=(l,t)=>{p.style.left=(l/z)+'px';p.style.top=(t/z)+'px'};let z=1;put(8,8);
   const m0=p.getBoundingClientRect();z=p.offsetWidth?m0.width/p.offsetWidth:1;if(!(z>0))z=1;
   const H=m0.height,W=m0.width;let top=r.bottom+4;if(top+H>innerHeight-8){const up=r.top-H-4;top=up>=8?up:Math.max(8,innerHeight-H-8)}
   put(Math.max(8,Math.min(r.left,innerWidth-W-8)),top);
   const q=p.getBoundingClientRect();put(Math.max(8,Math.min(q.left,innerWidth-8-q.width)),Math.max(8,Math.min(q.top,innerHeight-8-q.height)));p.style.maxHeight=((innerHeight-16)/z)+'px'}
  setTimeout(()=>document.addEventListener('click',ev=>{if(!p.contains(ev.target))p.remove()},{once:true}),0);
};

/* ubah nama, NIK, No. HP langsung di tabel rekap */
async function renameNik(old,nn){
  const list=clone(S.master);list.forEach(x=>{if(x.nik===old)x.nik=nn});
  const upd=[];
  for(const mo of S.months){const doc=clone((S.docs[mo])||await store.get('absen',mo)||{days:{}});let ch=false;
    for(const dd of Object.keys(doc.days||{}))for(const e of doc.days[dd])if(e[0]===old){e[0]=nn;ch=true}
    if(doc.ov)for(const k of Object.keys(doc.ov))if(k.startsWith(old+'|')){doc.ov[nn+k.slice(old.length)]=doc.ov[k];delete doc.ov[k];ch=true}
    if(doc.adj)doc.adj.forEach(a=>{if(a.nik===old){a.nik=nn;ch=true}});
    if(doc.kpi&&Object.prototype.hasOwnProperty.call(doc.kpi,old)){doc.kpi[nn]=doc.kpi[old];delete doc.kpi[old];ch=true}
    if(ch)upd.push([mo,doc])}
  for(const [mo,doc] of upd){await save('absen',mo,doc);S.docs[mo]=doc}
  await save('master','all',{list});S.master=list;
}
async function quickEdit(nik,tipe,f,val){
  const list=clone(S.master);let m=list.find(x=>x.nik===nik&&x.tipe===tipe)||list.find(x=>x.nik===nik),nn=nik;
  if(f==='nik'){nn=nikClean(val);if(!isNik(nn)){toast('NIK harus 16 digit angka.');render();return}if(nn===nik){render();return}
    const o=S.master.find(x=>x.nik===nn);if(o){toast('NIK itu sudah dipakai '+o.nama+'. Untuk menggabungkan dua NIK gunakan menu Pencocokan.');render();return}}
  try{
    if(f==='nik'){S.busy='Mengganti NIK…';render();await renameNik(nik,nn);S.busy='';render();toast('NIK diganti. Riwayat absen, denda, dan KPI ikut pindah.');return}
    if(!m){m={nik,nama:'',hp:'',tipe,doj:'',catatan:''};list.push(m)}
    if(f==='nama')m.nama=String(val).trim().toUpperCase();else if(f==='hp')m.hp=String(val).replace(/\D/g,'');
    await save('master','all',{list});S.master=list;render();toast('Tersimpan.');
  }catch(e){S.busy='';render();toast('Gagal menyimpan: '+(e&&e.message||e))}
}
document.addEventListener('click',e=>{const el=e.target.closest('[data-ed]');if(!el||el.querySelector('input'))return;
  const f=el.dataset.ed,nik=el.dataset.nik,tipe=el.dataset.tipe,m=S.master.find(x=>x.nik===nik&&x.tipe===tipe)||S.master.find(x=>x.nik===nik),cur=f==='nik'?nik:f==='nama'?(m&&m.nama)||'':(m&&m.hp)||'';
  const i=document.createElement('input');i.value=cur;i.className=f==='nama'?'':'mono';i.style.cssText='width:100%;min-width:'+(f==='nama'?'170px':'140px')+';padding:3px 6px;height:24px';i.setAttribute('aria-label',f==='nama'?'Nama':f==='nik'?'NIK':'No. HP');
  el.textContent='';el.appendChild(i);i.focus();i.select();let done=false;
  const fin=ok=>{if(done)return;done=true;if(!ok||i.value.trim()===String(cur).trim()){render();return}quickEdit(nik,tipe,f,i.value)};
  i.addEventListener('keydown',ev=>{if(ev.key==='Enter'){ev.preventDefault();fin(true)}else if(ev.key==='Escape'){fin(false)}});i.addEventListener('blur',()=>fin(true));
});


  render();
})();

;

(() => {
  const apply = (t) => {
    document.documentElement.setAttribute("data-theme", t === "dark" ? "dark" : "light");
  };
  try {
    apply(localStorage.getItem("shelter_dashboard_theme") || "light");
  } catch (e) {
    apply("light");
  }
  addEventListener("message", (e) => {
    if (e.origin === location.origin && e.data?.type === "shelter-theme") apply(e.data.theme);
  });
  try {
    parent.postMessage({ type: "shelter-theme-request" }, location.origin);
  } catch (e) {}
})();

;
/* V57 — Pustaka bersama modul GW & SCM: slip gaji (PDF/WhatsApp), file transfer bank, registri & cetak invoice.
   Dimuat di dalam iframe modul. Modul cukup menyiapkan data baris; tidak ada rumus gaji di sini. */
(function(){
 if(window.PK)return;
 const E=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
 const rp=n=>Math.round(+n||0).toLocaleString('id-ID');
 const tok=()=>{try{return sessionStorage.getItem('shelter_api_token')||parent.sessionStorage.getItem('shelter_api_token')||''}catch(e){return ''}};
 async function api(path,opt){opt=opt||{};const r=await fetch(path,Object.assign({},opt,{headers:Object.assign({'Content-Type':'application/json'},tok()?{Authorization:'Bearer '+tok()}:{})}));let b={};try{b=await r.json()}catch(e){}if(!r.ok)throw new Error(b.detail||('HTTP '+r.status));return b}
 const today=()=>{const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')};
 const dmy=v=>v?String(v).slice(0,10).split('-').reverse().join('/'):'—';
 const maskRek=r=>{r=String(r||'');return r.length>4?'•'.repeat(r.length-4)+r.slice(-4):r};
 function terbilang(n){n=Math.round(Math.abs(+n||0));const s=['','satu','dua','tiga','empat','lima','enam','tujuh','delapan','sembilan','sepuluh','sebelas'];
  const t=x=>x<12?s[x]:x<20?t(x-10)+' belas':x<100?t(Math.floor(x/10))+' puluh '+t(x%10):x<200?'seratus '+t(x-100):x<1000?t(Math.floor(x/100))+' ratus '+t(x%100):x<2000?'seribu '+t(x-1000):x<1e6?t(Math.floor(x/1000))+' ribu '+t(x%1000):x<1e9?t(Math.floor(x/1e6))+' juta '+t(x%1e6):x<1e12?t(Math.floor(x/1e9))+' miliar '+t(x%1e9):t(Math.floor(x/1e12))+' triliun '+t(x%1e12);
  return (t(n).replace(/\s+/g,' ').trim()||'nol')}
 const css=document.createElement('style');css.textContent=`
 .pk-ov{position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,.45);display:flex;align-items:flex-start;justify-content:center;padding:4vh 12px;overflow:auto}
 .pk-md{background:#fff;color:#18283e;border-radius:14px;max-width:820px;width:100%;padding:18px 20px;box-shadow:0 20px 50px rgba(0,0,0,.25);font:14px/1.5 Inter,system-ui,sans-serif}
 .pk-md h3{margin:0 0 6px;font-size:17px}.pk-md p{margin:6px 0}.pk-m{color:#687991;font-size:12.5px}
 .pk-md table{width:100%;border-collapse:collapse;font-size:12.5px}.pk-md th,.pk-md td{padding:6px 8px;border-bottom:1px solid #e1e8f1;text-align:left}.pk-md td.r,.pk-md th.r{text-align:right}
 .pk-md button,.pk-bar button{font:inherit;border:1px solid #cfd8e3;background:#f6f8fb;border-radius:8px;padding:5px 10px;cursor:pointer}.pk-md button.p,.pk-bar button.p{background:#1f6f54;border-color:#1f6f54;color:#fff}
 .pk-act{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;margin-top:12px}.pk-bar{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0}
 .pk-chip{display:inline-block;padding:1px 8px;border-radius:999px;font-size:11.5px;background:#eef2f7}.pk-chip.ok{background:#e8f5ef;color:#16835d}.pk-chip.warn{background:#fdf4e3;color:#8a5a0b}.pk-chip.bad{background:#fde8e8;color:#b42318}
 .pk-card{background:#fff;border:1px solid #e1e8f1;border-radius:12px;padding:14px 16px;margin:12px 0}.pk-card h2{margin:0 0 4px;font-size:15px}
 .pk-card table{width:100%;border-collapse:collapse;font-size:12.5px}.pk-card th,.pk-card td,.pk-md th,.pk-md td{text-align:left!important;padding:6px 8px;border-bottom:1px solid #e1e8f1;white-space:normal}.pk-card td.r,.pk-card th.r,.pk-md td.r,.pk-md th.r{text-align:right!important}
 .pk-md select,.pk-md input{font:inherit;padding:5px 8px;border:1px solid #cfd8e3;border-radius:8px}`;
 document.head.appendChild(css);
 function modal(html){const o=document.createElement('div');o.className='pk-ov';o.innerHTML=`<div class="pk-md" role="dialog" aria-modal="true">${html}</div>`;document.body.appendChild(o);
  o.addEventListener('click',e=>{if(e.target===o||e.target.closest('[data-pkx]'))o.remove()});o.addEventListener('keydown',e=>{if(e.key==='Escape')o.remove()});return o}
 function printHTML(title,body){const f=document.createElement('iframe');f.style.cssText='position:fixed;right:0;bottom:0;width:0;height:0;border:0';document.body.appendChild(f);
  const d=f.contentDocument;d.open();d.write(`<!doctype html><html><head><meta charset="utf-8"><title>${E(title)}</title><style>
  @page{size:A4;margin:14mm}body{font:11pt "Times New Roman",serif;color:#000}h1{font-size:16pt;margin:0}h2{font-size:12pt;margin:0}.pg{page-break-after:always}.pg:last-child{page-break-after:auto}
  table{width:100%;border-collapse:collapse;margin:8px 0}td,th{padding:3px 6px;vertical-align:top}.b td,.b th{border:1px solid #000}.r{text-align:right}.tot td{font-weight:bold;border-top:1.5px solid #000}
  .hd{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #000;padding-bottom:6px;margin-bottom:8px}.sm{font-size:9.5pt}.sig{display:flex;justify-content:space-between;margin-top:28px}.sig div{width:40%;text-align:center}
  </style></head><body>${body}</body></html>`);d.close();
  setTimeout(()=>{try{f.contentWindow.focus();f.contentWindow.print()}catch(e){}setTimeout(()=>f.remove(),60000)},300)}

 /* ---------- Slip gaji ---------- */
 function slipHTML(meta,r){const pend=(r.pendapatan||[]).filter(x=>x[1]),pot=(r.potongan||[]).filter(x=>x[1]);
  return `<div class="pg"><div class="hd"><div><h1>${E(meta.company||'')}</h1><div class="sm">${E(meta.project||'')}</div></div><div style="text-align:right"><h2>SLIP GAJI</h2><div class="sm">${E(meta.periode||'')}</div></div></div>
  <table><tr><td style="width:28%">Nama</td><td>: <b>${E(r.nama)}</b></td></tr>${r.nik?`<tr><td>NIK</td><td>: ${E(r.nik)}</td></tr>`:''}<tr><td>Jabatan / jenis</td><td>: ${E(r.jabatan||'')}</td></tr><tr><td>Hari hadir</td><td>: ${E(r.hadir)} hari</td></tr></table>
  <table class="b"><tr><th>Pendapatan</th><th class="r">Rp</th></tr>${pend.map(x=>`<tr><td>${E(x[0])}</td><td class="r">${rp(x[1])}</td></tr>`).join('')||'<tr><td>—</td><td class="r">0</td></tr>'}
  ${pot.length?`<tr><th>Potongan</th><th class="r">Rp</th></tr>${pot.map(x=>`<tr><td>${E(x[0])}</td><td class="r">(${rp(x[1])})</td></tr>`).join('')}`:''}
  <tr class="tot"><td>TOTAL DITERIMA</td><td class="r">${rp(r.total)}</td></tr></table>
  <p class="sm">Terbilang: <i>${E(terbilang(r.total))} rupiah</i></p>
  <p class="sm">Dibayarkan ke: ${E(r.bank||'—')} ${E(maskRek(r.rek))} a.n. ${E(r.pemilik||r.nama)}</p>
  <div class="sig"><div>Penerima<br><br><br><br>${E(r.nama)}</div><div>${E(meta.signer_title||'Dibuat oleh')}<br><br><br><br>${E(meta.signer||'')}</div></div></div>`}
 function waNumber(v){let d=String(v||'').replace(/\D/g,'');if(d.startsWith('0'))d='62'+d.slice(1);return /^62\d{8,13}$/.test(d)?d:''}
 function waLink(meta,r){const lines=[`*Slip gaji ${meta.periode||''}*`,`${meta.company||''} · ${meta.project||''}`,'',`Nama: ${r.nama}`,`Hadir: ${r.hadir} hari`,
   ...(r.pendapatan||[]).filter(x=>x[1]).map(x=>`${x[0]}: Rp ${rp(x[1])}`),...(r.potongan||[]).filter(x=>x[1]).map(x=>`${x[0]}: -Rp ${rp(x[1])}`),
   `*Total diterima: Rp ${rp(r.total)}*`,r.rek?`Ditransfer ke ${r.bank||''} ${maskRek(r.rek)}`:'','','Pesan dari bagian penggajian.'].filter(x=>x!==undefined);
  return `https://wa.me/${waNumber(r.hp)}?text=${encodeURIComponent(lines.join('\n'))}`}
 function slips(meta,rows){
  const o=modal(`<h3>Slip gaji · ${E(meta.periode||'')}</h3><p class="pk-m">${rows.length} karyawan sesuai cakupan yang dipilih. PDF: pilih "Simpan sebagai PDF" di jendela cetak. WhatsApp membuka chat dengan pesan siap kirim${rows.some(r=>!waNumber(r.hp))?' (karyawan tanpa nomor HP: pilih kontak sendiri di WhatsApp)':''}.</p>
   <div class="pk-act" style="justify-content:flex-start"><button class="p" data-all>📄 PDF semua slip</button></div>
   <div style="max-height:52vh;overflow:auto"><table><thead><tr><th>Nama</th><th class="r">Hadir</th><th class="r">Total diterima</th><th></th></tr></thead><tbody>
   ${rows.map((r,i)=>`<tr><td>${E(r.nama)}<div class="pk-m">${E(r.jabatan||'')}</div></td><td class="r">${E(r.hadir)}</td><td class="r">${rp(r.total)}</td><td style="white-space:nowrap"><button data-one="${i}">📄 PDF</button> <a href="${waLink(meta,r)}" target="_blank" rel="noopener"><button type="button">💬 WhatsApp</button></a></td></tr>`).join('')||'<tr><td colspan="4" class="pk-m">Tidak ada karyawan dengan gaji di cakupan ini.</td></tr>'}
   </tbody></table></div><div class="pk-act"><button data-pkx>Tutup</button></div>`);
  o.querySelector('[data-all]').onclick=()=>{if(rows.length)printHTML('Slip gaji '+(meta.periode||''),rows.map(r=>slipHTML(meta,r)).join(''))};
  o.querySelectorAll('[data-one]').forEach(b=>b.onclick=()=>{const r=rows[+b.dataset.one];printHTML('Slip gaji '+r.nama,slipHTML(meta,r))});
 }

 /* ---------- File transfer bank ---------- */
 const BANKS=['BCA','BRI','BNI','MANDIRI','BTN','BSI'];
 const FORMATS={umum:{label:'CSV umum — semua bank',bank:null,head:['No','Nama Karyawan','Bank','No Rekening','Nama Pemilik Rekening','Nominal','Keterangan']}};
 BANKS.forEach(b=>FORMATS[b.toLowerCase()]={label:`${b} — rekening ${b} saja`,bank:b,head:['No Rekening','Nama Pemilik Rekening','Nominal','Keterangan']});
 const normBank=b=>{b=String(b||'').toUpperCase().replace(/^BANK\s+/,'').trim();return b==='BANK MANDIRI'?'MANDIRI':b==='BSI'||b.includes('SYARIAH INDONESIA')?'BSI':b};
 const csvCell=v=>{v=String(v??'');return /[",;\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v};
 function bankFile(meta,rows){
  const o=modal(`<h3>File transfer bank · ${E(meta.periode||'')}</h3>
   <p class="pk-m">Nominal = total diterima per karyawan. Pilih format bank Anda; kolom mengikuti pola umum file upload transfer massal — <b>cocokkan dengan contoh file dari bank Anda sebelum diunggah</b> (urutan kolom bisa berbeda per layanan internet banking).</p>
   <p><label>Format <select data-f>${Object.entries(FORMATS).map(([k,f])=>`<option value="${k}">${E(f.label)}</option>`).join('')}</select></label>
   <label style="margin-left:10px">Pemisah <select data-sep><option value=",">Koma (,)</option><option value=";">Titik koma (;) — Excel Indonesia</option></select></label>
   <label style="margin-left:10px">Keterangan <input data-ket value="${E(meta.ket||'GAJI')}" maxlength="40" style="width:160px"></label></p>
   <div data-sum class="pk-m"></div><div class="pk-act"><button data-pkx>Tutup</button><button class="p" data-go>Unduh file</button></div>`);
  const q=s=>o.querySelector(s);
  const pick=()=>{const f=FORMATS[q('[data-f]').value];const ok=[],skip=[],other=[];
   rows.forEach(r=>{if(!(r.total>0))return;const rek=String(r.rek||'').replace(/\D/g,'');if(!rek||!r.bank){skip.push(r);return}if(f.bank&&normBank(r.bank)!==f.bank){other.push(r);return}ok.push({...r,rek})});return {f,ok,skip,other}};
  const sum=()=>{const {f,ok,skip,other}=pick();q('[data-sum]').innerHTML=`<b>${ok.length}</b> baris · total Rp ${rp(ok.reduce((a,r)=>a+r.total,0))}${skip.length?`<br>⚠ ${skip.length} tanpa rekening/bank (tidak ikut): ${E(skip.slice(0,8).map(r=>r.nama).join(', '))}${skip.length>8?'…':''}`:''}${other.length?`<br>${other.length} orang bank lain tidak ikut — unduh juga dengan format bank lain atau CSV umum.`:''}`};
  q('[data-f]').onchange=sum;sum();
  q('[data-go]').onclick=()=>{const {f,ok}=pick();if(!ok.length)return alert('Tidak ada baris untuk format ini.');const sep=q('[data-sep]').value,ket=q('[data-ket]').value.trim()||'GAJI';
   const lines=[f.head.join(sep),...ok.map((r,i)=>(f.bank?[r.rek,r.pemilik||r.nama,Math.round(r.total),ket]:[i+1,r.nama,normBank(r.bank),r.rek,r.pemilik||r.nama,Math.round(r.total),ket]).map(csvCell).join(sep))];
   const blob=new Blob(['﻿'+lines.join('\r\n')],{type:'text/csv;charset=utf-8'}),a=document.createElement('a');
   a.href=URL.createObjectURL(blob);a.download=`transfer-${(f.bank||'semua-bank').toLowerCase()}-${(meta.file||meta.periode||'gaji').replace(/[^\w-]+/g,'-')}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);
};
 }

 /* ---------- Invoice: registri & cetak ---------- */
 const cache={};
 function invPrint(ctx,part,inv){const L=part.lines||[],T=part.totals||[];
  printHTML('Invoice '+(inv&&inv.number||''),`<div class="pg"><div class="hd"><div><h1>${E(ctx.company||'')}</h1><div class="sm">${E(ctx.company_address||'')}</div></div><div style="text-align:right"><h1>INVOICE</h1></div></div>
   <table><tr><td style="width:22%">No. Invoice</td><td>: <b>${E(inv?inv.number:'(belum terdaftar)')}</b></td><td style="width:18%">Tanggal</td><td>: ${dmy(inv?inv.issued_at:today())}</td></tr>
   <tr><td>Kepada</td><td style="white-space:pre-line">: ${E(ctx.client||'')}</td><td>Jatuh tempo</td><td>: ${dmy(inv&&inv.due_date)}</td></tr><tr><td>Periode</td><td colspan="3">: ${E(ctx.periode||'')} · ${E(part.label||ctx.project_name||'')}</td></tr></table>
   <table class="b"><tr><th style="width:6%">No</th><th>Uraian</th><th class="r" style="width:24%">Jumlah (Rp)</th></tr>${L.map((x,i)=>`<tr><td>${i+1}</td><td>${E(x[0])}</td><td class="r">${rp(x[1])}</td></tr>`).join('')}
   ${T.map((x,i)=>`<tr class="${i===T.length-1?'tot':''}"><td></td><td>${E(x[0])}</td><td class="r">${(+x[1]<0?'(':'')+rp(Math.abs(x[1]))+(+x[1]<0?')':'')}</td></tr>`).join('')}</table>
   <p><i>Terbilang: ${E(terbilang(part.amount))} rupiah</i></p>${ctx.pay_note?`<p class="sm" style="white-space:pre-line">${E(ctx.pay_note)}</p>`:''}
   <div class="sig"><div></div><div>${E(ctx.company||'')}<br><br><br><br>${E(ctx.signer||'')}</div></div></div>`)}
 async function invoiceCard(el,ctx){if(!el)return;const k=ctx.module+'|'+ctx.project_key+'|'+ctx.period,now=Date.now();
  let list=cache[k]&&now-cache[k].at<20000?cache[k].items:null;
  if(!list){try{list=(await api(`/api/v1/invoices?module=${encodeURIComponent(ctx.module)}&project_key=${encodeURIComponent(ctx.project_key)}&period=${encodeURIComponent(ctx.period)}`)).items||[];cache[k]={at:now,items:list}}catch(e){el.innerHTML=`<div class="pk-card"><h2>Registri invoice</h2><p class="pk-m">${E(e.message)}</p></div>`;return}}
  const st={draft:['','Draf'],sent:['warn','Terkirim'],overdue:['bad','Telat dibayar'],paid:['ok','Lunas'],void:['','Dibatalkan']};
  el.innerHTML=`<div class="pk-card"><h2>Registri invoice & PDF</h2><p class="pk-m">Daftarkan untuk mendapat nomor urut resmi; status kirim & pembayaran dicatat di menu <b>Invoice &amp; Piutang</b> dashboard.</p>
   <table><thead><tr><th>Bagian</th><th class="r">Jumlah</th><th>Nomor</th><th>Status</th><th></th></tr></thead><tbody>${ctx.parts.map((p,i)=>{const inv=list.find(x=>x.part===(p.part||'')&&x.state!=='void');
    const diff=inv&&Math.abs((inv.amount||0)-p.amount)>0.5&&inv.state!=='paid';
    return `<tr><td>${E(p.label)}</td><td class="r">${rp(p.amount)}</td><td>${inv?`<b>${E(inv.number)}</b><div class="pk-m">${dmy(inv.issued_at)} · jatuh tempo ${dmy(inv.due_date)}</div>`:'<span class="pk-m">belum terdaftar</span>'}</td>
     <td>${inv?`<span class="pk-chip ${st[inv.state][0]}">${st[inv.state][1]}</span>${diff?'<div class="pk-m">jumlah berubah</div>':''}`:''}</td>
     <td style="white-space:nowrap">${!inv?`<button class="p" data-reg="${i}" ${p.amount>0&&ctx.can_edit!==false?'':'disabled'}>Daftarkan &amp; ambil nomor</button>`:`${diff?`<button data-reg="${i}">Perbarui jumlah</button> `:''}${inv.state==='draft'&&ctx.can_edit!==false?`<button data-sent="${E(inv.id)}">Tandai terkirim</button> `:''}`}<button data-pdf="${i}">📄 PDF</button></td></tr>`}).join('')}</tbody></table></div>`;
  el.querySelectorAll('[data-reg]').forEach(b=>b.onclick=async()=>{const p=ctx.parts[+b.dataset.reg];b.disabled=true;
   try{const r=await api('/api/v1/invoices',{method:'POST',body:JSON.stringify({module:ctx.module,project_key:ctx.project_key,project_name:ctx.project_name,site:ctx.site,period:ctx.period,part:p.part||'',client:ctx.client,amount:Math.round(p.amount)})});
    delete cache[k];if(ctx.onIssued)ctx.onIssued(r.invoice,p);invoiceCard(el,ctx)}catch(e){alert(e.message);b.disabled=false}});
  el.querySelectorAll('[data-sent]').forEach(b=>b.onclick=async()=>{try{await api('/api/v1/invoices/'+encodeURIComponent(b.dataset.sent),{method:'PATCH',body:JSON.stringify({status:'sent'})});delete cache[k];invoiceCard(el,ctx)}catch(e){alert(e.message)}});
  el.querySelectorAll('[data-pdf]').forEach(b=>b.onclick=()=>{const p=ctx.parts[+b.dataset.pdf];invPrint(ctx,p,list.find(x=>x.part===(p.part||'')&&x.state!=='void'))});
 }
 /* Cocokkan rekening proyek dengan Master Data (arah Master → modul). Arah modul → Master berjalan lewat sinkronisasi karyawan. */
 async function bankMatch(people,apply){
  const o=modal(`<h3>Cocokkan rekening dengan Master Data</h3><p class="pk-m">Memuat…</p>`);
  let res;try{res=(await api('/api/v1/shelter/module-bank-lookup',{method:'POST',body:JSON.stringify({people:people.map(p=>({key:p.key,name:p.name,nik:p.nik,site:p.site}))})})).items||[]}
  catch(e){o.querySelector('.pk-md').innerHTML=`<h3>Cocokkan rekening</h3><p class="pk-chip bad">${E(e.message)}</p><div class="pk-act"><button data-pkx>Tutup</button></div>`;return}
  const by=new Map(people.map(p=>[p.key,p]));const nb=v=>String(v||'').replace(/\s+/g,' ').trim().toUpperCase(),nr=v=>String(v||'').replace(/\D/g,'');
  const diff=res.map(m=>{const p=by.get(m.key);if(!p||!(m.rek||m.bank))return null;
   const same=nr(p.rek)===nr(m.rek)&&nb(p.bank)===nb(m.bank)&&(!m.pemilik||nb(p.pemilik)===nb(m.pemilik));return same?null:{p,m}}).filter(Boolean);
  const notFound=people.length-res.length;
  o.querySelector('.pk-md').innerHTML=`<h3>Cocokkan rekening dengan Master Data</h3>
   <p class="pk-m">${res.length} dari ${people.length} karyawan ditemukan di Master Data (dicocokkan NIK, lalu nama + site)${notFound?` · ${notFound} tidak ditemukan`:''}.
   Rekening yang Anda ubah di proyek ini otomatis dikirim ke Master Data saat sinkron; perubahan rekening di Master Data mengikuti aturan persetujuan.</p>
   ${diff.length?`<table><thead><tr><th><input type="checkbox" data-all checked aria-label="Pilih semua"></th><th>Nama</th><th>Di proyek</th><th>Di Master Data</th></tr></thead><tbody>${diff.map((d,i)=>`<tr><td><input type="checkbox" data-i="${i}" checked></td><td>${E(d.p.name)}</td>
    <td>${E(d.p.bank||'—')} ${E(maskRek(d.p.rek))||'<span class="pk-chip warn">kosong</span>'}<br><span class="pk-m">${E(d.p.pemilik||'')}</span></td>
    <td><b>${E(d.m.bank||'—')} ${E(maskRek(d.m.rek))}</b><br><span class="pk-m">${E(d.m.pemilik||'')} · diubah ${dmy(d.m.updated_at)}</span></td></tr>`).join('')}</tbody></table>`
   :'<p class="pk-chip ok">Semua rekening yang ditemukan sudah sama dengan Master Data.</p>'}
   <div class="pk-act"><button data-pkx>Tutup</button>${diff.length?'<button class="p" data-go>Pakai data Master Data untuk yang dicentang</button>':''}</div>`;
  const all=o.querySelector('[data-all]');if(all)all.onchange=()=>o.querySelectorAll('[data-i]').forEach(c=>c.checked=all.checked);
  const go=o.querySelector('[data-go]');if(go)go.onclick=async()=>{const pick=[...o.querySelectorAll('[data-i]:checked')].map(c=>diff[+c.dataset.i]);if(!pick.length)return;
   go.disabled=true;try{await apply(pick.map(d=>({key:d.p.key,bank:d.m.bank||'',rek:d.m.rek||'',pemilik:d.m.pemilik||'',employee_id:d.m.employee_id})));o.remove()}catch(e){go.disabled=false;alert('Gagal menerapkan: '+(e.message||e))}};
 }
 window.PK={slips,bankFile,invoiceCard,terbilang,waLink,bankMatch};
})();

;

/* V57: slip gaji, file transfer bank, registri invoice (GW) */
function pkMetaGW() {
  const p = window.__gwCurProject ? window.__gwCurProject() : null;
  return {
    module: "absensi",
    company: "PT SHELTER INDONESIA GEMILANG",
    project: (window.__W || {}).LBL || "Gateway",
    periode: mLabel(S.month),
    file: ((window.__W || {}).LBL || "Gateway") + "-" + S.month,
    ket: ("GAJI " + mLabel(S.month)).toUpperCase().slice(0, 40),
  };
}
function pkRowsGW() {
  const out = [];
  const bk = (m) => {
    const b = bkInfo(m.nik, m.tipe) || {};
    return { bank: b.bank || "", rek: b.rek || "", pemilik: b.atas || "" };
  };
  try {
    const R = calcReg();
    R.rows.forEach((r) => {
      const tot = r.o0 + r.o1 + r.o2 + r.lem + r.k - r.den;
      out.push({
        nama: r.m.nama,
        nik: r.m.nik,
        jabatan: "Reguler",
        hadir: r.hk,
        hp: r.m.hp || "",
        pendapatan: [
          ["Upah reguler (" + r.h0 + " hari)", r.o0],
          ["Peakseason 1 (" + r.h1 + " hari)", r.o1],
          ["Peakseason 2 (" + r.h2 + " hari)", r.o2],
          ["KPI", r.k],
          ["Lembur", r.lem],
        ],
        potongan: [["Denda", r.den]],
        total: tot,
        ...bk(r.m),
      });
    });
  } catch (e) {}
  try {
    const V = calcEv();
    V.rows.forEach((r) => {
      const tot = r.o0 + r.o1 + r.o2 + r.og + r.bonus;
      out.push({
        nama: r.m.nama,
        nik: r.m.nik,
        jabatan: "PHL",
        hadir: r.hk,
        hp: r.m.hp || "",
        pendapatan: [
          ["Event malam (" + r.b + " hari)", r.o0],
          ["Peak 1 (" + r.p1 + " hari)", r.o1],
          ["Peak 2 (" + r.p2 + " hari)", r.o2],
          ["Event pagi (" + (r.g1 + r.g2 + r.gb) + " hari)", r.og],
          ["Bonus event", r.bonus],
        ],
        potongan: [],
        total: tot,
        ...bk(r.m),
      });
    });
  } catch (e) {}
  return out;
}
function pkDecorateGW() {
  if (!window.PK) return;
  const p = window.__gwCurProject ? window.__gwCurProject() : null;
  if (S.tab === "gaji" && p && !document.querySelector(".pk-bar")) {
    const m = document.querySelector("main");
    if (m)
      m.insertAdjacentHTML(
        "afterbegin",
        '<div class="pk-bar"><button data-pkg="slip">🧾 Slip gaji (PDF / WhatsApp)</button><button data-pkg="bank">🏦 File transfer bank</button><button data-pkg="match">🔄 Cocokkan rekening dengan Master Data</button></div>',
      );
  }
  if (S.tab === "invoice" && p && !document.getElementById("pkInv")) {
    const m = document.querySelector("main");
    if (!m) return;
    m.insertAdjacentHTML("beforeend", '<div id="pkInv"></div>');
    const R = calcReg(),
      V = calcEv(),
      x = R.x,
      [a, b] = x.p1,
      [c, d] = x.p2,
      tot = (o) => [
        ["Management fee " + x.fee + "%", o.fee],
        ["Subtotal", o.sub],
        ["PPN " + x.ppn + "%", o.ppn],
        ["PPh 23", o.pph],
        ["Total", o.total],
      ];
    PK.invoiceCard(document.getElementById("pkInv"), {
      module: "absensi",
      project_key: p.id,
      project_name: p.nama,
      site: "GW " + p.gw,
      period: S.month,
      client: (S.cfg.klien || "") + (S.cfg.alamat ? "\n" + S.cfg.alamat : ""),
      company: "PT SHELTER INDONESIA GEMILANG",
      periode: mLabel(S.month),
      parts: [
        {
          part: "REG",
          label: "Invoice Reguler",
          amount: Math.round(R.total),
          lines: [
            ["Biaya tenaga kerja bongkar muat", R.O0],
            ["Peakseason (" + a + "-" + b + ")", R.O1],
            ["Peakseason (" + c + "-" + d + ")", R.O2],
            ["BPJS Ketenagakerjaan (JKK)", R.JKK],
            ["BPJS Ketenagakerjaan (JKM)", R.JKM],
            ["Allowance (KPI)", R.AL],
            ["Deduction (denda QC)", -R.DEN],
          ],
          totals: tot(R),
        },
        {
          part: "EV",
          label: "Invoice Event (PHL)",
          amount: Math.round(V.total),
          lines: evLines(V).concat(x.bonusInv ? [["Bonus event", V.BON]] : []),
          totals: tot(V),
        },
      ],
    });
  }
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-pkg]");
  if (!b || !window.PK) return;
  if (b.dataset.pkg === "slip") PK.slips(pkMetaGW(), pkRowsGW());
  else if (b.dataset.pkg === "bank") PK.bankFile(pkMetaGW(), pkRowsGW());
  else if (b.dataset.pkg === "match") {
    const p = window.__gwCurProject ? window.__gwCurProject() : null,
      site = p ? "GW " + p.gw : "";
    const list = S.master.filter((m) => !m.off);
    PK.bankMatch(
      list.map((m) => {
        const k = bkInfo(m.nik, m.tipe) || {};
        return { key: bkKey(m.nik, m.tipe), name: m.nama, nik: m.nik, site, bank: k.bank, rek: k.rek, pemilik: k.atas };
      }),
      async (picks) => {
        const stamp = "Master Data · " + new Date().toISOString().slice(0, 10),
          map = {};
        picks.forEach((x) => {
          map[x.key] = { bank: x.bank, rek: x.rek, ...(x.pemilik ? { atas: x.pemilik } : {}), bkFrom: stamp };
        });
        const n = await patchBank(map);
        picks.forEach((x) => {
          const [nik, tipe] = x.key.split("|");
          try {
            refreshBk(nik, tipe);
          } catch (e) {}
        });
        if (typeof toast === "function") toast(n + " rekening diambil dari Master Data.");
        render();
      },
    );
  }
});
{
  const _rp = render;
  render = function () {
    const r = _rp.apply(this, arguments);
    try {
      pkDecorateGW();
    } catch (e) {
      console.warn("V57 PK", e);
    }
    return r;
  };
}

  }
};
