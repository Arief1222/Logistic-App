/* Modul SCM — dipasang langsung di dashboard (V58). Kode asli modul, dibungkus sandbox. */
window.__MOD = window.__MOD || {};
window.__MOD.scm = function (__sb) {
  with (__sb) {
/*XLSXSTART*/
/* V58: Excel dikerjakan di server — pengganti ringan SheetJS (hanya fungsi yang dipakai modul ini).
   XLSX.read(file) dan XLSX.write(wb) sekarang async (memanggil /api/v1/xlsx/*). */
var XLSX = (function () {
  const L = (c) => {
    let s = "",
      n = c + 1;
    while (n > 0) {
      const m = (n - 1) % 26;
      s = String.fromCharCode(65 + m) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  };
  const decode_col = (s) => {
    let n = 0;
    for (const ch of s) n = n * 26 + ch.charCodeAt(0) - 64;
    return n - 1;
  };
  const encode_cell = (o) => L(o.c) + (o.r + 1);
  const decode_cell = (a) => {
    const m = /^([A-Z]+)(\d+)$/.exec(String(a || "A1").toUpperCase()) || [0, "A", "1"];
    return { c: decode_col(m[1]), r: +m[2] - 1 };
  };
  const decode_range = (ref) => {
    const [a, b] = String(ref || "A1").split(":");
    return { s: decode_cell(a), e: decode_cell(b || a) };
  };
  const encode_range = (s, e) => (e ? encode_cell(s) + ":" + encode_cell(e) : encode_cell(s.s) + ":" + encode_cell(s.e));
  function aoa_to_sheet(aoa) {
    const ws = {};
    let mr = 0,
      mc = 0;
    (aoa || []).forEach((row, r) =>
      (row || []).forEach((x, c) => {
        if (x === undefined || x === null) return;
        let cell;
        if (x instanceof Date) cell = { v: x.toISOString(), t: "d" };
        else if (typeof x === "object") cell = { ...x };
        else cell = { v: x, t: typeof x === "number" ? "n" : typeof x === "boolean" ? "b" : "s" };
        ws[encode_cell({ r, c })] = cell;
        mr = Math.max(mr, r);
        mc = Math.max(mc, c);
      }),
    );
    ws["!ref"] = encode_range({ s: { r: 0, c: 0 }, e: { r: mr, c: mc } });
    return ws;
  }
  const text = (cell) => (cell == null ? "" : cell.w != null ? cell.w : cell.v == null ? "" : String(cell.v));
  function sheet_to_json(ws, o) {
    o = o || {};
    if (!ws || !ws["!ref"]) return [];
    const R = decode_range(ws["!ref"]),
      out = [],
      dv = "defval" in o ? o.defval : undefined;
    for (let r = R.s.r; r <= R.e.r; r++) {
      const row = [];
      let any = false;
      for (let c = R.s.c; c <= R.e.c; c++) {
        const cell = ws[encode_cell({ r, c })];
        if (cell && cell.v != null && cell.v !== "") any = true;
        row[c - R.s.c] = cell ? (o.raw === false ? text(cell) : cell.v) : dv;
      }
      if (any || o.blankrows !== false) out.push(row);
    }
    if (o.header === 1) return out;
    const head = out.shift() || [];
    return out.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
  }
  function sheet_to_csv(ws, o) {
    o = o || {};
    return sheet_to_json(ws, { header: 1, raw: false, defval: "", blankrows: o.blankrows })
      .filter((r) => o.blankrows !== false || r.some((x) => String(x).trim()))
      .map((r) => r.map((x) => (/[",\n]/.test(String(x)) ? '"' + String(x).replace(/"/g, '""') + '"' : x)).join(o.FS || ","))
      .join("\n");
  }
  async function post(url, body, type) {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": type }, body });
    if (!r.ok) {
      let b = {};
      try {
        b = await r.json();
      } catch (e) {}
      throw new Error(b.detail || "Server Excel gagal (HTTP " + r.status + ")");
    }
    return r;
  }
  return {
    async read(file) {
      const name = (file && file.name) || "file.xlsx";
      const r = await post("/api/v1/xlsx/read?name=" + encodeURIComponent(name), file, "application/octet-stream");
      return r.json();
    },
    async write(wb) {
      const r = await post("/api/v1/xlsx/build", JSON.stringify({ kind: "sheetjs", book: wb }), "application/json");
      return r.arrayBuffer();
    },
    utils: {
      aoa_to_sheet,
      sheet_to_json,
      sheet_to_csv,
      encode_col: L,
      decode_col,
      encode_cell,
      decode_cell,
      encode_range,
      decode_range,
      book_new: () => ({ SheetNames: [], Sheets: {} }),
      book_append_sheet(wb, ws, name) {
        name = name || "Sheet" + (wb.SheetNames.length + 1);
        wb.SheetNames.push(name);
        wb.Sheets[name] = ws;
      },
    },
  };
})();
/*XLSXEND*/

;

const $ = (s) => document.querySelector(s),
  app = $("#app");
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const rp = (n) => Math.round(n).toLocaleString("id-ID");
let ROS = {},
  CLIENT = "",
  DEFBANK = "",
  SEED = {};
const SEEDBLOB = {
  s: "CQBE+faSw66zM/++kEnqdg==",
  it: 250000,
  iv: "Q9O8WqHJLZK25yCf",
  d: "1o6kBUeYjcCAy1TLGtjm+jOr6Ywd4WjACvNGgFuHVa0L/K8HRu4Lqtk74JSikFIO3meFfE+P6RkTZaFD+HfH7nE1W/h6vtO+Ma459RwrU+y+u99IXw4dsj6xottrC64OVYWpcnuyHGkDqW4HaMTv8n6u3rhpdMN9NrOtoJaIsUT3JUay1XhC45jUyHLt5xUNZk9tddHNr6FZ5IInAM8NfVkO+eEELoa5ba2uWOV44k0b3bPFwmpNawSgdJ0+og/1gr6gMdmP0sgXU57dOp++s8oh1Xx5L8EFFcqhdVnqMWHl8q4/GbHXslVa3cwh0etWnY3YqXHxHPizx3mSudY/wgXrrVpivLlgY54z0Y+X+3SbwEhXuwVrZwBB2oUUFquAdGX4YBctMXl6+o+0xAmTMDLCxoV6+UGLGPcbuzc16MvRVGriQ9J0tdWEsEFrkLSXYD1CFV/I8u1XFIlFs7WxD6+wHNNj1wlB5R8rT/crAwuwBPf/OJTfUsysLlmAK/n8Dnu5KA53P7MvbFqo1twIbeha1OrV5QClBjUMaQp8r1lTNiHIAwY6kKYfBvXABZE2EndBCTqAzEvjRwhQ1mlSLQhodDYFaoBXQBNzvn4CpfBomScS7ltNhzss4q00+RmwwcXkuDV0bLv2FqVEjRpl9rpS1UqUWj8qPdkT+zHWSl5eDCan+3ZqKmJLmorfOjC581PiLOujNvBcO527c28tIKPSSOJJK7bTtwlXqVBqsdKrqQiMVaHZzH/+RNYku+hqnmXfGZPphxla2RDbDL1Vo/TX7GLbJ6Wf9Cl1f5WkWAbUSek97Mu9Px8n0D8dazS5bKg4CVNRRBmtHh7pUWLL6kjXc9LiulcQhosx6l8i7dnRVx2VZSNKEhZiJ9qkoEouVGQ5QiQkdMlbxq+kbFLmbAYQLvPmWH3pLB/hcebuQMANcvD7/3wnkOc3izudlWgjz4cx9A3R2ceoeQqiRJLns+nlRx+yCyTrb8fQe9CQXFwHPPy12LHt+nxFjE92PcMHXTrVOogpFPitd4rjKk1BmZvQCotzbRtXYJ22oPXj0gO+1Suayau8jzmpr2/wnqaLegu7kFy12gk6J19NrtyxuLOg+GFiEQure0s2uKeMv3uzXBLF8/DFHylZZ86QPAkCWNgUZCuCOe995JhkvZuj1eKKR0Xrc7VeBjomis004/ZFGa4DCsklCpnlyk57lf9O47FHuxmjOJyiSmkRSrt+WZVZX+5LvYR8RWd/vQzdAoKx2R3jkz2r7coT/hFnD+k3BscekuKxfQG6zOxWFkbciKNfLcaiRBKUXZ/4pBBWm8wZk9r+z9Argf1joWuGKZkM4Sl6m/L1adSb6+YyExyG0g3DRlzUDc6aynC5QTbWbbYABTXv/EgPnbCyN/PZejX8imsGWcA1W8At+2fZY2OWCzuhRXRd93i4yv7H8DoQcKLIQ5zQutGMVlTKhV4Hi/w79/kDwY8fOywm3H9QNLJknZN9x4mI+lhbBCC1NJ4wAmxFRLPoeeML9ApocYxFYHQVBPwxVUPV4NjcqNv8NcWKNPmsLuW40cWtw7paPkPNXCTzSW7JXs4jJnYWOA7LJIj7/Bvx1qKJPOX7FAMjXNhtbCnHeT3zvI75d2y/mpJDhkxlVgYIrkF78vgx5KmwbpgX6mKuTiWzF6E275SCLJjzdySCkDhrdodvRjcp7T/i2jZxl54Gp0MLE6m5M4VPLRsBSN28ttK2/505Acu4LgJV0i0XqGg/r3X0lRfjdxM1wA+ISdKUWuDuJ1SASWvsckPKKTrSNxnatP2Vj8fRs3F087ftiekoI7/A6I+6KxQSJrB5MljeesreZRGGxvqaNR28FeX49CqtYa30iXRFWZGZ5h1OmPYRNXEfNc0xuhP+faccJNIHzxnoDUrHLfgspTU4omgBYxtFUJMXgkCHfZaweXFciTMXoTHwNDo4OOcmJYqT0FdKlttd8TqU4/4w4xcEOKrPdfqL01wZGJY0y85sShij2T2Fytmt9ZLvAJ/K1XtQhOX9daDZDlGqROjTQf95YsDPm0D1in0yJB1Pg0SzIDWH6jNpR0f1KPTQjtVRT/OkCr7iIrW/KtvhE1BDZT6y1qVUp0DlEZgUu6mwZ4O7h5qid78En2bJWCKukU1aa6UY84Xcrmw8rVsIH05v3PQBZ76dEbMHEs5/+wuQlYRNdailNqQO0d5gxvhB5T7lv9gZXyXi+K5j2EFYpmk3voJHVzQrGF8yTLwPc2gPq1ukENYf/Q52ztLtj+3R256SK4/2P0UcNTt59Sj/rnevk4Rb0UmHLDaDZAcMdlABdQWtWPpyjHSMacFtFgogs6bwz+FGqC6P4HIatom7mnfsqXiz7YAFYxeu8C5B4StXFIEfzF0WtdrVUfMRwbRdlgYNV3y6MxgxIBtCMkB55WCE12u76g34nvgXliKGHZpdFh5KOeTU64gVFEH6WH1PoSCJNaV0I01A3QfwcmuIk+y02bN9/4qoEUJy/thZFC+L/nzNbvkBxFRvIUxdZ91Wp8X4azOx8KJWc5xudUIVZ4hLebFRCOgKWwNe4QPtxDh6L7J3QVDkfxzBRWhxARUbZ+0RRjQbEjT30u/sO4gMMyaJ8HRFoc0V/MoO7V1Q7fO4hVmvt4d8a063k3de+XCbQPu9jM1xIqk8nbyZlVoNzUBqX7pekBuWbLz8z9h2BzKzDD2bVjUCqstO8pv+A4QKTgmsvEbWTb6wo9/H9ktYsKBT2qNyvF9QCvlWD97TRwA4QnXCkByaeMLbPjTiIVXbtBo3bcH7kTzx2mUIgk7aOFx31H7OC0qnv2ryuOiohWrqLcE30wGlcrcqeSxIBI4JYS+xKELGw324Zml3fDp5YPwwgMh4z7ZfgdQzbsG4FUtQyxAX4MPNRk8qbsM4cDU3u4wi6tGrtYhjwO/T4tJh7PaX1Ln8OKOUU64kGoGvSEC948v9707F4ALkqvrFA4Yw/Wnv9w6JrEJH05t2E4FLFILtCTInUHuJXOnmrFQ66nuVE97Od8xzwzEM9HG7Zr1rXjZ89unV9P92+krwhATCWsQHyHaF1zzmiq7pSIoYalGuYLhNcc1Z7kYLdSQbkHLkzAUTOclO5cTZYCgvR0LRl6bbNXvvKPx319R+HYpEtQc57IoSeHJLG1XSijy4SyC70xu2QyeWUSM+z6kBwec4uwzjuFRESmJ/7IgY3r39SSkeYoRWGVz1twMY5M9ki3Qe24f5JykyiPvvq4v1ywwH5SHWqYnXcCC3YIvcZP61DZ7damEF/ILqHwR4Z3V6n0K06rH3mY2apvhSVUk5mL8ZngP/rw7OqZkhLwu4KC3hpheMquA540MbFciOReTfuQclYZxHqi9qE5JOzUen7SW2QgMp7V10yzuYBCRPLRzEqqIHXO41OGtaCl5Xs96oZijzbYXtD9HCFmmf1M2gxrsmwsYh2WVosOIvLXLlw2BU06C+N//fzVof2Ob3mgGL2yTCsCIU6hA+6nD2smUkooO7XgKEgjdDQf2R3pM9du9A0PHvnokF5fbKi9uWrXBOsmFth3jFCM2vESWJTOuy/+vWcTwEtelEKbhyOYSGi4vk5VTBEoFp5cNuj6F/7Tc3ro5/92RpzgPQtbrSCgmKH4+JxKgV4cpU5uzQVFfOgw+vfQfEglh/slcU0yfNXLt7aTAWEvmooaqsnTsGl5cdagjpR+Y2vS3CipW/yuCaM86m4IjFjy1z35y30JPf5Kefa/8TTrSpx7wWZNG1ptmQeL6c0bFWSn4tA0lzI6lJ05YcJtzCXHJDk+BL6P120AXPGly3FhLeIAZSJU+5yoGYUr8DKe8Fn/5DqvPk65YHqe0DKUNdL8eaPYpBfVHXJfVx3xetUF1by5RIuTgoevbaT7SvKQinrYeAO284nLeEjAr8LZ23yksHgMtAn1SKOhPSuZhiXLTX2AoMNCSLDSR3lakbAekRp930iKKyfd7hiCC12bpgIGjeg35/rGzWeJZisU3UAI1HZZVDamWHGRwQksCYkQoJyfH4QUVf5Xp5v5uE1X480tVNjMygjaL9MgNOPMaW7wmF9G5AVcch6ryVTs7y6v/TkWKJ4zKANdde8VEQ9F+anpUXED9InLIzMwhSsQYV+uJDsl9DJd54MIPa9IdFPj0xKS8x/tIouW0U2kqtDenxclyivoFx2AfFAc8wImsvdtqcFkvjYzvfLmMIY7AK7mtHwHnnU3VbQhnom/G1Kga7QujTQ2/CLzuFJFY7ZWuQ4oQL/9sJpWc3wcdZcuD/xEzHJr3o93B3aXKRsJOXeygJ9MYdpcG73rUzZHp+nPrnmSkdY8J2CED2ia51NVhFtEqnGYYkgRUknvBuQ9K2gNuXFoSHwChR4b8sftBD53ImDiyAsYF6NHYbqIeyo13z7LFC/QUWJ+1mtoE2lDZfR55WDpnuL9ucZ1zOE2ScvJDE9g0aCjjRBtEwwufsrMmJUOEoAf6eb9ItsgtrnmY7m4BIGDlLj3mbAuob5b68P8rC1I14R44BQzCj816OntoNQbe2lsasBfyYwc4Rqt8WovOFE+f8iD9ScX8Z/xpXr309DS6SmzHpqksQBywW4XbXtYJEU6XDENJATAkPq2M1T5LIzC519WH3QX891JT0bWzV8ioRPCiL0wYFQfd5TUdK0To7yrHkG741Pj9wz1RbgB6M3AjwdVkb578o4tS4huOfBzGzBcK9MSsTXly/+13jW6pS4K5H0Q5uZS0Vs4S2da9IAx17xbKUaAQtctttCCLbeEkxbmewIJLRa/FhJSVbp0ymDMzpVVE5HL3ifypJmQcWOGn4PNyiz4EAYnxqS4DxIpmaz2satKSsD8ICJxxB4qlZJ+yAj7K4kRigAqarydFRbi1EJQJ0lFvrLJyd+VRQYUrn+Wd5AGC8HCbWvRrAKTgXsSzx4/sHvfetZae3iH9glsbEpEHbo3VtbPNdRHvYGug0rmIUWyttJ/qghtueay6nt3pWsYfPNfXQgzS7wgVOsbV4R2FTGL7Tytgeuu2V0uvh//9IztL0vkhZsEfxfOSV8hBVB/9NcnWIJD6hLZtg+hI4yW3tQsmjpJ3JirtsnmZpg5JsMofRdQ++Q/JRmAQq5Of9KicJkt9wjywUKt5ISAFs+m7OwFLqFK6bFKrhagaaBBv8kebVCv5/ZZrOsf1yClDYNwP7jFVfH5nuR8XdqfIMmOjyh8+v4CZKdj7Oi59HNl7V3oM9q1EotdIJcYGiMqjAxhLnEEMUVf18oNgyP73TGWu8X9RM9fPh+cA1Edb5byK2C4x7ICIQsPRVtYgJiTY/FKJ7YBFHuJre333a7hdJUbstOhD6uDVtDoI+1YovrRU3mf/wm+OX8RpGiG7lpfcvcgy7feHlkxUYO3DarHkPt/Dq8n3w6n75Q8emIs5FUZqSvVgdP7j/YwD5TaePXcv71mOHwhPd+mwPQkZUQV3zd5KWAHLo2oFJ/Wok6+DXGhd7cYVOVdUHepSILrG8ANrewsxHPyJ4vOrzA5JqEb8DCYzleOwb0Ns7QtZpKCU+zPm7AIzju6vrMBvWAt1a623aYl4ZcmeLVIM/oB5+tH8EmJFlpf0RfOq9OmikTsLWvHqB7KF9WIzwlT28t+n0JHui8Hv0Z1Z7rs+5MsMlD/1yd3l9AgR05cnYelaD69mhXgcWKLVK5UEz2/winBYvoc3Mm2LvavurmDL5hGHuu+pD6xM3pEPVPSLlyEWml2YKmcEhPhPbEVfE//yRSZ67YCfUlvqzXlyGg2+IDGULNsI/EQV5NDvvZzyjrb8Jcg3jg3Cw1vcGEahva6rCM6NW6yzs2S/cSycyslbbftIqYPTROZiJzsBpOVknjga2WnB8EmLJuVW/vTtoWoMpkVQNL0jM2X1bOezxCG3MKNd7Z5hiucTvK3mUWHkYWsQ1egOb5m91hx/JyRDXx1qd0fjWKmpjKGo/80D9XF6kQFGk6YSPDaQDQ34N4Tzn7/DmJA8dYkkd/6f9LA5KoVgRVGMxRM0RdQ32kKmEqSJJldCslaH/eKriW9k0/mqa8cPAvQOQUFsK5XMQn/Q1L54vo8FwxIPNWvRjl17d+yAoLdJgN/lQYzNq/1wui/a4UWhfyAdpgGbEmYWEAlLiA3xbJGPNB9Uo4O8FRCEfNyQsA7HKb8MwtnU5/UbYmxrNGPOj0xVUAospFjzJRqtfpgd5XcV44R+ofGeagHOsqQLKQ6FseWOoQXusQN2d1phddVPH0WiE/awQMGgpCAdpID7HYzHhrek0sx2BJNmJZHMx+/y6OtcOV1LuArJPP/xh/8nuKBQXH7Sj/CleNzx+r8eS/bPaYcCZDJUKstaE+hjAqF/wN+J8CT1Ka9hgGWbYRxrQs/A2V/nAv3IhS1JUnOl6uNP8bCVAUlthpLTmyqFgQDJQSnKef7vRAdm1zEdUW8715HjduSbjX5MP4ByFK53MFJLyqAAb5dRY66uXZMoSY+ylkZ2ZnWUNjpc0FnfPX0Vy0Mw/rXiPxhxxAjMcftzzAnfrrvvhjOjwL2VKmDtoWvnVw4pzwriMCGQSWWqrQa3keywaVSPIdPXBPQlhMgMHQY1OA7gw0bHRAzflv6ZM4ZNrzaD92B6UU1F9aHa+AJviG66tE1Rnb7jDFECATuOYgSZdK5Z90/xI9khYni60ITReFITxIXpLae3JoRS4l9M9bK2Ve1QCIMx1XWSI/gX6z/MTLDzHJCwpoMmvBfN+Z7bSE4Y0E8qqkl9CyRBrqJVTzXV4dKUQ8osySU4yqjDvyVxzTUoPLplLb4Zxtw+auOh3y3B4K1wLuYC+bEx6rfjiyzxZ8E8=",
};
const SITES = [
  ["Nabati Surabaya", "Nabat_Surabaya"],
  ["Nabati Malang", "Nabat_Malang"],
  ["Leno", "LENO"],
  ["Snackita", "Snack_Kita"],
  ["BYD", "BYD"],
  ["Wankai", "Wankai"],
  ["Advance", "Advance"],
  ["Langgeng", "Langgeng"],
  ["Qibang", "Qbang"],
  ["Aucma", "Aucma"],
];
const MN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"],
  CY = ["", "H", "S", "I", "A"];
let S = null,
  KEY = null,
  DEK = null,
  META = null,
  last = Date.now(),
  hid = 0,
  loadedFor = null,
  reveal = false,
  fg = false;
try {
  sessionStorage.removeItem("jnt_locked");
} catch (e) {}
const blank = () => ({
  ver: 7,
  ps: {},
  cur: null,
  tab: "home",
  logo: {},
  seed: {},
  audit: [],
  arsip: {},
  sites: [],
  hint: true,
  idle: 30,
  maskx: false,
});
let snap = "",
  undo = [],
  redo = [],
  imgs = [],
  gi = 0;
const save = () => {
  if (!S) return;
  const j = JSON.stringify(S.ps);
  if (j !== snap) {
    undo.push(snap);
    if (undo.length > 80) undo.shift();
    redo = [];
    snap = j;
  }
  persist();
};
function hist(dir) {
  const from = dir < 0 ? undo : redo,
    to = dir < 0 ? redo : undo;
  if (!from.length) return toast(dir < 0 ? "Tidak ada yang bisa diurungkan." : "Tidak ada yang bisa diulangi.", 0);
  to.push(snap);
  snap = from.pop();
  S.ps = JSON.parse(snap);
  if (!S.ps[S.cur]) S.cur = Object.keys(S.ps)[0] || null;
  persist();
  render();
  toast(dir < 0 ? "Perubahan dibatalkan (↶)" : "Perubahan diulang (↷)");
}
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
function pAllowed(p) {
  const sc = scopeSites();
  return (
    !sc ||
    !p ||
    sc.includes(
      String(p.name || "")
        .trim()
        .toLowerCase(),
    )
  );
}
const P = () => {
  if (!S) return null;
  let p = S.ps[S.cur];
  if (p && !pAllowed(p)) {
    const k = Object.keys(S.ps).find((k) => pAllowed(S.ps[k]));
    S.cur = k || null;
    p = k ? S.ps[k] : null;
  }
  return p;
};
let logs = [],
  busy = false,
  cd = false,
  cr = false,
  modal = null;
const toast = (m, ok = 1) => {
  let e = document.getElementById("toast");
  if (!e) {
    e = document.createElement("div");
    e.id = "toast";
    document.body.appendChild(e);
  }
  e.className = ok ? "" : "bad";
  e.textContent = m;
  e.style.display = "block";
  clearTimeout(toast.h);
  toast.h = setTimeout(() => (e.style.display = "none"), 5000);
};
const say = toast,
  iso = (y, m, d) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
function days(p) {
  const r = [];
  let d = new Date(p.start + "T00:00:00Z");
  const e = new Date(p.end + "T00:00:00Z");
  while (d <= e && r.length < 62) {
    r.push(d.toISOString().slice(0, 10));
    d = new Date(d.getTime() + 864e5);
  }
  return r;
}
const hadir = (e) => Object.values(e.a).filter((v) => v === "H").length;
function calc(p, e) {
  if (!inGrp(p, e))
    return { h: 0, rate: 0, up: 0, bp: 0, sub: 0, mf: 0, dpp: 0, ppn: 0, pph: 0, gt: 0, pa: 0, jk: 0, tm: 0, pt: 0, out: 1 };
  const h = hadirS(p, e),
    rate = rateOf(p, e),
    jk = jamS(p, e),
    pa = jk * (+p.jam || 12500),
    tm = telS(p, e),
    pt = Math.round((tm * (+p.telat || 50000)) / 60),
    up = upOv(p, e) ?? rate * h + adj(p, e, "lem") - pa - pt - adj(p, e, "pot") - adj(p, e, "den"),
    bp = e.bp && RG(p) !== "h1" ? +p.bpjs : 0,
    sub = up + bp,
    mf = (sub * p.mf) / 100,
    dpp = (11 / 12) * mf,
    ppn = (dpp * p.ppn) / 100,
    pph = (-mf * p.pph) / 100;
  return { h, rate, up, bp, sub, mf, dpp, ppn, pph, gt: sub + mf + ppn + pph, pa, jk, tm, pt };
}
function inv(p) {
  const c = p.emps.map((e) => calc(p, e)),
    up = c.reduce((a, x) => a + x.up, 0),
    bp = c.reduce((a, x) => a + x.bp, 0),
    mf = ((up + bp) * p.mf) / 100,
    sub = up + bp + mf,
    dpp = (11 / 12) * mf,
    ppn = (dpp * p.ppn) / 100,
    pph = -Math.floor((mf * p.pph) / 100);
  return { up, bp, mf, sub, dpp, ppn, pph, tot: sub + ppn + pph, c };
}
function tb(n) {
  n = Math.round(n);
  if (!n) return "nol";
  const s = ["", "satu", "dua", "tiga", "empat", "lima", "enam", "tujuh", "delapan", "sembilan", "sepuluh", "sebelas"];
  const f = (x) =>
    x < 12
      ? s[x]
      : x < 20
        ? f(x - 10) + " belas"
        : x < 100
          ? s[(x / 10) | 0] + " puluh" + (x % 10 ? " " + s[x % 10] : "")
          : x < 200
            ? "seratus" + (x > 100 ? " " + f(x - 100) : "")
            : x < 1e3
              ? s[(x / 100) | 0] + " ratus" + (x % 100 ? " " + f(x % 100) : "")
              : x < 2e3
                ? "seribu" + (x > 1e3 ? " " + f(x - 1e3) : "")
                : x < 1e6
                  ? f((x / 1e3) | 0) + " ribu" + (x % 1e3 ? " " + f(x % 1e3) : "")
                  : x < 1e9
                    ? f((x / 1e6) | 0) + " juta" + (x % 1e6 ? " " + f(x % 1e6) : "")
                    : f((x / 1e9) | 0) + " milyar" + (x % 1e9 ? " " + f(x % 1e9) : "");
  return (n < 0 ? "minus " : "") + f(Math.abs(n));
}
const nz = (s) =>
  s
    .toLowerCase()
    .replace(/[^a-z ]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
function lev(a, b) {
  const m = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) {
    let p = m[0];
    m[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const t = m[j];
      m[j] = Math.min(m[j] + 1, m[j - 1] + 1, p + (a[i - 1] === b[j - 1] ? 0 : 1));
      p = t;
    }
  }
  return m[b.length];
}
function sim(x, y) {
  const a = nz(x),
    b = nz(y);
  if (!a.length || !b.length) return 0;
  const A = a.join(""),
    B = b.join(""),
    l = 1 - lev(A, B) / Math.max(A.length, B.length),
    eq = (t, u) =>
      t === u ||
      (t.length > 2 && u.length > 2 && (t.startsWith(u) || u.startsWith(t))) ||
      (t.length >= 5 && u.length >= 5 && 1 - lev(t, u) / Math.max(t.length, u.length) >= 0.8),
    hit = a.filter((t) => b.some((u) => eq(t, u))).length,
    mx = Math.max(a.length, b.length),
    mn = Math.min(a.length, b.length);
  return Math.max(l, hit / mx, mn >= 2 && hit >= mn ? 0.85 : 0);
}
function find(p, n) {
  let b = null,
    s = 0;
  p.emps.forEach((e) => {
    const v = sim(e.n, n);
    if (v > s) {
      s = v;
      b = e;
    }
  });
  return s >= 0.75 ? b : null;
}

const bulan = (p) => {
  const d = new Date((+p.start.slice(8) <= 15 ? p.start : p.end) + "T00:00:00Z");
  return MN[d.getUTCMonth()] + " " + d.getUTCFullYear();
};
const nBP = (p) => p.emps.filter((e) => e.bp && inGrp(p, e)).length,
  lab = (p) => `${p.name} · ${bulan(p)}`;
const descOf = (p) => {
  const o = (p.desc || "").trim();
  if (o) return o;
  const ds = days(p),
    sh = (d) => fmtD(d).slice(0, -5),
    rl =
      RG(p) === "h1"
        ? `, tgl ${sh(ds[0])} – ${sh(ds[Math.min(14, ds.length - 1)])}`
        : RG(p) === "h2"
          ? `, tgl ${sh(ds[15] || ds[ds.length - 1])} – ${sh(ds[ds.length - 1])}`
          : "";
  return (
    `Biaya Processing PT Global Jet Supply Chain Project ${p.name} periode ${bulan(p)}` +
    (GR(p) === "PHL"
      ? ` (Karyawan PHL${rl})`
      : GR(p) === "all" && !nBP(p) && p.emps.some((e) => e.div === "PHL")
        ? ` (${p.emps.filter((e) => e.div === "PHL").length} Orang PHL${rl})`
        : ` (${nBP(p)} Orang MP Reguler${rl})`)
  );
};
const fmtD = (d) => {
  const x = new Date(d + "T00:00:00Z");
  return x.getUTCDate() + " " + MN[x.getUTCMonth()].slice(0, 3) + " " + x.getUTCFullYear();
};
const filled = (p) => {
  const s = new Set();
  p.emps.forEach((e) => Object.keys(e.a).forEach((d) => s.add(d)));
  return s.size;
};
function mk(site, start, end) {
  const [name, key] = site;
  return {
    name,
    key,
    co: "PT. SHELTER INDONESIA GEMILANG",
    start,
    end,
    rate: key === "Nabat_Malang" ? 88000 : ((S.sites || []).find((x) => x.key === key) || {}).rate || 125000,
    bpjs: 13213,
    rate12: key === "Aucma" ? 130000 : 0,
    mf: 5.5,
    ppn: 12,
    pph: 2,
    jam: 12500,
    telat: 50000,
    jamKerja: 9,
    invNo: "",
    invDate: "",
    client: CLIENT,
    desc: "",
    emps: (ROS[key] || []).map(([n, bp, r, dv]) => ({
      n,
      div: dv || "PROCESSING",
      a: {},
      q: {},
      rate: "",
      lem: 0,
      pot: 0,
      den: 0,
      bp: !!bp,
    })),
  };
}
/* V58-fix: karyawan periode baru. Bila daftar bawaan site (seed.ros) kosong, ambil dari periode sebelumnya
   (absensi, jam kurang, telat, dan penyesuaian dikosongkan; rekening & tarif ikut). */
const prevPeriod = (p) =>
  Object.values(S.ps)
    .filter((x) => x !== p && x.key === p.key && x.start < p.start && (x.emps || []).length)
    .sort((a, b) => b.start.localeCompare(a.start))[0];
function carryEmps(pv) {
  return (pv.emps || [])
    .filter((o) => o && o.n)
    .map((o) => {
      const e = {
        n: o.n,
        div: o.div || "PROCESSING",
        a: {},
        q: {},
        j: {},
        k: {},
        t: {},
        rate: o.rate || "",
        lem: 0,
        pot: 0,
        den: 0,
        bp: !!o.bp,
        rek: o.rek || "",
        bank: o.bank || "",
        pemilik: o.pemilik || "",
      };
      ["nik", "hp", "r12"].forEach((k) => {
        if (o[k]) e[k] = o[k];
      });
      return e;
    });
}
const emptyRow = (p, cols) => {
  if (p.emps.some((e) => inGrp(p, e))) return "";
  const hid = p.emps.length,
    pv = prevPeriod(p),
    msg = hid
      ? `Tidak ada karyawan ${GR(p) === "PHL" ? "PHL" : "Processing"} di periode ini; ${hid} karyawan lain disembunyikan oleh pilihan <b>Karyawan</b> di atas.`
      : "Periode ini belum punya karyawan, jadi tabel absensi kosong.";
  return `<tr class="emp0"><td colspan="${cols}" class="l" style="padding:18px;white-space:normal;text-align:left">${msg} ${
    hid ? '<button class="p" data-grp="all">Tampilkan semua karyawan</button> ' : pv ? `<button class="p" data-carry>Salin karyawan dari periode sebelumnya (${esc(lab(pv))})</button> ` : ""
  }<button data-add>+ Tambah karyawan</button></td></tr>`;
};
const PROMPT = (
  h,
  jk = 9,
  jm = "",
  jp = "",
  sh = false,
) => `Kamu membaca screenshot tabel absensi harian karyawan J&T Cargo (Bahasa Indonesia). Balas HANYA JSON valid:
{"judul":"...","tanggal":"YYYY-MM-DD","terpotong":false,"baris":[{"nama":"...","status":"H","ket":"","phl":false,"resign":false,"jam_kerja":null,"jam_kurang":null,"telat_menit":null,"yakin":0.9}]}
Aturan:
- judul: teks judul tabel (mis. "ABSENSI J&T CARGO - BYDSPRSUB").
- tanggal: dari teks TANGGAL di gambar. Format Indonesia hari-bulan-tahun (8-10-2026 berarti 8 Oktober 2026 = 2026-10-08). Jangan tertukar hari dan bulan.
- Satu objek per baris karyawan yang punya nama. Abaikan baris kosong, baris TOTAL, dan nomor tanpa nama. Periksa baris paling bawah yang mungkin terpotong.
- status: "H" bila ada centang di kolom MASUK (atau CLOCK-IN/CLOCK-OUT, salah satu atau keduanya); "S" bila centang di SAKIT; "I" bila di IZIN; "A" bila di ALPHA; "" bila semua kosong. Cocokkan posisi centang dengan header kolom dengan teliti; susunan kolom bisa berbeda antar site.
- ket: isi kolom KETERANGAN (PHL, acara keluarga, dll).
- phl: true bila baris berlatar kuning, atau KETERANGAN/namanya menyebut PHL (mis. "Budi (PHL)"), selain itu false. Tulis nama TANPA tulisan "(PHL)".
- Bila nama yang sama muncul lebih dari satu baris, tulis setiap barisnya apa adanya.
${sh ? '- jam_kerja: total jam kerja karyawan pada hari itu, dihitung dari jam masuk dan jam pulang (atau CLOCK-IN/CLOCK-OUT) bila tertera, atau dari KETERANGAN (mis. "shift 12 jam"). Bila selisih masuk-pulang sekitar 12 jam (11 sampai 13 jam) tulis 12; bila sekitar 8 sampai 10 jam tulis 9. Upah harian karyawan 12 jam lebih tinggi, jadi akurasi penting. Bila tidak bisa dipastikan, isi null dan jangan menebak.\n' : "- jam_kerja: selalu null.\n"}- jam_kurang: jumlah jam kerja yang kurang dari jam kerja normal (${jk} jam per hari; tulis dalam jam desimal, mis. 2.5) bila KETERANGAN menyebut pulang cepat, hanya bekerja sekian jam, atau setengah hari.${jp ? ` Jam pulang normal ${jp}: bila tertulis pulang jam tertentu sebelum ${jp}, jam_kurang = selisihnya.` : ""} Contoh: "pulang cepat 2 jam" = 2; "kerja 5 jam" = ${jk}-5; "setengah hari" = ${jk}/2. Bila keterangan menyebut jam masuk atau pulang tetapi tidak jelas berapa jam kurangnya, isi null dan salin teksnya di ket. Bila tidak ada keterangan semacam itu, isi 0.
- telat_menit: jumlah menit keterlambatan datang pada hari itu bila KETERANGAN (atau kolom keterlambatan) menyebutnya jelas, misalnya "telat 30 menit" = 30, "terlambat 1 jam 20 menit" = 80. Bila hanya berupa angka tanpa satuan yang jelas, atau hanya jam masuk tanpa jam seharusnya, isi null dan salin teksnya di ket. ${jm ? ` Jam masuk normal ${jm}: bila tertulis masuk jam tertentu setelah ${jm}, telat_menit = selisihnya dalam menit.` : ""} Bila tidak ada keterlambatan isi 0.
- resign: true bila KETERANGAN menyebut resign, mengundurkan diri, atau berhenti kerja; selain itu false.
- yakin: 0 sampai 1, keyakinanmu atas nama DAN status baris itu. Turunkan bila tulisan buram atau terpotong.
- terpotong: true bila gambar terpotong sehingga sebagian baris atau kolom tidak terlihat.
- nama: salin sesuai gambar, tetapi bila sangat mirip dengan salah satu nama terdaftar di bawah, pakai ejaan nama terdaftar itu.
Nama terdaftar per site:
${h}`;
let lastFiles = [],
  prog = "";
// Claude API bridge: image bytes go to FastAPI; the secret never enters browser code.
function shelterApiHeaders() {
  const token = sessionStorage.getItem("shelter_api_token") || "";
  return token ? { Authorization: "Bearer " + token, "Content-Type": "application/json" } : { "Content-Type": "application/json" };
}
function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => {
      const v = String(fr.result || "");
      resolve(v.slice(v.indexOf(",") + 1));
    };
    fr.onerror = () => reject(new Error("Gagal membaca gambar."));
    fr.readAsDataURL(blob);
  });
}
async function claudeJSON(prompt, blobs = []) {
  const images = [];
  for (const blob of blobs || []) {
    if (!blob) continue;
    const mime = (blob.type || "image/jpeg").toLowerCase().split(";")[0];
    images.push({
      media_type: ["image/jpeg", "image/png", "image/gif", "image/webp"].includes(mime) ? mime : "image/jpeg",
      data: await blobToBase64(blob),
    });
  }
  const response = await fetch("/api/v1/shelter/ai/claude/complete", {
    method: "POST",
    headers: shelterApiHeaders(),
    body: JSON.stringify({ prompt, images }),
  });
  let body = {};
  try {
    body = await response.json();
  } catch (e) {}
  if (!response.ok) throw new Error(body.detail || "Claude API gagal (HTTP " + response.status + ").");
  let raw = String(body.text || "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  try {
    return JSON.parse(raw);
  } catch (e) {
    const a = raw.indexOf("{"),
      b = raw.lastIndexOf("}");
    if (a >= 0 && b > a) {
      try {
        return JSON.parse(raw.slice(a, b + 1));
      } catch (x) {}
    }
    throw new Error("Claude tidak mengembalikan JSON valid. Periksa prompt atau coba lagi.");
  }
}
async function checkClaudeApi() {
  const r = await fetch("/api/v1/shelter/ai/claude/status", {
    headers: {
      ...(sessionStorage.getItem("shelter_api_token") ? { Authorization: "Bearer " + sessionStorage.getItem("shelter_api_token") } : {}),
    },
  });
  let d = {};
  try {
    d = await r.json();
  } catch (e) {}
  if (!r.ok) throw new Error(d.detail || "Gagal memeriksa konfigurasi Claude.");
  if (!d.configured) throw new Error("CLAUDE_API_KEY belum dipasang di .env backend.");
  const out = await claudeJSON('Balas hanya JSON valid: {"ok":true,"pesan":"Claude API aktif"}.');
  if (!out || out.ok !== true) throw new Error("Respons uji Claude tidak sesuai.");
  toast("Claude API aktif · " + d.model);
  return d;
}
async function run(files) {
  const all0 = files || imgs.filter((m) => !m.date).map((m) => m.f),
    fs = all0.slice(0, BATCH),
    rest = all0.length - fs.length;
  if (!fs.length)
    return toast(
      imgs.length
        ? 'Semua gambar sudah dibaca. Tambah gambar baru, atau pakai "Baca ulang" pada gambar tertentu.'
        : "Tambahkan gambar screenshot dulu.",
      0,
    );
  if (busy) return toast("Masih membaca, tunggu sebentar.", 0);
  if (Date.now() < coolUntil)
    return toast("Batas AI baru saja tercapai. Tunggu " + Math.ceil((coolUntil - Date.now()) / 1000) + " detik lalu coba lagi.", 0);
  lastFiles = fs;
  const cp = P(),
    auto = !!($("#auto") && $("#auto").checked),
    forced = $("#fd") ? $("#fd").value : "",
    grp = Object.values(S.ps).filter((x) => x.start === cp.start);
  const hint =
    S.hint === false
      ? ""
      : (auto ? grp : isCloud(cp.key) ? grp.filter((x) => isCloud(x.key)) : [cp])
          .map(
            (x) =>
              `${x.name}: ${x.emps
                .filter((e) => !e.tw)
                .map((e) => e.n)
                .join("; ")}`,
          )
          .join("\n");
  busy = true;
  logs = [];
  let okN = 0,
    badN = 0,
    stopRL = 0;
  const touched = new Set();
  try {
    for (const [i, f] of fs.entries()) {
      if (stopRL) break;
      if (i > 0) await sleep(3000);
      prog = `${i + 1}/${fs.length}`;
      render();
      try {
        const r = await claudeJSON(
          PROMPT(hint, cp.jamKerja || 9, cp.jamMasuk || "", cp.jamPulang || "", (auto ? grp : [cp]).some(shiftOn)),
          [f],
        );
        const cl = (s) =>
            String(s ?? "")
              .replace(/[\u0000-\u001f\u007f]/g, " ")
              .replace(/^[=+\-@\s]+/, "")
              .slice(0, 80)
              .trim(),
          rows = (Array.isArray(r.baris) ? r.baris : [])
            .slice(0, 300)
            .map((b) => ({
              ...(b || {}),
              nama: cl(b && b.nama),
              status: b && "HSIA".includes(b.status) && b.status ? b.status : "",
              ket: cl(b && b.ket),
              jk:
                b && b.jam_kurang != null && isFinite(+b.jam_kurang)
                  ? Math.round(Math.min(cp.jamKerja || 9, Math.max(0, +b.jam_kurang)) * 4) / 4
                  : null,
              tm: b && b.telat_menit != null && isFinite(+b.telat_menit) ? Math.round(Math.min(600, Math.max(0, +b.telat_menit))) : null,
              rs: !!(b && b.resign) || /resign|mengundurkan\s*diri/i.test(cl(b && b.ket)),
              jw: b && b.jam_kerja != null && isFinite(+b.jam_kerja) && +b.jam_kerja > 0 ? +b.jam_kerja : null,
            }))
            .filter((b) => b.nama),
          d = forced || String(r.tanggal || "").slice(0, 10);
        if (!rows.length) {
          logs.push(["warn", `${f.name}: AI tidak menemukan baris tabel absensi. Pastikan gambar berupa tabel yang jelas.`]);
          badN++;
          continue;
        }
        let groups = [[cp, rows]];
        const cloudSplit = isCloud(cp.key) && /cloud/.test(String(r.judul || "").toLowerCase());
        if (auto || cloudSplit) groups = routeRows(rows, auto ? grp : grp.filter((x) => isCloud(x.key)), cp, String(r.judul || ""));
        const gnames = groups.map((g) => g[0].name).join(" + ");
        let fok = 0;
        for (const [best, rows] of groups) {
          touched.add(best);
          if (!days(best).includes(d)) {
            const x = new Date(d + "T00:00:00Z");
            logs.push([
              "bad",
              `✗ ${f.name}: AI membaca tanggal ${isNaN(x) ? '"' + d + '"' : fmtD(d)}, di luar periode ${best.name} (${fmtD(best.start)} – ${fmtD(best.end)}). Bila tanggal salah baca, isi "Paksa tanggal".`,
              { k: "ext", a: Object.keys(S.ps).find((k) => S.ps[k] === best), d, t: "Perluas periode lalu baca ulang" },
            ]);
            {
              const g2 = imgs.find((x) => x.f === f);
              if (g2 && /^\d{4}-\d\d-\d\d$/.test(d)) {
                g2.date = d;
                g2.info = "Di luar periode";
                saveMeta(g2);
              }
            }
            badN++;
            continue;
          }
          const nw = [],
            qn = [],
            lo = [],
            dup = [],
            pf = [],
            kj = [],
            rsg = [],
            promo = [],
            seen = new Set();
          let nh = 0;
          rows.forEach((b) => {
            const phl = !!b.phl || /phl/i.test((b.ket || "") + " " + b.nama),
              nm = cn(b.nama),
              dv = phl ? "PHL" : "PROCESSING";
            let e = pick(best, nm, dv, seen),
              pm = 0;
            /* V58 (B5): nama yang hanya mirip (belum pasti orang yang sama) masuk antrean "Perlu dicek", tidak langsung diisi */
            if (e && b.status && !e.from && nk(e.n) !== nk(nm) && sim(e.n, nm) < 0.9) {
              qAdd(best, d, b, nm, phl, f.name, [e.n]);
              qn.push(nm);
              return;
            }
            if (e && !phl && e.div === "PHL" && b.status) {
              const pe = best.emps.find((x) => x.from && x.div !== "PHL" && sim(x.from, e.n) >= 0.9);
              if (pe) {
                e = pe;
                pm = 1;
              } else if (Object.keys(e.a).some((x) => x !== d)) {
                const pn = promoName(best, e.n),
                  ne = {
                    n: pn,
                    div: "PROCESSING",
                    a: {},
                    q: {},
                    j: {},
                    k: {},
                    t: {},
                    rate: e.rate || "",
                    m: null,
                    rek: e.rek || "",
                    bank: e.bank || "",
                    pemilik: e.pemilik || "",
                    bp: true,
                    from: e.n,
                  };
                e.to = pn;
                best.emps.push(ne);
                promo.push({ f: e.n, t: pn });
                e = ne;
                pm = 1;
              } else {
                e.div = "PROCESSING";
                e.bp = true;
                promo.push({ f: e.n, t: e.n, flip: 1 });
                pm = 1;
              }
            }
            if (e && seen.has(e)) {
              const o = best.emps.find((x) => !seen.has(x) && nk(x.n) === nk(e.n));
              if (o) e = o;
              else {
                dup.push(e.n);
                const pr = { H: 4, I: 3, S: 2, A: 1 },
                  old = e.a[d];
                if ((pr[b.status] || 0) > (pr[old] || 0)) e.a[d] = b.status;
                if (old && b.status && old !== b.status) e.q[d] = 1;
                return;
              }
            }
            if (!e) {
              if (!b.status) return;
              const ar = (S.arsip && S.arsip[best.key || best.name]) || [],
                ai = ar.findIndex((x) => sim(x.n, nm) >= 0.9);
              let back = "";
              if (ai < 0) {
                /* V58 (B5): nama tidak cocok dengan karyawan proyek → antrean "Perlu dicek" (tidak otomatis jadi karyawan baru) */
                qAdd(best, d, b, nm, phl, f.name, qCands(best, nm));
                qn.push(nm);
                return;
              }
              if (ai >= 0) {
                e = Object.assign({}, ar.splice(ai, 1)[0], { a: {}, q: {}, j: {}, k: {}, t: {}, m: null, rs: "" });
                if (phl !== (e.div === "PHL")) {
                  e.div = dv;
                  e.bp = !phl;
                }
                back = " ↩";
              } else
                e = {
                  n: nm.toUpperCase(),
                  div: dv,
                  a: {},
                  q: {},
                  j: {},
                  k: {},
                  t: {},
                  rate: "",
                  lem: 0,
                  pot: 0,
                  den: 0,
                  rek: "",
                  bank: "",
                  pemilik: "",
                  bp: !phl,
                };
              best.emps.push(e);
              nw.push(e.n + (phl ? " (PHL)" : "") + back);
            } else if (phl && e.div !== "PHL" && b.status) pf.push(e.n);
            seen.add(e);
            e.q = e.q || {};
            if (b.rs) {
              if (!e.rs || d < e.rs) e.rs = d;
              rsg.push(e.n);
            }
            if (b.status) {
              e.a[d] = b.status;
              if (b.status === "H") nh++;
              if ((b.yakin == null ? 1 : +b.yakin) < 0.8 || pm) {
                e.q[d] = 1;
                lo.push(e.n);
              } else e.q[d] = 2;
            } else {
              delete e.a[d];
              delete e.q[d];
            }
            e.j = e.j || {};
            e.k = e.k || {};
            e.t = e.t || {};
            clearTwins(best, e, d);
            e.sh = e.sh || {};
            if (b.status === "H" && b.jw != null && shiftOn(best)) e.sh[d] = b.jw >= 11 ? 12 : 9;
            else delete e.sh[d];
            if (b.status) {
              if (b.jk != null) {
                if (b.jk > 0) e.j[d] = b.jk;
                else delete e.j[d];
              }
              if (b.tm != null) {
                if (b.tm > 0) e.t[d] = b.tm;
                else delete e.t[d];
              }
              const nt = (b.ket || "")
                .replace(/phl/gi, "")
                .replace(/[\s\-–:]+/g, " ")
                .trim();
              if (nt) e.k[d] = b.ket;
              else delete e.k[d];
              if (b.jk == null && b.tm == null && /(jam|pulang|masuk|setengah|terlambat|telat|\d{1,2}[.:]\d{2})/i.test(b.ket || ""))
                kj.push(e.n + " (" + b.ket + ")");
            }
          });
          splitShift(best);
          const seenF = new Set([...seen].map((x) => x.fid).filter(Boolean)),
            miss = best.emps.filter((e) => !seen.has(e) && !(e.fid && seenF.has(e.fid))).map((e) => e.n);
          fok = 1;
          const gm = imgs.find((x) => x.f === f);
          if (gm) {
            gm.info = `${fmtD(d)} · ${gnames}`;
            gm.date = d;
            saveMeta(gm);
          }
          logs.push([
            "ok",
            `✓ ${f.name} → ${best.name}, ${fmtD(d)}: ${rows.length} baris terbaca, ${nh} hadir`,
            best !== cp ? { k: "open", a: Object.keys(S.ps).find((k) => S.ps[k] === best), t: "Buka " + best.name } : null,
          ]);
          logs.push([
            "info",
            "  Contoh terbaca: " +
              rows
                .slice(0, 4)
                .map((b) => `${b.nama} (${b.status || "-"})`)
                .join(", "),
          ]);
          if (r.terpotong)
            logs.push(["warn", "  ⚠ Gambar terpotong, mungkin ada baris/kolom yang tidak terbaca. Minta mitra kirim ulang yang utuh."]);
          if (lo.length) logs.push(["warn", "  ⚠ Perlu dicek (kotak bergaris oranye): " + lo.join(", ")]);
          if (qn.length)
            logs.push(["warn", `  ⚠ ${qn.length} nama masuk antrean "Perlu dicek" (tidak cocok / hanya mirip): ${qn.slice(0, 8).join(", ")}${qn.length > 8 ? " …" : ""}`]);
          if (nw.length)
            logs.push([
              "warn",
              "  ⚠ Karyawan baru ditambahkan di baris bawah: " + nw.join(", ") + " (otomatis: PHL tanpa BPJS, PROCESSING dengan BPJS)",
            ]);
          if (dup.length)
            logs.push([
              "warn",
              "  ⚠ Nama ganda di gambar digabung jadi satu baris: " +
                [...new Set(dup)].join(", ") +
                " (dipakai status terkuat, cek bila perlu)",
            ]);
          if (pf.length) logs.push(["warn", "  ⚠ Dibaca PHL tapi terdaftar PROCESSING: " + pf.join(", ")]);
          promo.forEach((o) =>
            logs.push([
              "warn",
              o.flip
                ? `  ⬆ ${o.f} kini bukan PHL lagi: diubah jadi Processing (BPJS dikenakan).`
                : `  ⬆ Naik jadi Processing: ${o.f} → ${o.t}. Hari sebelumnya tetap PHL, hari ini dan seterusnya Processing dengan BPJS. Cek kotaknya (oranye).`,
              o.flip
                ? null
                : {
                    k: "unpromo",
                    a: Object.keys(S.ps).find((k) => S.ps[k] === best),
                    f: o.f,
                    to: o.t,
                    t: "Batalkan, kembalikan sebagai PHL",
                  },
            ]),
          );
          if (rsg.length)
            logs.push(["warn", "  🔴 RESIGN terdeteksi dari keterangan: " + [...new Set(rsg)].join(", ") + " (mulai " + fd2(d) + ")"]);
          {
            const pd = Object.keys(
              best.emps.reduce((o, e) => {
                Object.keys(e.a).forEach((x) => {
                  if (x < d) o[x] = 1;
                });
                return o;
              }, {}),
            )
              .sort()
              .pop();
            if (pd && !r.terpotong) {
              const ps = best.emps.filter((e) => e.a[pd] && e.div !== "PHL"),
                cd = ps.filter((e) => !seen.has(e) && !e.rs && !e.keep && !(e.fid && seenF.has(e.fid)));
              if (ps.length && seen.size >= 0.6 * ps.length && cd.length && cd.length <= 8)
                logs.push([
                  "warn",
                  `  ⚠ Ada di absensi ${fd2(pd)} tapi tidak muncul lagi: ${cd.map((e) => e.n).join(", ")}. Resign?`,
                  {
                    k: "resign",
                    a: Object.keys(S.ps).find((k) => S.ps[k] === best),
                    names: cd.map((e) => e.n),
                    d,
                    t: `Tandai RESIGN mulai ${fd2(d)}`,
                  },
                ]);
            }
          }
          if (kj.length) logs.push(["warn", "  ⚠ Cek jam kurang (keterangan menyebut jam tapi tidak jelas): " + kj.join("; ")]);
          if (miss.length)
            logs.push([
              "info",
              "  Terdaftar tapi tidak muncul di gambar: " +
                miss.slice(0, 8).join(", ") +
                (miss.length > 8 ? ` +${miss.length - 8} lainnya` : ""),
            ]);
        }
        if (fok) okN++;
        save();
      } catch (x) {
        if (x && x.code === "rate_limited") {
          stopRL = 1;
          logs.push([
            "bad",
            `⏸ Batas AI tercapai pada ${f.name}. Gambar ini dan sisanya belum dibaca dan tetap tersimpan. Tunggu sekitar 1 menit, lalu klik Baca dengan AI lagi.`,
          ]);
        } else
          logs.push(["bad", `✗ ${f.name}: gagal dibaca (${x && x.code === "not_granted" ? "izin AI ditolak" : x.message || x.code || x})`]);
        badN++;
      }
    }
  } finally {
    busy = false;
    prog = "";
    if (rest > 0 && !stopRL)
      logs.push([
        "info",
        `Masih ada ${rest} gambar yang belum dibaca. Klik Baca dengan AI lagi (dibaca bertahap ${BATCH} gambar per klik supaya tidak melewati batas AI).`,
      ]);
    touched.forEach((p) => {
      if (p.autoClean !== false) {
        const z = cleanZero(p);
        if (z.length)
          logs.push([
            "info",
            `🧹 ${p.name}: ${z.length} karyawan tanpa kehadiran dipindah ke arsip (muncul lagi otomatis bila namanya terbaca): ${z.slice(0, 6).join(", ")}${z.length > 6 ? " …" : ""}`,
          ]);
      }
    });
    if (stopRL) startCool();
    save();
    aud(`Baca AI: ${okN} gambar terbaca`);
    render();
    toast(`Selesai: ${okN} gambar terbaca${badN ? `, ${badN} gagal/dilewati` : ""}. Lihat rincian di bawah tombol.`, !badN);
    setTimeout(() => {
      const e = document.getElementById("lg");
      if (e && e.scrollIntoView) e.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 60);
  }
}
const cn = (s) =>
    String(s ?? "")
      .replace(/\(\s*phl\s*\)/gi, " ")
      .replace(/\s+/g, " ")
      .trim(),
  nk = (s) => nz(cn(s)).join(" ");
function pick(p, nm, dv, seen) {
  let b = null,
    bs = 0;
  p.emps.forEach((e) => {
    let s = sim(e.n, nm);
    if (s < 0.75) return;
    if (seen.has(e)) s -= 0.01;
    if (e.div === dv) s += 0.005;
    if (s > bs) {
      bs = s;
      b = e;
    }
  });
  return b;
}
function dupGroups(p) {
  const m = {};
  p.emps.forEach((e, i) => {
    const k = nk(e.n);
    if (k) (m[k] = m[k] || []).push(i);
  });
  return Object.values(m).filter((g) => g.length > 1);
}
function dedupe(p) {
  let n = 0;
  const rm = new Set(),
    pr = { H: 4, I: 3, S: 2, A: 1 };
  dupGroups(p).forEach((g) => {
    const m = p.emps[g[0]];
    g.slice(1).forEach((i) => {
      const e = p.emps[i];
      n++;
      rm.add(e);
      for (const d in e.j || {}) {
        (m.j = m.j || {})[d] = Math.max(m.j[d] || 0, e.j[d]);
      }
      for (const d in e.k || {}) {
        (m.k = m.k || {})[d] = m.k[d] || e.k[d];
      }
      for (const d in e.t || {}) {
        (m.t = m.t || {})[d] = Math.max(m.t[d] || 0, e.t[d]);
      }
      if (e.rs && (!m.rs || e.rs < m.rs)) m.rs = e.rs;
      for (const d in e.a) {
        const o = m.a[d];
        if ((pr[e.a[d]] || 0) > (pr[o] || 0)) m.a[d] = e.a[d];
        if (o && o !== e.a[d]) (m.q = m.q || {})[d] = 1;
      }
      [1, 2].forEach((q) =>
        ["lem", "pot", "den"].forEach((k) => {
          MM(m)[q][k] = (+MM(m)[q][k] || 0) + (+MM(e)[q][k] || 0);
        }),
      );
      m.bp = m.bp || e.bp;
      ["rek", "bank", "pemilik"].forEach((k) => (m[k] = m[k] || e[k] || ""));
      if (e.div !== "PHL") m.div = e.div;
    });
  });
  p.emps = p.emps.filter((e) => !rm.has(e));
  return n;
}
const galHTML = () => {
  if (!imgs.length) return "";
  if (gi >= imgs.length) gi = imgs.length - 1;
  if (gi < 0) gi = 0;
  const m = imgs[gi],
    nCk = imgs.filter((x) => x.ck).length;
  return `<div class="gt">${imgs.map((x, i) => `<button class="th ${i === gi ? "on" : ""} ${x.ck ? "ck" : ""}" data-gi="${i}"><img src="${x.url}" alt=""><span>${x.ck ? "✓ " : ""}${esc(x.info || (x.date ? x.date : "Belum dibaca"))}</span></button>`).join("")}</div><div class="gnav"><button data-gnav="-1" ${gi === 0 ? "disabled" : ""}>◀ Sebelumnya</button><b>Gambar ${gi + 1} dari ${imgs.length} · ${nCk} sudah dicek</b><button data-gnav="1" ${gi === imgs.length - 1 ? "disabled" : ""}>Berikutnya ▶</button><button class="p" data-gck>${m.ck ? "Batal tandai dicek" : "✓ Tandai sudah dicek, lanjut"}</button></div><div class="gv"><img id="gimg" src="${m.url}" alt=""></div><p class="m">Klik gambar untuk memperbesar. Panah ← → di keyboard memindah gambar. <button data-reread="${m.id}">Baca ulang dengan AI</button> <button data-gdel="${m.id}">Hapus gambar ini</button> <button data-gclear>Hapus semua gambar</button></p>`;
};
/* ===== V58: penyimpanan tanpa enkripsi — state SCM disimpan per baris di server ===== */
const TE = new TextEncoder(),
  TD = new TextDecoder(),
  IT = 250000;
const u2b = (u) => {
    let s = "";
    for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192));
    return btoa(s);
  },
  b2u = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0)),
  rnd = (n) => crypto.getRandomValues(new Uint8Array(n));
/* Hanya untuk membaca file cadangan lama (sebelum V58) yang dulu dienkripsi dengan kata sandi. */
async function kdf(pw, salt, it) {
  const k = await crypto.subtle.importKey("raw", TE.encode(pw), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: it, hash: "SHA-256" }, k, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
}
const unseal = async (k, iv, ct) => new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, k, ct));
let REV = null,
  dirty = false;
async function persistNow() {
  if (!S) return;
  try {
    const j = JSON.stringify(S);
    dirty = true;
    if (Date.now() - lastSnapT > 15 * 60000) {
      lastSnapT = Date.now();
      dbx("readwrite", (x) => x.put(j, "snap-" + new Date().toISOString().slice(0, 16)), "s").catch(() => {});
      dbx("readwrite", (x) => x.put(j, "snap-" + new Date().toISOString().slice(0, 10)), "s").catch(() => {});
    }
    clearTimeout(rt);
    rt = setTimeout(pushRemote, 1500);
  } catch (e) {
    toast("Gagal menyimpan: " + (e.message || e), 0);
  }
}
let pt = null;
const persist = () => {
  clearTimeout(pt);
  pt = setTimeout(persistNow, 350);
};
const aud = (a) => {
  if (!S) return;
  S.audit.push({ t: Date.now(), a });
  if (S.audit.length > 300) S.audit.shift();
  persist();
};
function applySeed() {
  SEED = S.seed || {};
  ROS = SEED.ros || {};
  DEFBANK = SEED.bank || "";
  CLIENT = SEED.client || "";
}
function afterOpen(ev) {
  applySeed();
  fix();
  snap = JSON.stringify(S.ps);
  undo = [];
  redo = [];
  last = Date.now();
  loadedFor = null;
  aud(ev);
  render();
  loadSnaps();
  migrate7();
}
const topBar = () =>
  `<div class="top"><div class="br"><div class="lg">${lg("sig", SIGL)}</div><div><div class="bn">PT Shelter Indonesia Gemilang</div><div class="bs">SISTEM ABSENSI · GAJI · INVOICE</div></div></div><div class="lg2">${lg("jnt", '<span class="jnt"><b>J&amp;T</b> CARGO</span>')}</div></div>`;
/* ===== v4: pemulihan, server vault, riwayat, cakupan, palet ===== */
const GR = (p) => p.grp || "all",
  RG = (p) => p.rng || "all";
const inGrp = (p, e) => GR(p) === "all" || (GR(p) === "PHL" ? e.div === "PHL" : e.div !== "PHL");
const sdays = (p) => {
  const ds = days(p);
  return RG(p) === "h1" ? ds.slice(0, 15) : RG(p) === "h2" ? ds.slice(15) : ds;
};
const hadirS = (p, e) => {
  const s = new Set(sdays(p));
  return Object.keys(e.a).filter((d) => e.a[d] === "H" && s.has(d) && (!e.rs || d < e.rs)).length;
};
const MM = (e) => e.m || (e.m = { 1: { lem: 0, pot: 0, den: 0 }, 2: { lem: +e.lem || 0, pot: +e.pot || 0, den: +e.den || 0 } });
const adj = (p, e, k) => {
  const m = MM(e);
  return RG(p) === "h1" ? +m[1][k] || 0 : RG(p) === "h2" ? +m[2][k] || 0 : (+m[1][k] || 0) + (+m[2][k] || 0);
};
const setAdj = (p, e, k, v) => {
  const m = MM(e);
  v = +v || 0;
  if (RG(p) === "h1") m[1][k] = v;
  else if (RG(p) === "h2") m[2][k] = v;
  else m[2][k] = v - (+m[1][k] || 0);
};
const scopeBar = (p) => {
  const ds = days(p),
    a = ds.slice(0, 15),
    b = ds.slice(15),
    sh = (d) => fmtD(d).slice(0, -5),
    sg = (k, v, l, c) => `<button class="sg ${c === v ? "on" : ""}" data-${k}="${v}">${l}</button>`;
  return `<div class="scope"><div><b>Karyawan</b>${sg("grp", "all", "Semua", GR(p))}${sg("grp", "PROCESSING", "Processing", GR(p))}${sg("grp", "PHL", "PHL", GR(p))}</div><div><b>Rentang</b>${sg("rng", "all", "Satu periode", RG(p))}${a.length ? sg("rng", "h1", `${sh(a[0])} – ${sh(a[a.length - 1])}`, RG(p)) : ""}${b.length ? sg("rng", "h2", `${sh(b[0])} – ${sh(b[b.length - 1])}`, RG(p)) : ""}</div><div><b>Cari nama</b><input id="srch" type="search" placeholder="Ketik nama… (Ctrl/Cmd+F)" value="${esc(srch)}" autocomplete="off" style="min-width:240px"> <span class="m" id="srchn" style="margin:0"></span></div><p class="m">Ini hanya pilihan tampilan dan unduhan Excel. Semua absensi tetap tersimpan utuh, jadi Anda bebas pindah antara 15 hari dan satu periode kapan saja.${RG(p) === "h1" ? " BPJS dikenakan di paruh 2 atau satu periode, tidak di paruh 1." : ""}</p></div>`;
};
let lastSnapT = 0,
  RCODE = "",
  lmode = "",
  snapKeys = [],
  CL = null,
  sync = { s: "off" },
  rt = null,
  palT = null,
  chk = "";
const RAL = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789",
  newCode = () =>
    [...rnd(20)]
      .map((x) => RAL[x % 32])
      .join("")
      .match(/.{4}/g)
      .join("-");
const synTxt = () =>
  sync.s === "ok"
    ? "☁ Tersimpan di server " + new Date(sync.t).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })
    : sync.s === "wait"
      ? "☁ Menyimpan ke server…"
      : sync.s === "err"
        ? "☁ Server gagal (" + (sync.m || "?") + ")"
        : "☁ Server tidak aktif";
const paintSync = () => {
  const e = document.getElementById("syn");
  if (e) e.textContent = synTxt();
};
/* V44: unduhan langsung lewat browser (Dashboard tidak punya API unduhan artefak). */
async function jntDownloader() {
  try {
    if (window.claude && window.claude.use) {
      const d = await window.claude.use("downloads");
      if (d) return d;
    }
  } catch (e) {}
  return {
    save: async ({ filename, data, type }) => {
      const blob =
        data instanceof Blob
          ? data
          : new Blob([data], {
              type:
                type ||
                (/\.xlsx$/i.test(filename)
                  ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  : "application/octet-stream"),
            });
      const url = URL.createObjectURL(blob),
        a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.rel = "noopener";
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        URL.revokeObjectURL(url);
        a.remove();
      }, 4000);
    },
  };
}
function jntToken() {
  try {
    return sessionStorage.getItem("shelter_api_token") || parent.sessionStorage.getItem("shelter_api_token") || "";
  } catch (e) {
    return "";
  }
}
async function scmApi(method, body) {
  const t = jntToken(),
    r = await fetch("/api/v1/projects/scm/state", {
      method,
      headers: { "Content-Type": "application/json", ...(t ? { Authorization: "Bearer " + t } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  let b = {};
  try {
    b = await r.json();
  } catch (e) {}
  if (!r.ok) {
    const err = new Error(b.detail || "HTTP " + r.status + " pada database pusat");
    err.status = r.status;
    throw err;
  }
  return b;
}
let pushing = false,
  readOnlyLegacy = false;
async function pushRemote() {
  if (!S || !dirty) return;
  if (pushing) {
    clearTimeout(rt);
    rt = setTimeout(pushRemote, 800);
    return;
  }
  pushing = true;
  dirty = false;
  sync = { s: "wait" };
  paintSync();
  try {
    try {
      if (readOnlyLegacy) {
        const e = new Error("baca saja — data belum dipindahkan");
        e.status = 423;
        throw e;
      }
      REV = (await scmApi("PUT", { state: S, base_rev: REV })).rev;
    } catch (e) {
      if (e.status === 423) {
        sync = { s: "err", m: "belum dipindahkan — perubahan tidak tersimpan" };
        paintSync();
        return;
      }
      if (e.status !== 409) throw e;
      await pullRemote(true);
      render();
      toast("Data SCM baru saja diubah dari perangkat/pengguna lain. Data terbaru dimuat; ulangi perubahan Anda.", 0);
      sync = { s: "ok", t: Date.now() };
      paintSync();
      return;
    }
    // Sinkron identitas & rekening karyawan ke Master Data pusat (mengikuti aturan persetujuan).
    const byName = new Map();
    Object.values((S && S.ps) || {})
      .sort((a, b) => String(a.start || "").localeCompare(String(b.start || "")))
      .forEach((p) =>
        (p.emps || []).forEach((e) => {
          const name = String(e.n || "").trim();
          if (!name) return;
          const site = String(p.name || "").trim(),
            dv = String(e.div || "").toUpperCase(),
            key = name.toLowerCase().replace(/\s+/g, " ") + "|" + site.toLowerCase();
          byName.set(key, {
            employee_name: name,
            company_name: "shelter",
            site_name: site,
            employment_type: dv === "PHL" ? "PHL" : dv === "PROCESSING" || dv === "REGULER" ? "Reguler" : "Belum ditentukan",
            nik: String(e.nik || ""),
            phone_number: String(e.hp || ""),
            bank_name: String(e.bank || ""),
            bank_account_number: String(e.rek || ""),
            bank_account_holder: String(e.pemilik || ""),
          });
        }),
      );
    const token = jntToken(),
      sr = await fetch("/api/v1/shelter/module-employees/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
        body: JSON.stringify({ source: "jnt-cargo", items: [...byName.values()] }),
      });
    if (!sr.ok) {
      let b = {};
      try {
        b = await sr.json();
      } catch (e) {}
      throw new Error(b.detail || "Sinkronisasi Master Data gagal (HTTP " + sr.status + ")");
    }
    sync = { s: "ok", t: Date.now() };
  } catch (e) {
    dirty = true;
    sync = { s: "err", m: e.code || e.message };
  } finally {
    pushing = false;
  }
  paintSync();
}
/* Ambil state terbaru dari server. force=true: timpa state lokal (dipakai setelah konflik). */
async function pullRemote(force) {
  const r = await scmApi("GET");
  if (!r.migrated) {
    if (!r.state) {
      const e = new Error("Data SCM belum dipindahkan ke penyimpanan baru. Akun kunci perlu menjalankan Pengaturan → Pengguna & Akses → Pemindahan data proyek.");
      e.wait = true;
      throw e;
    }
    readOnlyLegacy = true;
    toast("Data SCM versi lama ditampilkan (baca saja). Perubahan belum bisa disimpan sampai akun kunci menjalankan Pemindahan data proyek.", 0);
  } else readOnlyLegacy = false;
  if (!force && S && r.rev === REV) return false;
  S = Object.assign(blank(), r.state || {});
  REV = r.rev;
  dirty = false;
  sync = { s: "ok", t: Date.now() };
  return true;
}
async function loadSnaps() {
  try {
    const ks = (await dbx("readonly", (s) => s.getAllKeys(), "s"))
        .filter((k) => /^snap-/.test(k))
        .sort()
        .reverse(),
      dated = ks.filter((k) => /^snap-\d{4}-\d\d-\d\d$/.test(k)),
      timed = ks.filter((k) => /^snap-\d{4}-\d\d-\d\dT/.test(k)),
      old = [...dated.slice(7), ...timed.slice(8), ...ks.filter((k) => !/^snap-\d{4}/.test(k))];
    for (const k of old) dbx("readwrite", (s) => s.delete(k), "s").catch(() => {});
    // V58: salinan lama yang terenkripsi tidak bisa dibuka lagi; hanya salinan baru (tanpa enkripsi) yang ditampilkan
    const keep = [];
    for (const k of ks.filter((k) => !old.includes(k))) {
      try {
        const v = JSON.parse(await dbx("readonly", (s) => s.get(k), "s"));
        if (v && v.ps) keep.push(k);
        else dbx("readwrite", (s) => s.delete(k), "s").catch(() => {});
      } catch (e) {}
    }
    snapKeys = keep;
  } catch (e) {
    snapKeys = [];
  }
}
async function restoreSnap(k) {
  try {
    const st = JSON.parse(await dbx("readonly", (s) => s.get(k), "s"));
    await dbx("readwrite", (s) => s.put(JSON.stringify(S), "snap-sebelum-pulih"), "s");
    S.ps = st.ps || {};
    S.cur = st.cur;
    fix();
    snap = JSON.stringify(S.ps);
    undo = [];
    redo = [];
    loadedFor = null;
    aud("Pulihkan versi otomatis " + k);
    persist();
    await loadSnaps();
    render();
    toast('Versi dipulihkan. Versi sebelumnya tetap tersimpan sebagai "sebelum pulih".');
  } catch (e) {
    toast("Gagal memulihkan versi ini.", 0);
  }
}
function openPal(td) {
  closePal();
  const r = td.getBoundingClientRect(),
    e = P().emps[td.dataset.i],
    x = td.dataset.d,
    cur = e.a[x] || "",
    q = e.q && e.q[x],
    el = document.createElement("div");
  el.id = "pal";
  el.className = "pal";
  el.innerHTML =
    ["H", "S", "I", "A", ""].map((v) => `<button data-pv="${v}" class="${v === cur ? "on" : ""}">${v || "✕"}</button>`).join("") +
    (q === 1 ? "<small>AI ragu. Klik huruf yang benar.</small>" : "") +
    (e.rs
      ? '<button data-pv="UR" class="rsb">Batalkan RESIGN</button>'
      : '<button data-pv="R" class="rsb">RESIGN mulai tanggal ini</button>') +
    `<div class="pj"><label>Jam kurang<input type="number" step="0.25" min="0" max="${+P().jamKerja || 9}" id="pjam" value="${(e.j && e.j[x]) || ""}" placeholder="0"></label><label>Telat (menit)<input type="number" step="1" min="0" max="600" id="ptel" value="${(e.t && e.t[x]) || ""}" placeholder="0"></label>${shiftOn(P()) ? `<label>Jam kerja<select id="pshf"><option value="">-</option>${[9, 12].map((h) => `<option value="${h}" ${(e.sh && e.sh[x]) == h ? "selected" : ""}>${h} jam</option>`).join("")}</select></label>` : ""}<label>Catatan<input id="pkt" maxlength="80" value="${esc((e.k && e.k[x]) || "")}" placeholder="mis. pulang cepat"></label><button data-pk>Simpan</button><small>Jam kurang × Rp ${rp(+P().jam || 12500)}. Telat = menit × Rp ${rp(+P().telat || 50000)} ÷ 60.</small></div>`;
  el.style.left = Math.max(4, Math.min(r.left, innerWidth - 340)) + "px";
  el.style.top = (r.bottom + 6 + 60 > innerHeight ? Math.max(4, r.top - 62) : r.bottom + 6) + "px";
  el.onclick = (ev) => {
    const b = ev.target.closest("button");
    if (!b) return;
    if (b.dataset.pk !== undefined) saveJK();
    else if (b.dataset.pv !== undefined) setCell(b.dataset.pv);
  };
  el.onkeydown = (ev) => {
    if (ev.key === "Enter") saveJK();
  };
  document.body.appendChild(el);
  palT = td;
}
function closePal() {
  const el = document.getElementById("pal");
  if (el) el.remove();
  palT = null;
}
function setCell(v) {
  const td = palT;
  if (!td) return;
  const p = P(),
    e = p.emps[td.dataset.i],
    x = td.dataset.d;
  if (v === "R" || v === "UR") {
    if (v === "R") {
      e.rs = x;
      delete e.a[x];
      if (e.q) delete e.q[x];
    } else e.rs = "";
    closePal();
    save();
    render();
    return;
  }
  if (v) {
    e.a[x] = v;
    (e.q = e.q || {})[x] = 2;
  } else {
    delete e.a[x];
    if (e.q) delete e.q[x];
  }
  td.textContent = v;
  td.className = `c ${v ? "s" + v + " cf2" : ""} ${td.classList.contains("we") ? "we" : ""}${hkc(e, x)}`;
  const h = $("#h" + td.dataset.i);
  if (h) h.innerHTML = "<b>" + hadirS(p, e) + "</b>";
  closePal();
  save();
}
/* ===== V58: data dibuka langsung dari server (tanpa enkripsi, tanpa layar kunci) ===== */
let openErr = "";
const statusHTML = () =>
  `${topBar()}<div class="w"><div class="card" style="max-width:540px;margin:28px auto;text-align:center">${openErr ? `<h2>SCM PROJECT belum bisa dimuat</h2><p class="m">${esc(openErr)}</p><p><button class="p" data-act="retryopen">Coba lagi</button></p>` : `<h2>Menyiapkan SCM PROJECT…</h2><p class="m">Memuat data dari database pusat.</p>`}</div></div>`;
const arsBanner = () => "";
async function boot() {
  S = null;
  openErr = "";
  try {
    localStorage.removeItem("sagi3"); // salinan lokal terenkripsi versi lama tidak dipakai lagi
  } catch (e) {}
  dbx("readwrite", (x) => x.delete("sagi3"), "s").catch(() => {});
  render();
  try {
    await pullRemote(true);
    afterOpen("Dibuka");
  } catch (e) {
    openErr = e.message || String(e);
    render();
  }
}
/* Muat ulang dari server saat tab modul dibuka kembali (perubahan dari pengguna lain). */
addEventListener("focus", () => {
  if (S && !dirty && !pushing)
    pullRemote(false)
      .then((ch) => {
        if (ch) {
          applySeed();
          fix();
          snap = JSON.stringify(S.ps);
          loadedFor = null;
          render();
        }
      })
      .catch(() => {});
});
async function readBackup(f, pw) {
  const j = JSON.parse(await f.text());
  if (j.kind !== "jnt-backup") throw new Error("Bukan file cadangan");
  if (j.state) return j.state;
  if (!pw) throw new Error("File cadangan lama ini terenkripsi — isi kata sandi cadangannya.");
  return JSON.parse(TD.decode(await unseal(await kdf(pw, b2u(j.salt), j.it), b2u(j.iv), b2u(j.d))));
}
async function doBackup() {
  const out = JSON.stringify({ v: 4, kind: "jnt-backup", at: new Date().toISOString(), state: S }),
    dl = await jntDownloader();
  if (!dl) return toast("Unduhan tidak tersedia di tampilan ini.", 0);
  try {
    await dl.save({
      filename: `scm-cadangan-${new Date().toISOString().slice(0, 10)}.json`,
      data: new Blob([out], { type: "application/json" }),
    });
    aud("Cadangan dibuat");
    modal = null;
    render();
    toast("Cadangan diunduh. Simpan di tempat aman — file ini berisi data karyawan tanpa enkripsi.");
  } catch (e) {
    if (e.code !== "declined") toast("Gagal menyimpan cadangan: " + (e.message || e.code), 0);
  }
}
async function doRestore() {
  const f = $("#rsf").files[0],
    pw = ($("#rs1") || {}).value || "";
  if (!f) return toast("Pilih file cadangan.", 0);
  let st;
  try {
    st = await readBackup(f, pw);
  } catch (e) {
    return toast("Gagal membuka cadangan: " + (e.message || "file rusak") + ".", 0);
  }
  if (!st.ps) return toast("Isi cadangan tidak valid.", 0);
  S.ps = st.ps;
  S.cur = st.cur;
  if (st.seed && st.seed.ros) S.seed = st.seed;
  if (st.logo) S.logo = st.logo;
  applySeed();
  fix();
  snap = JSON.stringify(S.ps);
  undo = [];
  redo = [];
  loadedFor = null;
  S.ver = +st.ver || 0;
  aud("Pulihkan cadangan");
  modal = null;
  persist();
  render();
  toast("Cadangan dipulihkan.");
  migrate7();
}
/*SEC3*/
/* ===== v5: jam kurang, mode periksa, pemisahan Cloud, impor file PIC ===== */
let fx = false,
  imp = { items: [], msg: "", busy: false };
const DW = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"],
  fd2 = (d) => fmtD(d).slice(0, -5),
  isCloud = (k) => ["Advance", "Langgeng", "Qbang"].includes(k);
const jamS = (p, e) => {
  const s = new Set(sdays(p));
  return (
    Object.keys(e.j || {})
      .filter((d) => s.has(d) && (!e.rs || d < e.rs))
      .reduce((a, d) => a + (+e.j[d] || 0), 0) + xH(e, "j", hf(p))
  );
};
const hkc = (e, d) => ((e.j && e.j[d]) || (e.k && e.k[d]) || (e.t && e.t[d]) ? " hk" : "");
const jkTip = (p, e, d) =>
  [
    (e.k && e.k[d]) || "",
    e.j && e.j[d] ? `kurang ${e.j[d]} jam dari ${p.jamKerja || 9} jam kerja (−Rp ${rp(e.j[d] * (+p.jam || 12500))})` : "",
    e.t && e.t[d] ? `telat ${e.t[d]} menit` : "",
  ]
    .filter(Boolean)
    .join(" · ");
const hkt = (p, e, d) => {
  const t = jkTip(p, e, d);
  return t ? ` title="${esc(t)}"` : "";
};
const ketHTML = (p, e) => {
  const r = +p.jam || 12500,
    tr = +p.telat || 50000,
    L = sdays(p)
      .filter((d) => (!e.rs || d < e.rs) && ((e.k && e.k[d]) || (e.j && e.j[d]) || (e.t && e.t[d])))
      .map(
        (d) =>
          `<div><b>${fd2(d)}</b> ${esc((e.k && e.k[d]) || "")}${e.j && e.j[d] ? ` <span class="pot">kurang ${e.j[d]} jam dari ${p.jamKerja || 9} jam kerja · −Rp ${rp(e.j[d] * r)}</span>` : ""}${e.t && e.t[d] ? ` <span class="pot">telat ${e.t[d]} menit</span>` : ""}</div>`,
      )
      .join(""),
    j = jamS(p, e),
    t = telS(p, e);
  return (
    (e.rs ? `<div class="pot2" style="color:#b3392c">RESIGN mulai ${fd2(e.rs)}</div>` : "") +
    L +
    (j ? `<div class="pot2">Potongan pulang cepat: Rp ${rp(j * r)}</div>` : "") +
    (t ? `<div class="pot2">Potongan telat: ${t} menit = Rp ${rp(Math.round((t * tr) / 60))}</div>` : "") +
    xNote(p, e)
  );
};
const ketTxt = (p, e) =>
  [
    ...(e.rs ? [`RESIGN mulai ${fd2(e.rs)}`] : []),
    ...sdays(p)
      .filter((d) => (!e.rs || d < e.rs) && ((e.k && e.k[d]) || (e.j && e.j[d]) || (e.t && e.t[d])))
      .map((d) =>
        `${fd2(d)}: ${(e.k && e.k[d]) || ""}${e.j && e.j[d] ? ` (kurang ${e.j[d]} jam dari ${p.jamKerja || 9} jam kerja = Rp ${rp(e.j[d] * (+p.jam || 12500))})` : ""}${e.t && e.t[d] ? ` (telat ${e.t[d]} menit)` : ""}`.trim(),
      ),
    ...xTxt(p, e),
  ].join("; ");
function saveJK() {
  const td = palT;
  if (!td) return;
  const shv = shiftOn(P()) && $("#pshf") ? +$("#pshf").value || 0 : 0;
  const p = P(),
    e = p.emps[td.dataset.i],
    x = td.dataset.d,
    m = Math.round(Math.min(600, Math.max(0, +$("#ptel").value || 0))),
    j = Math.round(Math.min(+p.jamKerja || 9, Math.max(0, +$("#pjam").value || 0)) * 4) / 4,
    k = ($("#pkt").value || "")
      .replace(/[\u0000-\u001f]/g, " ")
      .slice(0, 80)
      .trim();
  e.j = e.j || {};
  e.k = e.k || {};
  e.t = e.t || {};
  if (j > 0) e.j[x] = j;
  else delete e.j[x];
  if (m > 0) e.t[x] = m;
  else delete e.t[x];
  if (k) e.k[x] = k;
  else delete e.k[x];
  td.className = td.className.replace(/\bhk\b/g, "").trim() + hkc(e, x);
  const t = jkTip(p, e, x);
  if (t) td.title = t;
  else td.removeAttribute("title");
  const J = $("#j" + td.dataset.i),
    K = $("#k" + td.dataset.i);
  if (J) J.textContent = jamS(p, e) || "";
  const Tt = $("#t" + td.dataset.i);
  if (Tt) Tt.textContent = telS(p, e) || "";
  if (K) K.innerHTML = ketHTML(p, e);
  closePal();
  if (shiftOn(p)) {
    e.sh = e.sh || {};
    if (shv) e.sh[x] = shv;
    else delete e.sh[x];
    if (splitShift(p)) {
      save();
      return render();
    }
  }
  save();
}
function routeRows(rows, pool, cp, judul) {
  const jl = judul.toLowerCase().replace(/[^a-z]/g, ""),
    al = (x) => [nz(x.name).join(""), ...(x.key === "Qbang" ? ["qbang", "qibang"] : [])];
  const cand = rows.map((b) => {
      const kt = (b.ket || "").toLowerCase().replace(/[^a-z]/g, ""),
        bk = pool.find((x) => al(x).some((a) => a && kt.includes(a)));
      return bk ? [bk] : pool.filter((x) => find(x, cn(b.nama)));
    }),
    cnt = new Map();
  cand.forEach((c) => {
    if (c.length === 1) cnt.set(c[0], (cnt.get(c[0]) || 0) + 1);
  });
  let dom = cp,
    mx = 0;
  cnt.forEach((n, k) => {
    if (n > mx) {
      mx = n;
      dom = k;
    }
  });
  if (!cnt.size) {
    const tj = pool.find((x) => {
      const tk = nz(x.name).join("");
      return tk && jl.includes(tk);
    });
    if (tj) dom = tj;
  }
  const mp = new Map();
  rows.forEach((b, i) => {
    const c = cand[i],
      t =
        c.length === 1
          ? c[0]
          : c.length > 1
            ? c.slice().sort((a, z) => (cnt.get(z) || 0) - (cnt.get(a) || 0) || (z === cp) - (a === cp))[0]
            : dom;
    (mp.get(t) || mp.set(t, []).get(t)).push(b);
  });
  return [...mp.entries()];
}
const fxHTML = (p) => {
  const g = vAbs(p),
    m = g.match(/(<div class="dp">[\s\S]*?<\/div>)?<div class="sc">[\s\S]*?<\/table><\/div>/);
  return `<div class="fx"><div class="fxbar"><b>${esc(lab(p))}</b>${scopeBar(p).replace(/<p class="m">[\s\S]*?<\/p>/, "")}<button class="p" data-fx="0">Tutup mode periksa ✕</button></div><div class="fxbody"><div class="fxl" id="galc" style="${imgs.length ? "" : "display:none"}"><div id="gal">${galHTML()}</div></div><div class="fxr">${m ? m[0] : ""}</div></div></div>`;
};
/* impor file PIC */
const cl2 = (s) =>
  cn(
    String(s ?? "")
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .replace(/^[=+\-@\s]+/, "")
      .slice(0, 80),
  );
async function docxText(buf) {
  const u = new Uint8Array(buf),
    dv = new DataView(buf);
  let e = u.length - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error("File Word tidak valid");
  const n = dv.getUint16(e + 10, true);
  let p = dv.getUint32(e + 16, true);
  for (let i = 0; i < n; i++) {
    const m = dv.getUint16(p + 10, true),
      cs = dv.getUint32(p + 20, true),
      nl = dv.getUint16(p + 28, true),
      xl = dv.getUint16(p + 30, true),
      cm = dv.getUint16(p + 32, true),
      lo = dv.getUint32(p + 42, true),
      name = TD.decode(u.subarray(p + 46, p + 46 + nl));
    if (name === "word/document.xml") {
      const st = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true),
        data = u.subarray(st, st + cs);
      let xml;
      if (m === 0) xml = TD.decode(data);
      else {
        const ds = new DecompressionStream("deflate-raw"),
          w = ds.writable.getWriter();
        w.write(data);
        w.close();
        xml = TD.decode(await new Response(ds.readable).arrayBuffer());
      }
      return xml
        .replace(/<\/w:p>/g, "\n")
        .replace(/<\/w:tc>/g, " | ")
        .replace(/<[^>]+>/g, "")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/\n{3,}/g, "\n\n");
    }
    p += 46 + nl + xl + cm;
  }
  throw new Error("Isi dokumen Word tidak ditemukan");
}
async function fileToText(f) {
  const n = f.name.toLowerCase();
  if (/\.(xlsx|xls|xlsm|csv|tsv|ods)$/.test(n)) {
    const wb = (await XLSX.read(f));
    return wb.SheetNames.map((s) => `### Sheet: ${s}\n` + XLSX.utils.sheet_to_csv(wb.Sheets[s], { blankrows: false })).join("\n\n");
  }
  if (/\.docx$/.test(n)) return docxText(await f.arrayBuffer());
  if (/\.(txt|md|json)$/.test(n)) return await f.text();
  throw new Error("Format file ini belum bisa dibaca. Pakai Excel, CSV, Word (.docx), teks, atau gambar.");
}
const IMPPROMPT = (
  txt,
  names,
) => `Berikut isi dokumen atau spreadsheet dari PIC yang berisi daftar karyawan, mungkin dengan pembagian bagian/site, status PHL atau Processing, dan data rekening bank. Ekstrak setiap karyawan dan balas HANYA JSON valid: {"orang":[{"nama":"...","bagian":"","status":"","rek":"","bank":"","pemilik":""}]}.
Aturan: salin nama apa adanya. bagian = nama bagian/site/area/tab asalnya bila ada (mis. Advance, Langgeng, Qibang), kosong bila tidak ada. status = "PHL" bila tertulis PHL/harian/lepas, "PROCESSING" bila karyawan tetap/reguler/processing, kosong bila tidak jelas. rek, bank, pemilik hanya bila ada di dokumen. Abaikan baris judul, baris kosong, dan baris total. Bagian yang dikenal di sistem: ${names}.\n\nISI DOKUMEN:\n${txt.slice(0, 60000)}`;
function impAct(it) {
  const x = S.ps[it.pid];
  if (!x) {
    it.act = "Proyek tidak ada";
    it.chk = false;
    return;
  }
  const e = find(x, cn(it.nama));
  if (!e) {
    it.act = "Tambah karyawan baru (" + (it.div || "PROCESSING") + ")";
    it.chk = true;
    return;
  }
  const ch = [];
  if (it.div && e.div !== it.div) ch.push("ubah status ke " + it.div);
  if ((it.rek && e.rek !== it.rek) || (it.bank && e.bank !== it.bank) || (it.pemilik && e.pemilik !== it.pemilik))
    ch.push("perbarui rekening");
  it.act = ch.length ? ch.join(", ") : "Sudah ada, tidak ada perubahan";
  it.chk = ch.length > 0;
}
async function impRun() {
  const p = P(),
    f = $("#impf") && $("#impf").files[0],
    tx = ($("#imptxt") || {}).value || "";
  if (!f && !tx.trim()) return toast("Pilih file atau tempel teks dulu.", 0);
  imp.busy = true;
  imp.msg = "";
  render();
  try {
    let txt = tx.trim(),
      im = null;
    if (f) {
      const n = f.name.toLowerCase();
      if (/\.pdf$/.test(n))
        throw new Error("PDF belum bisa dibaca langsung. Ubah ke Excel atau Word, atau unggah sebagai gambar (screenshot).");
      if ((f.type || "").startsWith("image/")) im = [await shrink(f)];
      else txt = (txt ? txt + "\n" : "") + (await fileToText(f));
    }
    const grp = Object.entries(S.ps).filter(([k, x]) => x.start === p.start),
      names = grp.map(([k, x]) => x.name).join(", "),
      force = ($("#impst") || {}).value || "",
      al = (x) => [nz(x.name).join(""), ...(x.key === "Qbang" ? ["qbang", "qibang"] : [])];
    const r = await claudeJSON(IMPPROMPT(txt, names), im || []);
    const items = [];
    for (const o of (Array.isArray(r.orang) ? r.orang : []).slice(0, 400)) {
      const nama = cl2(o && o.nama);
      if (!nama) continue;
      const bg = String(o.bagian || "")
          .toLowerCase()
          .replace(/[^a-z]/g, ""),
        g = grp.find(([k, x]) => bg && al(x).some((a) => a && bg.includes(a))),
        st = String(o.status || "");
      const it = {
        nama,
        pid: g ? g[0] : S.cur,
        div: force || (/phl/i.test(st) ? "PHL" : /proc|reg|tetap/i.test(st) ? "PROCESSING" : ""),
        rek: cl2(o.rek).replace(/[^\d\- ]/g, ""),
        bank: cl2(o.bank),
        pemilik: cl2(o.pemilik),
        chk: true,
        act: "",
      };
      impAct(it);
      items.push(it);
    }
    imp.items = items;
    imp.msg = items.length
      ? `${items.length} nama terbaca. Periksa bagian dan status, lalu terapkan.`
      : "Tidak ada nama yang terbaca di file ini.";
  } catch (e) {
    imp.msg = "Gagal: " + (e.message || e.code || e);
  } finally {
    imp.busy = false;
    render();
  }
}
function impApply() {
  let add = 0,
    upd = 0;
  imp.items
    .filter((it) => it.chk)
    .forEach((it) => {
      const x = S.ps[it.pid];
      if (!x) return;
      let e = find(x, cn(it.nama));
      if (!e) {
        const dv = it.div || "PROCESSING";
        e = {
          n: cn(it.nama).toUpperCase(),
          keep: true,
          div: dv,
          a: {},
          q: {},
          j: {},
          k: {},
          t: {},
          rate: "",
          lem: 0,
          pot: 0,
          den: 0,
          rek: "",
          bank: "",
          pemilik: "",
          bp: dv !== "PHL",
        };
        x.emps.push(e);
        add++;
      } else {
        if (it.div && e.div !== it.div) {
          e.div = it.div;
          e.bp = it.div !== "PHL";
          upd++;
        } else if ((it.rek && e.rek !== it.rek) || (it.bank && e.bank !== it.bank) || (it.pemilik && e.pemilik !== it.pemilik)) upd++;
      }
      if (it.rek) e.rek = it.rek;
      if (it.bank) e.bank = it.bank;
      if (it.pemilik) e.pemilik = it.pemilik;
    });
  aud(`Impor dari file PIC: ${add} ditambah, ${upd} diubah`);
  imp.items = [];
  imp.msg = "";
  save();
  render();
  toast(`${add} karyawan ditambahkan, ${upd} diperbarui.`);
}
const impTable = (p, grp) =>
  imp.items.length
    ? `<div class="sc" style="max-height:340px"><table><thead><tr><th></th><th class="l">Nama</th><th class="l">Bagian tujuan</th><th class="l">Status</th><th class="l">Tindakan</th></tr></thead><tbody>${imp.items.map((it, i) => `<tr><td><input type="checkbox" data-ichk="${i}" ${it.chk ? "checked" : ""} style="min-width:0;width:auto"></td><td class="l">${esc(it.nama)}${it.rek ? ` <small>· ${esc(it.rek)}</small>` : ""}</td><td class="l"><select data-isel="${i}">${grp.map(([k, x]) => `<option value="${k}" ${k === it.pid ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></td><td class="l"><select data-ist="${i}"><option ${it.div !== "PHL" ? "selected" : ""}>PROCESSING</option><option ${it.div === "PHL" ? "selected" : ""}>PHL</option></select></td><td class="l">${esc(it.act)}</td></tr>`).join("")}</tbody></table></div><p><button class="p" data-act="impapply">Terapkan yang dicentang</button> <button data-act="impclear">Batal</button></p>`
    : "";
const vImp = (p) => {
  const grp = Object.entries(S.ps).filter(([k, x]) => x.start === p.start);
  return `<div class="card"><h2>Sumber data dari PIC (spreadsheet, file, atau teks)</h2><p class="m">PIC sering mengganti spreadsheet tiap bulan. Unggah atau tempel yang terbaru, lalu aplikasi membaca nama, bagian (Advance, Langgeng, Qibang, dan lainnya), status PHL/Processing, dan rekening bila ada. Aplikasi tidak bisa membuka link internet: ekspor spreadsheet sebagai Excel (File → Unduh → .xlsx) lalu unggah di sini, atau salin isinya ke kotak teks. Format: Excel, CSV, Word (.docx), teks, dan gambar. PDF: ubah ke Excel/Word atau screenshot.</p>
 <div class="f"><label>Link spreadsheet PIC periode ini (catatan saja)<input data-p="sheetUrl" value="${esc(p.sheetUrl || "")}" placeholder="https://docs.google.com/spreadsheets/..."></label><label>Anggap semua orang di file ini sebagai<select id="impst"><option value="">Sesuai isi file</option><option value="PHL">PHL</option><option value="PROCESSING">Processing</option></select></label></div>
 ${/^https:\/\//.test(p.sheetUrl || "") ? `<p><a href="${esc(p.sheetUrl)}" target="_blank" rel="noopener noreferrer">Buka link spreadsheet</a></p>` : ""}
 <div class="f"><label>Unggah file<input type="file" id="impf" accept=".xlsx,.xls,.xlsm,.csv,.tsv,.docx,.txt,image/*"></label><label>Atau tempel teks<textarea id="imptxt" rows="3" placeholder="Salin isi spreadsheet ke sini"></textarea></label></div>
 <p><button class="p" data-act="imprun" ${imp.busy ? "disabled" : ""}>${imp.busy ? "Membaca…" : "Baca dengan AI"}</button> ${imp.msg ? `<span class="m">${esc(imp.msg)}</span>` : ""}</p>${impTable(p, grp)}</div>`;
};
/*SEC4*/
/* ===== v6: batas AI, cari nama, arsip, telat, naik PHL->Processing, resign ===== */
const BATCH = 8,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let coolUntil = 0,
  srch = "",
  coolT = null;
const telS = (p, e) => {
  const s = new Set(sdays(p));
  return (
    Object.keys(e.t || {})
      .filter((d) => s.has(d) && (!e.rs || d < e.rs))
      .reduce((a, d) => a + (+e.t[d] || 0), 0) + xH(e, "t", hf(p))
  );
};
function startCool() {
  coolUntil = Date.now() + 60000;
  clearInterval(coolT);
  coolT = setInterval(() => {
    const s = Math.ceil((coolUntil - Date.now()) / 1000),
      g = document.getElementById("go");
    if (s <= 0) {
      clearInterval(coolT);
      if (S) render();
      return;
    }
    if (g) {
      g.disabled = true;
      g.textContent = "Tunggu " + s + " dtk (batas AI)…";
    }
  }, 1000);
}
function applySrch() {
  const q = nz(srch || ""),
    rows = document.querySelectorAll("tr[data-nm]");
  let n = 0,
    t = 0;
  rows.forEach((tr) => {
    t++;
    const ok = !q.length || q.every((w) => tr.dataset.nm.includes(w));
    tr.style.display = ok ? "" : "none";
    if (ok) n++;
  });
  const c = document.getElementById("srchn");
  if (c) c.textContent = q.length ? `${n} dari ${t} nama` : "";
}
function render() {
  const q1 = (s) => document.querySelector(s),
    sc = q1(".sc"),
    st = sc ? [sc.scrollTop, sc.scrollLeft] : null,
    gt = q1(".gt"),
    gs = gt ? gt.scrollLeft : 0,
    fl = q1(".fxl"),
    fs = fl ? fl.scrollTop : 0,
    gv = q1(".gv"),
    gvs = gv ? [gv.scrollTop, gv.scrollLeft] : null,
    ws = window.scrollY,
    sig = S ? S.tab + "|" + S.cur + "|" + fx : "";
  render0();
  applySrch();
  const n = q1(".sc");
  if (n && st) {
    n.scrollTop = st[0];
    n.scrollLeft = st[1];
  }
  const g2 = q1(".gt");
  if (g2) g2.scrollLeft = gs;
  const f2 = q1(".fxl");
  if (f2) f2.scrollTop = fs;
  const v2 = q1(".gv");
  if (v2 && gvs) {
    v2.scrollTop = gvs[0];
    v2.scrollLeft = gvs[1];
  }
  if (sig && sig === lastSig && ws && !fx) {
    try {
      window.scrollTo(0, ws);
    } catch (e) {}
  }
  lastSig = sig;
}
app.addEventListener("input", (ev) => {
  if (ev.target.id === "srch") {
    srch = ev.target.value;
    applySrch();
  }
});
document.addEventListener("keydown", (e) => {
  if (!S) return;
  const k = (e.key || "").toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === "f") {
    const s = document.getElementById("srch");
    if (s) {
      e.preventDefault();
      s.focus();
      s.select();
    }
  } else if (k === "escape" && e.target && e.target.id === "srch") {
    srch = "";
    e.target.value = "";
    applySrch();
  }
});
const archive = (p, e) => {
  S.arsip = S.arsip || {};
  const key = p.key || p.name,
    a = (S.arsip[key] = S.arsip[key] || []);
  if (!a.some((x) => nk(x.n) === nk(e.n) && x.div === e.div)) {
    a.push({ ...e, a: {}, q: {}, j: {}, k: {}, t: {}, m: null, rs: "", keep: false });
    if (a.length > 300) a.shift();
  }
};
function cleanZero(p) {
  if (!filled(p)) return [];
  const out = [];
  p.emps = p.emps.filter((e) => {
    const z = !Object.keys(e.a).length && !e.rs && !e.keep && !e.from && !e.to;
    if (z) {
      archive(p, e);
      out.push(e.n);
    }
    return !z;
  });
  return out;
}
function promoName(p, full) {
  const t = nz(full);
  if (t.length < 2) return (t[0] + " P").toUpperCase();
  const used = (n) => p.emps.some((y) => nk(y.n) === nk(n) && y.from !== full);
  for (let k = 1; k <= t[1].length; k++) {
    const n = (t[0] + " " + t[1].slice(0, k)).toUpperCase();
    if (!used(n)) return n;
  }
  return (t[0] + " " + t[1] + " P").toUpperCase();
}
/* ===== v7: jam kerja 9 jam + migrasi aman ===== */
function rederive(k, old, jk = 9) {
  if (!k) return null;
  const t = String(k).toLowerCase().replace(/,/g, ".");
  if (/pulang\s*cepat|kurang/.test(t)) return null;
  const m = t.match(/(?:kerja|bekerja|hanya|masuk|hadir)\D{0,12}?(\d+(?:\.\d+)?)\s*jam/);
  if (m) {
    const n = +m[1];
    return Math.abs(old - Math.max(0, 8 - n)) < 0.011 ? Math.max(0, jk - n) : null;
  }
  if (/(setengah|1\/2|½)\s*hari/.test(t)) return Math.abs(old - 4) < 0.011 ? jk / 2 : null;
  return null;
}
async function migrate7() {
  if (!S || (S.ver || 0) >= 7) return;
  if (!Object.keys(S.ps || {}).length) {
    S.ver = 7;
    S.migLog = null;
    persist();
    return;
  }
  const before = JSON.stringify(S);
  try {
    await dbx("readwrite", (x) => x.put(before, "snap-sebelum-v7"), "s");
  } catch (e) {}
  const oldPs = JSON.stringify(S.ps);
  let pj = 0;
  const ch = [];
  Object.values(S.ps).forEach((p) => {
    if (+p.jamKerja !== 9) {
      p.jamKerja = 9;
      pj++;
    }
    p.emps.forEach((e) => {
      for (const d of Object.keys(e.j || {})) {
        const nv = rederive(e.k && e.k[d], +e.j[d]);
        if (nv != null && nv !== +e.j[d]) {
          ch.push(`${p.name} · ${e.n} · ${fd2(d)}: kurang ${e.j[d]} → ${nv} jam (${e.k[d]})`);
          e.j[d] = nv;
        }
      }
    });
  });
  undo.push(oldPs);
  if (undo.length > 80) undo.shift();
  redo = [];
  S.ver = 7;
  S.migLog = ch;
  snap = JSON.stringify(S.ps);
  aud(`Pembaruan v7: jam kerja 9 jam di ${pj} proyek, ${ch.length} jam kurang dihitung ulang dari catatan`);
  persist();
  render();
  toast(`Pembaruan selesai: jam kerja 9 jam. Data dan gambar tidak berubah${ch.length ? `, ${ch.length} jam kurang dihitung ulang` : ""}.`);
}
const migCard = () =>
  `<div class="card" style="border-color:var(--sage)"><h2>Pembaruan sistem: jam kerja 9 jam</h2><p class="m">Semua proyek sekarang memakai 9 jam kerja per hari (sebelumnya 8). Absensi, gambar, nama, dan rekening tidak diubah. ${S.migLog.length ? `Jam kurang yang dihitung ulang dari catatan (${S.migLog.length}):` : "Tidak ada jam kurang yang perlu dihitung ulang."}</p>${
    S.migLog.length
      ? `<div class="log">${S.migLog
          .slice(0, 40)
          .map((x) => `<div class="info">${esc(x)}</div>`)
          .join("")}</div>`
      : ""
  }<p class="m">Salinan sebelum pembaruan tersimpan di Pengaturan → Keamanan data → Riwayat otomatis ("sebelum-v7"). Ctrl+Z juga membatalkannya.</p><button class="p" data-migok>Mengerti, tutup</button></div>`;
/*SEC5*/
/* ===== v8: site baru + impor absensi PHL format "Tanggal Jam" ===== */
const MON = {
  januari: 1,
  februari: 2,
  maret: 3,
  april: 4,
  mei: 5,
  juni: 6,
  juli: 7,
  agustus: 8,
  september: 9,
  oktober: 10,
  november: 11,
  desember: 12,
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  jun: 6,
  jul: 7,
  agu: 8,
  aug: 8,
  sep: 9,
  okt: 10,
  oct: 10,
  nov: 11,
  des: 12,
  dec: 12,
};
const siteList = () => [...SITES, ...((S && S.sites) || []).map((s) => [s.name, s.key])];
let lastPublishedSiteList = "";
function publishSitesToParent() {
  try {
    if (window.parent && window.parent !== window) {
      const sites = siteList().map((s) => s[0]),
        sig = JSON.stringify(sites);
      if (sig === lastPublishedSiteList) return;
      lastPublishedSiteList = sig;
      window.parent.postMessage({ type: "shelter-site-list", sites }, location.origin);
    }
  } catch (e) {}
}
let ph = { wb: null, fname: "", sheet: "", items: [], skip: [], msg: "", lem: "" };
function addSite() {
  const n = ($("#ns_n") ? $("#ns_n").value : "")
      .replace(/[\u0000-\u001f<>]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 40),
    r = +($("#ns_r") ? $("#ns_r").value : 0) || 125000;
  if (!n) return toast("Isi nama site baru dulu.", 0);
  const k = nz(n).join("");
  if (!k) return toast("Nama site tidak valid.", 0);
  if (siteList().some((s) => nz(s[0]).join("") === k)) return toast("Site dengan nama itu sudah ada di daftar.", 0);
  S.sites = S.sites || [];
  S.sites.push({ name: n, key: "c_" + k, rate: r });
  aud("Site baru: " + n);
  save();
  render();
  toast(`Site "${n}" ditambahkan. Centang lalu klik Buat proyek.`);
}
function parsePhlCell(t, py) {
  const s = String(t == null ? "" : t)
    .replace(/\s+/g, " ")
    .trim();
  const m = s.match(/(\d{1,2})\s*([A-Za-z]+)\s*(\d{4})?\s*\(?\s*(\d{1,2})[.:](\d{2})\s*-\s*(\d{1,2})[.:](\d{2})/);
  if (!m) return null;
  const mo = MON[m[2].toLowerCase()];
  if (!mo) return null;
  const y = +m[3] || py,
    st = +m[4] + +m[5] / 60;
  let en = +m[6] + +m[7] / 60;
  if (en <= st) en += 24;
  const date = `${y}-${String(mo).padStart(2, "0")}-${String(+m[1]).padStart(2, "0")}`;
  let lem = 0,
    lt = "";
  const lm = s.match(/lembur[^()]*?(\d+(?:[.,]\d+)?)\s*jam\s*\(\s*(\d{1,2})[.:](\d{2})\s*-\s*(\d{1,2})[.:](\d{2})/i);
  if (lm) {
    lem = +String(lm[1]).replace(",", ".");
    lt = `${lm[2]}.${lm[3]}-${lm[4]}.${lm[5]}`;
  }
  return { date, hrs: Math.round((en - st) * 100) / 100, range: `${m[4]}.${m[5]}-${m[6]}.${m[7]}`, lem, lt };
}
function parseSheet(ws, py) {
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: "" });
  let hr = rows.findIndex((r) => r.some((c) => /^(name|nama)\b/i.test(String(c).trim())));
  if (hr < 0) hr = 1;
  const nc = Math.max(
    0,
    rows[hr].findIndex((c) => /^(name|nama)\b/i.test(String(c).trim())),
  );
  const items = [];
  for (let i = hr + 1; i < rows.length; i++) {
    const r = rows[i],
      nm = cl2(r[nc]);
    if (!nm) continue;
    const ents = [],
      bad = [];
    for (let c = nc + 1; c < r.length; c++) {
      const v = String(r[c] ?? "").trim();
      if (!v || /^[\d.,#=\-]+$/.test(v)) continue;
      const e = parsePhlCell(v, py);
      if (e) ents.push(e);
      else if (v.length > 3 && !/^#/.test(v)) bad.push(v);
    }
    items.push({ nama: nm, ents, bad, chk: ents.length > 0 });
  }
  return items;
}
function parseSel() {
  const p = P();
  ph.items = [];
  ph.skip = [];
  if (!ph.wb || !ph.sheet) return;
  try {
    ph.items = parseSheet(ph.wb.Sheets[ph.sheet], +p.start.slice(0, 4));
    const ds = new Set(days(p));
    ph.items.forEach((it) => {
      it.out = it.ents.filter((e) => !ds.has(e.date));
      it.ents = it.ents.filter((e) => ds.has(e.date));
      if (it.out.length) ph.skip.push(...it.out.map((e) => it.nama + " " + e.date));
      it.chk = it.ents.length > 0;
      it.match = find(p, cn(it.nama));
    });
    const n = ph.items.filter((i) => i.ents.length).length,
      d = ph.items.reduce((a, i) => a + i.ents.length, 0);
    ph.msg = `${n} orang dengan ${d} hari kerja terbaca dari sheet "${ph.sheet}".`;
  } catch (e) {
    ph.msg = "Gagal membaca sheet: " + (e.message || e);
  }
}
async function loadPhl(f) {
  if (!f) return;
  const p = P();
  try {
    ph.wb = (await XLSX.read(f));
    ph.fname = f.name;
    const key = nz(p.name).join("");
    ph.sheet = ph.wb.SheetNames.find((s) => nz(s).join("") === key) || ph.wb.SheetNames[0];
    parseSel();
  } catch (e) {
    ph.wb = null;
    ph.msg = "Gagal membuka file: " + (e.message || e);
  }
  render();
}
function phApply() {
  const p = P(),
    jk = +p.jamKerja || 9,
    lr = +ph.lem || 0,
    ds = days(p);
  let add = 0,
    hr = 0,
    jam = 0,
    upd = 0,
    n12 = 0;
  ph.items
    .filter((it) => it.chk && it.ents.length)
    .forEach((it) => {
      let e = find(p, cn(it.nama));
      if (!e) {
        e = {
          n: cn(it.nama).toUpperCase(),
          keep: true,
          div: "PHL",
          bp: false,
          a: {},
          q: {},
          j: {},
          k: {},
          t: {},
          rate: "",
          lem: 0,
          pot: 0,
          den: 0,
          rek: "",
          bank: "",
          pemilik: "",
        };
        p.emps.push(e);
        add++;
      } else upd++;
      e.q = e.q || {};
      e.j = e.j || {};
      e.k = e.k || {};
      e.sh = e.sh || {};
      it.ents.forEach((en) => {
        clearTwins(p, e, en.date);
        e.a[en.date] = "H";
        e.q[en.date] = 2;
        if (shiftOn(p)) {
          e.sh[en.date] = en.hrs >= 11 ? 12 : 9;
          if (en.hrs >= 11) n12++;
        }
        const kr = Math.round(Math.max(0, jk - en.hrs) * 4) / 4;
        if (kr > 0) {
          e.j[en.date] = kr;
          jam += kr;
        } else delete e.j[en.date];
        const nt = [
          kr > 0 || (shiftOn(p) && en.hrs >= 11) ? `kerja ${en.hrs} jam (${en.range})` : "",
          en.lem ? `lembur ${en.lem} jam (${en.lt})` : "",
        ]
          .filter(Boolean)
          .join("; ");
        if (nt) e.k[en.date] = nt;
        else delete e.k[en.date];
        if (en.lem && lr) {
          const h = ds.indexOf(en.date) < 15 ? 1 : 2;
          MM(e)[h].lem = (+MM(e)[h].lem || 0) + en.lem * lr;
        }
        hr++;
      });
    });
  splitShift(p);
  aud(`Impor absensi PHL dari ${ph.fname}: ${add} orang baru, ${upd} diperbarui, ${hr} hari, ${n12} hari 12 jam`);
  ph = { wb: null, fname: "", sheet: "", items: [], skip: [], msg: "", lem: "" };
  save();
  render();
  toast(
    `${hr} hari kerja diimpor (${add} karyawan baru, ${upd} diperbarui). ${n12 ? n12 + " hari 12 jam (Rp " + rp(+p.rate12) + ") dipisah ke baris sendiri di bawah nama masing-masing." : ""}`,
  );
}
const vPhl = (
  p,
) => `<div class="card"><h2>Impor absensi PHL dari Excel PIC (format "Tanggal Jam")</h2><p class="m">Untuk file yang berisi nama dan kolom tanggal seperti "7 Oktober 2026 (09.00-18.00)". Satu entri = satu hari kerja. Kerja kurang dari ${+p.jamKerja || 9} jam otomatis jadi <b>jam kurang</b> (dipotong Rp ${rp(+p.jam || 12500)} per jam). Karyawan baru masuk sebagai PHL tanpa BPJS. Tanggal di luar periode proyek dilewati.${shiftOn(p) ? ` Untuk proyek ini, hari dengan jam kerja 11 jam atau lebih (mis. 09.00-21.00 = 12 jam) dihitung upah Rp ${rp(+p.rate12)}, dan dipisah otomatis ke baris sendiri tepat di bawah nama yang sama (mis. "NAMA (12 JAM)"), sedangkan hari 9 jam tetap di baris asal dengan upah Rp ${rp(+p.rate)}.` : ""}</p>
 <div class="f"><label>File Excel PIC<input type="file" id="phf" accept=".xlsx,.xls,.xlsm"></label>${ph.wb ? `<label>Sheet<select id="phs">${ph.wb.SheetNames.map((s) => `<option ${s === ph.sheet ? "selected" : ""}>${esc(s)}</option>`).join("")}</select></label><label>Tarif lembur per jam (Rp, kosongkan bila tidak dihitung)<input type="number" id="phlem" value="${esc(ph.lem)}"></label>` : ""}</div>
 ${ph.msg ? `<p class="m">${esc(ph.msg)}${ph.skip.length ? ` Dilewati (di luar periode): ${esc(ph.skip.slice(0, 6).join(", "))}${ph.skip.length > 6 ? " …" : ""}.` : ""}</p>` : ""}
 ${
   ph.items.length
     ? `<div class="sc" style="max-height:340px"><table><thead><tr><th></th><th class="l">Nama</th><th class="l">Cocok dengan</th><th>Hari</th><th>Jam kurang</th><th class="l">Catatan</th></tr></thead><tbody>${ph.items
         .filter((i) => i.ents.length || i.bad.length)
         .map((it) => {
           const i = ph.items.indexOf(it),
             jk = +p.jamKerja || 9,
             jam = it.ents.reduce((a, e) => a + Math.round(Math.max(0, jk - e.hrs) * 4) / 4, 0);
           return `<tr><td><input type="checkbox" data-pchk="${i}" ${it.chk ? "checked" : ""} style="min-width:0;width:auto"></td><td class="l">${esc(it.nama)}</td><td class="l">${it.match ? esc(it.match.n) : "<b>Baru (PHL)</b>"}</td><td>${it.ents.length}</td><td>${jam || ""}</td><td class="l" style="white-space:normal">${esc(
             it.ents
               .filter((e) => e.hrs < jk || e.lem || (shiftOn(p) && e.hrs >= 11))
               .map((e) => fd2(e.date) + ": " + e.hrs + " jam" + (e.lem ? " + lembur " + e.lem + " jam" : ""))
               .join("; "),
           )}${it.bad.length ? ' <span class="warn">Tidak terbaca: ' + esc(it.bad.join(" | ").slice(0, 80)) + "</span>" : ""}</td></tr>`;
         })
         .join(
           "",
         )}</tbody></table></div><p><button class="p" data-act="phapply">Terapkan ke proyek ${esc(p.name)}</button> <button data-act="phclear">Batal</button></p>`
     : ""
 }</div>`;
/*SEC6*/
/* ===== v9: galeri periksa: posisi tetap, navigasi, tanda dicek ===== */
let lastSig = "";
const remGi = () => {
  if (S && imgs[gi]) {
    S.lastImg = S.lastImg || {};
    S.lastImg[S.cur] = imgs[gi].id;
    persist();
  }
};
function gnav(dir) {
  const n = Math.max(0, Math.min(imgs.length - 1, gi + dir));
  if (n === gi) return;
  gi = n;
  remGi();
  showGal();
}
document.addEventListener("keydown", (e) => {
  if (!S || !imgs.length || e.ctrlKey || e.metaKey || e.altKey || !/^Arrow(Left|Right)$/.test(e.key)) return;
  if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName || "") || !document.getElementById("gal")) return;
  e.preventDefault();
  gnav(e.key === "ArrowRight" ? 1 : -1);
});
const ACT = {
  claudetest: checkClaudeApi,
  retryopen: () => {
    openErr = "";
    boot();
  },
  bkopen: () => {
    modal = "bk";
    render();
  },
  rsopen: () => {
    modal = "rs";
    render();
  },
  bk: doBackup,
  rs: doRestore,
  imprun: () => impRun(),
  addsite: addSite,
  phapply: phApply,
  phclear: () => {
    ph = { wb: null, fname: "", sheet: "", items: [], skip: [], msg: "", lem: "" };
    render();
  },
  impapply: impApply,
  impclear: () => {
    imp.items = [];
    imp.msg = "";
    render();
  },
};
const act = (a) => {
  Promise.resolve(ACT[a] && ACT[a]()).catch((e) => toast("Kesalahan: " + (e.message || e), 0));
};
const mSec = (k) =>
  `<div class="ov"><div class="md">${k === "bk" ? `<h2>Unduh cadangan</h2><p class="m">File cadangan (.json) berisi semua proyek dan daftar karyawan yang boleh Anda lihat. Gambar absensi tidak ikut. File tidak dienkripsi — simpan di tempat aman. Cadangan database lengkap juga dibuat otomatis setiap malam oleh server.</p>` : `<h2>Pulihkan cadangan</h2><p class="m">Menimpa semua proyek yang ada sekarang dengan isi cadangan.</p><div class="f"><label>File cadangan<input type="file" id="rsf" accept=".json"></label><label>Kata sandi (hanya untuk file cadangan lama yang terenkripsi)<input type="password" id="rs1" autocomplete="off"></label></div>`}<div class="act"><span style="flex:1"></span><button data-close>Batal</button><button class="p" data-act="${k}">Lanjut</button></div></div></div>`;
const vSec =
  () => `<div class="card"><h2>Data & sinkronisasi</h2><p class="m">Data proyek disimpan di database pusat per baris (proyek, karyawan, absensi harian) dan hanya bisa dibuka akun Dashboard yang punya akses SCM PROJECT untuk site-nya. Identitas & rekening karyawan mengikuti Master Data. Gambar absensi disimpan di perangkat ini dan, bila opsi di bawah aktif, salinannya disimpan di server.</p>
 <label class="ck"><input type="checkbox" data-sec="hint" ${S.hint !== false ? "checked" : ""}> Kirim daftar nama karyawan ke AI agar ejaan lebih akurat (matikan untuk mengirim data seminimal mungkin)</label>
 <label class="ck"><input type="checkbox" data-sec="imgSrv" ${S.imgSrv !== false ? "checked" : ""}> Simpan salinan gambar absensi di server, supaya tetap ada bila ganti komputer atau cache browser terhapus</label>
 <label class="ck"><input type="checkbox" data-sec="maskx" ${S.maskx ? "checked" : ""}> Sensor nomor rekening di file Excel (hanya 4 digit terakhir)</label>
 <p><button data-act="bkopen">Unduh cadangan</button> <button data-act="rsopen">Pulihkan cadangan</button></p>
 <details><summary>Riwayat otomatis (${snapKeys.length} versi)</summary><p class="m">Salinan di perangkat ini otomatis tiap 15 menit (8 terakhir) dan tiap hari (7 hari terakhir). Pulihkan bila ada proyek atau data yang terhapus tidak sengaja.</p><div class="log">${snapKeys.map((k) => `<div>${esc(k.replace("snap-", "").replace("T", " jam "))} <button data-snap="${esc(k)}">Pulihkan</button></div>`).join("") || '<div class="info">Belum ada.</div>'}</div></details>
 <details><summary>Catatan aktivitas (${S.audit.length})</summary><div class="log">${S.audit
   .slice(-40)
   .reverse()
   .map((a) => `<div class="info">${new Date(a.t).toLocaleString("id-ID")} · ${esc(a.a)}</div>`)
   .join("")}</div></details></div>`;
/* gambar terenkripsi (IndexedDB) */
const idb = () =>
  new Promise((res, rej) => {
    const r = indexedDB.open("jntimg", 2);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains("i")) d.createObjectStore("i", { keyPath: "id" });
      if (!d.objectStoreNames.contains("s")) d.createObjectStore("s");
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
const dbx = async (mode, fn, st = "i") => {
  const d = await idb();
  return new Promise((res, rej) => {
    const t = d.transaction(st, mode);
    let q;
    try {
      q = fn(t.objectStore(st));
    } catch (e) {
      return rej(e);
    }
    t.oncomplete = () => res(q && q.result);
    t.onerror = t.onabort = () => rej(t.error);
  });
};
async function shrink(f) {
  const bm = await createImageBitmap(f),
    s = Math.min(1, 1800 / Math.max(bm.width, bm.height)),
    c = document.createElement("canvas");
  c.width = Math.round(bm.width * s);
  c.height = Math.round(bm.height * s);
  c.getContext("2d").drawImage(bm, 0, 0, c.width, c.height);
  return await new Promise((r) => c.toBlob(r, "image/jpeg", 0.82));
}
/* V57: salinan gambar absensi (sudah terenkripsi) ke server agar tidak hilang bila ganti perangkat / cache terhapus */
const imgSrvOn = () => S && S.imgSrv !== false;
const toB = (v) => (v instanceof Uint8Array ? u2b(v) : v instanceof ArrayBuffer ? u2b(new Uint8Array(v)) : String(v || ""));
async function imgUp(r) {
  if (!imgSrvOn() || !r) return;
  try {
    await apiJ("/api/v1/shelter/module-files/jnt/" + encodeURIComponent(r.id), {
      method: "PUT",
      body: JSON.stringify({ pid: r.pid, iv: toB(r.iv), d: toB(r.d), mi: toB(r.mi), m: toB(r.m) }),
    });
  } catch (e) {}
}
async function imgSync(pids, local) {
  if (!imgSrvOn()) return [];
  const have = new Set(local.filter((r) => !(r.iv && r.iv.length)).map((r) => r.id));
  let list = [];
  try {
    list = (await apiJ("/api/v1/shelter/module-files/jnt?pids=" + encodeURIComponent(pids.join(",")))).items || [];
  } catch (e) {
    return [];
  }
  const onSrv = new Set(list.map((x) => x.id)),
    got = [];
  for (const it of list.filter((x) => !have.has(x.id))) {
    try {
      const j = await apiJ("/api/v1/shelter/module-files/jnt/" + encodeURIComponent(it.id));
      const r = { id: it.id, pid: j.pid, iv: b2u(j.iv), d: b2u(j.d), mi: b2u(j.mi), m: b2u(j.m) };
      await dbx("readwrite", (s) => s.put(r));
      got.push(r);
    } catch (e) {}
  }
  for (const r of local.filter((x) => !onSrv.has(x.id) && !(x.iv && x.iv.length))) imgUp(r);
  return got;
}
async function loadImgs() {
  imgs.forEach((m) => URL.revokeObjectURL(m.url));
  imgs = [];
  const pid = S && S.cur;
  if (!pid) return showGal();
  try {
    const cur = S.ps[pid],
      pids = cur && isCloud(cur.key) ? Object.keys(S.ps).filter((k) => isCloud(S.ps[k].key) && S.ps[k].start === cur.start) : [pid],
      all = (await dbx("readonly", (s) => s.getAll())).filter((r) => pids.includes(r.pid));
    all.push(...(await imgSync(pids, all)));
    for (const r of all) {
      try {
        if (r.iv && r.iv.length) continue; // gambar lama terenkripsi: diganti salinan server yang sudah dipindahkan
        const meta = JSON.parse(TD.decode(r.m)),
          buf = r.d,
          f = new File([buf], meta.name, { type: "image/jpeg" });
        imgs.push({ id: r.id, name: meta.name, info: meta.info, date: meta.date, ck: !!meta.ck, f, url: URL.createObjectURL(f) });
      } catch (e) {}
    }
  } catch (e) {
    toast("Penyimpanan gambar tidak tersedia: " + (e.message || e), 0);
  }
  imgs.sort((a, b) => (a.date || "~").localeCompare(b.date || "~") || a.id.localeCompare(b.id));
  const li = S.lastImg && S.lastImg[pid],
    lk = imgs.findIndex((m) => m.id === li);
  gi = lk >= 0 ? lk : Math.min(gi, Math.max(imgs.length - 1, 0));
  showGal();
}
async function addImgs(fl) {
  if (!S || !S.cur) return;
  let n = 0;
  for (const f of fl) {
    try {
      const bl = await shrink(f),
        buf = new Uint8Array(await bl.arrayBuffer()),
        id = "i" + Date.now().toString(36) + u2b(rnd(4)).replace(/\W/g, ""),
        sm = TE.encode(JSON.stringify({ name: f.name, info: "", date: "" }));
      {
        const rec = { id, pid: S.cur, iv: new Uint8Array(0), d: buf, mi: new Uint8Array(0), m: sm };
        await dbx("readwrite", (s) => s.put(rec));
        imgUp(rec);
      }
      const ff = new File([bl], f.name, { type: "image/jpeg" });
      imgs.push({ id, name: f.name, info: "", date: "", f: ff, url: URL.createObjectURL(ff) });
      n++;
    } catch (e) {
      toast("Gagal menyimpan gambar " + f.name + ": " + (e.message || e), 0);
    }
  }
  gi = Math.max(0, imgs.length - n);
  render();
  if (n) {
    aud(n + " gambar absensi ditambahkan");
    toast(`${n} gambar tersimpan. Klik "Baca dengan AI" untuk membaca.`);
  }
}
async function saveMeta(m) {
  try {
    const r = await dbx("readonly", (s) => s.get(m.id)),
      sm = TE.encode(JSON.stringify({ name: m.name, info: m.info, date: m.date, ck: !!m.ck }));
    r.mi = new Uint8Array(0);
    r.m = sm;
    await dbx("readwrite", (s) => s.put(r));
    imgUp(r);
  } catch (e) {}
}
const delImg = (id) => {
  if (imgSrvOn()) apiJ("/api/v1/shelter/module-files/jnt/" + encodeURIComponent(id), { method: "DELETE" }).catch(() => {});
  return dbx("readwrite", (s) => s.delete(id)).catch(() => {});
};
const delPid = async (pid) => {
  try {
    const all = await dbx("readonly", (s) => s.getAll());
    for (const r of all) if (r.pid === pid) await delImg(r.id);
  } catch (e) {}
};
const stripHTML = (p) => {
  const ds = days(p),
    td = new Date().toISOString().slice(0, 10),
    wk = (d) => new Date(d + "T00:00:00Z").getUTCDay(),
    fl = new Set(),
    im = new Set(imgs.map((m) => m.date).filter(Boolean));
  p.emps.forEach((e) => Object.keys(e.a).forEach((d) => fl.add(d)));
  const miss = ds.filter((d) => d <= td && !fl.has(d) && wk(d));
  return `<div class="card"><h2>Progres harian</h2><div class="strip">${ds.map((d) => `<span class="dy ${fl.has(d) ? "ok" : d <= td && wk(d) ? "no" : ""} ${d === td ? "td" : ""}" title="${d}">${+d.slice(8)}${im.has(d) ? "<i>●</i>" : ""}</span>`).join("")}</div><p class="m">${miss.length ? `Belum ada absensi: ${miss.map((d) => fmtD(d).slice(0, -5)).join(", ")} (hari Minggu dilewati).` : "Semua hari sampai hari ini sudah terisi."} Hijau = sudah terisi, oranye = belum, ● = ada gambar tersimpan.</p></div>`;
};
const rk = (e) => (S.maskx && e.rek ? "*".repeat(Math.max(0, e.rek.length - 4)) + e.rek.slice(-4) : e.rek || "");
["click", "keydown", "pointerdown"].forEach((n) =>
  document.addEventListener(
    n,
    () => {
      last = Date.now();
    },
    true,
  ),
);
// JNT Cargo follows the authenticated Dashboard session; no separate inactivity lock.
// Returning to this tab does not require a second login.
addEventListener("pagehide", () => {
  persistNow();
});
function showGal(keep) {
  const c = $("#galc");
  if (!c) return;
  c.style.display = imgs.length ? "" : "none";
  const g = $("#gal"),
    o = g && g.querySelector(".gt"),
    sl = o ? o.scrollLeft : 0,
    fl = document.querySelector(".fxl"),
    ft = fl ? fl.scrollTop : 0;
  g.innerHTML = galHTML();
  const n = g.querySelector(".gt");
  if (n) {
    n.scrollLeft = sl;
    const on = n.querySelector(".th.on");
    if (on && keep !== false) {
      const l = on.offsetLeft,
        w = on.offsetWidth;
      if (l < n.scrollLeft || l + w > n.scrollLeft + n.clientWidth) n.scrollLeft = Math.max(0, l - (n.clientWidth - w) / 2);
    }
  }
  if (fl) fl.scrollTop = ft;
}
const kpi = (l, v) => `<div class="kpi"><span>${l}</span><b>${v}</b></div>`;
const SIGL =
  '<svg viewBox="0 0 44 44"><circle cx="22" cy="22" r="22" fill="#143324"/><path d="M10 27c5-2 7-11 12-11s6 7 12 4" stroke="#9db38a" stroke-width="3" fill="none" stroke-linecap="round"/><text x="22" y="38" font-size="9" font-weight="700" text-anchor="middle" fill="#fff">SIG</text></svg>';
const lg = (k, d) => (S && S.logo && S.logo[k] ? `<img src="${S.logo[k]}" alt="">` : d);
function vHome() {
  const cp = P(),
    ps = Object.entries(S.ps)
      .filter(([k, v]) => pAllowed(v))
      .sort((x, y) => y[1].start.localeCompare(x[1].start) || x[1].name.localeCompare(y[1].name));
  let g = "",
    last = "";
  ps.forEach(([id, p]) => {
    if (p.start !== last) {
      g += (last ? "</div>" : "") + `<h3 style="margin:14px 0 8px;color:var(--dk)">${esc(bulan(p))}</h3><div class="pg">`;
      last = p.start;
    }
    const v = inv({ ...p, grp: "all", rng: "all" });
    g += `<div class="pc ${id === S.cur ? "on" : ""}"><h3>${esc(p.name)}</h3><small>${p.emps.length} karyawan · ${nBP(p)} BPJS · ${filled(p)} hari terisi</small><b>Rp ${rp(v.tot)}</b><button class="p" data-open="${id}">Buka</button></div>`;
  });
  g += "</div>";
  const grp = cp ? ps.map((x) => x[1]).filter((x) => x.start === cp.start) : [],
    vs = grp.map((x) => inv({ ...x, grp: "all", rng: "all" }));
  return (
    (S.migLog ? migCard() : "") +
    vRev() +
    `<div class="card"><h2>Alur kerja</h2><div class="steps"><span><b>1</b> Buat proyek</span><span><b>2</b> Unggah screenshot absensi</span><span><b>3</b> Isi lembur dan denda</span><span><b>4</b> Unduh Excel</span></div></div>
 <div class="kp">${kpi("Site pada periode ini", grp.length)}${kpi(
   "Karyawan",
   grp.reduce((a, x) => a + x.emps.length, 0),
 )}${kpi("Total tagihan", rp(vs.reduce((a, x) => a + x.tot, 0)))}</div><div class="card"><h2>Semua site</h2>${g}</div>`
  );
}
function vAbs(p) {
  const ds = sdays(p),
    wk = (d) => (new Date(d + "T00:00:00Z").getUTCDay() ? "" : "we");
  return `<div class="kp">${kpi("Karyawan", p.emps.length)}${kpi(
    "Total hari hadir",
    p.emps.reduce((a, e) => a + (inGrp(p, e) ? hadirS(p, e) : 0), 0),
  )}${kpi("Hari terisi", filled(p) + " / " + ds.length)}</div>
 ${stripHTML(p)}<div class="card"><h2>1. Unggah screenshot absensi</h2><p class="m">Tambahkan screenshot setiap hari. Gambar disimpan di perangkat ini (dan salinannya di server), jadi bisa dibuka dan dibaca ulang kapan saja. Nama yang tidak cocok masuk antrean "Perlu dicek". AI hanya membaca gambar yang belum dibaca.</p>
 <input type="file" id="files" multiple accept="image/*"> <button class="p" id="go" ${busy || Date.now() < coolUntil ? "disabled" : ""}>${busy ? "Membaca " + prog + "…" : Date.now() < coolUntil ? "Tunggu " + Math.ceil((coolUntil - Date.now()) / 1000) + " dtk (batas AI)…" : "Baca dengan AI (" + imgs.filter((m) => !m.date).length + " gambar baru)"}</button> <span class="m">Dibaca bertahap maksimal ${BATCH} gambar per klik.</span>
 <div class="f" style="margin-top:10px"><label class="ck"><input type="checkbox" id="auto"> Kirim otomatis ke site yang cocok (untuk gambar campuran dari banyak site)</label><label>Paksa tanggal (opsional)<input type="date" id="fd"></label></div>
 <div class="log" id="lg">${logs.map((l) => `<div class="${l[0]}">${esc(l[1])}${l[2] ? ` <button data-lg="${esc(JSON.stringify(l[2]))}">${esc(l[2].t)}</button>` : ""}</div>`).join("")}</div></div>
 <div class="card" id="galc" style="${imgs.length ? "" : "display:none"}"><h2>Gambar yang diunggah</h2><div id="gal">${galHTML()}</div></div>
 ${vPhl(p)}${vCk(p)}<div class="card"><h2>2. Periksa dan koreksi <button class="p" data-fx="1" style="float:right">Mode periksa (layar penuh)</button></h2><p class="m leg">Klik kotak lalu pilih huruf: H hadir, S sakit, I izin, A alpha, ✕ kosong (tidak dibayar). <b>Keyboard:</b> setelah klik satu kotak, ketik H/S/I/A atau Delete, pindah dengan tombol panah. <span class="cf2">Hijau = sudah benar</span><span class="cf1">Oranye = AI ragu</span> Untuk kotak oranye, cukup klik huruf yang benar dan kotak berubah hijau. <span class="dotleg"><i></i>Titik di pojok kotak = ada catatan, jam kurang, atau telat. Arahkan kursor untuk membaca isinya, atau lihat kolom Keterangan di ujung baris.</span> Merah bertulis RESIGN = karyawan mulai resign di tanggal itu.</p>
 ${
   dupGroups(p).length
     ? `<div class="dp">⚠ Nama ganda: ${esc(
         dupGroups(p)
           .map((g) => p.emps[g[0]].n)
           .join(", "),
       )}. <button data-dedupe>Gabungkan nama ganda</button></div>`
     : ""
 }<div class="sc"><table class="g"><thead><tr><th>No</th><th class="l nm">Nama</th><th class="l">Divisi</th><th>BPJS</th>${ds.map((d, ix) => `<th class="${wk(d)}" title="${fmtD(d)}">${+d.slice(8)}<small>${["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"][new Date(d + "T00:00:00Z").getUTCDay()]}${ix === 0 || d.slice(8) === "01" ? "<br>" + MN[+d.slice(5, 7) - 1].slice(0, 3) : ""}</small></th>`).join("")}<th>Hadir</th><th>Jam kurang</th><th>Menit telat</th><th class="l">Keterangan dan potongan</th></tr></thead><tbody>
 ${p.emps
   .map((e, i) => ({ e, i }))
   .filter((x) => inGrp(p, x.e))
   .map(
     ({ e, i }, k) =>
       `<tr data-nm="${esc(nz(e.n).join(" "))}"><td>${k + 1}</td><td class="l nm"><button class="xs" data-del="${i}" title="Hapus karyawan (dipindah ke arsip)">×</button><input class="n" data-k="n" data-i="${i}" value="${esc(e.n)}"></td><td class="l"><select data-k="div" data-i="${i}"><option ${e.div !== "PHL" ? "selected" : ""}>PROCESSING</option><option ${e.div === "PHL" ? "selected" : ""}>PHL</option></select></td><td style="text-align:center"><input type="checkbox" data-k="bp" data-i="${i}" style="min-width:0;width:auto" ${e.bp ? "checked" : ""}></td>${ds
         .map((d) => {
           if (e.rs && d === e.rs)
             return `<td class="c sR ${wk(d)}" data-i="${i}" data-d="${d}" title="Mulai resign ${fmtD(d)}">RESIGN</td>`;
           if (e.rs && d > e.rs) return `<td class="c rsd ${wk(d)}" data-i="${i}" data-d="${d}"></td>`;
           const v = e.a[d] || "";
           return `<td tabindex="-1" class="c ${v ? "s" + v + " cf" + ((e.q && e.q[d]) === 1 ? 1 : 2) : (e.q && e.q[d]) === 1 ? "cf1" : ""} ${wk(d)}${hkc(e, d)}" data-i="${i}" data-d="${d}"${hkt(p, e, d)}>${v}</td>`;
         })
         .join(
           "",
         )}<td id="h${i}"><b>${hadirS(p, e)}</b></td><td id="j${i}">${jamS(p, e) || ""}</td><td id="t${i}">${telS(p, e) || ""}</td><td class="l ket" id="k${i}">${ketHTML(p, e)}</td></tr>`,
   )
   .join("")}${emptyRow(p, ds.length + 8)}</tbody></table></div>
 <p><button data-add>+ Tambah karyawan</button> <button data-clean>Hapus karyawan 0 kehadiran</button> <span class="m">Yang dihapus masuk arsip dan muncul lagi otomatis bila namanya terbaca di screenshot berikutnya.</span></p></div>`;
}
function vGaji(p) {
  const v = inv(p),
    su = (k) => v.c.reduce((a, x) => a + x[k], 0);
  return `<div class="kp">${kpi("Total upah", rp(v.up))}${kpi("BPJS", rp(v.bp))}${kpi("Management fee " + p.mf + "%", rp(v.mf))}${kpi("Total tagihan", rp(v.tot))}</div>
 ${vLp(p)}<div class="card"><h2>Rekap gaji</h2><p class="m">Kolom krem diisi manual. Kehadiran dan jam kurang otomatis dari tab Absensi (pulang cepat = jam kurang × Rp ${rp(+p.jam || 12500)}; telat datang = menit × Rp ${rp(+p.telat || 50000)} ÷ 60). Tarif kosong = tarif standar site (${rp(p.rate)}).</p><div class="sc"><table><thead><tr><th>No</th><th class="l">Nama</th><th>Upah harian</th><th>Hadir</th><th>Lembur</th><th>Jam kurang</th><th>Pot. pulang cepat (otomatis)</th><th>Pot. lain</th><th>Menit telat</th><th>Pot. telat (otomatis)</th><th>Denda lain</th><th>Total upah</th><th>BPJS</th><th>Sub total</th><th>MF ${p.mf}%</th><th>DPP 11/12</th><th>PPN ${p.ppn}%</th><th>PPh ${p.pph}%</th><th>Grand total</th></tr></thead><tbody>
 ${p.emps
   .map((e, i) => ({ e, i }))
   .filter((x) => inGrp(p, x.e))
   .map(({ e, i }, kk) => {
     const c = v.c[i],
       ni = (k, x) => `<td class="in"><input data-k="${k}" data-i="${i}" type="number" value="${x || ""}"></td>`;
     return `<tr data-nm="${esc(nz(e.n).join(" "))}"><td>${kk + 1}</td><td class="l">${esc(e.n)}${e.div === "PHL" ? ' <small style="color:var(--mut)">PHL</small>' : ""}${e.r12 ? ' <small style="color:var(--ac)">12 JAM</small>' : ""}</td><td class="in"><input data-k="rate" data-i="${i}" type="number" placeholder="${rateOf(p, e)}" value="${e.rate}"></td><td>${c.h}</td>${ni("lem", adj(p, e, "lem"))}<td>${c.jk || ""}</td><td>${rp(c.pa)}</td>${ni("pot", adj(p, e, "pot"))}<td>${c.tm || ""}</td><td>${rp(c.pt)}</td>${ni("den", adj(p, e, "den"))}<td class="in"><input data-k="upo" data-i="${i}" type="number" placeholder="${Math.round(c.up)}" value="${e.upo !== undefined && e.upo !== "" && e.upo != null ? e.upo : ""}" ${RG(p) === "all" ? "" : "disabled"} title="Total upah manual. Kosongkan = otomatis. Hanya aktif di tampilan Satu periode."></td><td>${c.bp ? rp(c.bp) : "-"}</td><td>${rp(c.sub)}</td><td>${rp(c.mf)}</td><td>${rp(c.dpp)}</td><td>${rp(c.ppn)}</td><td>${rp(c.pph)}</td><td><b>${rp(c.gt)}</b></td></tr>`;
   })
   .join("")}</tbody>
 <tfoot><tr><td colspan="3" class="l">TOTAL</td><td>${su("h")}</td><td></td><td>${su("jk") || ""}</td><td>${rp(su("pa"))}</td><td></td><td>${su("tm") || ""}</td><td>${rp(su("pt"))}</td><td></td><td>${rp(v.up)}</td><td>${rp(v.bp)}</td><td>${rp(su("sub"))}</td><td>${rp(su("mf"))}</td><td>${rp(su("dpp"))}</td><td>${rp(su("ppn"))}</td><td>${rp(su("pph"))}</td><td>${rp(su("gt"))}</td></tr></tfoot></table></div></div>`;
}
function vPay(p) {
  const v = inv(p),
    sn = (k) => rp(p.emps.reduce((a, e) => a + (inGrp(p, e) ? adj(p, e, k) : 0), 0)),
    su = (k) => rp(v.c.reduce((a, x) => a + x[k], 0)),
    ok = p.emps.filter((e) => e.rek).length,
    ti = (k, e, i, w) =>
      `<td class="in"><input class="${k === "rek" ? "mk" : ""}" autocomplete="off" data-k="${k}" data-i="${i}" style="text-align:left;min-width:${w}px" value="${esc(e[k])}"></td>`;
  return `<div class="kp">${kpi("Karyawan", p.emps.length)}${kpi("Rekening terisi", ok + " / " + p.emps.length)}${kpi("Total upah", rp(v.up))}${kpi("Total tagihan", rp(v.tot))}</div><div class="card"><h2>Payroll</h2><p class="m">Sama dengan rekap gaji, ditambah data rekening. Isi kolom krem. Lembur, denda, dan potongan diubah di tab Gaji. Data rekening ikut terbawa saat Anda membuat proyek periode berikutnya.</p><p><button data-reveal>${reveal ? "Sembunyikan" : "Tampilkan"} nomor rekening</button> <button data-add>+ Tambah karyawan</button> <button class="p" data-saverek>Simpan rekening</button></p><p class="m">Impor rekening dari Excel/CSV (kolom: Nama, No. rekening, Nama bank, Nama pemilik rekening). Hanya nama yang sudah ada yang diperbarui, isi kosong tidak menimpa data lama. Ketikan manual di kolom krem tersimpan otomatis; tombol Simpan rekening memastikannya. Karyawan yang dihapus (×) masuk arsip dan bisa dikembalikan dengan Ctrl+Z.</p><p><input type="file" accept=".xlsx,.xls,.csv" data-rekfile style="width:auto;min-width:0"></p><div class="sc ${reveal ? "rv" : ""}"><table><thead><tr><th>No</th><th class="l">Nama</th><th class="l">Status</th><th class="l">No. rekening</th><th class="l">Nama bank</th><th class="l">Nama pemilik rekening</th><th>Upah harian</th><th>Hadir</th><th>Lembur</th><th>Pot. pulang cepat</th><th>Denda</th><th>Total upah</th><th>BPJS</th><th>Sub total</th><th>MF ${p.mf}%</th><th>DPP 11/12</th><th>PPN ${p.ppn}%</th><th>PPh ${p.pph}%</th><th>Grand total</th></tr></thead><tbody>
 ${p.emps
   .map((e, i) => ({ e, i }))
   .filter((x) => inGrp(p, x.e))
   .map(({ e, i }, kk) => {
     const c = v.c[i];
     return `<tr data-nm="${esc(nz(e.n).join(" "))}"><td>${kk + 1}</td><td class="l nm"><button class="xs" data-del="${i}" title="Hapus karyawan (dipindah ke arsip)">×</button><input class="n" data-k="n" data-i="${i}" value="${esc(e.n)}"></td><td class="l" style="white-space:nowrap"><small style="color:${e.div === "PHL" ? "var(--ac)" : "var(--mut)"};font-weight:600">${e.div === "PHL" ? "PHL" : "Processing"}</small></td>${ti("rek", e, i, 150)}${ti("bank", e, i, 110)}${ti("pemilik", e, i, 170)}<td>${rp(c.rate)}</td><td>${c.h}</td><td>${rp(adj(p, e, "lem"))}</td><td>${rp(c.pa + adj(p, e, "pot"))}</td><td>${rp(c.pt + adj(p, e, "den"))}</td><td>${rp(c.up)}</td><td>${c.bp ? rp(c.bp) : "-"}</td><td>${rp(c.sub)}</td><td>${rp(c.mf)}</td><td>${rp(c.dpp)}</td><td>${rp(c.ppn)}</td><td>${rp(c.pph)}</td><td><b>${rp(c.gt)}</b></td></tr>`;
   })
   .join("")}</tbody>
 <tfoot><tr><td colspan="6" class="l">TOTAL</td><td></td><td>${v.c.reduce((a, x) => a + x.h, 0)}</td><td>${sn("lem")}</td><td>${rp(p.emps.reduce((a, e, i) => a + (inGrp(p, e) ? v.c[i].pa + adj(p, e, "pot") : 0), 0))}</td><td>${rp(p.emps.reduce((a, e, i) => a + (inGrp(p, e) ? v.c[i].pt + adj(p, e, "den") : 0), 0))}</td><td>${rp(v.up)}</td><td>${rp(v.bp)}</td><td>${su("sub")}</td><td>${su("mf")}</td><td>${su("dpp")}</td><td>${su("ppn")}</td><td>${su("pph")}</td><td>${su("gt")}</td></tr></tfoot></table></div></div>`;
}
function vInv(p) {
  const v = inv(p);
  return `<div class="card"><h2>Invoice</h2><p class="m">Cakupan: ${GR(p) === "all" ? "semua karyawan" : GR(p) === "PHL" ? "karyawan PHL" : "karyawan Processing"}, ${RG(p) === "all" ? "satu periode penuh" : RG(p) === "h1" ? "tanggal 1–15" : "tanggal 16–akhir"}.</p><div class="f"><label>No. invoice<input data-p="invNo" value="${esc(p.invNo)}"></label><label>Tanggal<input data-p="invDate" value="${esc(p.invDate)}" placeholder="2 Oktober 2026"></label></div><br>
 <table class="inv"><thead><tr><th>No</th><th>Keterangan</th><th style="text-align:right">Jumlah (Rp)</th></tr></thead><tbody>
 <tr><td>1</td><td style="white-space:normal">${esc(descOf(p))}</td><td class="r">${rp(v.up)}</td></tr><tr><td>2</td><td>BPJS Ketenagakerjaan Processing (JKK &amp; JKM)</td><td class="r">${rp(v.bp)}</td></tr><tr><td>3</td><td>Management Fee ${p.mf}%</td><td class="r">${rp(v.mf)}</td></tr>
 <tr><td></td><td><b>Subtotal</b></td><td class="r"><b>${rp(v.sub)}</b></td></tr><tr><td>4</td><td>DPP (11/12)</td><td class="r">${rp(v.dpp)}</td></tr><tr><td>5</td><td>PPN ${p.ppn}%</td><td class="r">${rp(v.ppn)}</td></tr><tr><td>6</td><td>PPh 23</td><td class="r">${rp(v.pph)}</td></tr>
 <tr><td></td><td><b>Total tagihan</b></td><td class="r"><b>${rp(v.tot)}</b></td></tr></tbody></table><div class="tb"># ${tb(v.tot)} rupiah #</div></div>`;
}
function vSet(p) {
  const F = [
    ["name", "Nama proyek"],
    ["co", "Nama perusahaan (kop gaji)"],
    ["rate", "Upah harian standar", "number"],
    ["bpjs", "BPJS per orang", "number"],
    ["mf", "Management fee %", "number"],
    ["ppn", "PPN %", "number"],
    ["pph", "PPh 23 %", "number"],
    ["jam", "Potongan pulang cepat per jam (Rp)", "number"],
    ["telat", "Potongan telat datang per jam (Rp)", "number"],
    ["jamKerja", "Jam kerja normal per hari", "number"],
    ["rate12", "Upah harian shift 12 jam (0 = tidak dipakai; Aucma 130000)", "number"],
    ["jamMasuk", "Jam masuk normal (opsional, mis. 09:00)"],
    ["jamPulang", "Jam pulang normal (opsional, mis. 18:00)"],
    ["buat", "Dibuat oleh (gaji)", "text", SEED.buat || ""],
    ["tahu", "Mengetahui (gaji)", "text", SEED.tahu || ""],
    ["dir", "Direktur (invoice)", "text", SEED.dir || ""],
  ];
  return `<div class="card"><h2>AI Claude API</h2><p class="m">AI menggunakan Claude API resmi melalui backend Shelter. API key tidak disimpan di browser. Atur CLAUDE_API_KEY dan CLAUDE_MODEL pada file .env backend, lalu restart server.</p><p><button class="p" data-act="claudetest">Uji koneksi Claude</button> <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener noreferrer">Kelola API key Anthropic</a></p><p class="m">Model bawaan: claude-sonnet-5-5. Penggunaan API mengikuti tarif dan batas akun Anthropic Anda.</p></div><div class="card"><h2>Parameter proyek</h2><p class="m">Untuk mengubah tanggal periode, klik tombol tanggal di bagian atas.</p><div class="f">${F.map((f) => `<label>${f[1]}<input data-p="${f[0]}" type="${f[2] || "text"}" value="${esc(p[f[0]] ?? f[3] ?? "")}"></label>`).join("")}
 <label>Kepada Yth (klien)<textarea data-p="client" rows="4">${esc(p.client)}</textarea></label><label>Keterangan baris 1 invoice (kosongkan = otomatis)<textarea data-p="desc" rows="4" placeholder="${esc(descOf({ ...p, desc: "" }))}">${esc(p.desc)}</textarea></label><label class="ck"><input type="checkbox" data-p="autoClean" ${p.autoClean !== false ? "checked" : ""}> Pindahkan otomatis karyawan tanpa kehadiran ke arsip setelah membaca gambar</label><label>Catatan pembayaran invoice<textarea data-p="bank" rows="5">${esc(p.bank ?? DEFBANK)}</textarea></label></div></div>
 <div class="card"><h2>Logo</h2><p class="m">Unggah logo asli supaya tampil di bagian atas. Logo tersimpan bersama data SCM di server.</p><div class="lgp"><div><b>PT Shelter Indonesia Gemilang</b>${S.logo.sig ? `<img src="${S.logo.sig}">` : ""}<input type="file" accept="image/*" data-logo="sig"></div><div><b>J&amp;T Cargo</b>${S.logo.jnt ? `<img src="${S.logo.jnt}">` : ""}<input type="file" accept="image/*" data-logo="jnt"></div></div>${S.logo.sig || S.logo.jnt ? "<p><button data-nologo>Kembalikan logo bawaan</button></p>" : ""}</div>
 ${vImp(p)}${vSec()}<div class="card"><h2>Data</h2><p><button data-delp>${cd ? "Klik lagi untuk menghapus proyek ini" : "Hapus proyek ini"}</button> <button data-resetall>${cr ? "Klik lagi untuk menghapus SEMUA data" : "Hapus semua data aplikasi"}</button></p></div>`;
}
const mNew = () => {
  const n = new Date(),
    pm = new Date(Date.UTC(n.getFullYear(), n.getMonth() - 1, 1)),
    m0 = pm.getUTCMonth(),
    y1 = pm.getUTCFullYear();
  return `<div class="ov"><div class="md"><h2>Buat proyek baru</h2><p class="m">Pilih bulan dan site. Tarif, daftar karyawan, BPJS, dan rumus tiap site terisi otomatis.</p>
 <div class="f"><label>Bulan<select id="nm_m">${MN.map((m, i) => `<option value="${i}" ${i === m0 ? "selected" : ""}>${m}</option>`).join("")}</select></label><label>Tahun<select id="nm_y">${[y1 - 1, y1, y1 + 1].map((y) => `<option ${y === y1 ? "selected" : ""}>${y}</option>`).join("")}</select></label>
 <label>Tanggal mulai<input type="date" id="nm_s" value="${iso(y1, m0, 1)}"></label><label>Tanggal akhir<input type="date" id="nm_e" value="${iso(y1, m0 + 1, 1)}"></label></div>
 <p class="m" style="margin-top:6px">Tanggal terisi otomatis dari tanggal 1 sampai tanggal 1 bulan berikutnya (sama seperti file Anda). Boleh diubah, dan bisa diperbaiki lagi nanti.</p>
 <div class="sites">${siteList()
   .map((s, i) => `<label><input type="checkbox" class="sk" value="${i}" checked> ${esc(s[0])}</label>`)
   .join("")}</div>
 <div class="f" style="margin-top:8px"><label>Site baru yang belum ada di daftar<input id="ns_n" placeholder="mis. nama site" maxlength="40"></label><label>Upah harian default (Rp)<input type="number" id="ns_r" value="125000"></label></div><p style="margin:6px 0 0"><button data-act="addsite">+ Tambah site ini ke daftar</button></p>
 <div class="act"><button data-all="1">Pilih semua</button><button data-all="0">Kosongkan</button><span style="flex:1"></span><button data-close>Batal</button><button class="p" id="mkall">Buat proyek</button></div></div></div>`;
};
const mPer = (p) => {
  const same = Object.values(S.ps).filter((x) => x.start === p.start).length;
  return `<div class="ov"><div class="md"><h2>Ubah periode</h2><p class="m">${esc(p.name)} · saat ini ${fmtD(p.start)} – ${fmtD(p.end)}</p><div class="f"><label>Tanggal mulai<input type="date" id="ps" value="${p.start}"></label><label>Tanggal akhir<input type="date" id="pe" value="${p.end}"></label></div>
 <label class="ck"><input type="checkbox" id="psh" checked> Geser absensi yang sudah terisi mengikuti tanggal mulai baru</label>${same > 1 ? `<label class="ck"><input type="checkbox" id="pall" checked> Terapkan ke semua ${same} site pada periode yang sama</label>` : ""}
 <div class="act"><span style="flex:1"></span><button data-close>Batal</button><button class="p" id="psv">Simpan periode</button></div></div></div>`;
};
function render0() {
  if (!S) {
    app.innerHTML = statusHTML();
    return;
  }
  publishSitesToParent();
  try {
    const p = P();
    if (fx && p) {
      app.innerHTML = fxHTML(p);
      if (S.cur && loadedFor !== S.cur) {
        loadedFor = S.cur;
        loadImgs();
      }
      return;
    }
    let h = `<div class="bar">${
      p
        ? `<select id="sel">${Object.entries(S.ps)
            .filter(([k, v]) => pAllowed(v) || k === S.cur)
            .map(([k, v]) => `<option value="${k}" ${k === S.cur ? "selected" : ""}>${esc(lab(v))}</option>`)
            .join(
              "",
            )}</select><button class="chip" data-modal="per" title="Klik untuk mengubah periode">${fmtD(p.start)} – ${fmtD(p.end)} ✎</button><span id="syn" class="syn">${synTxt()}</span>`
        : ""
    }<div class="sp">${p ? `<button data-hist="-1" ${undo.length ? "" : "disabled"} title="Urungkan (Ctrl+Z)">↶ Urungkan</button><button data-hist="1" ${redo.length ? "" : "disabled"} title="Ulangi (Ctrl+Y)">↷ Ulangi</button>` : ""}<button data-modal="new" class="${p ? "" : "p"}">+ Proyek baru</button>${p ? '<button class="p" id="xl">Unduh Excel</button>' : ""}${p && window.v59ExportWithTemplate ? '<button id="xltpl" title="Ekspor tabel absensi memakai Template Ekspor (progres X/N)">Ekspor absensi (template)</button><button id="tplmgr" title="Kelola Template Ekspor SCM">Template Ekspor</button>' : ""}</div></div>`;
    if (p) {
      const T = [
        ["home", "Ringkasan"],
        ["abs", "Absensi"],
        ["ocr", "Absen OCR"],
        ["gaji", "Gaji"],
        ["pay", "Payroll"],
        ["inv", "Invoice"],
        ["set", "Pengaturan"],
      ];
      h +=
        arsBanner() +
        `<div class="tabs">${T.map((x) => `<button data-tab="${x[0]}" class="${S.tab === x[0] ? "on" : ""}">${x[1]}</button>`).join("")}</div>` +
        (["abs", "gaji", "pay", "inv"].includes(S.tab) ? scopeBar(p) : "") +
        { home: vHome, abs: vAbs, ocr: vOcr, wa: vWa, gaji: vGaji, pay: vPay, inv: vInv, set: vSet }[S.tab](p);
    } else
      h +=
        arsBanner() +
        `<div class="card" style="text-align:center;padding:36px 16px"><h2 style="font-size:19px">Selamat datang</h2><p class="m">Belum ada proyek. Buat proyek untuk bulan berjalan, semua site langsung terisi karyawan, tarif, dan rumusnya.</p><button class="p" data-modal="new">Buat proyek pertama</button></div>` +
        vRev();
    app.innerHTML =
      `${topBar()}<div class="w">${h}</div>` +
      (modal === "new" ? mNew() : modal === "per" && p ? mPer(p) : ["bk", "rs"].includes(modal) ? mSec(modal) : "");
    if (S.cur && loadedFor !== S.cur) {
      loadedFor = S.cur;
      loadImgs();
    }
  } catch (e) {
    app.innerHTML = `<div class="w"><div class="card"><h2>Terjadi kesalahan tampilan</h2><p class="bad">${esc(e.message)}</p><p class="m">Data lama mungkin tidak cocok dengan versi ini. Tombol di bawah menghapus data tersimpan dan memulai ulang.</p><button class="p" data-fixreset>Reset dan mulai ulang</button></div></div>`;
  }
}
app.addEventListener("click", (ev) => {
  try {
    const t = ev.target,
      d = t.dataset || {};
    if (d.act) return act(d.act);
    if (!S) return;
    const gb = t.closest && t.closest("[data-gi]");
    if (gb) {
      gi = +gb.dataset.gi;
      remGi();
      return showGal(false);
    }
    if (t.id === "gimg") {
      t.classList.toggle("zm");
      return;
    }
    if (d.gnav) {
      return gnav(+d.gnav);
    }
    if (d.gck !== undefined) {
      const m = imgs[gi];
      if (m) {
        m.ck = !m.ck;
        saveMeta(m);
        if (m.ck && gi < imgs.length - 1) gi++;
        remGi();
        showGal();
      }
      return;
    }
    if (d.gclear !== undefined) {
      delPid(S.cur);
      imgs.forEach((m) => URL.revokeObjectURL(m.url));
      imgs = [];
      gi = 0;
      aud("Hapus semua gambar proyek");
      return showGal();
    }
    if (d.gdel) {
      const m = imgs.find((x) => x.id === d.gdel);
      if (m) {
        delImg(m.id);
        URL.revokeObjectURL(m.url);
        imgs = imgs.filter((x) => x !== m);
        gi = Math.max(0, Math.min(gi, imgs.length - 1));
        showGal();
      }
      return;
    }
    if (d.reread) {
      const m = imgs.find((x) => x.id === d.reread);
      if (m)
        run([m.f]).catch((e) => {
          busy = false;
          render();
          toast("Gagal membaca: " + (e.message || e), 0);
        });
      return;
    }
    if (d.reveal !== undefined) {
      reveal = !reveal;
      return render();
    }
    if (d.hist) return hist(+d.hist);
    if (d.migok !== undefined) {
      S.migLog = null;
      save();
      return render();
    }
    if (d.fx !== undefined) {
      fx = d.fx === "1";
      closePal();
      return render();
    }
    if (d.dedupe !== undefined) {
      const n = dedupe(P());
      save();
      render();
      return toast(n ? `${n} nama ganda digabung.` : "Tidak ada nama ganda.", !!n);
    }
    if (d.fixreset !== undefined) {
      S = Object.assign(blank(), { seed: S && S.seed });
      modal = null;
      persist();
      return render();
    }
    if (!t.closest("#pal") && !t.classList.contains("c")) closePal();
    if (d.pv !== undefined) return setCell(d.pv);
    if ((t.classList.contains("ov") || d.close !== undefined) && modal !== "rc") {
      modal = null;
      return render();
    }
    if (d.grp) {
      P().grp = d.grp;
      save();
      return render();
    }
    if (d.rng) {
      P().rng = d.rng;
      save();
      return render();
    }
    if (d.snap) {
      return restoreSnap(d.snap);
    }
    if (d.modal) {
      modal = d.modal;
      return render();
    }
    if (d.all !== undefined) {
      document.querySelectorAll(".sk").forEach((c) => (c.checked = d.all === "1"));
      return;
    }
    if (t.id === "go") {
      run().catch((e) => {
        busy = false;
        render();
        toast("Gagal membaca: " + (e.message || e), 0);
      });
      return;
    }
    if (d.lg) {
      const a = JSON.parse(d.lg),
        x = S.ps[a.a];
      if (!x) return;
      if (a.k === "unpromo") {
        const f = x.emps.find((e) => e.n === a.f),
          t = x.emps.find((e) => e.n === a.to && e.from === a.f);
        if (f && t) {
          for (const k of ["a", "q", "j", "k", "t"]) Object.assign((f[k] = f[k] || {}), t[k] || {});
          x.emps = x.emps.filter((e) => e !== t);
          delete f.to;
          save();
          render();
          toast("Dikembalikan sebagai PHL.");
        }
        return;
      }
      if (a.k === "resign") {
        a.names.forEach((n) => {
          const e = x.emps.find((y) => y.n === n);
          if (e && (!e.rs || a.d < e.rs)) e.rs = a.d;
        });
        save();
        render();
        toast('Ditandai RESIGN. Klik kotak RESIGN lalu "Batalkan RESIGN" bila salah.');
        return;
      }
      if (a.k === "open") {
        S.cur = a.a;
        S.tab = "abs";
        save();
        return render();
      }
      if (a.k === "ext") {
        const s = a.d < x.start ? a.d : x.start,
          e = a.d > x.end ? a.d : x.end;
        if ((Date.parse(e) - Date.parse(s)) / 864e5 > 61)
          return toast("Rentang periode jadi terlalu panjang (maks 62 hari). Ubah periode secara manual.", 0);
        x.start = s;
        x.end = e;
        save();
        render();
        return run(lastFiles);
      }
    }
    if (t.id === "xltpl" && window.v59ExportWithTemplate && S.cur) {
      const pp = S.ps[S.cur];
      // V59: server membaca data proyek yang sudah tersimpan; kirim dulu perubahan terakhir
      const go = () => window.v59ExportWithTemplate({ scope: "scm", target: S.cur, title: pp ? pp.name : S.cur,
        date_from: pp && pp.start ? String(pp.start).slice(0, 10) : "", date_to: pp && pp.end ? String(pp.end).slice(0, 10) : "" });
      return Promise.resolve(dirty ? pushRemote() : null).catch(() => {}).then(go);
    }
    if (t.id === "tplmgr" && window.v59TemplateManager) return window.v59TemplateManager("scm", S.cur || "", { targetLabel: S.ps[S.cur] ? S.ps[S.cur].name : "" });
    if (t.id === "xl") {
      if (typeof XLSX === "undefined") return toast("Pustaka Excel belum termuat. Periksa internet lalu muat ulang halaman.", 0);
      return exportX().catch((e) => toast("Gagal membuat Excel: " + (e.message || e), 0));
    }
    if (t.id === "mkall") {
      const st = $("#nm_s").value,
        en = $("#nm_e").value,
        ch = [...document.querySelectorAll(".sk:checked")];
      if (!st || !en || en < st || (Date.parse(en) - Date.parse(st)) / 864e5 > 61)
        return toast("Tanggal tidak valid. Akhir harus setelah mulai dan maksimal 62 hari.", 0);
      if (!ch.length) return toast("Pilih minimal satu site.", 0);
      let n = 0,
        sk = 0,
        first = null;
      const made = [];
      ch.forEach((cb) => {
        const s = siteList()[cb.value];
        if (Object.values(S.ps).some((p) => p.key === s[1] && p.start === st)) {
          sk++;
          return;
        }
        const id = "p" + Date.now() + "_" + cb.value;
        S.ps[id] = mk(s, st, en);
        made.push(id);
        first = first || id;
        n++;
        const pv = Object.values(S.ps)
          .filter((x) => x.key === s[1] && x.start < st)
          .sort((a, b) => b.start.localeCompare(a.start))[0];
        if (pv && !S.ps[id].emps.length) S.ps[id].emps = carryEmps(pv);
        if (pv)
          S.ps[id].emps.forEach((e) => {
            const o = pv.emps.find((x) => nk(x.n) === nk(e.n));
            if (o) {
              e.rek = o.rek || "";
              e.bank = o.bank || "";
              e.pemilik = o.pemilik || "";
            }
          });
      });
      if (first) S.cur = first;
      S.tab = "home";
      modal = null;
      save();
      render();
      b6Filter(made);
      return toast(n ? `${n} proyek dibuat${sk ? `, ${sk} sudah ada dan dilewati` : ""}.` : "Semua site pada periode itu sudah ada.", !!n);
    }
    if (t.id === "psv") {
      const p = P(),
        ns = $("#ps").value,
        ne = $("#pe").value;
      if (!ns || !ne || ne < ns || (Date.parse(ne) - Date.parse(ns)) / 864e5 > 61)
        return toast("Tanggal tidak valid. Akhir harus setelah mulai dan maksimal 62 hari.", 0);
      const old = p.start,
        dl = Math.round((Date.parse(ns) - Date.parse(old)) / 864e5),
        all = $("#pall") && $("#pall").checked;
      Object.values(S.ps)
        .filter((x) => x === p || (all && x.start === old))
        .forEach((x) => {
          if ($("#psh").checked && dl)
            x.emps.forEach((e) =>
              ["a", "q", "j", "k", "t"].forEach((k) => {
                const o = {};
                for (const y in e[k] || {}) o[new Date(Date.parse(y) + dl * 864e5).toISOString().slice(0, 10)] = e[k][y];
                e[k] = o;
              }),
            );
          if ($("#psh").checked && dl)
            x.emps.forEach((e) => {
              if (e.rs) e.rs = new Date(Date.parse(e.rs) + dl * 864e5).toISOString().slice(0, 10);
            });
          x.start = ns;
          x.end = ne;
        });
      modal = null;
      save();
      render();
      return toast("Periode diperbarui menjadi " + fmtD(ns) + " – " + fmtD(ne) + ".");
    }
    if (d.tab) {
      S.tab = d.tab;
      save();
      return render();
    }
    if (d.open) {
      S.cur = d.open;
      S.tab = "abs";
      save();
      return render();
    }
    if (d.carry !== undefined) {
      const p = P(),
        pv = prevPeriod(p);
      if (!pv) return toast("Tidak ada periode sebelumnya untuk site ini.", 0);
      if (p.emps.length) return toast("Periode ini sudah punya karyawan.", 0);
      p.emps = carryEmps(pv);
      aud(`Karyawan disalin dari ${lab(pv)} ke ${lab(p)}: ${p.emps.length} orang`);
      save();
      render();
      b6Filter([S.cur]);
      return toast(`${p.emps.length} karyawan disalin dari ${lab(pv)}. Absensi dikosongkan.`);
    }
    if (d.add !== undefined) {
      P().emps.push({
        n: "KARYAWAN BARU",
        keep: true,
        j: {},
        k: {},
        t: {},
        div: GR(P()) === "PHL" ? "PHL" : "PROCESSING",
        a: {},
        q: {},
        rate: "",
        lem: 0,
        pot: 0,
        den: 0,
        rek: "",
        bank: "",
        pemilik: "",
        bp: GR(P()) !== "PHL",
      });
      save();
      return render();
    }
    if (d.del) {
      const p = P(),
        e = p.emps[d.del];
      if (e) archive(p, e);
      p.emps.splice(d.del, 1);
      save();
      return render();
    }
    if (d.clean !== undefined) {
      const z = cleanZero(P());
      save();
      render();
      return toast(
        z.length
          ? `${z.length} karyawan tanpa kehadiran dipindah ke arsip. Tekan Ctrl+Z untuk membatalkan.`
          : "Tidak ada karyawan dengan 0 kehadiran (atau belum ada absensi yang terbaca).",
        !!z.length,
      );
    }
    if (d.delp !== undefined) {
      if (!cd) {
        cd = true;
        return render();
      }
      cd = false;
      const pid = S.cur;
      delPid(pid);
      aud("Hapus proyek " + S.ps[pid].name);
      delete S.ps[pid];
      S.cur = Object.keys(S.ps)[0] || null;
      S.tab = "home";
      save();
      return render();
    }
    if (d.resetall !== undefined) {
      if (!cr) {
        cr = true;
        return render();
      }
      cr = false;
      S = Object.assign(blank(), { seed: S.seed, logo: S.logo, audit: S.audit, hint: S.hint, idle: S.idle, maskx: S.maskx });
      dbx("readwrite", (s) => s.clear()).catch(() => {});
      aud("Hapus semua data");
      save();
      return render();
    }
    if (d.nologo !== undefined) {
      S.logo = {};
      save();
      return render();
    }
    if (t.classList.contains("c")) return openPal(t);
  } catch (e) {
    toast("Terjadi kesalahan: " + (e.message || e), 0);
  }
});
app.addEventListener("change", (ev) => {
  try {
    const t = ev.target,
      p = P();
    if (!S) return;
    if (t.id === "phf") {
      loadPhl(t.files[0]);
      return;
    }
    if (t.id === "phs") {
      ph.sheet = t.value;
      parseSel();
      render();
      return;
    }
    if (t.dataset.pchk !== undefined) {
      ph.items[+t.dataset.pchk].chk = t.checked;
      return;
    }
    if (t.id === "phlem") {
      ph.lem = t.value;
      return;
    }
    if (t.id === "files") {
      const fl = [...t.files];
      t.value = "";
      addImgs(fl);
      return;
    }
    if (t.dataset.sec) {
      S[t.dataset.sec] = t.type === "checkbox" ? t.checked : +t.value;
      persist();
      return;
    }
    if (t.id === "nm_m" || t.id === "nm_y") {
      const m = +$("#nm_m").value,
        y = +$("#nm_y").value;
      $("#nm_s").value = iso(y, m, 1);
      $("#nm_e").value = iso(y, m + 1, 1);
      return;
    }
    if (t.id === "sel") {
      S.cur = t.value;
      cd = false;
      save();
      return render();
    }
    if (t.dataset.logo) {
      const f = t.files[0];
      if (!f) return;
      const im = new Image();
      im.onload = () => {
        const s = Math.min(1, 300 / im.width),
          c = document.createElement("canvas");
        c.width = im.width * s;
        c.height = im.height * s;
        c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
        S.logo[t.dataset.logo] = c.toDataURL("image/png");
        save();
        render();
      };
      im.src = URL.createObjectURL(f);
      return;
    }
    if (t.dataset.p) {
      p[t.dataset.p] = t.type === "checkbox" ? t.checked : t.type === "number" ? +t.value : t.value;
      save();
      return render();
    }
    if (t.dataset.k) {
      const e = p.emps[t.dataset.i],
        k = t.dataset.k;
      if (k === "div") {
        e.div = t.value;
        e.bp = t.value !== "PHL";
      } else if (["lem", "pot", "den"].includes(k)) setAdj(p, e, k, t.value);
      else e[k] = t.type === "checkbox" ? t.checked : ["lem", "pot", "den"].includes(k) ? +t.value : t.value;
      save();
      if (!["n", "rek", "bank", "pemilik"].includes(k)) render();
    }
  } catch (e) {
    toast("Terjadi kesalahan: " + (e.message || e), 0);
  }
});
app.addEventListener("mouseover", (ev) => {
  const t = ev.target;
  if (!t.classList || !t.classList.contains("c")) return;
  const tb = t.closest("table");
  if (!tb || !tb.tHead) return;
  tb.querySelectorAll(".hl").forEach((x) => x.classList.remove("hl"));
  const th = tb.tHead.rows[0].cells[t.cellIndex];
  if (th) th.classList.add("hl");
  const nm = t.parentElement.querySelector(".nm");
  if (nm) nm.classList.add("hl");
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && palT && !modal) {
    /* Escape pertama menutup palet huruf saja; Escape berikutnya baru menutup mode periksa. */
    closePal();
    return;
  }
  if (e.key === "Escape" && modal && modal !== "rc") {
    modal = null;
    render();
  } else if (e.key === "Escape" && fx && !palT && !modal) {
    fx = false;
    render();
  }
  if ((e.ctrlKey || e.metaKey) && !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName || "")) {
    const k = (e.key || "").toLowerCase();
    if (k === "z" && !e.shiftKey) {
      e.preventDefault();
      hist(-1);
    } else if (k === "y" || (k === "z" && e.shiftKey)) {
      e.preventDefault();
      hist(1);
    }
  }
});
function fix() {
  for (const [id, p] of Object.entries(S.ps)) {
    if (!p || !/^\d{4}-\d\d-\d\d$/.test(p.start || "") || !/^\d{4}-\d\d-\d\d$/.test(p.end || "") || !Array.isArray(p.emps)) {
      delete S.ps[id];
      continue;
    }
    p.name = p.name || "Proyek";
    p.rate = +p.rate || 125000;
    p.bpjs = +p.bpjs || 13213;
    p.mf = +p.mf || 5.5;
    p.ppn = +p.ppn || 12;
    p.pph = +p.pph || 2;
    p.jam = +p.jam || 12500;
    p.telat = +p.telat || 50000;
    p.jamKerja = +p.jamKerja || 9;
    if (p.key === "Aucma" && p.rate12 === undefined) p.rate12 = 130000;
    p.rate12 = +p.rate12 || 0;
    p.client = p.client || CLIENT;
    p.emps.forEach((e) => {
      e.a = e.a || {};
      e.q = e.q || {};
      e.n = e.n || "";
      e.div = e.div || "PROCESSING";
      e.rate = e.rate || "";
      e.rek = e.rek || "";
      e.bank = e.bank || "";
      e.pemilik = e.pemilik || "";
      MM(e);
      e.j = e.j || {};
      e.k = e.k || {};
      e.t = e.t || {};
      e.rs = e.rs || "";
      delete e.lem;
      delete e.pot;
      delete e.den;
    });
  }
  if (!S.ps[S.cur]) S.cur = Object.keys(S.ps)[0] || null;
  if (!["home", "abs", "ocr", "gaji", "pay", "inv", "set"].includes(S.tab)) S.tab = "home";
}
const TERB = (ref) =>
  '="# "&IF(__REF__=0,"nol",IF(__REF__<0,"minus ","")& SUBSTITUTE(TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE( IF(--MID(TEXT(ABS(__REF__),"000000000000000"),1,3)=0,"",MID(TEXT(ABS(__REF__),"000000000000000"),1,1)&" ratus "&MID(TEXT(ABS(__REF__),"000000000000000"),2,1)&" puluh "&MID(TEXT(ABS(__REF__),"000000000000000"),3,1)&" trilyun ")& IF(--MID(TEXT(ABS(__REF__),"000000000000000"),4,3)=0,"",MID(TEXT(ABS(__REF__),"000000000000000"),4,1)&" ratus "&MID(TEXT(ABS(__REF__),"000000000000000"),5,1)&" puluh "&MID(TEXT(ABS(__REF__),"000000000000000"),6,1)&" milyar ")& IF(--MID(TEXT(ABS(__REF__),"000000000000000"),7,3)=0,"",MID(TEXT(ABS(__REF__),"000000000000000"),7,1)&" ratus "&MID(TEXT(ABS(__REF__),"000000000000000"),8,1)&" puluh "&MID(TEXT(ABS(__REF__),"000000000000000"),9,1)&" juta ")& IF(--MID(TEXT(ABS(__REF__),"000000000000000"),10,3)=0,"",IF(--MID(TEXT(ABS(__REF__),"000000000000000"),10,3)=1,"*",MID(TEXT(ABS(__REF__),"000000000000000"),10,1)&" ratus "&MID(TEXT(ABS(__REF__),"000000000000000"),11,1)&" puluh ")&MID(TEXT(ABS(__REF__),"000000000000000"),12,1)&" ribu ")& IF(--MID(TEXT(ABS(__REF__),"000000000000000"),13,3)=0,"",MID(TEXT(ABS(__REF__),"000000000000000"),13,1)&" ratus "&MID(TEXT(ABS(__REF__),"000000000000000"),14,1)&" puluh "&MID(TEXT(ABS(__REF__),"000000000000000"),15,1)),1,"satu"),2,"dua"),3,"tiga"),4,"empat"),5,"lima"),6,"enam"),7,"tujuh"),8,"delapan"),9,"sembilan"),"0 ratus",""),"0 puluh",""),"satu puluh 0","sepuluh"),"satu puluh satu","sebelas"),"satu puluh dua","duabelas"),"satu puluh tiga","tigabelas"),"satu puluh empat","empatbelas"),"satu puluh lima","limabelas"),"satu puluh enam","enambelas"),"satu puluh tujuh","tujuhbelas"),"satu puluh delapan","delapanbelas"),"satu puluh sembilan","sembilanbelas"),"satu ratus","seratus"),"*satu ribu","seribu"),0,""))," "," "))&" rupiah #"'
    .split("__REF__")
    .join(ref);
async function exportX() {
  const p0 = P(),
    p = { ...p0, emps: p0.emps.filter((e) => inGrp(p0, e)) },
    ds = sdays(p0),
    n = p.emps.length,
    L = ds.length;
  if (!n) return say("Tidak ada karyawan pada cakupan ini, jadi belum ada yang bisa diunduh.", 0);
  const X = XLSX.utils,
    v = inv(p),
    T = (a) => a.reduce((s, x) => s + x, 0),
    col = (i) => X.encode_col(i),
    RP = '_-[$Rp-421]* #,##0_-;\\-[$Rp-421]* #,##0_-;_-[$Rp-421]* "-"_-;_-@_-',
    NM = '_(* #,##0_);_(* \\(#,##0\\);_(* "-"_);_(@_)',
    sr = (d) => (Date.parse(d + "T00:00:00Z") - Date.UTC(1899, 11, 30)) / 864e5,
    sc =
      (GR(p0) === "all" ? "" : GR(p0) === "PHL" ? " · PHL" : " · Processing") +
      (RG(p0) === "all" ? "" : RG(p0) === "h1" ? " · tgl 1-15" : " · tgl 16-akhir"),
    fx = (GR(p0) === "all" ? "" : "_" + GR(p0)) + (RG(p0) === "all" ? "" : RG(p0) === "h1" ? "_1-15" : "_16-akhir"),
    Bd = { style: "thin", color: { rgb: "000000" } },
    bd = { top: Bd, bottom: Bd, left: Bd, right: Bd };
  const c = (x, o = {}) => {
    const k = x !== null && typeof x === "object" ? { ...x } : { v: x ?? "", t: typeof x === "number" ? "n" : "s" };
    k.s = {
      font: { name: o.fn || "Calibri", sz: o.sz || 11, bold: !!o.b },
      alignment: { horizontal: o.h || "center", vertical: "center", wrapText: !!o.w },
      ...(o.nb ? {} : { border: bd }),
      ...(o.f ? { fill: { patternType: "solid", fgColor: { rgb: o.f } } } : {}),
    };
    if (o.z) k.z = o.z;
    return k;
  };
  const F = (f, val, t) => ({ t: t || (typeof val === "number" ? "n" : "s"), f, v: val }),
    mk = () => {
      const a = [];
      return {
        a,
        s: (r, cc, x, o) => {
          (a[r - 1] = a[r - 1] || [])[cc] = c(x, o);
        },
      };
    };
  const tbx = (x) => tb(x).replace(/(dua|tiga|empat|lima|enam|tujuh|delapan|sembilan) belas/g, "$1belas");
  const nameW = Math.max(18, Math.min(50, Math.ceil(Math.max(...p.emps.map((e) => e.n.length)) * 1.18) + 3));
  const HC = 3 + L,
    JC = 4 + L,
    TC = 5 + L,
    KC = 6 + L,
    hcL = col(HC),
    jcL = col(JC),
    tcL = col(TC),
    fd = col(3),
    ld = col(2 + L),
    rN = 2 + n,
    rT = 3 + n;
  /* ===== ABSENSI ===== */
  const A = mk(),
    o10 = { sz: 10 },
    GY = { b: 1, sz: 10, f: "D9D9D9", w: 1 },
    FILL = { S: "D6E4FB", I: "FDE9BD", A: "F9CFCF" },
    mA = [];
  A.s(1, 0, `ABSENSI ${p.name.toUpperCase()} — PERIODE ${p.start} s/d ${p.end}${sc}`, { b: 1, sz: 12, h: "left", nb: 1 });
  mA.push({ s: { r: 0, c: 0 }, e: { r: 0, c: KC } });
  ["NO", "NAMA", "DIVISI"].forEach((h, i) => A.s(2, i, h, GY));
  ds.forEach((d, j) => A.s(2, 3 + j, sr(d), { ...GY, z: "d" }));
  [
    ["Hadir", HC],
    ["Jam Kurang", JC],
    ["Menit Telat", TC],
    ["Keterangan", KC],
  ].forEach(([h, i]) => A.s(2, i, h, GY));
  p.emps.forEach((e, i) => {
    const r = 3 + i;
    A.s(r, 0, i + 1, o10);
    A.s(r, 1, e.n, { ...o10, h: "left", b: 1 });
    A.s(r, 2, e.div, o10);
    ds.forEach((d, j) => {
      if (e.rs && d === e.rs) {
        A.s(r, 3 + j, "RESIGN", { ...o10, sz: 7, b: 1, f: "FF9999" });
        return;
      }
      if (e.rs && d > e.rs) {
        A.s(r, 3 + j, "", o10);
        return;
      }
      const s = e.a[d] || "",
        f = FILL[s] || null;
      A.s(r, 3 + j, s, f ? { ...o10, f } : o10);
    });
    A.s(r, HC, F(`COUNTIF(${fd}${r}:${ld}${r},"H")`, hadirS(p, e)), { ...o10, b: 1 });
    A.s(r, JC, jamS(p, e) || 0, { ...o10, b: 1 });
    A.s(r, TC, telS(p, e) || 0, { ...o10, b: 1 });
    A.s(r, KC, ketTxt(p, e), { ...o10, h: "left", w: 1 });
  });
  const cnt = (d, k) => p.emps.filter((e) => (e.rs && d === e.rs ? k === "RESIGN" : e.rs && d > e.rs ? false : e.a[d] === k)).length;
  A.s(rT, 0, "TOTAL HADIR", { b: 1, sz: 10 });
  A.s(rT, 1, "", {});
  A.s(rT, 2, "", {});
  mA.push({ s: { r: rT - 1, c: 0 }, e: { r: rT - 1, c: 2 } });
  ds.forEach((d, j) => {
    const cl = col(3 + j);
    A.s(rT, 3 + j, F(`COUNTIF(${cl}$3:${cl}$${rN},"H")`, cnt(d, "H")), { ...o10, b: 1 });
  });
  A.s(rT, HC, F(`SUM(${hcL}3:${hcL}${rN})`, T(v.c.map((x) => x.h))), { ...o10, b: 1 });
  A.s(rT, JC, F(`SUM(${jcL}3:${jcL}${rN})`, T(v.c.map((x) => x.jk))), { ...o10, b: 1 });
  A.s(rT, TC, F(`SUM(${tcL}3:${tcL}${rN})`, T(v.c.map((x) => x.tm))), { ...o10, b: 1 });
  A.s(rT, KC, "", {});
  const rH = rT + 2,
    RC = [
      ["Hadir", "H"],
      ["Sakit", "S"],
      ["Ijin", "I"],
      ["Alpa", "A"],
      ["Resign", "RESIGN"],
    ];
  A.s(rH, 0, "REKAP JUMLAH ORANG PER TANGGAL", { ...GY, h: "left" });
  A.s(rH, 1, "", GY);
  mA.push({ s: { r: rH - 1, c: 0 }, e: { r: rH - 1, c: 1 } });
  A.s(rH, 2, "Kode", GY);
  ds.forEach((d, j) => A.s(rH, 3 + j, F(`${col(3 + j)}$2`, sr(d), "n"), { ...GY, z: "d" }));
  A.s(rH, HC, "Total", GY);
  const tot = ds.map((d) => cnt(d, "H") + cnt(d, "S") + cnt(d, "I") + cnt(d, "A"));
  RC.forEach(([lb, cd], k) => {
    const r = rH + 1 + k;
    A.s(r, 0, lb, { b: 1, sz: 10, h: "left" });
    A.s(r, 1, "", {});
    mA.push({ s: { r: r - 1, c: 0 }, e: { r: r - 1, c: 1 } });
    A.s(r, 2, cd, { b: 1, sz: 10 });
    ds.forEach((d, j) => {
      const cl = col(3 + j);
      A.s(r, 3 + j, F(`COUNTIF(${cl}$3:${cl}$${rN},$C${r})`, cnt(d, cd)), o10);
    });
    A.s(r, HC, F(`SUM(${fd}${r}:${ld}${r})`, T(ds.map((d) => cnt(d, cd)))), { ...o10, b: 1 });
  });
  const rTot = rH + 1 + RC.length,
    rPc = rTot + 1,
    hR = rH + 1,
    sR = rH + 2,
    iR = rH + 3,
    aR = rH + 4;
  A.s(rTot, 0, "Total (hadir + sakit + ijin + alpa)", { b: 1, sz: 10, h: "left" });
  A.s(rTot, 1, "", {});
  mA.push({ s: { r: rTot - 1, c: 0 }, e: { r: rTot - 1, c: 1 } });
  A.s(rTot, 2, "", {});
  ds.forEach((d, j) => {
    const cl = col(3 + j);
    A.s(rTot, 3 + j, F(`${cl}${hR}+${cl}${sR}+${cl}${iR}+${cl}${aR}`, tot[j]), { ...o10, b: 1 });
  });
  A.s(rTot, HC, F(`SUM(${fd}${rTot}:${ld}${rTot})`, T(tot)), { ...o10, b: 1 });
  A.s(rPc, 0, "Kehadiran (%)", { b: 1, sz: 10, h: "left" });
  A.s(rPc, 1, "", {});
  mA.push({ s: { r: rPc - 1, c: 0 }, e: { r: rPc - 1, c: 1 } });
  A.s(rPc, 2, "", {});
  ds.forEach((d, j) => {
    const cl = col(3 + j);
    A.s(rPc, 3 + j, F(`IF(${cl}${rTot}=0,"",${cl}${hR}/${cl}${rTot})`, tot[j] ? cnt(d, "H") / tot[j] : ""), { ...o10, z: "0%" });
  });
  A.s(rPc, HC, F(`IF(${hcL}${rTot}=0,"",${hcL}${hR}/${hcL}${rTot})`, T(tot) ? T(ds.map((d) => cnt(d, "H"))) / T(tot) : ""), {
    ...o10,
    b: 1,
    z: "0%",
  });
  /* ===== SALARY / PAYROLL ===== */
  const sheetSal = (o, pay) => {
    const G = mk(),
      H = { b: 1, w: 1, f: "D9D9D9" },
      M = { z: RP },
      cl = (i) => col(i + o),
      t = 6 + n,
      mG = [];
    G.s(1, 0, p.co, { b: 1, sz: 14, h: "left", nb: 1 });
    G.s(2, 0, pay ? "PAYROLL KARYAWAN" : "REKAPITULASI GAJI KARYAWAN", { b: 1, sz: 12, h: "left", nb: 1 });
    G.s(3, 0, `Processing PT Global Jet Supply Chain Project ${p.name} Periode ${bulan(p)}${sc}`, { b: 1, h: "left", nb: 1 });
    const hd = [
      "No",
      "Nama",
      ...(pay ? ["No. Rekening", "Nama Bank", "Nama Pemilik Rekening"] : []),
      "Upah Harian",
      "Total Kehadiran",
      "Lembur",
      "Pot Pulang Cepat",
      "Denda",
      "Total Upah Harian",
      "BPJS TK (JKK & JKM)",
      "SUB TOTAL",
      `Management Fee ${p.mf}%`,
      "DPP (11/12)*MF",
      `PPN ${p.ppn}%`,
      `PPH ${p.pph}%`,
      "Grand Total",
    ];
    hd.forEach((x, i) => G.s(5, i, x, i === hd.length - 1 ? { ...H, f: "92D050" } : H));
    p.emps.forEach((e, i) => {
      const r = 6 + i,
        k = v.c[i],
        a = (x) => `${cl(x)}${r}`,
        ar = 3 + i;
      G.s(r, 0, i + 1);
      G.s(r, 1, F(`absensi!B${ar}`, e.n, "s"), { h: "left" });
      if (pay) {
        G.s(r, 2, rk(e), { h: "left" });
        G.s(r, 3, e.bank || "", { h: "left" });
        G.s(r, 4, e.pemilik || "", { h: "left" });
      }
      G.s(r, 2 + o, k.rate, M);
      G.s(r, 3 + o, F(`absensi!${hcL}${ar}`, k.h, "n"));
      G.s(r, 4 + o, adj(p, e, "lem"), M);
      G.s(r, 5 + o, F(`absensi!${jcL}${ar}*Parameter!$B$3+${adj(p, e, "pot")}`, k.pa + adj(p, e, "pot"), "n"), M);
      G.s(r, 6 + o, F(`ROUND(absensi!${tcL}${ar}*Parameter!$B$4/60,0)+${adj(p, e, "den")}`, k.pt + adj(p, e, "den"), "n"), M);
      G.s(
        r,
        7 + o,
        upOv(p, e) != null ? { v: k.up, t: "n" } : F(`${a(2)}*${a(3)}+${a(4)}-${a(5)}-${a(6)}`, k.up, "n"),
        upOv(p, e) != null ? { ...M, f: "FFF2CC" } : M,
      );
      G.s(r, 8 + o, k.bp, M);
      G.s(r, 9 + o, F(`${a(7)}+${a(8)}`, k.sub, "n"), M);
      G.s(r, 10 + o, F(`${a(9)}*${p.mf}%`, k.mf, "n"), M);
      G.s(r, 11 + o, F(`(11/12)*${a(10)}`, k.dpp, "n"), M);
      G.s(r, 12 + o, F(`${a(11)}*${p.ppn}%`, k.ppn, "n"), M);
      G.s(r, 13 + o, F(`${a(10)}*-${p.pph}%`, k.pph, "n"), M);
      G.s(r, 14 + o, F(`${a(9)}+${a(10)}+${a(12)}+${a(13)}`, k.gt, "n"), { z: RP, b: 1 });
    });
    const sm = (k) => T(v.c.map((x) => x[k])),
      tv = [
        0,
        0,
        0,
        sm("h"),
        T(p.emps.map((e) => adj(p, e, "lem"))),
        T(v.c.map((x, i) => x.pa + adj(p, p.emps[i], "pot"))),
        T(v.c.map((x, i) => x.pt + adj(p, p.emps[i], "den"))),
        v.up,
        v.bp,
        sm("sub"),
        sm("mf"),
        sm("dpp"),
        sm("ppn"),
        sm("pph"),
        sm("gt"),
      ];
    G.s(t, 0, "TOTAL", { b: 1, sz: 12 });
    for (let q = 1; q <= 1 + o; q++) G.s(t, q, "", { b: 1 });
    mG.push({ s: { r: t - 1, c: 0 }, e: { r: t - 1, c: 1 + o } });
    G.s(t, 2 + o, "", { b: 1 });
    for (let ci = 3; ci < 15; ci++) {
      const l = cl(ci);
      G.s(t, ci + o, F(`SUM(${l}6:${l}${t - 1})`, tv[ci], "n"), { b: 1, sz: 12, ...(ci > 3 ? { z: RP } : {}) });
    }
    const r0 = t + 2;
    G.s(r0, 1, p.invDate ? "Surabaya, " + p.invDate : "Surabaya", { nb: 1, h: "left" });
    G.s(r0 + 1, 1, "Dibuat Oleh,", { b: 1, nb: 1 });
    G.s(r0 + 1, 12 + o, "Mengetahui,", { b: 1, nb: 1 });
    G.s(r0 + 6, 1, p.buat ?? (SEED.buat || ""), { b: 1, nb: 1 });
    G.s(r0 + 6, 12 + o, p.tahu ?? (SEED.tahu || ""), { b: 1, nb: 1 });
    G.s(r0 + 7, 1, "Representative Officer", { b: 1, nb: 1 });
    G.s(r0 + 7, 12 + o, "Manager Operasional", { b: 1, nb: 1 });
    const rows = [];
    rows[4] = { hpt: 34 };
    return { a: G.a, mg: mG, rows, t };
  };
  const S1 = sheetSal(0, 0),
    S2 = sheetSal(3, 1),
    t = S1.t;
  /* ===== INVOICE ===== */
  const q = `'Salary PROCESSING'!`,
    I = mk(),
    TN = { fn: "Times New Roman", sz: 12 },
    LF = { ...TN, h: "left", nb: 1 },
    mI = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 2 } }],
    cLines = (p.client || "")
      .split("\n")
      .map((x) => x.trim())
      .filter(Boolean)
      .slice(0, 5);
  I.s(1, 0, "INVOICE", { ...TN, b: 1, sz: 20, nb: 1 });
  I.s(3, 0, "No. Invoice", LF);
  I.s(3, 1, ": " + p.invNo, LF);
  I.s(4, 0, "Tanggal", LF);
  I.s(4, 1, ": " + p.invDate, LF);
  I.s(6, 0, "Kepada Yth :", LF);
  cLines.forEach((l, i) => I.s(6 + i, 1, l, LF));
  const hr = 7 + cLines.length,
    r1 = hr + 1,
    HD = { fn: "Times New Roman", sz: 10, b: 1, w: 1, f: "D8D8D8" };
  ["NO.", "KETERANGAN", "JUMLAH (Rp)"].forEach((h, i) => I.s(hr, i, h, HD));
  const rS = r1 + 3,
    rD = r1 + 4,
    rPN = r1 + 5,
    rPh = r1 + 6,
    rTt = r1 + 7,
    dsc = descOf(p),
    ct = (r, no, tx, f, b, hc) => {
      I.s(r, 0, no, { ...TN, b });
      I.s(r, 1, tx, { ...TN, h: hc || "left", w: 1, b });
      I.s(r, 2, f, { ...TN, h: "right", z: NM, b });
    };
  ct(r1, 1, dsc, F(`${q}H${t}`, v.up, "n"));
  ct(r1 + 1, 2, "BPJS Ketenagakerjaan Processing (JKK & JKM)", F(`${q}I${t}`, v.bp, "n"));
  ct(r1 + 2, 3, `Management Fee ${p.mf}%`, F(`(C${r1}+C${r1 + 1})*${p.mf}%`, v.mf, "n"));
  ct(rS, "", "Subtotal", F(`SUM(C${r1}:C${r1 + 2})`, v.sub, "n"), 1, "center");
  ct(rD, 4, "DPP (11/12)", F(`(11/12)*C${r1 + 2}`, v.dpp, "n"));
  ct(rPN, 5, `PPN ${p.ppn}%`, F(`C${rD}*${p.ppn}%`, v.ppn, "n"));
  ct(rPh, 6, "PPh 23", F(`ROUNDDOWN(C${r1 + 2}*(-${p.pph}%),0)`, v.pph, "n"));
  I.s(rTt, 0, "Terbilang :", { ...TN, b: 1 });
  I.s(rTt, 1, F(TERB(`C${rTt}`).slice(1), `# ${tbx(v.tot)} rupiah #`, "s"), { ...TN, sz: 11, b: 1, h: "left", w: 1 });
  I.s(rTt, 2, F(`C${rS}+C${rPN}+C${rPh}`, v.tot, "n"), { ...TN, b: 1, h: "right", z: NM });
  let rr = rTt + 2;
  I.s(rr, 0, "Catatan  :", LF);
  (p.bank ?? DEFBANK)
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean)
    .forEach((l, i) => I.s(rr + 1 + i, 1, l, { ...LF, sz: 11 }));
  rr = rr + 2 + (p.bank ?? DEFBANK).split("\n").filter((x) => x.trim()).length;
  I.s(rr, 1, p.co, { ...LF, b: 1 });
  I.s(rr + 4, 1, p.dir ?? (SEED.dir || ""), { ...LF, b: 1 });
  I.s(rr + 5, 1, "Direktur Utama", LF);
  const iRows = [];
  iRows[rTt - 1] = { hpt: 34 };
  if (dsc.length > 95) iRows[r1 - 1] = { hpt: 32 };
  /* ===== PARAMETER ===== */
  const R = mk(),
    PRM = [
      [
        "Potongan pulang cepat per jam (Rp)",
        +p.jam || 12500,
        "Dipakai di kolom Pot Pulang Cepat: jam kurang × nilai ini (sheet Salary dan Payroll)",
      ],
      [
        "Potongan telat datang per jam (Rp)",
        +p.telat || 50000,
        "Dipakai di kolom Denda: menit telat × nilai ini ÷ 60, dibulatkan (sheet Salary dan Payroll)",
      ],
      ["Jam kerja normal per hari", +p.jamKerja || 9, "Dasar penentuan jam kurang di sheet absensi"],
    ];
  R.s(1, 0, "PARAMETER PERHITUNGAN", { b: 1, sz: 12, h: "left", nb: 1 });
  ["Parameter", "Nilai", "Dipakai untuk"].forEach((h, i) => R.s(2, i, h, { b: 1, f: "D9D9D9" }));
  PRM.forEach((x, i) => {
    R.s(3 + i, 0, x[0], { h: "left" });
    R.s(3 + i, 1, x[1], i < 2 ? { z: RP, f: "FFF2CC" } : { f: "FFF2CC" });
    R.s(3 + i, 2, x[2], { h: "left", w: 1 });
  });
  const wb = X.book_new(),
    W = (a, w, x = {}) => {
      const s = X.aoa_to_sheet(a);
      s["!cols"] = w.map((z) => ({ wch: z }));
      return Object.assign(s, x);
    };
  const sw = [5.7, nameW, 14, 11, 14, 16, 16, 18, 16, 17, 17, 17, 15, 15, 18],
    pw = [5.7, nameW, 24, 16, 28, 14, 11, 14, 16, 16, 18, 16, 17, 17, 17, 15, 15, 18];
  X.book_append_sheet(wb, W(A.a, [5, nameW, 13, ...ds.map(() => 5.6), 9, 11, 12, 58], { "!merges": mA }), "absensi");
  X.book_append_sheet(wb, W(S1.a, sw, { "!merges": S1.mg, "!rows": S1.rows }), "Salary PROCESSING");
  X.book_append_sheet(wb, W(S2.a, pw, { "!merges": S2.mg, "!rows": S2.rows }), "Payroll");
  X.book_append_sheet(wb, W(I.a, [17, 98, 20], { "!merges": mI, "!rows": iRows }), "INVOICE");
  X.book_append_sheet(wb, W(R.a, [44, 16, 86]), "Parameter");
  const out = await XLSX.write(wb),
    dl = await jntDownloader();
  if (!dl) return say("Unduhan tidak tersedia di tampilan ini. Buka aplikasi lewat link claude.ai/artifact, bukan file yang disimpan.", 0);
  try {
    await dl.save({ filename: `Invoice_${p.name.replace(/\W+/g, "_")}_${p.start.slice(0, 7)}${fx}.xlsx`, data: out });
    aud("Unduh Excel: " + p.name);
    say("Excel diunduh. Cek folder Downloads.", 1);
  } catch (e) {
    say(e.code === "declined" ? "Unduhan dibatalkan." : "Gagal mengunduh (" + (e.code || "") + "): " + (e.message || e), 0);
  }
}

/* ===== v10: tarif 9/12 jam, penyesuaian manual, total upah manual ===== */
const rateOf = (p, e) => +e.rate || (e.r12 && +p.rate12 > 0 ? +p.rate12 : +p.rate);
const upOv = (p, e) => (RG(p) === "all" && e.upo !== "" && e.upo != null && isFinite(+e.upo) ? +e.upo : null);
const XM = (e) => e.xm || (e.xm = { 1: { j: 0, t: 0 }, 2: { j: 0, t: 0 } });
const hf = (p) => (RG(p) === "h1" ? 1 : RG(p) === "h2" ? 2 : 0);
const xH = (e, k, h) => {
  if (!e.xm) return 0;
  const m = e.xm;
  return h === 1 ? +m[1][k] || 0 : h === 2 ? +m[2][k] || 0 : (+m[1][k] || 0) + (+m[2][k] || 0);
};
const setH = (m, k, v, h) => {
  v = +v || 0;
  if (h === 1) m[1][k] = v;
  else if (h === 2) m[2][k] = v;
  else m[2][k] = v - (+m[1][k] || 0);
};
const dh = (p, h) => {
  const ds = days(p);
  return h === 1 ? ds.slice(0, 15) : h === 2 ? ds.slice(15) : ds;
};
const sumD = (o, s, e) =>
  Object.keys(o || {})
    .filter((d) => s.has(d) && (!e.rs || d < e.rs))
    .reduce((a, d) => a + (+o[d] || 0), 0);
const jamH = (p, e, h) => sumD(e.j, new Set(dh(p, h)), e),
  telH = (p, e, h) => sumD(e.t, new Set(dh(p, h)), e);
const xNote = (p, e) => {
  const j = xH(e, "j", hf(p)),
    t = xH(e, "t", hf(p));
  return j || t
    ? `<div class="pot2">Penyesuaian manual: ${j ? (j > 0 ? "+" : "") + j + " jam kurang" : ""}${j && t ? ", " : ""}${t ? (t > 0 ? "+" : "") + t + " menit telat" : ""}</div>`
    : "";
};
const xTxt = (p, e) => {
  const j = xH(e, "j", hf(p)),
    t = xH(e, "t", hf(p));
  return j || t
    ? [
        "Penyesuaian manual: " +
          [j ? (j > 0 ? "+" : "") + j + " jam kurang" : "", t ? (t > 0 ? "+" : "") + t + " menit telat" : ""].filter(Boolean).join(", "),
      ]
    : [];
};
const shiftOn = (p) => +p.rate12 > 0;
const newFid = () => "f" + Math.random().toString(36).slice(2, 8);
const baseN = (n) =>
  String(n || "")
    .replace(/\s*\(\s*\d+\s*JAM\s*\)\s*$/i, "")
    .trim();
function clearTwins(p, e, d) {
  if (!e.fid) return;
  p.emps.forEach((x) => {
    if (x !== e && x.fid === e.fid) {
      delete x.a[d];
      if (x.q) delete x.q[d];
      ["j", "k", "t", "sh"].forEach((k) => {
        if (x[k]) delete x[k][d];
      });
    }
  });
}
function splitShift(p) {
  if (!shiftOn(p)) return 0;
  let n = 0;
  for (let i = 0; i < p.emps.length; i++) {
    const e = p.emps[i],
      sh = e.sh || {},
      cls = e.r12 ? 12 : 9,
      hd = Object.keys(e.a).filter((d) => e.a[d] === "H");
    hd.forEach((d) => {
      if (+sh[d] >= 11 && e.j) delete e.j[d];
    });
    const bad = hd.filter((d) => sh[d] !== undefined && (+sh[d] >= 11 ? 12 : 9) !== cls);
    if (!bad.length) continue;
    const oc = cls === 12 ? 9 : 12;
    let tw = e.fid ? p.emps.find((x) => x !== e && x.fid === e.fid && (x.r12 ? 12 : 9) === oc) : null;
    if (!tw && bad.length === hd.length) {
      e.r12 = oc === 12;
      n++;
      continue;
    }
    if (!tw) {
      e.fid = e.fid || newFid();
      tw = {
        n: baseN(e.n) + " (" + oc + " JAM)",
        div: e.div,
        tw: true,
        fid: e.fid,
        r12: oc === 12,
        a: {},
        q: {},
        j: {},
        k: {},
        t: {},
        sh: {},
        rate: "",
        lem: 0,
        pot: 0,
        den: 0,
        rek: e.rek || "",
        bank: e.bank || "",
        pemilik: e.pemilik || "",
        bp: e.bp,
        rs: e.rs || "",
        keep: true,
      };
      p.emps.splice(i + 1, 0, tw);
    }
    ["a", "q", "j", "k", "t", "sh"].forEach((k) => {
      tw[k] = tw[k] || {};
    });
    bad.forEach((d) => {
      tw.a[d] = e.a[d];
      if (e.q && e.q[d] !== undefined) tw.q[d] = e.q[d];
      tw.sh[d] = sh[d];
      if (e.k && e.k[d]) tw.k[d] = e.k[d];
      if (e.t && e.t[d]) tw.t[d] = e.t[d];
      if (oc === 9 && e.j && e.j[d]) tw.j[d] = e.j[d];
      delete e.a[d];
      if (e.q) delete e.q[d];
      delete e.sh[d];
      ["j", "k", "t"].forEach((k) => {
        if (e[k]) delete e[k][d];
      });
      n++;
    });
  }
  return n;
}

/* ===== v10: impor revisi Excel keluaran sistem ===== */
const RV0 = () => ({ fname: "", pl: null, msg: "", log: [], busy: false });
let rv = RV0();
const sn2iso = (n) => new Date(Date.UTC(1899, 11, 30) + Math.round(+n) * 864e5).toISOString().slice(0, 10);
const cDate = (v) => {
  if (v instanceof Date && !isNaN(v)) return v.toISOString().slice(0, 10);
  if (typeof v === "number" && v > 40000 && v < 80000) return sn2iso(v);
  const m = String(v == null ? "" : v).match(/^(\d{4})-(\d\d)-(\d\d)/);
  return m ? m[0] : null;
};
const num = (v) => {
  if (typeof v === "number") return v;
  let s = String(v == null ? "" : v).replace(/[^\d,.\-]/g, "");
  if (!s) return NaN;
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  else if (s.includes(",") && !s.includes(".")) s = s.replace(",", ".");
  else s = s.replace(/,/g, "");
  return +s;
};
const shOf = (wb, re) => {
  const n = wb.SheetNames.find((s) => re.test(s.trim()));
  return n ? XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: "" }) : null;
};
const qPush = (mp, k, v) => {
    (mp.get(k) || mp.set(k, []).get(k)).push(v);
  },
  qPop = (mp, k) => (mp.get(k) || []).shift();
const STM = { H: "H", HADIR: "H", S: "S", SAKIT: "S", I: "I", IJIN: "I", IZIN: "I", A: "A", ALPA: "A", ALPHA: "A", "": "" };
const MABB = MN.map((m) => m.slice(0, 3).toLowerCase());
const adjH = (e, k, h) => {
  const m = MM(e);
  return h === 1 ? +m[1][k] || 0 : h === 2 ? +m[2][k] || 0 : (+m[1][k] || 0) + (+m[2][k] || 0);
};
function rvParse(wb) {
  const A = shOf(wb, /^absensi$/i);
  if (!A) throw new Error('Sheet "absensi" tidak ditemukan. Pakai file Excel hasil unduhan sistem ini.');
  const m = String(A[0] && A[0][0]).match(/ABSENSI\s+(.+?)\s+[—–-]+\s+PERIODE\s+(\d{4}-\d\d-\d\d)\s+s\/d\s+(\d{4}-\d\d-\d\d)(.*)$/i);
  if (!m) throw new Error("Judul di sel A1 sheet absensi tidak dikenali. Jangan ubah judul dari hasil unduhan sistem.");
  const sc = m[4] || "",
    half = /tgl 1-15/.test(sc) ? 1 : /16-akhir/.test(sc) ? 2 : 0,
    grp = /PHL/.test(sc) ? "PHL" : /Processing/i.test(sc) ? "PROCESSING" : "all";
  const hr = A[1] || [],
    dc = [];
  for (let c = 3; c < hr.length; c++) {
    const d = cDate(hr[c]);
    if (!d) break;
    dc.push([c, d]);
  }
  if (!dc.length) throw new Error("Tanggal pada header absensi (baris 2) tidak terbaca.");
  const HC = 3 + dc.length,
    ix = (re) => hr.findIndex((x, i) => i >= HC && re.test(String(x))),
    JC = ix(/jam kurang/i),
    TC = ix(/telat/i),
    KC = ix(/keterangan/i);
  const allD = dc.map((x) => x[1]),
    emps = [],
    warn = [];
  for (let i = 2; i < A.length; i++) {
    const r = A[i];
    if (/^total/i.test(String(r[0]).trim())) break;
    const nm = cl2(r[1]);
    if (!nm) {
      if (!String(r[0]).trim()) break;
      continue;
    }
    const a = {},
      q = {},
      dates = new Set(allD);
    let rs = "";
    dc.forEach(([c, d]) => {
      const v = String(r[c] == null ? "" : r[c])
        .trim()
        .toUpperCase();
      if (rs) return;
      if (v === "RESIGN") {
        rs = d;
        return;
      }
      const s = STM[v];
      if (s === undefined) q[d] = 1;
      else if (s) a[d] = s;
    });
    const det = {};
    String(KC >= 0 && r[KC] != null ? r[KC] : "")
      .split(/;\s+(?=\d{1,2}\s+[A-Za-z]{3}:)/)
      .forEach((it) => {
        const mm = it.match(/^(\d{1,2})\s+([A-Za-z]{3}):\s*([\s\S]*)$/);
        if (!mm) return;
        const mi = MABB.indexOf(mm[2].toLowerCase()),
          d = allD.find((x) => +x.slice(8) === +mm[1] && +x.slice(5, 7) - 1 === mi);
        if (!d) return;
        const tx = mm[3].replace(/;\s*Penyesuaian manual:[\s\S]*$/i, ""),
          jm = tx.match(/\(kurang\s*([\d.,]+)\s*jam/i),
          tm = tx.match(/\(telat\s*(\d+)\s*menit/i);
        det[d] = {
          j: jm ? +jm[1].replace(",", ".") : 0,
          t: tm ? +tm[1] : 0,
          k: tx
            .replace(/\(kurang[^)]*\)/i, "")
            .replace(/\(telat[^)]*\)/i, "")
            .trim()
            .slice(0, 80),
        };
      });
    emps.push({
      n: nm,
      div: /^phl$/i.test(String(r[2]).trim()) ? "PHL" : /proc/i.test(String(r[2])) ? "PROCESSING" : "",
      a,
      q,
      rs,
      dates,
      det,
      jk: JC >= 0 ? num(r[JC]) : NaN,
      tl: TC >= 0 ? num(r[TC]) : NaN,
      sal: null,
      pay: null,
    });
  }
  if (!emps.length) throw new Error("Tidak ada baris karyawan di sheet absensi.");
  const salM = new Map(),
    payM = new Map(),
    S0 = shOf(wb, /^salary/i),
    P0 = shOf(wb, /^payroll$/i);
  let sig = {};
  if (S0) {
    const hi = S0.findIndex((r) => /^nama/i.test(String(r[1]).trim()));
    if (hi >= 0) {
      const h = S0[hi].map((x) => String(x).trim().toLowerCase()),
        f = (re) => h.findIndex((x) => re.test(x)),
        C = {
          rate: f(/^upah harian$/),
          had: f(/kehadiran/),
          lem: f(/lembur/),
          pot: f(/pulang cepat/),
          den: f(/denda/),
          up: f(/^total upah/),
          bp: f(/bpjs/),
        };
      for (let i = hi + 1; i < S0.length; i++) {
        const r = S0[i];
        if (/^total/i.test(String(r[0]).trim())) break;
        const nm = cl2(r[1]);
        if (!nm) continue;
        const g = (k) => (C[k] >= 0 ? num(r[C[k]]) : NaN);
        qPush(salM, nk(nm), { rate: g("rate"), had: g("had"), lem: g("lem"), pot: g("pot"), den: g("den"), up: g("up"), bp: g("bp") });
      }
    }
    const ri = S0.findIndex((r) => /^representative/i.test(String(r[1]).trim()));
    if (ri > 0) {
      sig.buat = String(S0[ri - 1][1] || "").trim();
      sig.tahu = String(S0[ri - 1][12] || "").trim();
    }
  }
  if (P0) {
    const hi = P0.findIndex((r) => /rekening/i.test(String(r[2])) && /^nama/i.test(String(r[1]).trim()));
    if (hi >= 0)
      for (let i = hi + 1; i < P0.length; i++) {
        const r = P0[i];
        if (/^total/i.test(String(r[0]).trim())) break;
        const nm = cl2(r[1]);
        if (!nm) continue;
        qPush(payM, nk(nm), {
          rek: String(r[2] || "")
            .trim()
            .replace(/[^\d\- *]/g, ""),
          bank: cl2(r[3]),
          pemilik: cl2(r[4]),
        });
      }
  }
  emps.forEach((e) => {
    e.sal = qPop(salM, nk(e.n)) || null;
    e.pay = qPop(payM, nk(e.n)) || null;
  });
  const I = shOf(wb, /^invoice$/i);
  let iv = null;
  if (I) {
    iv = {};
    const col = (re) => I.findIndex((r) => re.test(String(r[0]).trim())),
      st = (s) =>
        String(s == null ? "" : s)
          .replace(/^\s*:\s*/, "")
          .trim(),
      iNo = col(/^no\. invoice/i),
      iTg = col(/^tanggal/i),
      iKp = col(/^kepada/i),
      iH = col(/^no\.$/i),
      iC = col(/^catatan/i),
      iT = col(/^terbilang/i),
      iD = I.findIndex((r) => /^direktur utama/i.test(String(r[1]).trim()));
    if (iNo >= 0) iv.no = st(I[iNo][1]);
    if (iTg >= 0) iv.tgl = st(I[iTg][1]);
    if (iKp >= 0 && iH > iKp)
      iv.client = I.slice(iKp, iH)
        .map((r) => String(r[1] || "").trim())
        .filter(Boolean)
        .join("\n");
    if (iH >= 0 && I[iH + 1] && String(I[iH + 1][1]).trim()) iv.desc = String(I[iH + 1][1]).trim();
    if (iT >= 0) iv.tot = num(I[iT][2]);
    if (iC >= 0) {
      const L = [];
      for (let i = iC + 1; i < I.length && String(I[i][1]).trim(); i++) L.push(String(I[i][1]).trim());
      if (L.length) iv.bank = L.join("\n");
    }
    if (iD >= 5) {
      iv.dir = String(I[iD - 1][1] || "").trim();
      iv.co = String(I[iD - 5][1] || "").trim();
    }
  }
  const PA = shOf(wb, /^parameter$/i),
    par = {};
  if (PA)
    PA.forEach((r) => {
      const l = String(r[0]).toLowerCase(),
        v = num(r[1]);
      if (!isFinite(v)) return;
      if (/pulang cepat/.test(l)) par.jam = v;
      else if (/telat/.test(l)) par.telat = v;
      else if (/jam kerja normal/.test(l)) par.jk = v;
    });
  return { name: m[1].trim().toUpperCase(), start: m[2], end: m[3], half, grp, emps, iv, par, sig, total: emps.length };
}
function rvMatch(p, pe, used) {
  let e = p.emps.find((x) => !used.has(x) && nk(x.n) === nk(pe.n));
  if (e) return e;
  let b = null,
    s = 0;
  p.emps.forEach((x) => {
    if (used.has(x)) return;
    const v = sim(x.n, pe.n);
    if (v > s) {
      s = v;
      b = x;
    }
  });
  return s >= 0.85 ? b : null;
}
function rvRun(p, pl, L) {
  const ds = days(p),
    dset = new Set(ds),
    used = new Set(),
    h = pl.half;
  [
    ["jam", "jam"],
    ["telat", "telat"],
    ["jk", "jamKerja"],
  ].forEach(([k, f]) => {
    const v = pl.par[k];
    if (v > 0 && +p[f] !== v) {
      L.push(`Parameter ${f}: ${p[f]} → ${v}`);
      p[f] = v;
    }
  });
  const p2 = { ...p, grp: "all", rng: h === 1 ? "h1" : h === 2 ? "h2" : "all" };
  pl.emps.forEach((pe) => {
    let e = rvMatch(p, pe, used);
    if (!e) {
      e = {
        n: pe.n,
        div: pe.div || "PROCESSING",
        keep: true,
        a: {},
        q: {},
        j: {},
        k: {},
        t: {},
        rate: "",
        lem: 0,
        pot: 0,
        den: 0,
        rek: "",
        bank: "",
        pemilik: "",
        bp: pe.div !== "PHL",
      };
      p.emps.push(e);
      L.push("+ Karyawan baru: " + pe.n);
    }
    used.add(e);
    const sf = /\(\s*(\d+)\s*JAM\s*\)\s*$/i.exec(pe.n);
    if (sf) {
      e.r12 = +sf[1] >= 11;
      e.tw = true;
      const bs = p.emps.find((x) => x !== e && nk(x.n) === nk(baseN(pe.n)));
      if (bs) {
        bs.fid = bs.fid || newFid();
        e.fid = bs.fid;
      }
    }
    if (pe.div && e.div !== pe.div) {
      L.push(`${e.n}: divisi ${e.div} → ${pe.div}`);
      e.div = pe.div;
    }
    ["a", "q", "j", "k", "t"].forEach((k) => {
      e[k] = e[k] || {};
    });
    const fd = [...pe.dates].filter((d) => dset.has(d));
    fd.forEach((d) => {
      if (pe.rs && d >= pe.rs) {
        delete e.a[d];
        delete e.q[d];
        return;
      }
      const nv = pe.a[d] || "",
        ov = e.a[d] || "";
      if (nv !== ov) L.push(`${e.n} · ${fd2(d)}: ${ov || "kosong"} → ${nv || "kosong"}`);
      if (nv) e.a[d] = nv;
      else delete e.a[d];
      if (pe.q[d]) e.q[d] = 1;
      else if (nv) e.q[d] = 2;
      else delete e.q[d];
      delete e.j[d];
      delete e.k[d];
      delete e.t[d];
      const t = pe.det[d];
      if (t) {
        if (t.j > 0) e.j[d] = t.j;
        if (t.t > 0) e.t[d] = t.t;
        if (t.k) e.k[d] = t.k;
      }
    });
    if (pe.rs) {
      if (e.rs !== pe.rs) {
        L.push(`${e.n}: RESIGN mulai ${fd2(pe.rs)}`);
        e.rs = pe.rs;
      }
    } else if (e.rs && pe.dates.has(e.rs)) {
      L.push(`${e.n}: RESIGN dibatalkan`);
      e.rs = "";
    }
    [
      ["j", pe.jk, jamH, "jam kurang"],
      ["t", pe.tl, telH, "menit telat"],
    ].forEach(([k, tot, fn, lb]) => {
      if (!isFinite(tot)) return;
      let dv = Math.round((tot - fn(p, e, h)) * 100) / 100;
      if (Math.abs(dv) < 0.005) dv = 0;
      const o = xH(e, k, h);
      if (Math.abs(o - dv) > 0.005) L.push(`${e.n}: penyesuaian manual ${lb} ${o} → ${dv}`);
      setH(XM(e), k, dv, h);
    });
    const sl = pe.sal;
    if (sl) {
      const def = e.r12 && +p.rate12 > 0 ? +p.rate12 : +p.rate;
      if (isFinite(sl.rate) && sl.rate > 0) {
        const nr = Math.abs(sl.rate - def) > 0.5 ? sl.rate : "";
        if (String(nr) !== String(e.rate || "")) {
          L.push(`${e.n}: upah harian ${rp(rateOf(p, e))} → ${rp(sl.rate)}`);
          e.rate = nr;
        }
      }
      if (isFinite(sl.lem)) {
        const o = adjH(e, "lem", h);
        if (Math.abs(o - sl.lem) > 0.5) L.push(`${e.n}: lembur ${rp(o)} → ${rp(sl.lem)}`);
        setH(MM(e), "lem", sl.lem, h);
      }
      if (isFinite(sl.pot)) {
        const au = Math.round((jamH(p, e, h) + xH(e, "j", h)) * (+p.jam || 12500)),
          mn = Math.round(sl.pot - au),
          o = adjH(e, "pot", h);
        if (Math.abs(o - mn) > 0.5) L.push(`${e.n}: potongan lain ${rp(o)} → ${rp(mn)}`);
        setH(MM(e), "pot", mn, h);
      }
      if (isFinite(sl.den)) {
        const au = Math.round(((telH(p, e, h) + xH(e, "t", h)) * (+p.telat || 50000)) / 60),
          mn = Math.round(sl.den - au),
          o = adjH(e, "den", h);
        if (Math.abs(o - mn) > 0.5) L.push(`${e.n}: denda lain ${rp(o)} → ${rp(mn)}`);
        setH(MM(e), "den", mn, h);
      }
      if (h !== 1 && isFinite(sl.bp)) {
        const nb = sl.bp > 0;
        if (!!e.bp !== nb) {
          L.push(`${e.n}: BPJS ${e.bp ? "ya" : "tidak"} → ${nb ? "ya" : "tidak"}`);
          e.bp = nb;
        }
      }
      e.upo = "";
      const c = calc(p2, e);
      if (isFinite(sl.had) && sl.had !== c.h)
        L.push(
          `⚠ ${e.n}: Total Kehadiran di sheet Salary (${sl.had}) beda dengan hitungan grid absensi (${c.h}). Sistem memakai grid absensi.`,
        );
      if (isFinite(sl.up) && Math.abs(c.up - sl.up) > 1) {
        const own =
          (isFinite(sl.rate) ? sl.rate : 0) * (isFinite(sl.had) ? sl.had : 0) +
          (isFinite(sl.lem) ? sl.lem : 0) -
          (isFinite(sl.pot) ? sl.pot : 0) -
          (isFinite(sl.den) ? sl.den : 0);
        if (Math.abs(own - sl.up) > 1 && h === 0) {
          e.upo = sl.up;
          L.push(`${e.n}: total upah ditimpa manual di file, ${rp(c.up)} → ${rp(sl.up)}`);
        } else L.push(`⚠ ${e.n}: total upah file ${rp(sl.up)} beda dengan hitungan sistem ${rp(c.up)}. Cek kolom absensi/gaji orang ini.`);
      }
    }
    const py = pe.pay;
    if (py) {
      if (py.rek && !/\*/.test(py.rek) && py.rek !== e.rek) {
        L.push(`${e.n}: rekening diperbarui`);
        e.rek = py.rek;
      }
      if (py.bank && py.bank !== e.bank) e.bank = py.bank;
      if (py.pemilik && py.pemilik !== e.pemilik) e.pemilik = py.pemilik;
    }
  });
  const notIn = p.emps.filter((e) => !used.has(e) && inGrp({ ...p, grp: pl.grp }, e) && !e.tw).map((e) => e.n);
  if (notIn.length)
    L.push(`ℹ Ada di sistem tapi tidak ada di file (tidak diubah): ${notIn.slice(0, 10).join(", ")}${notIn.length > 10 ? " …" : ""}`);
  const iv = pl.iv;
  if (iv) {
    [
      ["no", "invNo"],
      ["tgl", "invDate"],
      ["client", "client"],
      ["dir", "dir"],
      ["co", "co"],
    ].forEach(([k, f]) => {
      if (iv[k] && iv[k] !== (p[f] ?? "")) {
        L.push(`Invoice ${f}: "${String(p[f] ?? "").slice(0, 30)}" → "${iv[k].slice(0, 30)}"`);
        p[f] = iv[k];
      }
    });
    if (iv.bank && iv.bank !== (p.bank ?? DEFBANK)) {
      L.push("Invoice: catatan pembayaran diperbarui");
      p.bank = iv.bank;
    }
    if (iv.desc && iv.desc !== descOf({ ...p, desc: "" }) && iv.desc !== p.desc) {
      L.push("Invoice: keterangan baris 1 diperbarui");
      p.desc = iv.desc;
    }
  }
  if (pl.sig.buat && pl.sig.buat !== (p.buat ?? SEED.buat ?? "")) {
    p.buat = pl.sig.buat;
    L.push("Nama pembuat gaji diperbarui");
  }
  if (pl.sig.tahu && pl.sig.tahu !== (p.tahu ?? SEED.tahu ?? "")) {
    p.tahu = pl.sig.tahu;
    L.push("Nama mengetahui gaji diperbarui");
  }
  if (iv && isFinite(iv.tot)) {
    const t = inv({ ...p, grp: pl.grp, rng: p2.rng }).tot;
    L.push(
      Math.abs(t - iv.tot) > 1
        ? `⚠ Total tagihan file ${rp(iv.tot)} beda dengan hitungan sistem ${rp(t)}. Selisih mungkin dari ubahan manual di sheet INVOICE yang tidak bisa dibaca.`
        : `✓ Total tagihan cocok: Rp ${rp(t)}`,
    );
  }
}
const rvTarget = (pl) => {
  const pid = Object.keys(S.ps).find((k) => S.ps[k].name.toUpperCase() === pl.name && S.ps[k].start === pl.start);
  if (pid) return { pid, p: S.ps[pid] };
  const site = siteList().find((s) => s[0].toUpperCase() === pl.name);
  return site ? { pid: null, site } : null;
};
async function rvLoad(f) {
  rv = RV0();
  rv.fname = f.name;
  rv.busy = true;
  render();
  try {
    if (typeof XLSX === "undefined") throw new Error("Pustaka Excel belum termuat.");
    const wb = (await XLSX.read(f)),
      pl = rvParse(wb),
      t = rvTarget(pl);
    if (!t) throw new Error(`Proyek "${pl.name}" periode ${pl.start} tidak ada dan nama site-nya tidak dikenal. Buat proyeknya dulu.`);
    const base = t.pid ? JSON.parse(JSON.stringify(t.p)) : Object.assign(mk(t.site, pl.start, pl.end), {});
    Object.assign(base, { jam: +base.jam || 12500, telat: +base.telat || 50000, jamKerja: +base.jamKerja || 9 });
    const log = [];
    if (!t.pid) log.push("ℹ Proyek belum ada, akan dibuat baru dari file ini.");
    rvRun(base, pl, log);
    rv.pl = pl;
    rv.log = log;
    const nch = log.filter((x) => !/^[⚠ℹ✓]/.test(x)).length;
    rv.msg = `${pl.name} · ${fmtD(pl.start)} – ${fmtD(pl.end)}${pl.half ? (pl.half === 1 ? " · tgl 1-15" : " · tgl 16-akhir") : ""}: ${pl.total} baris karyawan dibaca, ${nch} perubahan. Periksa lalu terapkan.`;
  } catch (e) {
    rv.msg = "Gagal: " + (e.message || e);
  } finally {
    rv.busy = false;
    render();
  }
}
function rvApply() {
  const pl = rv.pl;
  if (!pl) return;
  const t = rvTarget(pl);
  if (!t) return toast("Proyek tidak ditemukan.", 0);
  let p, pid;
  if (t.pid) {
    pid = t.pid;
    p = t.p;
  } else {
    pid = "p" + Date.now() + "_rv";
    p = mk(t.site, pl.start, pl.end);
    S.ps[pid] = p;
    fix();
  }
  const log = [];
  rvRun(p, pl, log);
  S.cur = pid;
  S.tab = "gaji";
  aud(`Impor revisi Excel ${rv.fname}: ${log.length} baris log`);
  rv = RV0();
  save();
  render();
  toast("Revisi Excel diterapkan. Periksa tab Gaji dan Invoice. Ctrl+Z membatalkan.");
}
const vRev = () =>
  `<div class="card"><h2>Impor revisi Excel dari PIC</h2><p class="m">Unggah file Excel hasil unduhan sistem ini yang sudah direvisi PIC. Semua sheet dibaca: absensi, Salary, Payroll, INVOICE, dan Parameter. Sistem menampilkan daftar perubahan dulu, baru diterapkan setelah Anda setuju. Struktur file harus sama dengan hasil unduhan (judul baris 1, urutan kolom, nama sheet).</p><input type="file" id="rvf" accept=".xlsx,.xlsm"> ${rv.busy ? '<span class="m">Membaca…</span>' : ""}${rv.msg ? `<p class="m">${esc(rv.msg)}</p>` : ""}${
    rv.pl
      ? `<div class="log" style="max-height:320px;overflow:auto">${rv.log
          .slice(0, 400)
          .map((x) => `<div class="${x[0] === "⚠" ? "warn" : x[0] === "✓" ? "ok" : "info"}">${esc(x)}</div>`)
          .join(
            "",
          )}${rv.log.length > 400 ? `<div class="info">… dan ${rv.log.length - 400} baris lain</div>` : ""}</div><p><button class="p" data-act="rvapply">Terapkan semua perubahan</button> <button data-act="rvclear">Batal</button></p>`
      : ""
  }</div>`;

/* ===== v10: impor rekap absen Excel bertanda centang ===== */
const CK0 = () => ({ wb: null, fname: "", sheet: "", items: [], msg: "", clr: false });
let ckx = CK0();
const CHKR = /[✓✔✅☑🗸√]/;
function ckVal(v) {
  if (v === true) return ["H", 0];
  if (v === false || v == null) return ["", 0];
  if (typeof v === "number") return v === 1 ? ["H", 0] : v === 0 ? ["", 0] : ["", 1];
  const t = String(v).trim();
  if (!t) return ["", 0];
  if (CHKR.test(t)) return ["H", 0];
  if (t === "ü" || t === "þ") return ["H", 1];
  const u = t.toUpperCase().replace(/[.\s]/g, "");
  if (u === "TRUE" || u === "H" || u === "HADIR" || u === "MASUK") return ["H", 0];
  if (u === "S" || u === "SAKIT") return ["S", 0];
  if (u === "I" || u === "IJIN" || u === "IZIN") return ["I", 0];
  if (u === "A" || u === "ALPA" || u === "ALPHA") return ["A", 0];
  if (u === "-" || u === "FALSE" || u === "OFF" || u === "LIBUR" || u === "L" || u === "--") return ["", 0];
  if (u === "V" || u === "OK" || u === "YA" || u === "Y" || u === "P") return ["H", 1];
  return ["", 1];
}
function ckCols(rows, p) {
  const ds = days(p),
    dset = new Set(ds);
  let best = -1,
    bc = 0,
    bm = null;
  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const r = rows[i],
      cm = [];
    let cur = 0;
    r.forEach((v, c) => {
      let d = cDate(v);
      if (!d) {
        const s = String(v == null ? "" : v).trim(),
          m = s.match(/^(\d{1,2})\s*([A-Za-z]{3,9})\s*(\d{4})?$/);
        if (m && MON[m[2].toLowerCase()]) {
          const y = +m[3] || +p.start.slice(0, 4);
          d = `${y}-${String(MON[m[2].toLowerCase()]).padStart(2, "0")}-${String(+m[1]).padStart(2, "0")}`;
        }
      }
      if (d) {
        if (dset.has(d)) cm.push([c, d]);
        return;
      }
      const s = String(v == null ? "" : v).trim(),
        n = typeof v === "number" ? v : /^\D{0,4}(\d{1,2})\D{0,4}$/.test(s) ? +s.match(/\d{1,2}/)[0] : NaN;
      if (Number.isInteger(n) && n >= 1 && n <= 31 && !/^\d{1,2}[.:]\d\d/.test(s)) {
        let k = cur;
        while (k < ds.length && +ds[k].slice(8) !== n) k++;
        if (k < ds.length) {
          cm.push([c, ds[k]]);
          cur = k + 1;
        }
      }
    });
    if (cm.length > bc) {
      bc = cm.length;
      best = i;
      bm = cm;
    }
  }
  return bc >= 5 ? { hr: best, cm: bm } : null;
}
function ckParse(rows, p) {
  const H = ckCols(rows, p);
  if (!H) return { items: [], msg: "Baris tanggal tidak ditemukan. Pastikan sheet punya kolom tanggal 1, 2, 3, dan seterusnya." };
  const dc = new Set(H.cm.map((x) => x[0]));
  let nc = -1;
  for (let i = 0; i <= H.hr && nc < 0; i++) nc = rows[i].findIndex((v) => /^(nama|name)\b/i.test(String(v).trim()));
  if (nc < 0) {
    let bs = 0;
    const mc = Math.max(...rows.map((r) => r.length));
    for (let c = 0; c < mc; c++) {
      if (dc.has(c)) continue;
      let n = 0;
      for (let i = H.hr + 1; i < Math.min(rows.length, H.hr + 40); i++) {
        const s = String((rows[i] || [])[c] ?? "").trim();
        if (/[A-Za-z]{3}/.test(s) && !CHKR.test(s)) n++;
      }
      if (n > bs) {
        bs = n;
        nc = c;
      }
    }
  }
  if (nc < 0) return { items: [], msg: "Kolom nama tidak ditemukan." };
  const items = [];
  let blank = 0;
  for (let i = H.hr + 1; i < rows.length; i++) {
    const r = rows[i],
      nm = cl2(r[nc]);
    if (/^total|^jumlah/i.test(nm) || /^total|^jumlah/i.test(String(r[0]).trim())) {
      break;
    }
    if (!nm || !/[A-Za-z]{2}/.test(nm)) {
      if (++blank >= 4) break;
      continue;
    }
    blank = 0;
    const cells = {};
    let nh = 0,
      no = 0;
    H.cm.forEach(([c, d]) => {
      const [s, o] = ckVal(r[c]);
      if (s || o) {
        cells[d] = [s, o];
        if (s === "H") nh++;
        if (o) no++;
      }
    });
    items.push({ nama: nm, cells, nh, no, chk: true, match: null });
  }
  return { items, msg: `${items.length} nama dan ${H.cm.length} kolom tanggal terbaca.` };
}
function ckBuild() {
  const p = P();
  ckx.items = [];
  if (!ckx.wb || !ckx.sheet) return;
  try {
    const ws = ckx.wb.Sheets[ckx.sheet],
      rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: "" }),
      r = ckParse(rows, p);
    ckx.items = r.items;
    ckx.msg = r.msg;
    ckx.items.forEach((it) => {
      it.match = lpMatch(p, it.nama);
      const dp = it.match && it.match.div === "PHL";
      it.chk = true;
    });
  } catch (e) {
    ckx.msg = "Gagal membaca sheet: " + (e.message || e);
  }
}
async function ckLoad(f) {
  if (!f) return;
  const p = P();
  try {
    ckx = CK0();
    ckx.wb = (await XLSX.read(f));
    ckx.fname = f.name;
    const key = nz(p.name).join("");
    ckx.sheet = ckx.wb.SheetNames.find((s) => nz(s).join("") === key) || ckx.wb.SheetNames[0];
    ckBuild();
  } catch (e) {
    ckx = CK0();
    ckx.msg = "Gagal membuka file: " + (e.message || e);
  }
  render();
}
function ckApply() {
  const p = P();
  let add = 0,
    upd = 0,
    or = 0,
    cells = 0;
  ckx.items
    .filter((it) => it.chk)
    .forEach((it) => {
      let e = it.match;
      if (!e) {
        e = {
          n: cn(it.nama).toUpperCase(),
          keep: true,
          div: "PROCESSING",
          a: {},
          q: {},
          j: {},
          k: {},
          t: {},
          rate: "",
          lem: 0,
          pot: 0,
          den: 0,
          rek: "",
          bank: "",
          pemilik: "",
          bp: true,
        };
        p.emps.push(e);
        add++;
      } else upd++;
      e.q = e.q || {};
      Object.entries(it.cells).forEach(([d, [s, o]]) => {
        if (e.rs && d >= e.rs) return;
        if (s) {
          e.a[d] = s;
          e.q[d] = o ? 1 : 2;
        } else if (o) {
          delete e.a[d];
          e.q[d] = 1;
        }
        if (o) or++;
        cells++;
      });
      if (ckx.clr)
        sdays0(p).forEach((d) => {
          if (!(d in it.cells) && e.a[d]) {
            delete e.a[d];
            delete e.q[d];
          }
        });
    });
  aud(`Impor absen centang ${ckx.fname}: ${add} baru, ${upd} diperbarui, ${cells} sel, ${or} oranye`);
  ckx = CK0();
  save();
  render();
  toast(`${cells} sel absensi diimpor (${add} karyawan baru, ${upd} diperbarui). ${or ? or + " sel oranye perlu dicek." : ""}`);
}
const sdays0 = (p) => days(p);
const vCk = (
  p,
) => `<div class="card"><h2>Impor rekap absen Excel dari PIC (tanda centang ✓ atau huruf)</h2><p class="m">Untuk Excel absensi dari PIC yang kolomnya tanggal 1, 2, 3, … dan isinya tanda centang (✓ ✔ ☑), huruf H/S/I/A, atau angka 1. Dibaca langsung tanpa AI, jadi akurat. Centang jelas = H (hijau). Isi yang meragukan (huruf v, x, teks lain, atau simbol tidak dikenal) ditandai <b>oranye</b> supaya Anda cek di langkah 2.</p>
 <div class="f"><label>File Excel absen PIC<input type="file" id="ckf" accept=".xlsx,.xls,.xlsm,.csv"></label>${ckx.wb ? `<label>Sheet<select id="cks">${ckx.wb.SheetNames.map((s) => `<option ${s === ckx.sheet ? "selected" : ""}>${esc(s)}</option>`).join("")}</select></label>` : ""}</div>
 ${ckx.msg ? `<p class="m">${esc(ckx.msg)}</p>` : ""}${ckx.items.length ? `<label class="ck"><input type="checkbox" id="ckclr" ${ckx.clr ? "checked" : ""}> Kosongkan hari yang kosong di file (timpa absensi lama di hari itu)</label><div class="sc" style="max-height:340px"><table><thead><tr><th></th><th class="l">Nama di file</th><th class="l">Cocok dengan</th><th>Hadir</th><th>Oranye</th></tr></thead><tbody>${ckx.items.map((it, i) => `<tr><td><input type="checkbox" data-cchk="${i}" ${it.chk ? "checked" : ""} style="min-width:0;width:auto"></td><td class="l">${esc(it.nama)}</td><td class="l">${it.match ? esc(it.match.n) : "<b>Baru (Processing)</b>"}</td><td>${it.nh}</td><td>${it.no || ""}</td></tr>`).join("")}</tbody></table></div><p><button class="p" data-act="ckapply">Terapkan ke proyek ${esc(p.name)}</button> <button data-act="ckclear">Batal</button></p>` : ""}</div>`;

/* ===== v10: impor rekap lembur dan potongan ===== */
const LP0 = () => ({
  wb: null,
  fname: "",
  sheet: "",
  rows: [],
  hr: 0,
  cols: { nama: -1, lem: -1, pot: -1, den: -1, rate: -1 },
  unit: "rp",
  tarif: "",
  mode: "set",
  items: [],
  msg: "",
});
let lp = LP0();
function lpMatch(p, nm) {
  const c = p.emps.filter((e) => !e.tw);
  let e = c.find((x) => nk(x.n) === nk(nm));
  if (e) return e;
  let b = null,
    s = 0;
  c.forEach((x) => {
    const v = sim(x.n, nm);
    if (v > s) {
      s = v;
      b = x;
    }
  });
  return s >= 0.8 ? b : null;
}
function lpDetect() {
  const R = lp.rows;
  let hr = R.findIndex((r, i) => i < 30 && r.some((c) => /^(nama|name)\b/i.test(String(c).trim())));
  if (hr < 0) hr = 0;
  lp.hr = hr;
  const h = (R[hr] || []).map((x) => String(x).trim().toLowerCase()),
    f = (re) => h.findIndex((x) => re.test(x));
  lp.cols = {
    nama: Math.max(0, f(/^(nama|name)\b/)),
    lem: (() => {
      const a = h.findIndex((x) => /total.*(biaya|upah|bayar).*(overtime|lembur)/.test(x));
      if (a >= 0) return a;
      const b = h.findIndex((x) => /lembur|overtime|\bot\b/.test(x) && !/tanggal|tgl|date|jam overtime|total jam/.test(x));
      return b >= 0 ? b : f(/lembur|overtime|\bot\b/);
    })(),
    pot: f(/potongan|\bpot\b|kasbon|deduct|pinjam/),
    den: f(/denda|penalty|sanksi|pelanggaran/),
    rate: f(/upah|gaji pokok|\brate\b|harian/),
  };
  if (lp.cols.lem >= 0 && /jam|hour|hr/.test(h[lp.cols.lem]) && !/rp|rupiah|nominal/.test(h[lp.cols.lem])) lp.unit = "jam";
}
function lpCompanion(m) {
  lp.note = "";
  if (lp.cols.den >= 0) return;
  lp.wb.SheetNames.forEach((sn) => {
    if (sn === lp.sheet || !/keterlambatan|telat|denda/i.test(sn)) return;
    const rr = XLSX.utils.sheet_to_json(lp.wb.Sheets[sn], { header: 1, raw: true, defval: "" });
    const hi = rr.findIndex((r, i) => i < 30 && r.some((c) => /^(nama|name)\b/i.test(String(c).trim())));
    if (hi < 0) return;
    const hh = rr[hi].map((x) => String(x).trim().toLowerCase()),
      nc = hh.findIndex((x) => /^(nama|name)\b/.test(x)),
      dc = hh.findIndex((x) => /denda/.test(x));
    if (nc < 0 || dc < 0) return;
    let n = 0;
    for (let i = hi + 1; i < rr.length; i++) {
      const nm = cl2(rr[i][nc]);
      if (!nm || /^(total|jumlah)/i.test(nm) || !/[A-Za-z]{2}/.test(nm)) continue;
      const v = num(rr[i][dc]);
      if (!isFinite(v)) continue;
      let o = m.get(nk(nm));
      if (!o) {
        o = { nama: nm, lem: 0, pot: 0, den: 0, rate: NaN, has: {} };
        m.set(nk(nm), o);
      }
      o.den += v;
      o.has.den = 1;
      n++;
    }
    if (n) lp.note = ". Denda dibaca dari sheet " + sn + " (" + n + " nama)";
  });
}
function lpBuild() {
  const p = P(),
    R = lp.rows,
    C = lp.cols,
    m = new Map();
  lp.items = [];
  if (!R.length || C.nama < 0) return;
  const t = +lp.tarif || 0;
  for (let i = lp.hr + 1; i < R.length; i++) {
    const r = R[i],
      nm = cl2(r[C.nama]);
    if (!nm || /^(total|jumlah)/i.test(nm)) continue;
    if (!/[A-Za-z]{2}/.test(nm)) continue;
    const g = (c) => (c >= 0 ? num(r[c]) : NaN),
      v = (x) => (isFinite(x) ? x : 0);
    const o = m.get(nk(nm)) || { nama: nm, lem: 0, pot: 0, den: 0, rate: NaN, has: {} };
    if (C.lem >= 0 && isFinite(g(C.lem))) {
      o.lem += lp.unit === "jam" ? g(C.lem) * t : g(C.lem);
      o.has.lem = 1;
    }
    if (C.pot >= 0 && isFinite(g(C.pot))) {
      o.pot += g(C.pot);
      o.has.pot = 1;
    }
    if (C.den >= 0 && isFinite(g(C.den))) {
      o.den += g(C.den);
      o.has.den = 1;
    }
    if (C.rate >= 0 && isFinite(g(C.rate)) && g(C.rate) > 0) {
      o.rate = g(C.rate);
      o.has.rate = 1;
    }
    const jc = (R[lp.hr] || []).findIndex((x) => /total jam|jumlah jam/.test(String(x).trim().toLowerCase()));
    if (jc >= 0 && isFinite(g(jc))) o.jam = (o.jam || 0) + g(jc);
    m.set(nk(nm), o);
  }
  lpCompanion(m);
  m.forEach((o) => {
    o.match = lpMatch(p, o.nama);
    o.chk = !!o.match;
    lp.items.push(o);
  });
  const bad = lp.unit === "jam" && !t;
  lp.msg = `${lp.items.length} nama terbaca${lp.note || ""}${bad ? ". Isi tarif lembur per jam dulu karena satuan lembur adalah jam." : ""}`;
}
async function lpLoad(f) {
  if (!f) return;
  const p = P();
  try {
    lp = LP0();
    lp.wb = (await XLSX.read(f));
    lp.fname = f.name;
    const key = nz(p.name).join("");
    const comp = (s) => /keterlambatan|telat|denda/i.test(s);
    lp.sheet =
      lp.wb.SheetNames.find((s) => nz(s).join("") === key) ||
      (key.length >= 3 && lp.wb.SheetNames.find((s) => !comp(s) && nz(s).join("").includes(key))) ||
      lp.wb.SheetNames.find((s) => !comp(s)) ||
      lp.wb.SheetNames[0];
    lpSheet();
  } catch (e) {
    lp = LP0();
    lp.msg = "Gagal membuka file: " + (e.message || e);
  }
  render();
}
function lpSheet() {
  lp.rows = XLSX.utils.sheet_to_json(lp.wb.Sheets[lp.sheet], { header: 1, raw: true, defval: "" });
  lpDetect();
  lpBuild();
}
const lpNew = (e, o, k, mode) => (mode === "add" ? adjH(e, k, 0) + o[k] : o[k]);
function lpApply() {
  const p = P();
  let n = 0;
  lp.items
    .filter((o) => o.chk && o.match)
    .forEach((o) => {
      const e = o.match;
      ["lem", "pot", "den"].forEach((k) => {
        if (o.has[k]) {
          setH(MM(e), k, lpNew(e, o, k, lp.mode), 0);
        }
      });
      if (o.has.rate) e.rate = Math.abs(o.rate - rateOf({ ...p, rate12: p.rate12 }, { ...e, rate: "" })) > 0.5 ? o.rate : "";
      n++;
    });
  aud(`Impor lembur/potongan ${lp.fname}: ${n} karyawan`);
  lp = LP0();
  save();
  render();
  toast(`${n} karyawan diperbarui. Semua kolom tetap bisa diedit manual di tabel Rekap gaji. Ctrl+Z membatalkan.`);
}
const vLp = (p) => {
  const C = lp.cols,
    hd = lp.rows[lp.hr] || [],
    opt = (k) =>
      `<option value="-1">(tidak dipakai)</option>${hd.map((x, i) => (String(x).trim() ? `<option value="${i}" ${C[k] === i ? "selected" : ""}>${esc(String(x).trim().slice(0, 30))}</option>` : "")).join("")}`;
  return `<div class="card"><h2>Impor rekap lembur dan potongan dari PIC</h2><p class="m">Unggah Excel rekap lembur/denda/potongan dari PIC. File rekap site seperti LENO (sheet lembur dengan kolom Total Biaya Overtime + sheet KETERLAMBATAN) bisa langsung diunggah tanpa diubah. Nama dicocokkan otomatis dengan daftar karyawan, kolom dideteksi dari judul (bisa Anda ubah), lalu hasilnya dicek dulu sebelum diterapkan. Setelah masuk, semua angka tetap bisa diedit manual di tabel Rekap gaji di bawah (upah harian, lembur, potongan, denda, bahkan total upah).</p>
 <div class="f"><label>File Excel rekap lembur/potongan<input type="file" id="lpf" accept=".xlsx,.xls,.xlsm,.csv"></label>${lp.wb ? `<label>Sheet<select id="lps">${lp.wb.SheetNames.map((s) => `<option ${s === lp.sheet ? "selected" : ""}>${esc(s)}</option>`).join("")}</select></label>` : ""}</div>
 ${
   lp.wb
     ? `<div class="f" style="margin-top:8px"><label>Kolom nama<select data-lpc="nama">${opt("nama").replace('<option value="-1">(tidak dipakai)</option>', "")}</select></label><label>Kolom lembur<select data-lpc="lem">${opt("lem")}</select></label><label>Kolom potongan<select data-lpc="pot">${opt("pot")}</select></label><label>Kolom denda<select data-lpc="den">${opt("den")}</select></label><label>Kolom upah harian (opsional)<select data-lpc="rate">${opt("rate")}</select></label>
 <label>Isi kolom lembur adalah<select id="lpu"><option value="rp" ${lp.unit === "rp" ? "selected" : ""}>Rupiah (nominal)</option><option value="jam" ${lp.unit === "jam" ? "selected" : ""}>Jam lembur</option></select></label>${lp.unit === "jam" ? `<label>Tarif lembur per jam (Rp)<input type="number" id="lpt" value="${esc(lp.tarif)}"></label>` : ""}<label>Cara memasukkan<select id="lpm"><option value="set" ${lp.mode === "set" ? "selected" : ""}>Ganti nilai lama</option><option value="add" ${lp.mode === "add" ? "selected" : ""}>Tambahkan ke nilai lama</option></select></label></div>`
     : ""
 }
 ${lp.msg ? `<p class="m">${esc(lp.msg)}</p>` : ""}${
   lp.items.length
     ? `<div class="sc" style="max-height:340px"><table><thead><tr><th></th><th class="l">Nama di file</th><th class="l">Cocok dengan</th><th>Lembur</th><th>Jam OT (cek)</th><th>Potongan</th><th>Denda</th><th>Upah harian</th></tr></thead><tbody>${lp.items
         .map((o, i) => {
           const e = o.match,
             c = (k) => (o.has[k] ? (e ? `${rp(adjH(e, k, 0))} → <b>${rp(lpNew(e, o, k, lp.mode))}</b>` : rp(o[k])) : "");
           return `<tr><td><input type="checkbox" data-lchk="${i}" ${o.chk ? "checked" : ""} ${e ? "" : "disabled"} style="min-width:0;width:auto"></td><td class="l">${esc(o.nama)}</td><td class="l">${e ? esc(e.n) : '<span class="bad">Tidak ditemukan</span>'}</td><td>${c("lem")}</td><td>${o.jam != null ? Math.round(o.jam * 100) / 100 : ""}</td><td>${c("pot")}</td><td>${c("den")}</td><td>${o.has.rate ? rp(o.rate) : ""}</td></tr>`;
         })
         .join(
           "",
         )}</tbody></table></div><p><button class="p" data-act="lpapply">Terapkan yang dicentang</button> <button data-act="lpclear">Batal</button></p>`
     : ""
 }</div>`;
};

const v10reset = () => {
  rv = RV0();
  ckx = CK0();
  lp = LP0();
};
Object.assign(ACT, {
  rvapply: rvApply,
  rvclear: () => {
    rv = RV0();
    render();
  },
  ckapply: ckApply,
  ckclear: () => {
    ckx = CK0();
    render();
  },
  lpapply: lpApply,
  lpclear: () => {
    lp = LP0();
    render();
  },
});
app.addEventListener("change", async (ev) => {
  const t = ev.target;
  if (!S || !t) return;
  try {
    if (t.id === "rvf") {
      const f = t.files[0];
      if (f) await rvLoad(f);
      return;
    }
    if (t.id === "ckf") return ckLoad(t.files[0]);
    if (t.id === "cks") {
      ckx.sheet = t.value;
      ckBuild();
      return render();
    }
    if (t.id === "ckclr") {
      ckx.clr = t.checked;
      return;
    }
    if (t.dataset.cchk !== undefined) {
      ckx.items[+t.dataset.cchk].chk = t.checked;
      return;
    }
    if (t.id === "lpf") return lpLoad(t.files[0]);
    if (t.id === "lps") {
      lp.sheet = t.value;
      lpSheet();
      return render();
    }
    if (t.dataset.lpc) {
      lp.cols[t.dataset.lpc] = +t.value;
      lpBuild();
      return render();
    }
    if (t.id === "lpu") {
      lp.unit = t.value;
      lpBuild();
      return render();
    }
    if (t.id === "lpt") {
      lp.tarif = t.value;
      lpBuild();
      return render();
    }
    if (t.id === "lpm") {
      lp.mode = t.value;
      return render();
    }
    if (t.dataset.lchk !== undefined) {
      lp.items[+t.dataset.lchk].chk = t.checked;
      return;
    }
  } catch (e) {
    toast("Kesalahan: " + (e.message || e), 0);
  }
});

document.addEventListener("click", (ev) => {
  const b = ev.target && ev.target.closest && ev.target.closest("[data-saverek]");
  if (!b) return;
  const p = P();
  if (!p) return;
  save();
  toast("Rekening tersimpan: " + p.emps.filter((e) => e.rek).length + " dari " + p.emps.length + " karyawan.");
});
document.addEventListener("change", async (ev) => {
  const t = ev.target;
  if (!t || !t.hasAttribute || !t.hasAttribute("data-rekfile")) return;
  const f = t.files && t.files[0];
  t.value = "";
  if (!f) return;
  try {
    const p = P();
    if (!p) return;
    const wb = (await XLSX.read(f));
    let upd = 0,
      tot = 0;
    const skip = [];
    wb.SheetNames.forEach((sn) => {
      const rr = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, raw: true, defval: "" });
      const hi = rr.findIndex((r, i) => i < 30 && r.some((c) => /^(nama|name)\b/i.test(String(c).trim())));
      if (hi < 0) return;
      const h = rr[hi].map((x) => String(x).trim().toLowerCase()),
        nc = h.findIndex((x) => /^(nama|name)\b/.test(x)),
        rc = h.findIndex((x) => /rek|account/.test(x) && !/pemilik|atas nama/.test(x)),
        bc = h.findIndex((x) => /bank/.test(x) && !/rek/.test(x)),
        pc = h.findIndex((x) => /pemilik|atas nama|holder/.test(x));
      if (nc < 0 || (rc < 0 && bc < 0 && pc < 0)) return;
      for (let i = hi + 1; i < rr.length; i++) {
        const nm = cn(rr[i][nc]);
        if (!nm || /^(total|jumlah)/i.test(nm)) continue;
        tot++;
        const e = find(p, nm);
        if (!e) {
          skip.push(nm);
          continue;
        }
        const rk =
            rc >= 0
              ? String(rr[i][rc])
                  .replace(/[^\d\- ]/g, "")
                  .trim()
              : "",
          bk = bc >= 0 ? cn(rr[i][bc]) : "",
          pm = pc >= 0 ? cn(rr[i][pc]) : "";
        let ch = 0;
        if (rk && rk !== e.rek) {
          e.rek = rk;
          ch = 1;
        }
        if (bk && bk !== e.bank) {
          e.bank = bk;
          ch = 1;
        }
        if (pm && pm !== e.pemilik) {
          e.pemilik = pm;
          ch = 1;
        }
        upd += ch;
      }
    });
    if (!tot) return toast("Kolom Nama dan rekening tidak ditemukan di file ini.", 0);
    aud("Impor rekening dari Excel: " + upd + " diperbarui, " + skip.length + " tidak cocok");
    save();
    render();
    toast(
      upd + " rekening diperbarui" + (skip.length ? ". Tidak cocok: " + skip.slice(0, 5).join(", ") + (skip.length > 5 ? " …" : "") : "."),
      skip.length ? 0 : 1,
    );
  } catch (e) {
    toast("Gagal membaca file: " + (e.message || e), 0);
  }
});
(function () {
  const st = document.createElement("style");
  st.textContent =
    "#dzov{position:fixed;inset:0;z-index:99999;display:none;align-items:center;justify-content:center;background:rgba(31,74,53,.18);border:4px dashed #1f4a35;pointer-events:none;font:700 22px system-ui,sans-serif;color:#1f4a35}#dzov.on{display:flex}#dzov span{background:#fff;padding:18px 28px;border-radius:14px;box-shadow:0 6px 24px rgba(0,0,0,.2)}";
  document.head.appendChild(st);
  const ov = document.createElement("div");
  ov.id = "dzov";
  ov.innerHTML = "<span>Lepaskan file di sini</span>";
  document.body.appendChild(ov);
  const okType = (f, acc) => {
    const a = (acc || "")
      .toLowerCase()
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
    if (!a.length) return true;
    const n = f.name.toLowerCase(),
      ty = (f.type || "").toLowerCase();
    return a.some((x) => (x === "image/*" ? ty.startsWith("image/") : x[0] === "." ? n.endsWith(x) : ty === x));
  };
  const cands = () =>
    [...document.querySelectorAll("input[type=file]")].filter(
      (i) => !i.disabled && !i.hasAttribute("data-logo") && (i.accept || "").indexOf(".json") < 0,
    );
  const route = (files, x, y) => {
    files = [...files];
    if (!files.length) return false;
    let list = cands();
    const under = (x != null && document.elementFromPoint(x, y)) || null,
      card = under && under.closest ? under.closest(".card") : null;
    if (card) {
      const l = list.filter((i) => card.contains(i));
      if (l.length) list = l.concat(list.filter((i) => !l.includes(i)));
    }
    for (const i of list) {
      const ok = files.filter((f) => okType(f, i.accept));
      if (!ok.length) continue;
      const use = i.multiple ? ok : [ok[0]];
      const dt = new DataTransfer();
      use.forEach((f) => dt.items.add(f));
      i.files = dt.files;
      i.dispatchEvent(new Event("change", { bubbles: true }));
      const h = i.closest(".card") && i.closest(".card").querySelector("h2");
      toast(
        use.length +
          " file dimasukkan" +
          (h ? ' ke "' + h.textContent + '"' : "") +
          ". Bila ada tombol proses (mis. Baca/Terapkan), klik untuk melanjutkan.",
      );
      return true;
    }
    toast(
      "Halaman ini tidak punya kolom unggah untuk jenis file tersebut. Pindah ke tab yang sesuai (Absensi, Gaji, Payroll, Pengaturan).",
      0,
    );
    return false;
  };
  let dc = 0;
  const hasF = (e) => e.dataTransfer && [...(e.dataTransfer.types || [])].indexOf("Files") >= 0;
  addEventListener("dragenter", (e) => {
    if (!hasF(e)) return;
    dc++;
    ov.classList.add("on");
  });
  addEventListener("dragleave", (e) => {
    if (!hasF(e)) return;
    dc = Math.max(0, dc - 1);
    if (!dc) ov.classList.remove("on");
  });
  addEventListener("dragover", (e) => {
    if (hasF(e)) e.preventDefault();
  });
  addEventListener("drop", (e) => {
    if (!hasF(e)) return;
    e.preventDefault();
    dc = 0;
    ov.classList.remove("on");
    route(e.dataTransfer.files, e.clientX, e.clientY);
  });
  addEventListener("paste", (e) => {
    const fs = e.clipboardData && e.clipboardData.files;
    if (!fs || !fs.length) return;
    e.preventDefault();
    route(fs);
  });
})();

boot();

/* ===== V47: Edit proyek, Arsip periode lalu, dan Ambil dari Dokumentasi Shelter ===== */
(function () {
  const V = { pull: null, unlock: new Set(), arcFor: null };
  const monthStart = () => {
    const d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
  };
  /* V56: periode masuk arsip 10 hari setelah tanggal akhirnya (gaji & invoice bulan lalu biasanya dikerjakan awal bulan) */
  const ARC_GRACE_DAYS = 10;
  const isArc = (p) => {
    if (!p || !p.start) return false;
    const end = p.end || p.start;
    const d = new Date();
    d.setDate(d.getDate() - ARC_GRACE_DAYS);
    const lim = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    return end < lim;
  };
  const nrm = (x) =>
    String(x || "")
      .toUpperCase()
      .replace(/\s+/g, " ")
      .trim();
  const tok = () => {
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
        headers: Object.assign({ "Content-Type": "application/json" }, tok() ? { Authorization: "Bearer " + tok() } : {}),
      }),
    );
    let b = {};
    try {
      b = await r.json();
    } catch (e) {}
    if (!r.ok) throw new Error(b.detail || "HTTP " + r.status);
    return b;
  }
  const st = document.createElement("style");
  st.textContent = `
.arc-lock .w input:not(#v47arcNote),.arc-lock .w select:not(#sel):not([data-sec]),.arc-lock .w textarea,.arc-lock .w button:not([data-tab]):not(#xl):not([data-v47]):not([data-modal="new"]):not([data-reveal]):not([data-open]):not([data-close]){pointer-events:none!important;opacity:.5!important}
.v47-arc{border:1px solid #F3DDB0!important;background:#FFFAEB!important}.v47-arc.open{border-color:#a6f4c5!important;background:#ECFDF3!important}
.v47-arc .row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px}.v47-arc input{flex:1;min-width:240px}
.v47-pull table td,.v47-pull table th{white-space:nowrap}.v47-chip{display:inline-block;padding:1px 8px;border-radius:999px;font-size:11.5px;background:#EEF2F7}.v47-chip.ok{background:#E8F5EF;color:#16835D}.v47-chip.warn{background:#FDF4E3;color:#8A5A0B}`;
  document.head.appendChild(st);
  function arcBanner(p) {
    if (!isArc(p)) return "";
    const open = V.unlock.has(S.cur);
    const log = (S.v47arc || [])
      .filter((x) => x.pid === S.cur)
      .slice(-3)
      .reverse();
    return `<div class="card v47-arc ${open ? "open" : ""}"><h2>${open ? "Arsip dibuka untuk diubah" : "Periode arsip"}</h2><p class="m">${open ? "Perubahan pada periode ini sedang diizinkan. Keterangan sudah tercatat di Log Aktivitas." : "Periode ini sudah lewat lebih dari " + ARC_GRACE_DAYS + " hari dan otomatis masuk arsip. Data tetap bisa dilihat dan diunduh. Untuk mengubahnya, tulis keterangan perubahan terlebih dahulu."}</p>
  ${open ? `<div class="row"><button data-v47="arclock">Kunci kembali</button></div>` : V.arcFor === S.cur ? `<div class="row"><input id="v47arcNote" maxlength="300" placeholder="Keterangan perubahan (wajib), mis. absen susulan dari PIC"><button class="p" data-v47="arcok">Buka &amp; catat</button><button data-v47="arcx">Batal</button></div>` : `<div class="row"><button class="p" data-v47="arc">Buka untuk mengubah</button></div>`}
  ${log.length ? `<p class="m" style="margin-top:8px">${log.map((l) => `${esc(new Date(l.at).toLocaleString("id-ID"))} · ${esc(l.note)}`).join("<br>")}</p>` : ""}</div>`;
  }
  function pullCard(p) {
    const P = V.pull && V.pull.pid === S.cur ? V.pull : null;
    const hist = (S.v47pull || [])
      .filter((x) => x.pid === S.cur)
      .slice(-5)
      .reverse();
    let body = "";
    if (P && P.loading) body = '<p class="m">Memuat absensi yang sudah disetujui…</p>';
    else if (P && P.err) body = `<p class="bad">Gagal memuat: ${esc(P.err)}</p>`;
    else if (P && P.rows) {
      const n = P.rows.filter((r) => r.pick).length;
      body = P.rows.length
        ? `<div class="sc" style="max-height:320px"><table><thead><tr><th><input type="checkbox" data-v47c="all" style="min-width:0;width:auto"></th><th class="l">Tanggal</th><th class="l">Nama</th><th class="l">Site</th><th>Masuk</th><th>Pulang</th><th>Di proyek</th><th class="l">Status</th></tr></thead><tbody>${P.rows.map((r, i) => `<tr><td><input type="checkbox" data-v47c="${i}" ${r.pick ? "checked" : ""} ${r.can ? "" : "disabled"} style="min-width:0;width:auto"></td><td class="l">${esc(r.date)}</td><td class="l"><b>${esc(r.person_name)}</b>${r.flags.length ? `<br><small>⚠ ${esc(r.flag_labels.join(", "))}</small>` : ""}</td><td class="l">${esc(r.site || "—")}</td><td>${esc(r.in_time || "—")}</td><td>${esc(r.out_time || "—")}</td><td>${esc(r.cur || "—")}</td><td class="l"><span class="v47-chip ${r.cls}">${esc(r.stText)}</span></td></tr>`).join("")}</tbody></table></div>
      <p><button class="p" data-v47="apply" ${n ? "" : "disabled"}>Terapkan ${n} data terpilih</button> <button data-v47="close">Tutup</button></p>`
        : `<p class="m">Tidak ada absensi SCM PROJECT yang disetujui untuk periode ini.</p><p><button data-v47="close">Tutup</button></p>`;
    }
    return `<div class="card v47-pull"><h2>Ambil dari Dokumentasi Shelter</h2><p class="m">Absensi berketerangan <b>SCM PROJECT</b> periode ${esc(bulan(p))} yang sudah disetujui di Dokumentasi Shelter. Bandingkan, centang, lalu terapkan sebagai hadir (H). Setiap penerapan tercatat dan bisa dibatalkan.</p>${P ? body : `<p><button class="p" data-v47="load">Ambil dari Dokumentasi Shelter</button></p>`}
   ${hist.length ? `<p class="m"><b>Riwayat penerapan:</b><br>${hist.map((h) => `${esc(new Date(h.at).toLocaleString("id-ID"))} · ${h.ch.length} data${h.undone ? " · <i>dibatalkan</i>" : ` <button data-v47="undo" data-id="${esc(h.id)}">Batalkan</button>`}`).join("<br>")}</p>` : ""}</div>`;
  }
  async function loadPull() {
    const p = P();
    if (!p) return;
    const pid = S.cur;
    V.pull = { pid, loading: true };
    render();
    try {
      const months = [...new Set(sdays(p).map((d) => d.slice(0, 7)))];
      let items = [];
      for (const m of months) {
        const d = await apiJ("/api/v1/shelter/attendance/for-module?" + new URLSearchParams({ project_label: "SCM PROJECT", month: m }));
        items = items.concat(d.items);
      }
      const inP = new Set(sdays(p)),
        byName = new Map();
      p.emps.forEach((e, i) => {
        const k = nrm(e.n);
        byName.set(k, byName.has(k) ? -1 : i);
      });
      const pn = nrm(p.name);
      const rows = items
        .filter((it) => inP.has(it.date))
        .map((it) => {
          const idx = byName.get(nrm(it.person_name));
          const e = idx >= 0 ? p.emps[idx] : null,
            cur = e ? (e.a || {})[it.date] || "" : "";
          const other = it.site && !pn.includes(nrm(it.site));
          let stText,
            cls = "",
            can = true,
            pick = false;
          if (!e) {
            stText = "Belum ada di proyek ini";
            cls = "warn";
            can = false;
          } else if (cur === "H") {
            stText = "Sudah hadir";
            can = false;
          } else if (cur) {
            stText = "Status lain (" + cur + ")";
            cls = "warn";
          } else {
            stText = other ? "Site lain: " + it.site : "Baru";
            cls = other ? "warn" : "ok";
            pick = !other && !it.flags.length;
          }
          return Object.assign({}, it, { idx, cur, stText, cls, can, pick });
        });
      if (S.cur === pid) V.pull = { pid, rows };
    } catch (e) {
      V.pull = { pid, err: e.message };
    }
    render();
  }
  function applyPull() {
    const p = P(),
      Pl = V.pull;
    if (!p || !Pl || !Pl.rows) return;
    const pick = Pl.rows.filter((r) => r.pick && r.can && r.idx >= 0);
    if (!pick.length) return;
    const ch = [];
    for (const r of pick) {
      const e = p.emps[r.idx];
      e.a = e.a || {};
      ch.push({ n: e.n, d: r.date, old: e.a[r.date] === undefined ? null : e.a[r.date] });
      e.a[r.date] = "H";
    }
    const id = "pl" + Date.now().toString(36);
    S.v47pull = (S.v47pull || []).concat([{ id, pid: S.cur, at: new Date().toISOString(), ch }]).slice(-60);
    try {
      aud("Ambil dari Dokumentasi Shelter: " + ch.length + " hadir diterapkan");
    } catch (e) {}
    save();
    V.pull = null;
    render();
    toast(ch.length + " absensi dari Dokumentasi Shelter diterapkan.", true);
    apiJ("/api/v1/shelter/module-pull-log", {
      method: "POST",
      body: JSON.stringify({
        module: "jnt",
        project: p.name,
        project_label: "SCM PROJECT",
        month: p.start.slice(0, 7),
        count: ch.length,
        pull_id: id,
      }),
    }).catch(() => {});
  }
  function undoPull(id) {
    const h = (S.v47pull || []).find((x) => x.id === id);
    if (!h || h.undone) return;
    const p = S.ps[h.pid];
    if (!p) return;
    for (const c of h.ch) {
      const e = p.emps.find((x) => x.n === c.n);
      if (!e) continue;
      e.a = e.a || {};
      if (c.old == null) delete e.a[c.d];
      else e.a[c.d] = c.old;
    }
    h.undone = new Date().toISOString();
    try {
      aud("Batalkan penerapan Dokumentasi Shelter (" + h.ch.length + " data)");
    } catch (e) {}
    save();
    render();
    toast("Penerapan dibatalkan.", true);
    apiJ("/api/v1/shelter/module-pull-log", {
      method: "POST",
      body: JSON.stringify({ module: "jnt", undo: true, project: p.name, month: p.start.slice(0, 7), count: h.ch.length, pull_id: id }),
    }).catch(() => {});
  }
  let sumSig = "",
    sumT = null;
  let nmCache = { sig: "", set: new Set() };
  async function unknownSet(names) {
    const sig = names.join("|");
    if (nmCache.sig === sig) return nmCache.set;
    try {
      const r = await apiJ("/api/v1/shelter/module-names-check", { method: "POST", body: JSON.stringify({ names }) });
      nmCache = { sig, set: new Set(r.unknown || []) };
    } catch (e) {
      return new Set();
    }
    return nmCache.set;
  }
  async function postSummary() {
    try {
      if (!S || !S.ps) return;
      const td = new Date().toISOString().slice(0, 10),
        wk = (d) => new Date(d + "T00:00:00Z").getUTCDay();
      const live = Object.values(S.ps).filter((p) => !isArc(p)),
        unk = await unknownSet([...new Set(live.flatMap((p) => p.emps.map((e) => e.n)).filter(Boolean))].sort());
      const items = Object.entries(S.ps).map(([k, p]) => {
        let v = { up: 0, tot: 0, bp: 0, mf: 0 };
        try {
          v = inv(p);
        } catch (e) {}
        let h = 0;
        try {
          h = p.emps.reduce((a, e) => a + (inGrp(p, e) ? hadirS(p, e) : 0), 0);
        } catch (e) {}
        /* V57: angka kesehatan proyek untuk menu Peringatan (tanpa nama/NIK/rekening) */
        let miss = 0,
          rekBad = 0,
          un = 0;
        try {
          const fl = new Set();
          p.emps.forEach((e) => Object.keys(e.a || {}).forEach((d) => fl.add(d)));
          miss = days(p).filter((d) => d <= td && !fl.has(d) && wk(d)).length;
          const worked = p.emps.filter((e) => Object.values(e.a || {}).some((x) => x === "H"));
          rekBad = worked.filter(
            (e) => !String(e.rek || "").trim() || !String(e.bank || "").trim() || !String(e.pemilik || "").trim(),
          ).length;
          un = isArc(p) ? 0 : p.emps.filter((e) => unk.has(e.n)).length;
        } catch (e) {}
        return {
          key: k,
          name: p.name,
          period: String(p.start || "").slice(0, 7),
          group: "SCM PROJECT",
          site: p.name,
          start: p.start,
          end: p.end,
          archived: isArc(p),
          hc: p.emps.length,
          hadir: h,
          upah: Math.round(v.up || 0),
          bpjs: Math.round(v.bp || 0),
          mf: Math.round(v.mf || 0),
          tagihan: Math.round(v.tot || 0),
          days_missing: miss,
          rek_bad: rekBad,
          unknown_names: un,
          inv_no: p.invNo || "",
        };
      });
      const sig = JSON.stringify(items);
      if (sig === sumSig) return;
      sumSig = sig;
      apiJ("/api/v1/shelter/module-summary", { method: "POST", body: JSON.stringify({ module: "jnt", replace: true, items }) }).catch(
        () => {
          sumSig = "";
        },
      );
    } catch (e) {}
  }
  const _r0 = render0;
  render0 = function () {
    _r0();
    try {
      decorate();
    } catch (e) {
      console.warn("V47 SCM", e);
    }
    clearTimeout(sumT);
    sumT = setTimeout(postSummary, 4000);
  };
  function decorate() {
    const p = P();
    app.classList.toggle("arc-lock", !!(p && !fx && isArc(p) && !V.unlock.has(S.cur)));
    if (!p || fx) return;
    const sp = app.querySelector(".bar .sp");
    if (sp && !sp.querySelector('[data-v47="edit"]'))
      sp.insertAdjacentHTML(
        "afterbegin",
        '<button data-v47="edit" title="Ubah nama, perusahaan, tarif, dan parameter proyek">✎ Edit proyek</button>',
      );
    const sel = app.querySelector("#sel");
    if (sel)
      [...sel.options].forEach((o) => {
        const q = S.ps[o.value];
        if (isArc(q) && !/\(arsip\)$/.test(o.text)) o.text += " (arsip)";
      });
    const tabs = app.querySelector(".tabs");
    if (tabs) tabs.insertAdjacentHTML("beforebegin", arcBanner(p));
    if (
      S.tab === "abs" &&
      (function () {
        try {
          return !!(window.parent && window.parent.SHELTER_MENU);
        } catch (e) {
          return false;
        }
      })()
    ) {
      const kp = app.querySelector(".w .kp");
      if (kp) kp.insertAdjacentHTML("afterend", pullCard(p));
    }
  }
  document.addEventListener(
    "click",
    async (ev) => {
      const b = ev.target.closest("[data-v47]");
      if (!b) return;
      ev.stopPropagation();
      const a = b.dataset.v47;
      try {
        if (a === "edit") {
          S.tab = "set";
          render();
          setTimeout(() => {
            const i = document.querySelector('[data-p="name"]');
            if (i) {
              i.scrollIntoView({ block: "center" });
              i.focus();
            }
          }, 40);
          toast("Ubah parameter proyek di sini. Periode diubah lewat tombol tanggal di bagian atas.", true);
        } else if (a === "arc") {
          V.arcFor = S.cur;
          render();
          setTimeout(() => {
            const i = document.getElementById("v47arcNote");
            if (i) i.focus();
          }, 30);
        } else if (a === "arcx") {
          V.arcFor = null;
          render();
        } else if (a === "arclock") {
          V.unlock.delete(S.cur);
          render();
        } else if (a === "arcok") {
          const note = (document.getElementById("v47arcNote").value || "").trim();
          if (!note) return toast("Keterangan perubahan arsip wajib diisi.", 0);
          const p = P();
          await apiJ("/api/v1/shelter/module-archive-log", {
            method: "POST",
            body: JSON.stringify({ module: "jnt", project: p.name, month: p.start.slice(0, 7), note }),
          });
          S.v47arc = (S.v47arc || []).concat([{ pid: S.cur, at: new Date().toISOString(), note }]).slice(-80);
          try {
            aud("Buka arsip " + p.name + ": " + note);
          } catch (e) {}
          V.unlock.add(S.cur);
          V.arcFor = null;
          persist();
          render();
          toast("Arsip dibuka. Keterangan tercatat di Log Aktivitas.", true);
        } else if (a === "load") await loadPull();
        else if (a === "close") {
          V.pull = null;
          render();
        } else if (a === "apply") applyPull();
        else if (a === "undo") undoPull(b.dataset.id);
      } catch (e) {
        toast("Gagal: " + ((e && e.message) || e), 0);
      }
    },
    true,
  );
  document.addEventListener(
    "change",
    (ev) => {
      const b = ev.target.closest("[data-v47c]");
      if (!b || !V.pull || !V.pull.rows) return;
      ev.stopPropagation();
      const k = b.dataset.v47c;
      if (k === "all")
        V.pull.rows.forEach((r) => {
          if (r.can) r.pick = b.checked;
        });
      else {
        const r = V.pull.rows[+k];
        if (r) r.pick = b.checked;
      }
      render();
    },
    true,
  );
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

/* V57: slip gaji, file transfer bank, registri invoice (SCM) */
function pkMeta(p) {
  const sc = RG(p) === "h1" ? " (1–15)" : RG(p) === "h2" ? " (16–akhir)" : "";
  return {
    module: "jnt",
    company: p.co || "PT. SHELTER INDONESIA GEMILANG",
    project: p.name,
    periode: fmtD(p.start) + " – " + fmtD(p.end) + sc,
    file: p.name + "-" + p.start,
    ket: ("GAJI " + bulan(p)).toUpperCase().slice(0, 40),
    signer: (SEED && SEED.buat) || "",
  };
}
function pkRows(p) {
  return p.emps
    .filter((e) => inGrp(p, e))
    .map((e) => {
      const c = calc(p, e);
      if (!c.h && !c.up) return null;
      const base = c.rate * c.h,
        lem = adj(p, e, "lem"),
        pot = adj(p, e, "pot"),
        den = adj(p, e, "den");
      const auto = base + lem - c.pa - c.pt - pot - den,
        man = Math.round(c.up - auto);
      return {
        nama: e.n,
        jabatan: e.div || "PROCESSING",
        hadir: c.h,
        pendapatan: [[`Upah ${c.h} hari × Rp ${rp(c.rate)}`, base], ["Lembur", lem], ...(man > 0 ? [["Penyesuaian manual", man]] : [])],
        potongan: [
          [`Pulang cepat (${c.jk} jam)`, c.pa],
          [`Telat (${c.tm} menit)`, c.pt],
          ["Potongan lain", pot],
          ["Denda", den],
          ...(man < 0 ? [["Penyesuaian manual", -man]] : []),
        ],
        total: c.up,
        bank: e.bank,
        rek: e.rek,
        pemilik: e.pemilik,
        hp: e.hp || "",
      };
    })
    .filter(Boolean);
}
function pkDecorate() {
  const p = P();
  if (!p || fx || !window.PK) return;
  if (S.tab === "pay" && !app.querySelector(".pk-bar")) {
    const h = [...app.querySelectorAll(".card h2")].find((x) => /Payroll/.test(x.textContent));
    if (h)
      h.insertAdjacentHTML(
        "afterend",
        '<div class="pk-bar"><button data-pk="slip">🧾 Slip gaji (PDF / WhatsApp)</button><button data-pk="bank">🏦 File transfer bank</button><button data-pk="match">🔄 Cocokkan rekening dengan Master Data</button></div>',
      );
  }
  if (S.tab === "inv" && !app.querySelector("#pkInv")) {
    const w = app.querySelector(".w");
    if (!w) return;
    w.insertAdjacentHTML("beforeend", '<div id="pkInv"></div>');
    const v = inv(p),
      part = GR(p) === "all" && RG(p) === "all" ? "" : GR(p) + "-" + RG(p);
    PK.invoiceCard(document.getElementById("pkInv"), {
      module: "jnt",
      project_key: S.cur,
      project_name: p.name,
      site: p.name,
      period: String(p.start).slice(0, 7),
      client: p.client || "",
      company: p.co,
      periode: fmtD(p.start) + " – " + fmtD(p.end),
      signer: (SEED && SEED.dir) || "",
      pay_note: p.payNote || p.pay || "",
      parts: [
        {
          part,
          label: "Invoice " + p.name + (part ? " · " + part : ""),
          amount: Math.round(v.tot),
          lines: [
            [descOf(p), v.up],
            ["BPJS Ketenagakerjaan Processing (JKK & JKM)", v.bp],
            ["Management Fee " + p.mf + "%", v.mf],
          ],
          totals: [
            ["Subtotal", v.sub],
            ["DPP (11/12)", v.dpp],
            ["PPN " + p.ppn + "%", v.ppn],
            ["PPh 23", v.pph],
            ["Total tagihan", v.tot],
          ],
        },
      ],
      onIssued: (inv1) => {
        if (!part && inv1 && inv1.number && p.invNo !== inv1.number) {
          p.invNo = inv1.number;
          if (!p.invDate) p.invDate = fmtD(inv1.issued_at);
          save();
          render();
        }
      },
    });
  }
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-pk]");
  if (!b || !window.PK) return;
  const p = P();
  if (!p) return;
  if (b.dataset.pk === "slip") PK.slips(pkMeta(p), pkRows(p));
  else if (b.dataset.pk === "bank") PK.bankFile(pkMeta(p), pkRows(p));
  else if (b.dataset.pk === "match") {
    const list = p.emps.filter((e) => inGrp(p, e));
    PK.bankMatch(
      list.map((e, i) => ({ key: String(i), name: e.n, nik: e.nik || "", site: p.name, bank: e.bank, rek: e.rek, pemilik: e.pemilik })),
      async (picks) => {
        picks.forEach((x) => {
          const e = list[+x.key];
          if (!e) return;
          e.bank = x.bank;
          e.rek = x.rek;
          if (x.pemilik) e.pemilik = x.pemilik;
        });
        aud(`Rekening ${picks.length} karyawan diambil dari Master Data (${p.name})`);
        save();
        render();
      },
    );
  }
});
{
  const _r1 = render0;
  render0 = function () {
    _r1();
    try {
      pkDecorate();
    } catch (e) {
      console.warn("V57 PK", e);
    }
    try {
      ocrMount();
    } catch (e) {
      console.warn("V60 OCR", e);
    }
    try {
      waMount();
    } catch (e) {
      console.warn("V62 WA", e);
    }
  };
}

/* ===== V60: tab "Absen OCR" (Tesseract lokal) — komponen bersama assets/v60-ocr.js ===== */
function vOcr(p) {
  return `<div id="aoHost">${window.v60AbsenOcr ? "" : '<div class="card"><p class="bad">Komponen Absen OCR belum dimuat. Muat ulang halaman (Ctrl+Shift+R).</p></div>'}</div>`;
}
function ocrTelat(s) {
  const t = String(s || "").trim().toUpperCase().replace(/\s+/g, "");
  let m = t.match(/^(\d+)[:.](\d{2})$/);
  if (m) return Math.min(600, +m[1] * 60 + +m[2]);
  m = t.match(/^(\d{1,3})(MENIT|MNT|M)?$/);
  return m ? Math.min(600, +m[1]) : 0;
}
function ocrAdapter(p) {
  const nk = (v) => String(v || "").toUpperCase().replace(/[^A-Z ]+/g, "").replace(/\s+/g, " ").trim();
  return {
    key: "scm:" + S.cur,
    module: "scm",
    scope: String(S.cur || ""),
    site: String(p.name || ""),
    allowNew: true,
    roster: () =>
      p.emps
        .map((e, i) => ({ id: "i:" + i, nama: e.n, tw: e.tw, nik: e.nik || "", tipe: e.div === "PHL" ? "PHL" : "Reguler" }))
        .filter((x) => !x.tw)
        .map((x) => ({ id: x.id, nama: x.nama, nik: x.nik, tipe: x.tipe })),
    dateError: (d) =>
      days(p).includes(d)
        ? ""
        : `Tanggal ${fmtD(d)} di luar periode proyek ${p.name} (${fmtD(p.start)} – ${fmtD(p.end)}). Perbaiki tanggal, atau ubah periode proyek lebih dulu.`,
    apply: async (d, rows) => {
      if (!days(p).includes(d)) throw new Error("Tanggal di luar periode proyek.");
      let written = 0;
      const skipped = [],
        seen = new Set();
      rows.forEach((r) => {
        const nama = r.nama || "(tanpa nama)";
        if (!r.status) return skipped.push({ nama, why: "tanpa status" });
        let e = null;
        if (r.karyawan_id === "__new") {
          if (!r.nama) return skipped.push({ nama, why: "tanpa nama" });
          const phl = r.tipe_baru ? r.tipe_baru === "PHL" : /^PHL/.test(r.jenis || "");
          const nik = /^\d{16}$/.test(String(r.nik_baru || "")) ? String(r.nik_baru) : "";
          e = p.emps.find((x) => nk(x.n) === nk(r.nama));
          if (!e) {
            e = { n: r.nama.toUpperCase(), div: phl ? "PHL" : "PROCESSING", a: {}, q: {}, j: {}, k: {}, t: {}, rate: "", lem: 0, pot: 0, den: 0, rek: "", bank: "", pemilik: "", bp: !phl };
            if (nik) e.nik = nik;
            p.emps.push(e);
          } else if (nik && !e.nik) e.nik = nik;
        } else if (/^i:\d+$/.test(r.karyawan_id || "")) {
          e = p.emps[+r.karyawan_id.slice(2)];
          if (!e || (r.nama_match && nk(e.n) !== nk(r.nama_match))) return skipped.push({ nama, why: "daftar karyawan berubah, pilih ulang" });
        } else return skipped.push({ nama, why: "karyawan belum dipilih" });
        if (seen.has(e)) skipped.push({ nama, why: "karyawan ganda di gambar (yang terakhir dipakai)" });
        seen.add(e);
        e.a = e.a || {};
        e.q = e.q || {};
        e.t = e.t || {};
        e.k = e.k || {};
        e.a[d] = r.status;
        delete e.q[d];
        if (!r.keep_extra) {
          /* V62: Absen WA hanya menandai hadir; telat & keterangan hari itu tidak diubah */
          const tm = ocrTelat(r.telat);
          if (tm > 0) e.t[d] = tm;
          else delete e.t[d];
          if (r.keterangan) e.k[d] = r.keterangan;
          else delete e.k[d];
        }
        written++;
      });
      if (written) {
        aud(`${rows.some((r) => r.keep_extra) ? "Absen WA" : "Absen OCR"}: ${written} baris ${fmtD(d)} (${p.name})`);
        save();
        render();
      }
      return { written, skipped, notes: written ? ["Ctrl+Z membatalkan penulisan ini."] : [] };
    },
  };
}
/* ===== V62: tab "Absen WA" (extension WhatsApp) — komponen bersama assets/v62-wa.js ===== */
function vWa(p) {
  return `<div id="awHost">${window.v62AbsenWa ? "" : '<div class="card"><p class="bad">Komponen Absen WA belum dimuat. Muat ulang halaman (Ctrl+Shift+R).</p></div>'}</div>`;
}
function waMount() {
  if (!S || S.tab !== "wa" || fx) return;
  const p = P(),
    host = app.querySelector("#awHost");
  if (p && host && window.v62AbsenWa)
    window.v62AbsenWa.mount(host, { ...ocrAdapter(p), key: "wa:scm:" + S.cur, start: String(p.start || ""), end: String(p.end || ""), title: p.name });
}
function ocrMount() {
  if (!S || S.tab !== "ocr" || fx) return;
  const p = P(),
    host = app.querySelector("#aoHost");
  if (p && host && window.v60AbsenOcr) window.v60AbsenOcr.mount(host, ocrAdapter(p));
}

;
/* ===== V58 (B5): antrean "Perlu dicek" hasil baca foto ===== */
function qCands(p, nm) {
  return p.emps
    .map((e) => [e.n, sim(e.n, nm)])
    .filter((x) => x[1] >= 0.5)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map((x) => x[0]);
}
function qAdd(p, d, b, nm, phl, file, cands) {
  p.rq = p.rq || [];
  const key = d + "|" + nk(nm);
  const old = p.rq.find((x) => x.d + "|" + nk(x.n) === key);
  const it = { id: old ? old.id : "q" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), d, n: String(nm).toUpperCase(), st: b.status,
    jk: b.jk, tm: b.tm, rs: !!b.rs, phl: !!phl, file: file || "", c: cands || [], t: Date.now() };
  if (old) Object.assign(old, it);
  else p.rq.push(it);
  if (p.rq.length > 500) p.rq.splice(0, p.rq.length - 500);
}
function qApply(p, id, target) {
  const i = (p.rq || []).findIndex((x) => x.id === id);
  if (i < 0) return;
  const it = p.rq[i];
  let e;
  if (target === "__new") {
    e = { n: it.n, div: it.phl ? "PHL" : "PROCESSING", a: {}, q: {}, j: {}, k: {}, t: {}, rate: "", lem: 0, pot: 0, den: 0, rek: "", bank: "", pemilik: "", bp: !it.phl };
    p.emps.push(e);
  } else e = p.emps.find((x) => x.n === target);
  if (!e) return toast("Karyawan tujuan tidak ditemukan.", 0);
  e.a = e.a || {};
  e.q = e.q || {};
  e.j = e.j || {};
  e.t = e.t || {};
  if (it.st) {
    e.a[it.d] = it.st;
    e.q[it.d] = 2;
  }
  if (it.jk > 0) e.j[it.d] = it.jk;
  if (it.tm > 0) e.t[it.d] = it.tm;
  if (it.rs && (!e.rs || it.d < e.rs)) e.rs = it.d;
  p.rq.splice(i, 1);
  aud(`Perlu dicek: ${it.n} ${fmtD(it.d)} → ${target === "__new" ? "karyawan baru" : e.n}`);
  save();
  render();
}
function qCard(p) {
  const L = p.rq || [];
  if (!L.length) return "";
  const opts = (it) =>
    `<option value="">— pilih karyawan —</option>${it.c.map((n) => `<option value="${esc(n)}" selected>${esc(n)} (mirip)</option>`).join("")}${p.emps
      .filter((e) => !it.c.includes(e.n))
      .map((e) => `<option value="${esc(e.n)}">${esc(e.n)}</option>`)
      .join("")}<option value="__new">+ Tambah sebagai karyawan baru${it.phl ? " (PHL)" : ""}</option>`;
  return `<div class="card rq-card" id="rqCard"><h2>Perlu dicek <span class="chip warn">${L.length}</span></h2><p class="m">Nama hasil baca foto yang tidak cocok atau hanya mirip dengan karyawan proyek. Pilih orangnya lalu <b>Terapkan</b>, atau tambahkan sebagai karyawan baru. Absensinya baru tercatat setelah diterapkan.</p>
  <div class="tw"><table class="t"><thead><tr><th>Tanggal</th><th>Nama terbaca</th><th>Status</th><th>Cocokkan dengan</th><th></th></tr></thead><tbody>${L.slice()
    .sort((a, b) => a.d.localeCompare(b.d))
    .map(
      (it) =>
        `<tr><td>${fmtD(it.d)}</td><td><b>${esc(it.n)}</b>${it.phl ? ' <span class="chip">PHL</span>' : ""}${it.file ? `<br><small class="m">${esc(it.file)}</small>` : ""}</td><td>${esc(it.st || "-")}${it.jk ? ` · kurang ${it.jk} jam` : ""}${it.tm ? ` · telat ${it.tm} mnt` : ""}</td><td><select data-rqsel="${it.id}">${opts(it)}</select></td><td style="white-space:nowrap"><button class="p" data-rqok="${it.id}">Terapkan</button> <button data-rqdrop="${it.id}">Abaikan</button></td></tr>`,
    )
    .join("")}</tbody></table></div></div>`;
}
document.addEventListener("click", (ev) => {
  const ok = ev.target.closest("[data-rqok]"),
    drop = ev.target.closest("[data-rqdrop]");
  if (!ok && !drop) return;
  const p = P();
  if (!p) return;
  if (ok) {
    const sel = document.querySelector(`[data-rqsel="${ok.dataset.rqok}"]`);
    if (!sel || !sel.value) return toast("Pilih karyawan yang cocok dulu.", 0);
    qApply(p, ok.dataset.rqok, sel.value);
  } else {
    p.rq = (p.rq || []).filter((x) => x.id !== drop.dataset.rqdrop);
    aud("Perlu dicek: 1 nama diabaikan");
    save();
    render();
  }
});
{
  const _r2 = render0;
  render0 = function () {
    _r2();
    try {
      const p = P();
      if (p && S.tab === "abs" && !fx && (p.rq || []).length && !document.getElementById("rqCard")) {
        const lg = document.getElementById("lg");
        const card = lg && lg.closest(".card");
        if (card) card.insertAdjacentHTML("afterend", qCard(p));
      }
    } catch (e) {
      console.warn("V58 RQ", e);
    }
  };
}

;
/* ===== V58 (B6): karyawan Resign/Blacklist tidak diikutkan ke proyek periode baru ===== */
async function b6Filter(ids) {
  const msgs = [];
  let total = 0;
  for (const id of ids || []) {
    const p = S.ps[id];
    if (!p) continue;
    const drop = new Map();
    const pv = Object.values(S.ps)
      .filter((x) => x !== p && x.key === p.key && x.start < p.start)
      .sort((a, b) => b.start.localeCompare(a.start))[0];
    if (pv)
      pv.emps.forEach((o) => {
        if (o.rs && o.rs <= p.start) drop.set(nk(o.n), "resign " + fmtD(o.rs));
        else if (o.ms && (!o.msAt || o.msAt <= p.start)) drop.set(nk(o.n), o.ms + " di Master Data");
      });
    try {
      const r = await fetch("/api/v1/shelter/module-names-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ site: p.name, names: p.emps.map((e) => e.n) }),
      });
      if (r.ok)
        Object.entries((await r.json()).items || {}).forEach(([n, x]) => {
          if (!x.at || x.at <= p.end) drop.set(nk(n), x.status + " di Master Data");
        });
    } catch (e) {}
    const gone = p.emps.filter((e) => drop.has(nk(e.n)));
    if (!gone.length) continue;
    p.emps = p.emps.filter((e) => !drop.has(nk(e.n)));
    total += gone.length;
    msgs.push(`${p.name}: ${gone.map((e) => `${e.n} (${drop.get(nk(e.n))})`).join(", ")}`);
  }
  if (total) {
    aud("Tidak diikutkan ke periode baru — " + msgs.join("; "));
    save();
    render();
    toast(`${total} karyawan Resign/Blacklist tidak diikutkan ke periode baru. Rinciannya ada di Catatan aktivitas.`);
  }
}

;
/* ===== V58 (C3): isi tabel absensi dengan keyboard =====
   Klik satu kotak lalu ketik H / S / I / A (atau Delete untuk mengosongkan); panah ← → ↑ ↓ untuk pindah kotak, Enter membuka pilihan lengkap. */
(function () {
  let cur = null;
  const cells = () => [...document.querySelectorAll("table.g td.c[data-d]")];
  function focusCell(td) {
    if (!td) return;
    if (cur) cur.classList.remove("kfocus");
    cur = td;
    td.classList.add("kfocus");
    td.focus({ preventScroll: false });
  }
  document.addEventListener("click", (e) => {
    const td = e.target.closest && e.target.closest("table.g td.c[data-d]");
    if (td) focusCell(td);
  });
  document.addEventListener("keydown", (e) => {
    const td = e.target && e.target.closest && e.target.closest("table.g td.c[data-d]");
    if (!td || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    const move = (dr, dc) => {
      const tr = td.parentElement,
        rows = [...tr.parentElement.children],
        r = rows.indexOf(tr),
        cs = [...tr.querySelectorAll("td.c[data-d]")],
        c = cs.indexOf(td);
      if (dc) return focusCell(cs[c + dc]);
      const nr = rows[r + dr];
      if (nr) focusCell([...nr.querySelectorAll("td.c[data-d]")][c]);
    };
    const put = (v) => {
      if (td.classList.contains("sR") || td.classList.contains("rsd")) return;
      const i = td.dataset.i,
        d = td.dataset.d;
      palT = td;
      setCell(v);
      const n = document.querySelector(`table.g td.c[data-i="${i}"][data-d="${d}"]`);
      const cs = n ? [...n.parentElement.querySelectorAll("td.c[data-d]")] : [];
      focusCell(cs[cs.indexOf(n) + 1] || n);
    };
    if (/^[hsia]$/i.test(k)) {
      e.preventDefault();
      closePal();
      put(k.toUpperCase());
    } else if (k === "Delete" || k === "Backspace") {
      e.preventDefault();
      closePal();
      put("");
    } else if (k === "ArrowRight") (e.preventDefault(), closePal(), move(0, 1));
    else if (k === "ArrowLeft") (e.preventDefault(), closePal(), move(0, -1));
    else if (k === "ArrowDown") (e.preventDefault(), closePal(), move(1, 0));
    else if (k === "ArrowUp") (e.preventDefault(), closePal(), move(-1, 0));
    else if (k === "Enter") (e.preventDefault(), openPal(td));
  });
})();

  }
};
