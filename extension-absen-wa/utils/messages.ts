import type { PingResponse } from './backend/sync';
import type { MessageBatch, WaStatusPayload } from './whatsapp/types';

export type ExtensionMessage =
  | { type: 'WA_STATUS_UPDATE'; payload: WaStatusPayload }
  | { type: 'WA_MESSAGES_PARSED'; payload: MessageBatch }
  | { type: 'BACKEND_PING' }
  | { type: 'BACKEND_FLUSH_NOW' }
  // 2.0.2 — Rekap Permintaan
  | { type: 'REKAP_OCR'; payload: { dataUrl: string } }
  | { type: 'REKAP_SYNC'; payload: { all?: boolean } }
  | { type: 'REKAP_OPEN' };

const PAYLOAD_TYPES: ReadonlySet<string> = new Set([
  'WA_STATUS_UPDATE',
  'WA_MESSAGES_PARSED',
  'REKAP_OCR',
  'REKAP_SYNC',
]);
const SIMPLE_TYPES: ReadonlySet<string> = new Set(['BACKEND_PING', 'BACKEND_FLUSH_NOW', 'REKAP_OPEN']);

export function isExtensionMessage(value: unknown): value is ExtensionMessage {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as { type?: unknown; payload?: unknown };
  if (typeof candidate.type !== 'string') return false;
  if (SIMPLE_TYPES.has(candidate.type)) return true;
  return (
    PAYLOAD_TYPES.has(candidate.type) &&
    typeof candidate.payload === 'object' &&
    candidate.payload !== null
  );
}

async function send(message: ExtensionMessage): Promise<unknown> {
  return browser.runtime.sendMessage(message);
}

export async function sendStatusUpdate(payload: WaStatusPayload): Promise<void> {
  await send({ type: 'WA_STATUS_UPDATE', payload });
}

export async function sendMessageBatch(payload: MessageBatch): Promise<void> {
  await send({ type: 'WA_MESSAGES_PARSED', payload });
}

function isPingResponse(value: unknown): value is PingResponse {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<PingResponse>;
  return typeof candidate.ok === 'boolean' && typeof candidate.message === 'string';
}

/** Dipanggil dari popup: tes koneksi ke backend. */
export async function requestBackendPing(): Promise<PingResponse> {
  const response = await send({ type: 'BACKEND_PING' });
  return isPingResponse(response)
    ? response
    : { ok: false, message: 'Tidak ada respons dari background extension.' };
}

/** Dipanggil dari popup: kirim ulang antrian sekarang. */
export async function requestBackendFlush(): Promise<void> {
  await send({ type: 'BACKEND_FLUSH_NOW' });
}

export interface RekapOcrResponse {
  ok: boolean;
  error?: string;
  res?: import('./backend/client').OcrWords;
}

/** Content script / popup → background: baca gambar dengan PaddleOCR di server. */
export async function requestRekapOcr(dataUrl: string): Promise<RekapOcrResponse> {
  const r = (await send({ type: 'REKAP_OCR', payload: { dataUrl } })) as RekapOcrResponse | undefined;
  return r ?? { ok: false, error: 'Tidak ada respons dari background extension.' };
}

/** Kirim rekap yang belum terkirim ke dashboard (all = kirim ulang semua). */
export async function requestRekapSync(all = false): Promise<import('./rekap/store').RekapSyncStatus | undefined> {
  return (await send({ type: 'REKAP_SYNC', payload: { all } })) as import('./rekap/store').RekapSyncStatus | undefined;
}
