// Halaman tersembunyi (offscreen) untuk OCR fitur Rekap Permintaan.
// Mesin: PaddleOCR PP-OCRv4 (deteksi + pengenalan teks) di ONNX Runtime Web (WebAssembly), semuanya lokal di browser.
// Gambar -> daftar kata + posisi (format sama dengan yang dibaca rekap/ocrtable.js).
/* global ort, WAPaddleOCR */
const MODEL_DIR = new URL('models/', location.href).href;
let engineP = null;

function setupRuntime() {
  ort.env.wasm.wasmPaths = new URL('lib/', location.href).href; // file wasm ikut di extension (tidak dari CDN)
  // Multi-thread hanya bila halaman cross-origin isolated (COOP/COEP di manifest); kalau tidak, 1 thread.
  const cores = (navigator.hardwareConcurrency || 2);
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, cores)) : 1;
  ort.env.wasm.proxy = false;
}

async function fetchBuffer(name) {
  const res = await fetch(MODEL_DIR + name);
  if (!res.ok) throw new Error('Model OCR tidak ditemukan: ' + name);
  return new Uint8Array(await res.arrayBuffer());
}

function getEngine() {
  if (!engineP) {
    setupRuntime();
    engineP = (async () => {
      const [det, rec, dict] = await Promise.all([
        fetchBuffer('ch_PP-OCRv4_det_infer.onnx'),
        fetchBuffer('ch_PP-OCRv4_rec_infer.onnx'),
        fetch(MODEL_DIR + 'ppocr_keys_v1.txt').then((r) => r.text()),
      ]);
      return WAPaddleOCR.create({ ort, det, rec, dict, sessionOptions: { executionProviders: ['wasm'] } });
    })();
    engineP.catch(() => { engineP = null; });
  }
  return engineP;
}

// dataUrl -> RGBA. Gambar sangat besar diperkecil (sisi terpanjang 2400 px) agar memori aman.
async function loadRgba(dataUrl) {
  const blob = await (await fetch(dataUrl)).blob();
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * scale)), h = Math.max(1, Math.round(bmp.height * scale));
  const cv = new OffscreenCanvas(w, h);
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close && bmp.close();
  const img = ctx.getImageData(0, 0, w, h);
  return { data: img.data, width: w, height: h };
}

async function runOCR(dataUrl) {
  const engine = await getEngine();
  const img = await loadRgba(dataUrl);
  const t0 = performance.now();
  const r = await engine.recognize(img);
  return {
    words: r.words.map((w) => ({ text: w.text, bbox: w.bbox })),
    width: r.width,
    height: r.height,
    text: r.text,
    engine: 'PaddleOCR PP-OCRv4',
    ms: Math.round(performance.now() - t0),
    threads: ort.env.wasm.numThreads,
  };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.target === 'offscreen' && msg.type === 'OCR_RUN') {
    runOCR(msg.dataUrl).then(
      (res) => sendResponse({ ok: true, res }),
      (e) => sendResponse({ ok: false, error: String((e && e.message) || e) }),
    );
    return true;
  }
  return undefined;
});
