// Penghubung OCR untuk fitur Rekap Permintaan:
// content script -> (background) -> halaman offscreen yang menjalankan PaddleOCR (ONNX Runtime Web).
// API browser dipakai lewat `any`: tipe offscreen/getContexts belum lengkap di semua versi.
const api = browser as any;
const OFFSCREEN_PATH = 'rekap/offscreen.html';
let creating: Promise<void> | null = null;

async function hasOffscreen(): Promise<boolean> {
  const c = api;
  if (typeof c.runtime.getContexts === 'function') {
    const ctx = await c.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
    return ctx.length > 0;
  }
  return typeof c.offscreen.hasDocument === 'function' ? await c.offscreen.hasDocument() : false;
}

async function ensureOffscreen(): Promise<void> {
  if (await hasOffscreen()) return;
  if (!creating) {
    creating = api.offscreen
      .createDocument({
        url: OFFSCREEN_PATH,
        reasons: ['WORKERS'],
        justification: 'Menjalankan OCR (PaddleOCR) untuk membaca tabel kuota dari gambar.',
      })
      .finally(() => {
        creating = null;
      });
  }
  await creating;
}

export function registerRekapOcr(): void {
  api.runtime.onMessage.addListener((msg: any, _sender: unknown, sendResponse: (r: unknown) => void) => {
    if (!msg || msg.type !== 'OCR') return undefined; // bukan urusan fitur ini
    (async () => {
      try {
        await ensureOffscreen();
        const res = await api.runtime.sendMessage({
          target: 'offscreen',
          type: 'OCR_RUN',
          dataUrl: msg.dataUrl,
        });
        sendResponse(res);
      } catch (e) {
        sendResponse({ ok: false, error: String(e) });
      }
    })();
    return true; // respons asinkron
  });
}
