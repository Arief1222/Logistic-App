/* V60 — adaptor Absen OCR di modul SCM & Gateway: cara hasil OCR ditulis ke data modul (tanpa browser).
   Kode adaptor diambil apa adanya dari berkas module.js tiap modul (antara penanda fungsi), lalu dijalankan di sandbox. */
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const BASE = path.resolve(__dirname, "..", "..");
const slice = (file, from, to) => {
  const t = fs.readFileSync(path.join(BASE, "public", "legacy", "modules", file, "module.js"), "utf8");
  const a = t.indexOf(from), b = t.indexOf(to, a);
  assert.ok(a >= 0 && b > a, `penanda ${from} tidak ditemukan`);
  return t.slice(a, b);
};
const J = (v) => JSON.parse(JSON.stringify(v));

// ---------------------------------------------------------------- SCM
function scm() {
  const code = slice("scm", "function ocrTelat(s)", "function ocrMount()");
  const p = { name: "Aucma", start: "2026-11-01", end: "2026-11-30", emps: [] };
  const mk = (n, div = "PROCESSING") => p.emps.push({ n, div, a: {}, q: {}, j: {}, k: {}, t: {} });
  mk("BUDI SANTOSO"); mk("SITI AMINAH"); mk("DIO FANJUDHA", "PHL");
  const calls = { save: 0, render: 0, aud: [] };
  const days = (pp) => { const r = []; for (let d = new Date(pp.start + "T00:00:00Z"); d <= new Date(pp.end + "T00:00:00Z"); d = new Date(d.getTime() + 864e5)) r.push(d.toISOString().slice(0, 10)); return r; };
  const f = new Function("S", "days", "fmtD", "aud", "save", "render", `${code}; return { ocrAdapter, ocrTelat };`);
  const api = f({ cur: "Aucma" }, days, (d) => d, (a) => calls.aud.push(a), () => calls.save++, () => calls.render++);
  return { p, calls, ad: api.ocrAdapter(p), telat: api.ocrTelat };
}

test("SCM: telat dibaca dari bentuk yang dikenal", () => {
  const { telat } = scm();
  assert.deepStrictEqual(["15", "15 MENIT", "1:20", "", "abc", "700"].map(telat), [15, 15, 80, 0, 0, 600]);
});

test("SCM: roster, rentang tanggal, dan penulisan status per hari", async () => {
  const { p, calls, ad } = scm();
  // V62: roster ikut membawa NIK & jenis (dipakai Absen WA untuk mencocokkan NIK di caption)
  assert.deepStrictEqual(J(ad.roster()), [{ id: "i:0", nama: "BUDI SANTOSO", nik: "", tipe: "Reguler" }, { id: "i:1", nama: "SITI AMINAH", nik: "", tipe: "Reguler" },
    { id: "i:2", nama: "DIO FANJUDHA", nik: "", tipe: "PHL" }]);
  assert.strictEqual(ad.dateError("2026-11-12"), "");
  assert.match(ad.dateError("2026-12-02"), /di luar periode/);
  const rows = [
    { nama: "BUDI SANTOSO", karyawan_id: "i:0", nama_match: "BUDI SANTOSO", status: "H", telat: "15", keterangan: "" },
    { nama: "SITI AMINAH", karyawan_id: "i:1", nama_match: "SITI AMINAH", status: "S", telat: "", keterangan: "" },
    { nama: "TONO HARTONO", karyawan_id: "", status: "A" },
    { nama: "RINA", karyawan_id: "i:9", nama_match: "RINA", status: "H" },
    { nama: "LINA SARI", karyawan_id: "__new", status: "H", jenis: "PHL_1_HARI", keterangan: "PHL 1 HARI" },
    { nama: "KOSONG", karyawan_id: "i:0", status: "" },
  ];
  p.emps[0].q["2026-11-12"] = 1;
  const r = await ad.apply("2026-11-12", rows);
  assert.strictEqual(r.written, 3);
  assert.deepStrictEqual(r.skipped.map((s) => s.why), ["karyawan belum dipilih", "daftar karyawan berubah, pilih ulang", "tanpa status"]);
  assert.strictEqual(p.emps[0].a["2026-11-12"], "H");
  assert.strictEqual(p.emps[0].t["2026-11-12"], 15);
  assert.strictEqual(p.emps[0].q["2026-11-12"], undefined, "tanda ragu dihapus setelah diperiksa pengguna");
  assert.strictEqual(p.emps[1].a["2026-11-12"], "S");
  const baru = p.emps[3];
  assert.deepStrictEqual([baru.n, baru.div, baru.a["2026-11-12"], baru.k["2026-11-12"], baru.bp], ["LINA SARI", "PHL", "H", "PHL 1 HARI", false]);
  assert.deepStrictEqual([calls.save, calls.render, calls.aud.length], [1, 1, 1]);
});

test("SCM: karyawan baru dengan nama yang sudah ada tidak digandakan; tanpa tulisan = tidak menyimpan", async () => {
  const { p, calls, ad } = scm();
  await ad.apply("2026-11-03", [{ nama: "budi santoso", karyawan_id: "__new", status: "I" }]);
  assert.strictEqual(p.emps.length, 3);
  assert.strictEqual(p.emps[0].a["2026-11-03"], "I");
  const none = await ad.apply("2026-11-04", [{ nama: "X", karyawan_id: "", status: "H" }]);
  assert.strictEqual(none.written, 0);
  assert.strictEqual(calls.save, 1);
});

test("SCM (V62 Absen WA): keep_extra hanya menandai hadir, telat & keterangan hari itu tetap", async () => {
  const { p, calls, ad } = scm();
  p.emps[0].t["2026-11-07"] = 30;
  p.emps[0].k["2026-11-07"] = "LEMBUR 2 JAM";
  const r = await ad.apply("2026-11-07", [{ nama: "WA#0", karyawan_id: "i:0", nama_match: "BUDI SANTOSO", status: "H", telat: "", keterangan: "", jam: "07:58", keep_extra: true }]);
  assert.strictEqual(r.written, 1);
  assert.deepStrictEqual([p.emps[0].a["2026-11-07"], p.emps[0].t["2026-11-07"], p.emps[0].k["2026-11-07"]], ["H", 30, "LEMBUR 2 JAM"]);
  assert.match(calls.aud[0], /^Absen WA:/);
});

// ---------------------------------------------------------------- Gateway
function gw() {
  const code = slice("gw", "function ocrAdapter()", "function ocrMount()");
  const S = { month: "2026-11", docs: {}, master: [
    { nik: "3573000000000001", nama: "BUDI SANTOSO", tipe: "REGULER" },
    { nik: "3573000000000002", nama: "SITI AMINAH", tipe: "PHL" },
    { nik: "3573000000000003", nama: "AGUS OFF", tipe: "REGULER", off: true } ] };
  const saved = [], stored = [];
  const f = new Function("S", "window", "monthOf", "mLabel", "pad", "clone", "tcode", "saveDoc", "save", `${code}; return ocrAdapter;`);
  const ad = f(S, { __W: { PF: "sub_pagi_" }, __G: { gw: "SUB" } }, (d) => d.slice(0, 7), (m) => m, (n) => String(n).padStart(2, "0"),
    (o) => JSON.parse(JSON.stringify(o)), (t) => (t === "REGULER" ? "R" : t === "KERNET" ? "K" : "P"), async (doc) => { saved.push(doc); S.docs[S.month] = doc; },
    async (col, id, data) => { stored.push([col, id, data]); })();
  return { S, ad, saved, stored };
}

test("Gateway: lingkup, roster tanpa karyawan nonaktif, dan batas bulan", () => {
  const { ad } = gw();
  assert.strictEqual(ad.scope, "sub_pagi_");
  assert.strictEqual(ad.site, "SUB");
  assert.deepStrictEqual(J(ad.roster()).map((r) => r.id), ["3573000000000001|REGULER", "3573000000000002|PHL"]);
  assert.strictEqual(ad.dateError("2026-11-12"), "");
  assert.match(ad.dateError("2026-12-01"), /bukan bulan proyek/);
});

test("Gateway: H menambah entri harian, I/A/S jadi koreksi status, ditulis sekali", async () => {
  const { S, ad, saved } = gw();
  S.docs["2026-11"] = { days: { "12": [["3573000000000002", "08:00", "P", "", "X"]] }, ov: { "3573000000000002|12": "A" } };
  const rows = [
    { nama: "BUDI SANTOSO", karyawan_id: "3573000000000001|REGULER", nama_match: "BUDI SANTOSO", status: "H" },
    { nama: "SITI AMINAH", karyawan_id: "3573000000000002|PHL", nama_match: "SITI AMINAH", status: "S" },
    { nama: "BUDI SANTOSO", karyawan_id: "3573000000000001|REGULER", nama_match: "BUDI SANTOSO", status: "A" },
    { nama: "ORANG LAIN", karyawan_id: "", status: "H" },
    { nama: "AGUS OFF", karyawan_id: "3573000000000003|REGULER", status: "H" },
  ];
  const r = await ad.apply("2026-11-12", rows);
  assert.strictEqual(saved.length, 1);
  assert.strictEqual(r.written, 3);
  assert.deepStrictEqual(r.skipped.map((s) => s.why), ["karyawan ganda di gambar (yang terakhir dipakai)", "karyawan belum dipilih", "karyawan tidak ada di proyek"]);
  const day = saved[0].days["12"];
  assert.strictEqual(day.length, 2);
  assert.deepStrictEqual(day[1], ["3573000000000001", "", "R", "", "M"]);
  assert.strictEqual(day[0][1], "08:00", "entri mesin absen yang sudah ada tidak diubah");
  assert.strictEqual(saved[0].ov["3573000000000002|12"], "I", "Sakit dicatat sebagai I");
  assert.strictEqual(saved[0].ov["3573000000000001|12"], "A", "baris terakhir untuk karyawan ganda yang dipakai");
  assert.match(r.notes[0], /Sakit dicatat sebagai I/);
});

test("Gateway: H menghapus koreksi status lama; tanpa baris tertulis tidak menyimpan", async () => {
  const { S, ad, saved } = gw();
  S.docs["2026-11"] = { days: {}, ov: { "3573000000000001|05": "T" } };
  await ad.apply("2026-11-05", [{ nama: "BUDI SANTOSO", karyawan_id: "3573000000000001|REGULER", status: "H" }]);
  assert.strictEqual(saved[0].ov["3573000000000001|05"], undefined);
  const none = await ad.apply("2026-11-06", [{ nama: "X", karyawan_id: "", status: "H" }]);
  assert.strictEqual(none.written, 0);
  assert.strictEqual(saved.length, 1);
});

test("Gateway (V62 Absen WA): jam masuk dari foto dicatat, penanda sumber WA, entri lama tidak diubah", async () => {
  const { S, ad, saved } = gw();
  S.docs["2026-11"] = { days: { "20": [["3573000000000002", "19:00", "P", "", "M"]] }, ov: {} };
  const r = await ad.apply("2026-11-20", [
    { nama: "WA#0", karyawan_id: "3573000000000001|REGULER", nama_match: "BUDI SANTOSO", status: "H", jam: "19:35", keep_extra: true },
    { nama: "WA#1", karyawan_id: "3573000000000002|PHL", nama_match: "SITI AMINAH", status: "H", jam: "19:52", keep_extra: true },
  ]);
  assert.strictEqual(r.written, 2);
  assert.deepStrictEqual(saved[0].days["20"], [["3573000000000002", "19:00", "P", "", "M"], ["3573000000000001", "19:35", "R", "", "WA"]]);
  assert.deepStrictEqual(J(ad.roster())[0], { id: "3573000000000001|REGULER", nama: "BUDI SANTOSO", nik: "3573000000000001", tipe: "REGULER" });
});

// ---------------------------------------------------------------- 2.0: "+ Karyawan baru" dari Absen OCR
test("Gateway (2.0): karyawan baru dari OCR masuk daftar karyawan proyek dengan NIK & jenis", async () => {
  const { S, ad, saved, stored } = gw();
  assert.strictEqual(ad.allowNew, true);
  assert.strictEqual(ad.newNikRequired, true);
  S.docs["2026-11"] = { days: {}, ov: {} };
  const r = await ad.apply("2026-11-12", [
    { nama: "JOKO BARU", karyawan_id: "__new", status: "H", nik_baru: "3573000000000099", tipe_baru: "PHL" },
    { nama: "TANPA NIK", karyawan_id: "__new", status: "H", nik_baru: "" },
    { nama: "", karyawan_id: "__new", status: "H", nik_baru: "3573000000000098" },
  ]);
  assert.strictEqual(r.written, 1);
  assert.deepStrictEqual(r.skipped.map((x) => x.why), ["NIK karyawan baru harus 16 digit", "tanpa nama"]);
  assert.strictEqual(stored.length, 1);
  assert.deepStrictEqual([stored[0][0], stored[0][1]], ["master", "all"]);
  const baru = stored[0][2].list.find((m) => m.nik === "3573000000000099");
  assert.deepStrictEqual([baru.nama, baru.tipe, baru.doj], ["JOKO BARU", "PHL", "2026-11-12"]);
  assert.ok(S.master.some((m) => m.nik === "3573000000000099"), "daftar karyawan di layar ikut diperbarui");
  assert.deepStrictEqual(saved[0].days["12"][0].slice(0, 3), ["3573000000000099", "", "P"]);
  assert.match(r.notes.join(" "), /1 karyawan baru/);
  // diterapkan lagi: NIK yang sama tidak ditambahkan dua kali
  const r2 = await ad.apply("2026-11-13", [{ nama: "JOKO BARU", karyawan_id: "__new", status: "H", nik_baru: "3573000000000099", tipe_baru: "PHL" }]);
  assert.strictEqual(r2.written, 1);
  assert.strictEqual(stored.length, 1);
});

test("SCM (2.0): karyawan baru memakai jenis & NIK yang diisi", async () => {
  const { p, ad } = scm();
  const r = await ad.apply("2026-11-08", [{ nama: "RUDI BARU", karyawan_id: "__new", status: "H", tipe_baru: "PHL", nik_baru: "3573000000000077" }]);
  assert.strictEqual(r.written, 1);
  const e = p.emps.find((x) => x.n === "RUDI BARU");
  assert.deepStrictEqual([e.div, e.nik, e.a["2026-11-08"]], ["PHL", "3573000000000077", "H"]);
});
