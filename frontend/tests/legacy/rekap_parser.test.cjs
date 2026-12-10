/* 2.0.2 — parser Rekap Permintaan (dipakai extension WA Tools & dashboard). Kata OCR = hasil PaddleOCR server. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const HELPERS = path.join(__dirname, "../../public/legacy/helpers");
const EXT = path.join(__dirname, "../../../extension-absen-wa/utils/rekap");
// "type": "module" → file .js dimuat sebagai ESM dan memasang global (sama seperti di browser).
require(path.join(HELPERS, "rekap-ocrtable.js"));
require(path.join(HELPERS, "rekap-permintaan.js"));
const T = globalThis.WARekapTable;
const R = globalThis.WARekapText;

test("salinan parser di dashboard sama persis dengan sumber di extension", () => {
  for (const [web, ext] of [["rekap-ocrtable.js", "ocrtable.js"], ["rekap-permintaan.js", "permintaan.js"]]) {
    const p = path.join(EXT, ext);
    if (!fs.existsSync(p)) return; // paket tanpa folder extension
    assert.equal(fs.readFileSync(path.join(HELPERS, web), "utf8"), fs.readFileSync(p, "utf8"), `${web} berbeda dengan extension/${ext}`);
  }
});

test("permintaan teks: tanggal besok, jam, shift, jumlah, project, mention", () => {
  const p = R.parsePermintaan("Selamat pagi, mohon dibantu 5 PHL besok shift pagi project Leno jam 08.00-20.00 @Admin", new Date(2026, 11, 10, 8, 15), false);
  assert.deepEqual([p.tanggal, p.tanggalEksplisit, p.shift, p.jam, p.qty, p.jenis, p.project, p.mentions],
    ["2026-12-11", true, "Pagi", "08.00-20.00", 5, "PHL", "Leno", ["@Admin"]]);
  assert.equal(R.parsePermintaan("Permintaan 3 orang untuk project Leno besok malam", new Date(2026, 11, 10)).project, "Leno");
  assert.equal(R.parsePermintaan("Terima kasih sudah dibantu PHL nya", new Date()), null);
  assert.equal(R.parsePermintaan("rapat jam 3", new Date()), null);
  const d = R.parsePermintaan("butuh 4 orang tanggal 2 januari 2027 project J&T Cargo", new Date(2026, 11, 10));
  assert.equal(d.tanggal, "2027-01-02");
  assert.equal(R.buatRekap([p], "2026-12-11"), "Leno\nshift 08.00 - 20.00 - total 5");
  assert.equal(R.waktuDariPrePlain("[8:15 PM, 12/10/2026] Budi: ").getHours(), 20);
});

test("tabel kuota dari kata PaddleOCR: gateway, vendor, angka per hari, koreksi dari baris total", () => {
  const w = (text, x0, y0, x1, y1) => ({ text, bbox: { x0, y0, x1, y1 } });
  const words = [w("GATEWAY", 30, 20, 150, 46), w("SUB", 160, 20, 210, 46)];
  ["SENIN", "SELASA", "RABU", "KAMIS", "JUMAT", "SABTU", "MINGGU"].forEach((d, i) => words.push(w(d, 330 + i * 135, 80, 420 + i * 135, 106)));
  const row = (y, vendor, jam, vals) => {
    words.push(w(vendor, 30, y, 140, y + 26));
    if (jam) words.push(w(jam, 170, y, 320, y + 26));
    vals.forEach((v, i) => words.push(w(String(v), 355 + i * 135, y, 385 + i * 135, y + 26)));
  };
  row(140, "SHELTER", "08:00-20:00", [10, 0, 10, 10, 15, 20, 5]); // selasa "10" terbaca "0" → dikoreksi dari baris total
  row(200, "BSM", "08:00-20:00", [5, 7, 5, 5, 5, 10, 0]);
  row(260, "TOTAL", "", [15, 17, 15, 15, 20, 30, 5]);
  const t = T.parseTable(words, new Date("2026-12-07T02:00:00Z"));
  assert.equal(t.gateways[0].name, "SUB");
  const rows = t.gateways[0].blocks[0].rows;
  assert.deepEqual(rows.map((r) => r.vendor), ["SHELTER", "BSM"]);
  assert.equal(rows[0].vals.selasa, 10);
  assert.equal(rows[0].fixed.selasa, true);
  const txt = T.buatRekapGambar([{ table: t, msgDate: t.msgDate }], "2026-12-08", R.labelTanggal, [""]);
  assert.match(txt, /Shift 08:00-20:00 — total 17/);
  assert.match(txt, /- SHELTER 10\*/);
  assert.match(txt, /- BSM 7\n/);
});
