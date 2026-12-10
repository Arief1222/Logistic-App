/* V59 Bagian D — SCM (proyek, modules/scm/module.js) vs acuan SCM.html: HANYA verifikasi, logika SCM tidak diubah.
   Angka Gaji (calc per karyawan), Payroll/Invoice (inv) dan isi Excel unduhan (exportX) harus sama sampai rupiah.
   Jalankan:  node --test tests/legacy/*.test.cjs     Acuan: tests/data/SCM.html (atau SCM_HTML=/path).
   Excel dibuat dengan perekam XLSX proyek untuk kedua sisi (yang dibandingkan: isi sel, rumus, format, merge, lebar). */
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const vm = require("vm");
const X = require("./extract.cjs");

const BASE = path.resolve(__dirname, "..", "..");
const REF = X.scriptsOf(X.readText(process.env.SCM_HTML || path.join(BASE, "tests/legacy/data/SCM.html")));
const PROJ = X.readText(path.join(BASE, "public/legacy/modules/scm/module.js"));
const SHIM = PROJ.slice(PROJ.indexOf("var XLSX = (function () {"), PROJ.indexOf("})();", PROJ.indexOf("var XLSX = (function () {")) + 5);
const J = (v) => JSON.parse(JSON.stringify(v));

function project(key = "Aucma") {
  const emps = [];
  const mk = (n, div, o = {}) => emps.push(Object.assign({ n, div, a: {}, q: {}, rate: "", lem: 0, pot: 0, den: 0, bp: true }, o));
  mk("ANA REGULER", "PROCESSING", { lem: 150000, pot: 25000 });
  mk("BAMBANG TARIF KHUSUS", "PROCESSING", { rate: 140000, den: 50000 });
  mk("CITRA TANPA BPJS", "PROCESSING", { bp: false });
  mk("DEDI PHL", "PHL", { bp: false });
  mk("EKA 12 JAM", "PROCESSING", { r12: true });
  mk("FAJAR TELAT", "PHL");
  const start = "2026-11-01",
    end = "2026-11-30";
  emps.forEach((e, i) => {
    e.j = {};
    e.t = {};
    e.k = {};
    for (let d = 1; d <= 30; d++) {
      const ds = "2026-11-" + String(d).padStart(2, "0");
      if ((d + i) % 7 === 0) e.a[ds] = ["S", "I", "A"][d % 3];
      else if ((d + i) % 9 !== 0) e.a[ds] = "H";
      if (e.a[ds] === "H" && d % 5 === i % 5) e.j[ds] = 1.5;   // jam kurang (pulang cepat)
      if (e.a[ds] === "H" && d % 4 === i % 4) e.t[ds] = 17;    // telat (menit)
    }
  });
  return { name: "Aucma", key, co: "PT. SHELTER INDONESIA GEMILANG", start, end, rate: 125000, bpjs: 13213, rate12: 130000, mf: 5.5, ppn: 12,
    pph: 2, jam: 12500, telat: 50000, jamKerja: 9, invNo: "INV/SCM/11/2026", invDate: "2026-12-01", client: "PT AUCMA", desc: "", emps };
}

function load(code, roots, p) {
  const captured = [];
  const S = { ps: { [p.key]: p }, cur: p.key, sites: [{ key: p.key, rate: p.rate }] };
  const sb = { S, document: { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] }, say() {}, toast() {}, render() {} };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(SHIM, sb);
  const write = sb.XLSX.write;
  sb.XLSX.write = (wb) => {
    captured.push(J(wb));
    return new Uint8Array([80, 75]);
  };
  sb.jntDownloader = async () => ({ save: async () => true });
  sb.claude = { use: async () => ({ save: async () => true }) };
  // penyimpanan/sinkron/audit bukan bagian hitungan → diganti fungsi kosong di kedua sisi
  const NOOP = ["persist", "persistNow", "pushRemote", "sync", "paintSync", "cloudInit", "aud"];
  NOOP.forEach((n) => (sb[n] = () => {}));
  sb.pAllowed = () => true; // proyek: batas site akun (tidak ada di SCM.html)
  const ctx = X.load(code, roots, { sandbox: sb, skip: ["S", "XLSX", "say", "toast", "render", "jntDownloader", "pAllowed", ...NOOP] });
  sb.XLSX._write = write;
  return { ctx, captured, S };
}

const strip = (o) => J(o, (k, v) => (typeof v === "number" ? Math.round(v * 100) / 100 : v));

test("Gaji per karyawan (calc) SCM sama dengan SCM.html — hadir, jam kurang, telat, tarif khusus, 12 jam, BPJS", () => {
  const p = project();
  const r = load(REF, ["calc", "inv", "hadir", "rateOf"], J(p)),
    q = load(PROJ, ["calc", "inv", "hadir", "rateOf"], J(p));
  const pr = r.S.ps[p.key],
    pq = q.S.ps[p.key];
  for (let i = 0; i < p.emps.length; i++) {
    const a = J(r.ctx.calc(pr, pr.emps[i])),
      b = J(q.ctx.calc(pq, pq.emps[i]));
    assert.deepStrictEqual(b, a, "calc " + p.emps[i].n);
  }
  const all = J(r.ctx.calc(pr, pr.emps[0]));
  assert.ok(all.up > 0 && all.pa > 0 && all.pt > 0, "jam kurang & telat terpotong");
});

test("Payroll & Invoice (inv) SCM sama dengan SCM.html sampai rupiah (fee, DPP 11/12, PPN, PPh 23)", () => {
  const p = project();
  const r = load(REF, ["inv"], J(p)),
    q = load(PROJ, ["inv"], J(p));
  const a = J(r.ctx.inv(r.S.ps[p.key])),
    b = J(q.ctx.inv(q.S.ps[p.key]));
  assert.deepStrictEqual(b, a);
  for (const k of ["up", "bp", "mf", "dpp", "ppn", "pph", "tot"]) assert.strictEqual(Math.round(b[k]), Math.round(a[k]), k);
  assert.ok(a.tot > 0 && a.dpp > 0);
});

test("Excel unduhan SCM (exportX: rekap gaji, payroll, invoice) sama dengan SCM.html", async () => {
  const p = project();
  const r = load(REF, ["exportX", "inv"], J(p)),
    q = load(PROJ, ["exportX", "inv"], J(p));
  await r.ctx.exportX();
  await q.ctx.exportX();
  assert.strictEqual(r.captured.length, 1, "SCM.html membuat workbook");
  assert.strictEqual(q.captured.length, 1, "proyek membuat workbook");
  const a = r.captured[0],
    b = q.captured[0];
  assert.deepStrictEqual(b.SheetNames, a.SheetNames);
  for (const n of a.SheetNames) assert.deepStrictEqual(b.Sheets[n], a.Sheets[n], "sheet " + n);
  assert.ok(a.SheetNames.length >= 2);
});
