/* V59 Bagian C — Gateway (proyek, modules/gw/module.js) vs acuan GW.html: angka Gaji, Invoice, dan isi Excel harus sama
   sampai rupiah untuk data yang sama. Jalankan:  node --test tests/js
   Acuan: tests/data/GW.html (atau setel GW_HTML=/path/GW.html). Excel dibuat dengan ExcelJS-lite proyek untuk kedua sisi
   (yang dibandingkan isi sel: nilai, rumus, hasil, format angka, gabungan sel, sheet). */
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const X = require("./extract.cjs");

const BASE = path.resolve(__dirname, "..", "..");
// Bagian E (5A.3): teks tampil "GW SEA/SUB" → "Gateway SEA/SUB" (sama dengan tools/rename_gateway.py); kode area tidak berubah.
const renameGW = (code) => code.replace(/\bGW (SEA|SUB)\b/g, "Gateway $1");
const REF = renameGW(X.scriptsOf(X.readText(process.env.GW_HTML || path.join(BASE, "tests/legacy/data/GW.html"))));
const PROJ = X.readText(path.join(BASE, "public/legacy/modules/gw/module.js"));
// ExcelJS-lite proyek (perekam sel) dipakai untuk kedua sisi
const SHIM = PROJ.slice(PROJ.indexOf("window.ExcelJS = (function () {"), PROJ.indexOf("})();", PROJ.indexOf("window.ExcelJS = (function () {")) + 5);

const MONTH = "2026-11";
const pad = (n) => String(n).padStart(2, "0");
const KTP = (i) => "35190" + pad(1 + (i % 28)) + "0" + pad(1 + (i % 12)) + "9" + String(1000 + i).slice(-4) + "1";

function fixture({ memo = true } = {}) {
  const master = [];
  const days = {};
  const put = (d, row) => (days[pad(d)] = days[pad(d)] || []).push(row);
  // Reguler: tier A/B, BPJS bawaan/manual, karyawan baru bulan ini, PTKP beda
  const regs = [
    { nik: "3519010101900001", nama: "ANDI REG A", tipe: "REGULER", tier: "A", doj: "2025-01-10", ptkp: "TK/0" },
    { nik: "3519010101900002", nama: "BUDI REG B", tipe: "REGULER", tier: "B", doj: "2024-06-01", ptkp: "K/1" },
    { nik: "3519010101900003", nama: "CICI BARU", tipe: "REGULER", tier: "A", doj: MONTH + "-22", ptkp: "K/3" },
    { nik: "3519010101900004", nama: "DODI BPJS OFF", tipe: "REGULER", tier: "B", doj: "2023-03-03", bpjs: false },
  ];
  regs.forEach((m, i) => {
    master.push(m);
    for (let d = 1; d <= 30; d++) if ((d + i) % 6 !== 0 && !(m.doj.startsWith(MONTH) && d < 22)) put(d, [m.nik, d % 2 ? "07:00" : "19:00", "R"]);
  });
  // PHL: pagi/malam, tanggal peak (7-9, 10-13) & memo, hari tanpa jam
  const phl = [
    { nik: "3519010101900011", nama: "EKO PHL MALAM", tipe: "PHL" },
    { nik: "3519010101900012", nama: "FANI PHL PAGI", tipe: "PHL" },
    { nik: "3519010101900013", nama: "GITA PHL CAMPUR", tipe: "PHL" },
  ];
  phl.forEach((m, i) => {
    master.push(m);
    for (let d = 2; d <= 28; d += 1 + i) put(d, [m.nik, i === 0 ? "20:00" : i === 1 ? "06:30" : d % 3 ? "13:59" : d % 5 ? "" : "21:00", "P"]);
  });
  // Kernet dengan PTKP berbeda (TER A/B/C)
  const ker = [
    { nik: "3519010101900021", nama: "HADI KERNET", tipe: "KERNET", ptkp: "TK/0" },
    { nik: "3519010101900022", nama: "IWAN KERNET", tipe: "KERNET", ptkp: "K/2" },
    { nik: "3519010101900023", nama: "JOKO KERNET", tipe: "KERNET", ptkp: "K/3" },
  ];
  ker.forEach((m, i) => {
    master.push(m);
    for (let d = 1; d <= 30; d++) if (d % (2 + i) !== 1) put(d, [m.nik, "08:00", "K"]);
  });
  const doc = {
    days,
    ov: { [regs[0].nik + "|05"]: "T", [phl[2].nik + "|04"]: "I" },
    kpi: { [regs[0].nik]: 250000, [regs[1].nik]: 175000, [regs[2].nik]: 90000 },
    pool: [{ k: "QC Oktober", v: 1250000 }, { k: "Selisih", v: 330000 }],
    pax: 37,
    adj: [
      { id: "a1", nik: regs[1].nik, nama: regs[1].nama, jenis: "lembur", nominal: 120000, conf: "ok" },
      { id: "a2", nik: regs[0].nik, nama: regs[0].nama, jenis: "denda", nominal: 50000, conf: "ok" },
      { id: "a3", nik: regs[3].nik, nama: regs[3].nama, jenis: "denda", nominal: 99999, conf: "warn" },
    ],
  };
  const peak = memo
    ? {
        nomor: "HR/MEMO/11/2026",
        perihal: "Tarif peakseason",
        tujuan: "Peak Season 11.11",
        bulan: MONTH,
        base: { phlMalam: 135000, phlPagi: 132000, regMalam: 145000, regPagi: 140000 },
        periods: [
          { label: "Pra Peakseason", from: 6, to: 9, phlMalam: 180000, phlPagi: 170000, regMalam: 0, regPagi: 0 },
          { label: "Peakseason 11.11", from: 10, to: 13, phlMalam: 210000, phlPagi: 190000, regMalam: 175000, regPagi: 165000 },
        ],
      }
    : null;
  // konfigurasi lengkap seperti DEF_CFG modul (Pengaturan), dengan tarif kernet & fee diubah agar teruji
  const cfg = {
    saved: true, klien: "SHELTER Gateway SEA", alamat: "Surabaya", invPrefix: "INV", feePct: 5.5, ppnPct: 11,
    x: { bonusInv: false },
    reg: { upah: 145000, bonusMin: 20, bonusSyarat: 100000, bonusPerHari: 5000, potongan: 10000, tarif: 145000 },
    phl: { upah: 130000, bonusMin: 0, bonusSyarat: 0, bonusPerHari: 0, potongan: 0, tarif: 130000 },
    ker: { upah: 125000, bonusMin: 0, bonusSyarat: 0, bonusPerHari: 0, potongan: 0, tarif: 165000 },
  };
  return { master, doc, peak, cfg };
}

function sandbox(f, pf = "") {
  const W = { PF: pf, LBL: pf ? "Gateway SUB" : "Gateway SEA", subs: [], real: null };
  const S = { month: MONTH, master: f.master, docs: { [MONTH]: f.doc }, cfg: f.cfg, peak: f.peak, showAll: false, kx: null, months: [MONTH],
    proyek: [{ nama: "Gateway SEA November", klien: "J&T Cargo", periode: MONTH, status: "aktif", catatan: "" }] };
  const sb = { S, toast() {}, render() {}, schedule() {}, document: { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] } };
  sb.window = sb;
  sb.window.__W = W;
  return sb;
}

function loadSide(code, roots, f, pf) {
  const sb = sandbox(f, pf);
  const vm = require("vm");
  vm.createContext(sb);
  vm.runInContext(SHIM, sb); // window.ExcelJS = ...
  sb.ExcelJS = sb.window.ExcelJS;
  return X.load(code, roots, { sandbox: sb, skip: ["S", "W", "DL", "store", "render", "schedule", "toast", "save"] });
}

const strip = (o) =>
  JSON.parse(
    JSON.stringify(o, (k, v) => {
      if (k === "m" && v && typeof v === "object" && v.nik) return v.nik; // objek karyawan → NIK
      if (k === "x" || k === "C" || k === "t") return undefined;           // konfigurasi (dibandingkan terpisah)
      if (typeof v === "number") return Math.round(v * 100) / 100;
      return v;
    }),
  );

const J = (v) => JSON.parse(JSON.stringify(v));
const CALC = ["calcReg", "calcEv", "calcKer", "evCfg", "kxTer", "finish", "evLines", "X"];

for (const memo of [true, false]) {
  test(`hitungan Gaji & Invoice Gateway SEA sama dengan GW.html (memo peakseason: ${memo ? "ada" : "tidak ada"})`, () => {
    const f = fixture({ memo });
    const r = loadSide(REF, CALC, f, ""),
      p = loadSide(PROJ, CALC, f, "");
    for (const fn of ["calcReg", "calcEv", "calcKer"]) {
      const a = r[fn](),
        b = p[fn]();
      assert.deepStrictEqual(strip(b), strip(a), fn + " berbeda");
      assert.ok(a.total > 0, fn + " total > 0");
      for (const k of ["base", "fee", "ppn", "pph", "total"]) assert.strictEqual(Math.round(b[k]), Math.round(a[k]), `${fn}.${k}`);
    }
    assert.deepStrictEqual(JSON.parse(JSON.stringify(p.evCfg())), JSON.parse(JSON.stringify(r.evCfg())), "evCfg berbeda");
    assert.deepStrictEqual(J(p.evLines(p.calcEv())), J(r.evLines(r.calcEv())), "baris invoice event berbeda");
    for (const st of ["TK/0", "TK/1", "K/0", "TK/2", "K/1", "TK/3", "K/2", "K/3", "XX"])
      for (const g of [0, 5400000, 5400001, 6300000, 9200001, 12500000, 30000000])
        assert.strictEqual(p.kxTer(st, g), r.kxTer(st, g), `TER ${st} ${g}`);
  });
}

test("penutup invoice (finish): fee 5,5%, PPN 11% dari fee, PPh 23 −2% dari fee", () => {
  const f = fixture();
  const p = loadSide(PROJ, CALC, f, "");
  const o = p.finish({ base: 10000000 }, p.X());
  assert.strictEqual(o.fee, 550000);
  assert.strictEqual(o.ppn, 60500);
  assert.strictEqual(o.pph, -11000);
  assert.strictEqual(o.total, 10599500);
});

test("memo peakseason mengubah tarif PHL (pagi & malam per periode)", () => {
  const f = fixture({ memo: true });
  const p = loadSide(PROJ, CALC, f, "");
  const C = p.evCfg();
  assert.deepStrictEqual(J([C.p1, C.p2]), [[6, 9], [10, 13]]);
  assert.strictEqual(C.e.b, 135000);   // tarif dasar malam dari memo
  assert.strictEqual(C.e.bp, 132000);  // tarif dasar pagi dari memo
  assert.strictEqual(C.e.pg2, 190000); // pagi peakseason
  const g = p.calcEv().rows.find((r) => r.m.nik === "3519010101900012");
  assert.ok(g.g1 + g.g2 > 0, "pagi di tanggal peak dihitung per periode");
});

/* ---------------- Excel unduhan: isi sel sama dengan GW.html ---------------- */
const XL = [
  ["kerFull2", "INVOICE KERNET format baku (ABSENSI + PIC MITRA, SALARY PPh 21 TER, INVOICE)", ""],
  ["seaFull", "INVOICE EVENT Gateway SEA format baku (ABSENSI MLM/PAGI, SALARY per periode, INVOICE)", ""],
  ["kerRekap", "Rekap KERNET", ""],
];
const sheetsOf = (wb) => JSON.parse(JSON.stringify(wb.worksheets.map((w) => w._json())));
// V59 (23/24): V59_XLSX_DUMP=folder → simpan isi workbook proyek untuk dibangun & dihitung ulang LibreOffice (tests/test_v59_gateway_xlsx_recalc.py)
let dumpNo = 0;
const dump = (name, sheets) => {
  if (!process.env.V59_XLSX_DUMP) return;
  const fs = require("fs");
  fs.mkdirSync(process.env.V59_XLSX_DUMP, { recursive: true });
  fs.writeFileSync(path.join(process.env.V59_XLSX_DUMP, `${String(++dumpNo).padStart(2, "0")}-${name.replace(/[^A-Za-z0-9]+/g, "_")}.json`),
    JSON.stringify({ kind: "exceljs", book: { sheets } }));
};

for (const [fn, label, pf] of XL) {
  test(`Excel ${label} sama dengan GW.html`, () => {
    const f = fixture({ memo: true });
    const r = loadSide(REF, [fn, ...CALC], f, pf),
      p = loadSide(PROJ, [fn, ...CALC], f, pf);
    const a = sheetsOf(r[fn]()),
      b = sheetsOf(p[fn]());
    dump(fn, b);
    assert.deepStrictEqual(b.map((s) => s.name), a.map((s) => s.name), "nama sheet");
    for (let i = 0; i < a.length; i++) assert.deepStrictEqual(b[i], a[i], `sheet ${a[i].name}`);
    const cells = a.reduce((n, s) => n + Object.keys(s.cells).length, 0);
    assert.ok(cells > 20, "workbook berisi data");
  });
}

for (const kind of ["reg", "phl"]) {
  test(`Excel INVOICE ${kind === "reg" ? "REG" : "EVENT"} (buildWorkbook dasar) sama dengan GW.html`, () => {
    const f = fixture({ memo: true });
    const rs = loadSide(REF, ["buildWorkbook", ...CALC], f, ""),
      ps = loadSide(PROJ, ["buildWorkbook", ...CALC], f, "");
    const a = sheetsOf(rs.buildWorkbook(kind, {})),
      b = sheetsOf(ps.buildWorkbook(kind, {}));
    dump("invoice_" + kind, b);
    assert.deepStrictEqual(b.map((s) => s.name), a.map((s) => s.name), "nama sheet");
    for (let i = 0; i < a.length; i++) assert.deepStrictEqual(b[i], a[i], `sheet ${a[i].name}`);
  });
}

/* ---------------- Payroll PHL 2 periode & Payroll/Invoice Reguler (regSubWb) ---------------- */
function storeFixture(pf) {
  // SEA: satu proyek (prefiks ""), SUB: MALAM (prefiks "sub_") + PAGI (prefiks "sub_pagi_")
  const a = fixture({ memo: true }),
    b = fixture({ memo: true });
  const bank = (m, i) => Object.assign(m, { bank: ["BRI", "BNI", "MANDIRI", "BCA"][i % 4], rek: String(1234567890 + i * 7919), atas: m.nama, hp: "0812" + (3000000 + i) });
  a.master.forEach(bank);
  b.master.forEach((m, i) => {
    bank(m, i + 10);
    m.nama = m.nama + " PG";
  });
  // geser jam proyek pagi agar shift berbeda
  for (const dd of Object.keys(b.doc.days)) b.doc.days[dd] = b.doc.days[dd].map((e) => [e[0], e[1] ? "07:30" : "", e[2]]);
  const data = pf === "" ? { "": a } : { sub_: a, sub_pagi_: b };
  const cfgStore = {
    peak_2026_11: a.peak,
    ["peak_" + MONTH]: a.peak,
    ["regsea_" + MONTH]: { qc: { per: 35000, pax: 3, cut: 21, off: [] }, cfg: { jkk: 7135, jkm: 6078, feePhl: 130000, minReg: 18, minNew: 7 },
      kpi: { "3519010101900001": { amt: 250000, nm: ["ANDI"] } }, man: { "3519010101900002": { pic: 20 } } },
    ["regsub_" + MONTH]: { qc: { per: 40000, pax: 4, cut: 21, off: [] }, cfg: { jkk: 7135, jkm: 6078, feePhl: 130000, minReg: 18, minNew: 7 },
      kpi: { "3519010101900002": { amt: 175000, nm: ["BUDI"] } }, man: { "3519010101900004": { fee: 150000, nobpjs: true } } },
    kpialias: { map: {} },
  };
  const tarif = { "": { reg: { tarif: 145000 } }, sub_: { reg: { tarif: 145000 } }, sub_pagi_: { reg: { tarif: 140000 } } };
  const real = { get: async (c, i) => (c === "config" ? cfgStore[i] || null : null), set: async () => true };
  const wrap = (r, p) => ({
    get: async (c, i) => {
      const d = data[p];
      if (c === "config" && i === "tarif") return tarif[p] || null;
      if (c === "config") return cfgStore[i] || null;
      if (!d) return null;
      if (c === "master" && i === "all") return { list: d.master };
      if (c === "absen" && i === MONTH) return d.doc;
      return null;
    },
  });
  return { a, real, wrap };
}

function loadPay(code, roots, pf) {
  const st = storeFixture(pf);
  const sb = sandbox(st.a, pf);
  sb.window.__W.real = st.real;
  sb.window.__wrap = st.wrap;
  sb.window.__W.LBL = pf ? "Gateway SUB" : "Gateway SEA";
  const vm = require("vm");
  vm.createContext(sb);
  vm.runInContext(SHIM, sb);
  sb.ExcelJS = sb.window.ExcelJS;
  sb.DL = { save: async () => true };
  const ctx = X.load(code, [...roots, "rsNew", "rsLoad"], { sandbox: sb, skip: ["S", "W", "DL", "store", "render", "schedule", "toast", "save"] });
  sb.S.rs = { key: "", loading: false, data: null, doc: ctx.rsNew(), alias: {}, kpiRows: null, open: false };
  return ctx;
}

for (const pf of ["", "sub_"]) {
  const gw = pf ? "SUB" : "SEA";
  for (const kind of ["payA", "payB"]) {
    test(`Excel PAYROLL PHL Gateway ${gw} periode ${kind === "payA" ? "01-15" : "16-akhir"} sama dengan GW.html`, async () => {
      const r = loadPay(REF, ["payrollWb"], pf),
        p = loadPay(PROJ, ["payrollWb"], pf);
      const a = sheetsOf(await r.payrollWb(kind)),
        b = sheetsOf(await p.payrollWb(kind));
      dump(`payroll_${gw}_${kind}`, b);
      assert.deepStrictEqual(b.map((s) => s.name), a.map((s) => s.name), "nama sheet");
      for (let i = 0; i < a.length; i++) assert.deepStrictEqual(b[i], a[i], `sheet ${a[i].name}`);
      assert.ok(a.some((s) => /PAYROLL/.test(s.name)), "ada sheet PAYROLL");
    });
  }
  test(`Excel PAYROLL & INVOICE Reguler Gateway ${gw} (regSubWb: KPI, denda QC, PPh 21 TER, peakseason) sama dengan GW.html`, async () => {
    const r = loadPay(REF, ["regSubWb"], pf),
      p = loadPay(PROJ, ["regSubWb"], pf);
    const a = sheetsOf(await r.regSubWb()),
      b = sheetsOf(await p.regSubWb());
    dump(`reguler_${gw}`, b);
    assert.deepStrictEqual(b.map((s) => s.name), a.map((s) => s.name), "nama sheet");
    for (let i = 0; i < a.length; i++) assert.deepStrictEqual(b[i], a[i], `sheet ${a[i].name}`);
    assert.ok(a.some((s) => s.name === "INVOICE"), "ada INVOICE");
  });
}

test("Excel INVOICE EVENT Gateway SUB (subEvWb: MALAM + PAGI dari dua proyek, memo) sama dengan GW.html", async () => {
  const r = loadPay(REF, ["subEvWb"], "sub_"),
    p = loadPay(PROJ, ["subEvWb"], "sub_");
  const a = sheetsOf(await r.subEvWb()),
    b = sheetsOf(await p.subEvWb());
  dump("event_SUB", b);
  assert.deepStrictEqual(b.map((s) => s.name), a.map((s) => s.name));
  for (let i = 0; i < a.length; i++) assert.deepStrictEqual(b[i], a[i], `sheet ${a[i].name}`);
});

test("hasil uji tidak kosong: total invoice & payroll berisi angka rupiah", async () => {
  const f = fixture({ memo: true });
  const p = loadSide(PROJ, CALC, f, "");
  const R = p.calcReg(), E = p.calcEv(), K = p.calcKer();
  assert.ok(R.rows.length === 4 && R.JKK > 0 && R.DEN > 0 && R.AL > 0, "reguler: 4 orang, JKK, denda, KPI");
  assert.ok(E.O1 > 0 && E.O2 > 0 && E.OG > 0, "PHL: malam pra-peak, peak, pagi");
  assert.ok(K.hk > 0 && K.total > K.base, "kernet");
  const pay = loadPay(PROJ, ["payrollWb"], "");
  const wb = sheetsOf(await pay.payrollWb("payA"));
  const sh = wb.find((s) => /PAYROLL/.test(s.name));
  const sums = Object.values(sh.cells).filter((c) => c.value && c.value.formula && /SUM\(/.test(c.value.formula));
  assert.ok(sums.some((c) => c.value.result > 0), "payroll berisi total > 0");
});

test("Bagian E: kode area tagihan tetap (GW SEA99A, GW SUB99A, DSO SUB001D), teks tampil memakai Gateway", () => {
  for (const code of ["GW SEA99A", "GW SUB99A", "DSO SUB001D"]) assert.ok(PROJ.includes(code), code + " tetap ada");
  assert.ok(!/\bGW (SEA|SUB)\b/.test(PROJ.replace(/\/\* V59-DATA \*\/[\s\S]*?\/\* \/V59-DATA \*\//g, "")), "tidak ada teks 'GW SEA/SUB' di luar data");
  assert.ok(PROJ.includes("Gateway · Absensi Reguler"), "judul modul");
});
