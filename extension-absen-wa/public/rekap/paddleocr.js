// PaddleOCR (PP-OCRv4) murni JavaScript di atas ONNX Runtime — dipakai halaman offscreen fitur Rekap Permintaan.
// Alur sama dengan PaddleOCR asli: deteksi teks (DB) -> potong kotak -> pengenalan teks (CTC) -> kata + posisi.
// Tidak memakai canvas/DOM supaya hasilnya sama persis di browser dan di Node (untuk pengujian).
//
//   const ocr = await WAPaddleOCR.create({ ort, det: <ArrayBuffer|path>, rec: <ArrayBuffer|path>, dict: '<isi ppocr_keys_v1.txt>' });
//   const r = await ocr.recognize({ data: Uint8ClampedArray RGBA, width, height });
//   r.words = [{ text, bbox: {x0,y0,x1,y1}, score }]   (koordinat piksel gambar asli)
//   r.lines = [{ text, bbox }]; r.text = semua baris digabung '\n'
(function (root) {
  'use strict';

  const DEFAULTS = {
    detMaxSide: 1600,     // sisi terpanjang gambar untuk deteksi (lebih besar = teks kecil lebih terbaca, lebih lambat)
    detMinSide: 1100,     // gambar kecil diperbesar dulu supaya angka kecil di tabel terdeteksi
    detThresh: 0.3,       // ambang peta probabilitas teks (DB)
    boxThresh: 0.55,      // rata-rata skor minimal satu kotak
    unclipRatio: 1.6,     // pelebaran kotak (DB "unclip")
    minBoxSide: 3,
    recHeight: 48,
    recMinWidth: 320, // lebar minimal masukan pengenal (seperti rec_image_shape 3,48,320)
    recBatch: 16,         // jumlah kotak per sekali jalan model pengenal
    recMaxWidth: 3200,
    dropScore: 0.5,       // buang hasil pengenalan dengan keyakinan rata-rata di bawah ini
  };

  // ---------- Gambar ----------
  // Ubah ukuran RGBA (bilinear). Mengembalikan {data, width, height} RGBA.
  function resize(src, w, h) {
    const sw = src.width, sh = src.height, s = src.data;
    const out = new Uint8ClampedArray(w * h * 4);
    const fx = sw / w, fy = sh / h;
    for (let y = 0; y < h; y++) {
      let sy = (y + 0.5) * fy - 0.5; if (sy < 0) sy = 0;
      const y0 = Math.min(sh - 1, Math.floor(sy)), y1 = Math.min(sh - 1, y0 + 1), wy = sy - y0;
      for (let x = 0; x < w; x++) {
        let sx = (x + 0.5) * fx - 0.5; if (sx < 0) sx = 0;
        const x0 = Math.min(sw - 1, Math.floor(sx)), x1 = Math.min(sw - 1, x0 + 1), wx = sx - x0;
        const a = (y0 * sw + x0) * 4, b = (y0 * sw + x1) * 4, c = (y1 * sw + x0) * 4, d = (y1 * sw + x1) * 4;
        const o = (y * w + x) * 4;
        for (let k = 0; k < 3; k++) {
          const top = s[a + k] + (s[b + k] - s[a + k]) * wx;
          const bot = s[c + k] + (s[d + k] - s[c + k]) * wx;
          out[o + k] = top + (bot - top) * wy;
        }
        out[o + 3] = 255;
      }
    }
    return { data: out, width: w, height: h };
  }

  // Potong area (x0,y0,x1,y1 dalam piksel sumber, boleh pecahan) lalu ubah ke ukuran w x h (bilinear).
  function cropResize(src, x0, y0, x1, y1, w, h) {
    const sw = src.width, sh = src.height, s = src.data;
    const out = new Uint8ClampedArray(w * h * 4);
    const fx = (x1 - x0) / w, fy = (y1 - y0) / h;
    for (let y = 0; y < h; y++) {
      let sy = y0 + (y + 0.5) * fy - 0.5; sy = Math.max(0, Math.min(sh - 1, sy));
      const ya = Math.floor(sy), yb = Math.min(sh - 1, ya + 1), wy = sy - ya;
      for (let x = 0; x < w; x++) {
        let sx = x0 + (x + 0.5) * fx - 0.5; sx = Math.max(0, Math.min(sw - 1, sx));
        const xa = Math.floor(sx), xb = Math.min(sw - 1, xa + 1), wx = sx - xa;
        const a = (ya * sw + xa) * 4, b = (ya * sw + xb) * 4, c = (yb * sw + xa) * 4, d = (yb * sw + xb) * 4;
        const o = (y * w + x) * 4;
        for (let k = 0; k < 3; k++) {
          const top = s[a + k] + (s[b + k] - s[a + k]) * wx;
          const bot = s[c + k] + (s[d + k] - s[c + k]) * wx;
          out[o + k] = top + (bot - top) * wy;
        }
        out[o + 3] = 255;
      }
    }
    return { data: out, width: w, height: h };
  }

  // ---------- Deteksi (DB) ----------
  function detSize(w, h, o) {
    let scale = 1;
    const maxSide = Math.max(w, h);
    if (maxSide > o.detMaxSide) scale = o.detMaxSide / maxSide;
    else if (maxSide < o.detMinSide) scale = Math.min(2, o.detMinSide / maxSide);
    const rw = Math.max(32, Math.round((w * scale) / 32) * 32);
    const rh = Math.max(32, Math.round((h * scale) / 32) * 32);
    return { rw, rh };
  }

  // RGBA -> tensor NCHW, urutan kanal BGR seperti PaddleOCR (cv2), mean/std ImageNet.
  function detInput(img) {
    const { width: w, height: h, data } = img;
    const n = w * h, t = new Float32Array(3 * n);
    const mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225];
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      t[i] = (data[p + 2] / 255 - mean[0]) / std[0];         // B
      t[n + i] = (data[p + 1] / 255 - mean[1]) / std[1];     // G
      t[2 * n + i] = (data[p] / 255 - mean[2]) / std[2];     // R
    }
    return t;
  }

  // Peta probabilitas -> kotak teks (komponen terhubung, kotak sejajar sumbu — cocok untuk tangkapan layar/tabel).
  function dbBoxes(prob, w, h, o) {
    const n = w * h;
    const lab = new Int32Array(n);
    const boxes = [];
    const stack = new Int32Array(n);
    let next = 0;
    for (let start = 0; start < n; start++) {
      if (lab[start] || prob[start] <= o.detThresh) continue;
      next++;
      let sp = 0; stack[sp++] = start; lab[start] = next;
      let x0 = w, y0 = h, x1 = -1, y1 = -1, cnt = 0;
      while (sp) {
        const i = stack[--sp];
        const x = i % w, y = (i - x) / w;
        cnt++;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x > 0) { const j = i - 1; if (!lab[j] && prob[j] > o.detThresh) { lab[j] = next; stack[sp++] = j; } }
        if (x < w - 1) { const j = i + 1; if (!lab[j] && prob[j] > o.detThresh) { lab[j] = next; stack[sp++] = j; } }
        if (y > 0) { const j = i - w; if (!lab[j] && prob[j] > o.detThresh) { lab[j] = next; stack[sp++] = j; } }
        if (y < h - 1) { const j = i + w; if (!lab[j] && prob[j] > o.detThresh) { lab[j] = next; stack[sp++] = j; } }
      }
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      if (Math.min(bw, bh) < o.minBoxSide || cnt < 6) continue;
      // skor kotak = rata-rata probabilitas di dalam kotak (seperti box_score_fast)
      let sum = 0;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) sum += prob[y * w + x];
      const score = sum / (bw * bh);
      if (score < o.boxThresh) continue;
      // unclip: perlebar sejauh area*ratio/keliling
      const d = (bw * bh * o.unclipRatio) / (2 * (bw + bh));
      const bx0 = Math.max(0, x0 - d), by0 = Math.max(0, y0 - d);
      const bx1 = Math.min(w, x1 + 1 + d), by1 = Math.min(h, y1 + 1 + d);
      if (Math.min(bx1 - bx0, by1 - by0) < o.minBoxSide + 2) continue;
      boxes.push({ x0: bx0, y0: by0, x1: bx1, y1: by1, score });
      if (boxes.length >= 2000) break;
    }
    return boxes;
  }

  // ---------- Pengenalan (CTC) ----------
  function recInput(img) {
    const { width: w, height: h, data } = img;
    const n = w * h, t = new Float32Array(3 * n);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      t[i] = (data[p + 2] / 255 - 0.5) / 0.5;
      t[n + i] = (data[p + 1] / 255 - 0.5) / 0.5;
      t[2 * n + i] = (data[p] / 255 - 0.5) / 0.5;
    }
    return t;
  }

  // Dekode CTC rakus + posisi tiap karakter (indeks langkah waktu) untuk memecah kotak menjadi kata.
  function ctcDecode(probs, T, C, dict) {
    const chars = [];
    let prev = -1;
    for (let t = 0; t < T; t++) {
      let best = 0, bp = -1;
      const off = t * C;
      for (let c = 0; c < C; c++) { const v = probs[off + c]; if (v > bp) { bp = v; best = c; } }
      if (best !== 0 && best !== prev) {
        const ch = dict[best - 1];
        if (ch !== undefined) chars.push({ ch, t0: t, t1: t, p: bp });
      } else if (best !== 0 && best === prev && chars.length) {
        const last = chars[chars.length - 1]; last.t1 = t; if (bp > last.p) last.p = bp;
      }
      prev = best;
    }
    return chars;
  }

  // Satu kotak -> kata-kata (dipisah spasi) dengan kotak masing-masing.
  function splitWords(chars, box, T, inputW, usedW) {
    const out = [];
    const bw = box.x1 - box.x0;
    const step = inputW / T;                    // lebar satu langkah waktu dalam piksel masukan
    const toX = (px) => box.x0 + (Math.min(px, usedW) / usedW) * bw;
    let cur = [];
    const flush = () => {
      if (!cur.length) return;
      const text = cur.map((c) => c.ch).join('');
      const p = cur.reduce((s, c) => s + c.p, 0) / cur.length;
      const a = toX(Math.max(0, cur[0].t0 * step - step)), b = toX((cur[cur.length - 1].t1 + 1) * step + step);
      out.push({ text, score: p, bbox: { x0: Math.max(box.x0, a), y0: box.y0, x1: Math.min(box.x1, b), y1: box.y1 } });
      cur = [];
    };
    chars.forEach((c) => { if (c.ch === ' ') flush(); else cur.push(c); });
    flush();
    if (out.length === 1) out[0].bbox = { x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1 }; // satu kata = kotak penuh
    return out;
  }

  function linesOf(items) {
    const ws = items.slice().sort((a, b) => (a.bbox.y0 + a.bbox.y1) - (b.bbox.y0 + b.bbox.y1));
    const lines = [];
    ws.forEach((w) => {
      const yc = (w.bbox.y0 + w.bbox.y1) / 2, hh = w.bbox.y1 - w.bbox.y0;
      const L = lines[lines.length - 1];
      if (L && Math.abs(yc - L.yc) <= Math.max(hh, L.h) * 0.5) { L.items.push(w); L.yc = (L.yc * (L.items.length - 1) + yc) / L.items.length; L.h = Math.max(L.h, hh); }
      else lines.push({ yc, h: hh, items: [w] });
    });
    return lines.map((L) => {
      L.items.sort((a, b) => a.bbox.x0 - b.bbox.x0);
      return {
        text: L.items.map((w) => w.text).join(' '),
        bbox: {
          x0: Math.min(...L.items.map((w) => w.bbox.x0)), y0: Math.min(...L.items.map((w) => w.bbox.y0)),
          x1: Math.max(...L.items.map((w) => w.bbox.x1)), y1: Math.max(...L.items.map((w) => w.bbox.y1)),
        },
      };
    });
  }

  function parseDict(text) {
    const d = String(text).replace(/\r/g, '').split('\n');
    while (d.length && d[d.length - 1] === '') d.pop();
    d.push(' '); // use_space_char
    return d;
  }

  async function create(opts) {
    const o = Object.assign({}, DEFAULTS, opts.options || {});
    const ort = opts.ort;
    const so = Object.assign({ graphOptimizationLevel: 'all' }, opts.sessionOptions || {});
    const det = await ort.InferenceSession.create(opts.det, so);
    const rec = await ort.InferenceSession.create(opts.rec, so);
    const dict = parseDict(opts.dict);
    const detIn = det.inputNames[0], detOut = det.outputNames[0];
    const recIn = rec.inputNames[0], recOut = rec.outputNames[0];

    async function detect(img) {
      const { rw, rh } = detSize(img.width, img.height, o);
      const small = resize(img, rw, rh);
      const out = await det.run({ [detIn]: new ort.Tensor('float32', detInput(small), [1, 3, rh, rw]) });
      const t = out[detOut];
      const ph = t.dims[2], pw = t.dims[3];
      const boxes = dbBoxes(t.data, pw, ph, o);
      const sx = img.width / pw, sy = img.height / ph;
      return boxes.map((b) => ({ x0: b.x0 * sx, y0: b.y0 * sy, x1: b.x1 * sx, y1: b.y1 * sy, score: b.score }));
    }

    // Kotak dikelompokkan per batch (diurutkan menurut rasio lebar/tinggi seperti PaddleOCR) supaya jauh lebih cepat.
    async function recognizeBoxes(img, boxes, onProgress) {
      const H = o.recHeight;
      const items = boxes.map((box, idx) => {
        const bw = box.x1 - box.x0, bh = box.y1 - box.y0;
        const usedW = Math.max(8, Math.min(o.recMaxWidth, Math.ceil((H * bw) / bh)));
        return { box, idx, usedW };
      }).sort((a, b) => a.usedW - b.usedW);
      const results = new Array(boxes.length);
      let done = 0;
      for (let s = 0; s < items.length; s += o.recBatch) {
        const batch = items.slice(s, s + o.recBatch);
        const inputW = Math.max(o.recMinWidth, ...batch.map((b) => b.usedW));
        const per = 3 * H * inputW;
        const tensor = new Float32Array(per * batch.length); // sisa kanan = 0 (abu-abu), seperti padding PaddleOCR
        batch.forEach((it, bi) => {
          const crop = cropResize(img, it.box.x0, it.box.y0, it.box.x1, it.box.y1, it.usedW, H);
          const part = recInput(crop);
          const uw = it.usedW;
          for (let c = 0; c < 3; c++) for (let y = 0; y < H; y++) {
            tensor.set(part.subarray(c * H * uw + y * uw, c * H * uw + (y + 1) * uw), bi * per + c * H * inputW + y * inputW);
          }
        });
        const out = await rec.run({ [recIn]: new ort.Tensor('float32', tensor, [batch.length, 3, H, inputW]) });
        const t = out[recOut];
        const T = t.dims[1], C = t.dims[2];
        batch.forEach((it, bi) => {
          const chars = ctcDecode(t.data.subarray(bi * T * C, (bi + 1) * T * C), T, C, dict);
          const text = chars.map((c) => c.ch).join('').trim();
          const score = chars.length ? chars.reduce((a, c) => a + c.p, 0) / chars.length : 0;
          results[it.idx] = { text, score, words: splitWords(chars, it.box, T, inputW, it.usedW) };
        });
        done += batch.length;
        if (onProgress) onProgress(done, boxes.length);
      }
      return results;
    }

    async function recognize(img, onProgress) {
      const boxes = await detect(img);
      boxes.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
      const res = await recognizeBoxes(img, boxes, onProgress);
      const words = [], pieces = [];
      res.forEach((r, i) => {
        if (!r.text || r.score < o.dropScore) return;
        pieces.push({ text: r.text, bbox: boxes[i] });
        r.words.forEach((w) => words.push(w));
      });
      const lines = linesOf(pieces);
      return { words, lines, text: lines.map((l) => l.text).join('\n'), width: img.width, height: img.height, boxes: boxes.length };
    }

    return { recognize, detect, options: o };
  }

  const api = { create, resize, cropResize, dbBoxes, ctcDecode, splitWords, parseDict, DEFAULTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WAPaddleOCR = api;
})(typeof self !== 'undefined' ? self : this);
