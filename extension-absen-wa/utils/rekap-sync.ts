// Fitur Rekap Permintaan → dashboard Monitoring Center (tab "Rekap Permintaan").
// Content script menyerahkan rekap yang berubah (REKAP_SYNC); di sini rekap diantre di storage lokal lalu dikirim ke
// POST /api/v1/absen-wa/rekap-permintaan memakai alamat server & kunci extension yang sama dengan Monitor Absensi.
// Antrian bertahan saat browser ditutup / server offline dan dikirim ulang oleh alarm tiap menit.
import { logger } from './logger';
import { getBackendConfig, hasHostPermission } from './backend/config';

const OUTBOX_KEY = 'rekapOutbox';
const STATUS_KEY = 'rekapSyncStatus';
const REQUEST_TIMEOUT_MS = 30_000;
const ITEM_CHUNK = 200;
const KUOTA_CHUNK = 40;

export interface RekapItem {
  id: string;
  [key: string]: unknown;
}
export interface RekapKuota {
  id: string;
  rows: unknown[];
  [key: string]: unknown;
}
interface Outbox {
  items: Record<string, RekapItem>;
  kuota: Record<string, RekapKuota>;
}
export type RekapSyncState = 'ok' | 'offline' | 'unauthorized' | 'not_configured' | 'rejected' | 'idle';
export interface RekapSyncStatus {
  state: RekapSyncState;
  pending: number;
  lastSuccessAt: number | null;
  lastAttemptAt: number | null;
  message: string;
  sentTotal: number;
}

const api = browser as any; // eslint-disable-line @typescript-eslint/no-explicit-any

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

async function loadOutbox(): Promise<Outbox> {
  const r = await browser.storage.local.get(OUTBOX_KEY);
  const v = r[OUTBOX_KEY];
  if (!isObj(v)) return { items: {}, kuota: {} };
  return {
    items: isObj(v.items) ? (v.items as Record<string, RekapItem>) : {},
    kuota: isObj(v.kuota) ? (v.kuota as Record<string, RekapKuota>) : {},
  };
}
async function saveOutbox(o: Outbox): Promise<void> {
  await browser.storage.local.set({ [OUTBOX_KEY]: o });
}
function pendingOf(o: Outbox): number {
  return Object.keys(o.items).length + Object.keys(o.kuota).length;
}

export async function loadRekapStatus(): Promise<RekapSyncStatus> {
  const r = await browser.storage.local.get(STATUS_KEY);
  const v = r[STATUS_KEY];
  const base: RekapSyncStatus = { state: 'idle', pending: 0, lastSuccessAt: null, lastAttemptAt: null, message: '', sentTotal: 0 };
  return isObj(v) ? { ...base, ...(v as Partial<RekapSyncStatus>) } : base;
}
async function saveStatus(patch: Partial<RekapSyncStatus>): Promise<RekapSyncStatus> {
  const next = { ...(await loadRekapStatus()), ...patch };
  await browser.storage.local.set({ [STATUS_KEY]: next });
  return next;
}

/** Masukkan rekap ke antrian (yang id-nya sama ditimpa versi terbaru). */
export async function enqueueRekap(payload: unknown): Promise<number> {
  if (!isObj(payload)) return 0;
  const o = await loadOutbox();
  let n = 0;
  for (const it of Array.isArray(payload.items) ? payload.items : []) {
    if (isObj(it) && typeof it.id === 'string') {
      o.items[it.id] = it as RekapItem;
      n++;
    }
  }
  for (const k of Array.isArray(payload.kuota) ? payload.kuota : []) {
    if (isObj(k) && typeof k.id === 'string' && Array.isArray(k.rows)) {
      o.kuota[k.id] = k as RekapKuota;
      n++;
    }
  }
  await saveOutbox(o);
  await saveStatus({ pending: pendingOf(o) });
  return n;
}

let flushing: Promise<RekapSyncStatus> | null = null;

/** Kirim isi antrian ke server. Aman dipanggil berulang (satu pengiriman pada satu waktu). */
export function flushRekap(): Promise<RekapSyncStatus> {
  if (!flushing) {
    flushing = doFlush().finally(() => {
      flushing = null;
    });
  }
  return flushing;
}

async function doFlush(): Promise<RekapSyncStatus> {
  let o = await loadOutbox();
  if (pendingOf(o) === 0) return saveStatus({ pending: 0 });
  const config = await getBackendConfig();
  if (!config) {
    return saveStatus({ state: 'not_configured', pending: pendingOf(o), message: 'Server dashboard belum diatur di popup.' });
  }
  if (!(await hasHostPermission(config.baseUrl))) {
    return saveStatus({ state: 'not_configured', pending: pendingOf(o), message: 'Izin akses ke alamat server belum diberikan (popup → Simpan & tes).' });
  }

  const itemIds = Object.keys(o.items);
  const kuotaIds = Object.keys(o.kuota);
  let sent = 0;
  while (itemIds.length || kuotaIds.length) {
    const ids = itemIds.splice(0, ITEM_CHUNK);
    const kids = kuotaIds.splice(0, kuotaIds.length && ids.length < ITEM_CHUNK ? KUOTA_CHUNK : 0);
    const body = { items: ids.map((id) => o.items[id]), kuota: kids.map((id) => o.kuota[id]) };
    const sentItems = new Map(ids.map((id) => [id, JSON.stringify(o.items[id])]));
    const sentKuota = new Map(kids.map((id) => [id, JSON.stringify(o.kuota[id])]));
    let res: Response;
    await saveStatus({ lastAttemptAt: Date.now() });
    try {
      res = await fetch(`${config.baseUrl}/api/v1/absen-wa/rekap-permintaan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Extension-Key': config.apiKey },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      logger.warn('Rekap permintaan: server tidak terjangkau', error);
      return saveStatus({ state: 'offline', pending: pendingOf(o), message: 'Server tidak terjangkau; dicoba lagi otomatis.' });
    }
    let detail = '';
    try {
      const j = (await res.json()) as { detail?: unknown };
      if (typeof j?.detail === 'string') detail = j.detail;
    } catch {
      /* bukan JSON */
    }
    if (res.status === 401 || res.status === 403) {
      return saveStatus({ state: 'unauthorized', pending: pendingOf(o), message: detail || 'Kunci extension ditolak server.' });
    }
    if (res.status >= 500 || res.status === 429 || res.status === 408 || res.status === 404) {
      // 404 = server lama tanpa endpoint rekap; tetap diantre sampai dashboard diperbarui.
      return saveStatus({
        state: 'offline',
        pending: pendingOf(o),
        message: res.status === 404 ? 'Dashboard belum mendukung Rekap Permintaan (perbarui server).' : detail || `Server bermasalah (HTTP ${res.status}).`,
      });
    }
    // 2xx = diterima; 4xx lain = data ditolak (dibuang supaya antrian tidak macet, alasannya dicatat).
    o = await loadOutbox(); // bisa berubah selama menunggu
    for (const [id, sig] of sentItems) if (o.items[id] && JSON.stringify(o.items[id]) === sig) delete o.items[id];
    for (const [id, sig] of sentKuota) if (o.kuota[id] && JSON.stringify(o.kuota[id]) === sig) delete o.kuota[id];
    await saveOutbox(o);
    if (!res.ok) {
      logger.warn('Rekap permintaan ditolak server', res.status, detail);
      await saveStatus({ state: 'rejected', pending: pendingOf(o), message: detail || `Data ditolak server (HTTP ${res.status}).` });
      continue;
    }
    sent += ids.length + kids.length;
  }
  const prev = await loadRekapStatus();
  return saveStatus({
    state: prev.state === 'rejected' && sent === 0 ? 'rejected' : 'ok',
    pending: pendingOf(o),
    lastSuccessAt: sent ? Date.now() : prev.lastSuccessAt,
    sentTotal: prev.sentTotal + sent,
    message: '',
  });
}

/** Pesan dari content script Rekap Permintaan. */
export function registerRekapSync(): void {
  api.runtime.onMessage.addListener((msg: any, _sender: unknown, sendResponse: (r: unknown) => void) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    if (!msg || (msg.type !== 'REKAP_SYNC' && msg.type !== 'REKAP_SYNC_STATUS')) return undefined;
    (async () => {
      try {
        if (msg.type === 'REKAP_SYNC') {
          await enqueueRekap(msg.payload);
          const status = await flushRekap();
          sendResponse({ accepted: true, status });
        } else {
          sendResponse(await loadRekapStatus());
        }
      } catch (e) {
        logger.error('Rekap permintaan: gagal memproses', e);
        sendResponse({ accepted: false, status: { state: 'offline', pending: 0, message: String(e) } });
      }
    })();
    return true; // respons asinkron
  });
}
