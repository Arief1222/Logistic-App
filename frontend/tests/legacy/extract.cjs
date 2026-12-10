/* V59 — Ekstraksi fungsi hitung dari file JS/HTML modul beserta semua deklarasi yang dibutuhkannya,
   agar bisa dijalankan di Node tanpa browser (dipakai uji Gateway vs GW.html & SCM vs SCM.html).

   pakai: const { load } = require("./extract.cjs");  const ctx = load(code, ["calcReg", ...], { sandbox });
   - code   : teks JavaScript (untuk HTML, gabungkan isi <script> dulu — lihat scriptsOf()).
   - roots  : nama fungsi/konstanta yang dibutuhkan.
   - sandbox: objek global tiruan (S, window, document, toast, ...). Nama di sandbox TIDAK diambil dari file.
   TypeScript dicari di node_modules global (prettier/ts biasanya ada) atau lewat TS_PATH. */
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

function loadTs() {
  const cands = [process.env.TS_PATH, "typescript", "/opt/node22/lib/node_modules/typescript", "/usr/lib/node_modules/typescript",
    "/usr/local/lib/node_modules/typescript"].filter(Boolean);
  for (const c of cands) {
    try {
      return require(c);
    } catch (e) {}
  }
  throw new Error("Paket 'typescript' tidak ditemukan (npm i -g typescript, atau setel TS_PATH).");
}

function scriptsOf(html) {
  const out = [];
  const re = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    if (/xlsx-js-style/.test(m[1].slice(0, 300))) continue;
    out.push(m[1]);
  }
  return out.join("\n;\n");
}

function collect(code, prefer) {
  const ts = loadTs();
  const sf = ts.createSourceFile("m.js", code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const decls = new Map(); // nama → [{kind, text, pos, node}]
  const add = (name, kind, node, textNode) => {
    if (!decls.has(name)) decls.set(name, []);
    decls.get(name).push({ kind, pos: node.getStart(sf), text: (textNode || node).getText(sf), node });
  };
  // Hanya deklarasi "tingkat modul": tingkat atas, blok biasa, badan IIFE, dan pembungkus window.__MOD.x = function(){with(){...}}.
  const isScopeFn = (n) => {
    if (!(ts.isFunctionExpression(n) || ts.isArrowFunction(n))) return false;
    let p = n.parent;
    while (p && ts.isParenthesizedExpression(p)) p = p.parent;
    if (p && ts.isCallExpression(p) && (p.expression === n || ts.isParenthesizedExpression(p.expression))) return true; // IIFE
    if (p && ts.isBinaryExpression(p) && /__MOD/.test(p.left.getText(sf))) return true;
    return false;
  };
  (function visit(n) {
    if (ts.isFunctionDeclaration(n) && n.name) {
      add(n.name.text, "fn", n);
      return; // isi fungsi bukan tingkat modul
    }
    if (ts.isVariableStatement(n)) {
      for (const d of n.declarationList.declarations)
        if (ts.isIdentifier(d.name) && d.initializer) add(d.name.text, "var", d, d);
      return;
    }
    if ((ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n) || ts.isClassDeclaration(n) ||
         ts.isClassExpression(n)) && !isScopeFn(n)) return;
    ts.forEachChild(n, visit);
  })(sf);
  const localsOf = (node) => {
    const L = new Set();
    const bind = (nm) => {
      if (!nm) return;
      if (ts.isIdentifier(nm)) L.add(nm.text);
      else if (ts.isObjectBindingPattern(nm) || ts.isArrayBindingPattern(nm)) nm.elements.forEach((e) => e && e.name && bind(e.name));
    };
    (function v(n, top) {
      if (!top && (ts.isVariableDeclaration(n) || ts.isParameter(n))) bind(n.name);
      if (!top && ts.isFunctionDeclaration(n) && n.name) L.add(n.name.text);
      if (ts.isCatchClause(n) && n.variableDeclaration) bind(n.variableDeclaration.name);
      if (ts.isParameter(n)) bind(n.name);
      ts.forEachChild(n, (c) => v(c, false));
    })(node, true);
    return L;
  };
  const idsOf = (node) => {
    const s = new Set();
    (function v(n) {
      if (ts.isIdentifier(n)) {
        const p = n.parent;
        const isProp = (p && ts.isPropertyAccessExpression(p) && p.name === n) || (p && (ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p)) && p.name === n) ||
          (p && (ts.isParameter(p) || ts.isBindingElement(p)) && p.name === n);
        if (!isProp) s.add(n.text);
      }
      ts.forEachChild(n, v);
    })(node);
    return s;
  };
  return { ts, sf, decls, idsOf, localsOf, prefer: prefer || {} };
}

/** Ambil kode untuk roots + dependensinya. prefer[nama] = "first" | "last" | indeks. */
function extract(code, roots, opts = {}) {
  const { decls, idsOf, localsOf, prefer } = collect(code, opts.prefer);
  const skip = new Set(opts.skip || []);
  const picked = new Map();
  const queue = [...roots];
  while (queue.length) {
    const name = queue.shift();
    if (picked.has(name) || skip.has(name) || !decls.has(name)) continue;
    const list = decls.get(name);
    const how = prefer[name];
    const d = how === "last" ? list[list.length - 1] : typeof how === "number" ? list[how] : list[0];
    picked.set(name, d);
    const loc = localsOf(d.node);
    for (const id of idsOf(d.node)) if (!loc.has(id) && !picked.has(id) && decls.has(id) && !skip.has(id)) queue.push(id);
  }
  const vars = [...picked.entries()].filter(([, d]) => d.kind === "var").sort((a, b) => a[1].pos - b[1].pos);
  const fns = [...picked.entries()].filter(([, d]) => d.kind === "fn");
  let src = fns.map(([, d]) => d.text).join("\n");
  // var dibuat sebagai var global (bukan const) agar urutan & penimpaan aman di vm
  src += "\n" + vars.map(([n, d]) => `var ${d.text};`).join("\n");
  src += "\n;this.__exports = {" + roots.filter((r) => picked.has(r)).join(",") + "};";
  return { src, names: [...picked.keys()] };
}

function load(code, roots, opts = {}) {
  const { src, names } = extract(code, roots, opts);
  const sb = Object.assign({ console, Math, JSON, Date, Number, String, Object, Array, Set, Map, RegExp, isFinite, parseFloat, parseInt,
    Promise, Intl, Error, TypeError, Symbol, encodeURIComponent, decodeURIComponent, setTimeout, clearTimeout }, opts.sandbox || {});
  sb.window = sb.window || sb;
  vm.createContext(sb);
  try {
    vm.runInContext(src, sb, { filename: opts.filename || "extracted.js" });
  } catch (e) {
    e.message += " | diekstrak: " + names.join(",");
    throw e;
  }
  return Object.assign(sb.__exports, { __sandbox: sb, __names: names, __src: src });
}

module.exports = { scriptsOf, extract, load, readText: (p) => fs.readFileSync(path.resolve(p), "utf8") };
