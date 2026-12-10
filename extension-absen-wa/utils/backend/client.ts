import type { ParsedMessage } from '../whatsapp/types';
import type { BackendConfig } from './config';
import type { BackendState } from './status';

const REQUEST_TIMEOUT_MS = 30_000;

export type IngestResult =
    | { kind: 'created'; id: string }
    | { kind: 'duplicate'; id: string }
    | { kind: 'rejected'; message: string }
    | { kind: 'unauthorized'; message: string }
    | { kind: 'retry'; message: string };


export interface ConnectionResult {
    ok: boolean;
    state: BackendState;
    message: string;
}

/** Payload metadata — harus sama persis dengan struct ingestMetadata di backend. */
function toIngestPayload(message: ParsedMessage): Record<string, unknown> {
    const media = message.media;
    return {
        messageKey: message.key,
        messageId: message.messageId,
        idFormat: message.idFormat,
        kind: message.kind,
        groupName: message.groupName,
        chatId: message.chatId,
        fromMe: message.fromMe,
        senderId: message.senderId,
        senderName: message.senderName,
        text: message.text,
        documentFileName: message.document?.fileName ?? null,
        documentMeta: message.document?.metaText ?? null,
        prePlainText: message.prePlainText,
        dateTimeText: message.dateTimeText,
        timeText: message.timeText,
        sentAt: message.sentAt,
        dateSource: message.dateSource,
        isoDate: message.isoDate,
        capturedAt: message.parsedAt,
        warnings: [
            ...message.warnings,
            ...(media?.status === 'ready' ? media.warnings : []),
        ],
        photo:
            media?.status === 'ready'
                ? {
                    sha256: media.sha256,
                    width: media.width,
                    height: media.height,
                    mimeType: media.mimeType,
                    sizeBytes: media.sizeBytes,
                }
                : null,
        mediaFailedReason: media?.status === 'failed' ? media.reason : null,
    };
}

async function readJson(response: Response): Promise<unknown> {
    try {
        return (await response.json()) as unknown;
    } catch {
        return null;
    }
}

function pick(body: unknown, path: readonly string[]): unknown {
    let current: unknown = body;
    for (const key of path) {
        if (typeof current !== 'object' || current === null) return undefined;
        current = (current as Record<string, unknown>)[key];
    }
    return current;
}

function errorMessage(body: unknown, fallback: string): string {
    const detail = pick(body, ['detail']);
    if (typeof detail === 'string') return detail;
    const message = pick(body, ['error', 'message']);
    return typeof message === 'string' ? message : fallback;
}

function extensionFor(mimeType: string): string {
    if (mimeType === 'image/png') return 'png';
    if (mimeType === 'image/webp') return 'webp';
    return 'jpg';
}

/** Mengirim satu pesan (dan foto jika ada) ke backend. */
export async function ingestMessage(
    config: BackendConfig,
    message: ParsedMessage,
    photo: Blob | null,
): Promise<IngestResult> {
    const form = new FormData();
    form.append('metadata', JSON.stringify(toIngestPayload(message)));
    if (photo) {
        form.append('photo', photo, `${message.messageId}.${extensionFor(photo.type)}`);
    }

    let response: Response;
    try {
        response = await fetch(`${config.baseUrl}/api/v1/absen-wa/ingest`, {
            method: 'POST',
            headers: { 'X-Extension-Key': config.apiKey },
            body: form,
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
    } catch (error) {
        return { kind: 'retry', message: `Backend tidak bisa dihubungi (${String(error)})` };
    }

    const body = await readJson(response);

    if (response.status === 200 || response.status === 201) {
        const rawId = pick(body, ['id']);
        const id = typeof rawId === 'string' ? rawId : '';
        const status = pick(body, ['status']);
        return status === 'duplicate' ? { kind: 'duplicate', id } : { kind: 'created', id };
    }
    if (response.status === 401 || response.status === 403) {
        return { kind: 'unauthorized', message: errorMessage(body, 'Kunci extension ditolak server') };
    }
    if (response.status >= 500 || response.status === 408 || response.status === 429) {
        return {
            kind: 'retry',
            message: errorMessage(body, `Server sedang bermasalah (HTTP ${response.status})`),
        };
    }
    return {
        kind: 'rejected',
        message: errorMessage(body, `Data ditolak server (HTTP ${response.status})`),
    };
}

/** Memeriksa koneksi dan keabsahan API key. */
export async function checkConnection(config: BackendConfig): Promise<ConnectionResult> {
    let response: Response;
    try {
        response = await fetch(`${config.baseUrl}/api/v1/absen-wa/ping`, {
            headers: { 'X-Extension-Key': config.apiKey },
            signal: AbortSignal.timeout(10_000),
        });
    } catch {
        return {
            ok: false,
            state: 'offline',
            message: `Server tidak bisa dihubungi di ${config.baseUrl}. Pastikan alamat benar dan server menyala.`,
        };
    }

    if (response.ok) {
        const body = await readJson(response);
        const name = pick(body, ['name']);
        const site = pick(body, ['site']);
        const who = typeof name === 'string' ? ` Kunci: ${name}${typeof site === 'string' && site ? ` (site ${site})` : ''}.` : '';
        return { ok: true, state: 'ok', message: `Terhubung ke dashboard.${who}` };
    }
    if (response.status === 401 || response.status === 403) {
        return {
            ok: false,
            state: 'unauthorized',
            message: errorMessage(await readJson(response), 'Kunci extension ditolak. Buat kunci baru di dashboard (tab Absen WA).'),
        };
    }
    return {
        ok: false,
        state: 'offline',
        message: `Backend merespons dengan HTTP ${response.status}.`,
    };
}
// ======================================================
// 2.0.2 — Rekap Permintaan & status extension
// ======================================================

export interface OcrWords {
    words: { text: string; bbox: { x0: number; y0: number; x1: number; y1: number } }[];
    width: number;
    height: number;
    text: string;
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; message: string };

async function postJson<T>(config: BackendConfig, path: string, body: unknown, timeoutMs = 20_000): Promise<ApiResult<T>> {
    let response: Response;
    try {
        response = await fetch(`${config.baseUrl}${path}`, {
            method: 'POST',
            headers: { 'X-Extension-Key': config.apiKey, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(timeoutMs),
        });
    } catch (error) {
        return { ok: false, message: `Server tidak bisa dihubungi (${String(error)})` };
    }
    const json = await readJson(response);
    if (!response.ok) return { ok: false, message: errorMessage(json, `HTTP ${response.status}`) };
    return { ok: true, data: json as T };
}

/** Baca gambar tabel kuota dengan PaddleOCR di server (menggantikan Tesseract.js di browser). */
export async function rekapOcr(config: BackendConfig, image: Blob): Promise<ApiResult<OcrWords>> {
    const form = new FormData();
    form.append('image', image, `kuota.${extensionFor(image.type)}`);
    let response: Response;
    try {
        response = await fetch(`${config.baseUrl}/api/v1/absen-wa/rekap/ocr`, {
            method: 'POST',
            headers: { 'X-Extension-Key': config.apiKey },
            body: form,
            signal: AbortSignal.timeout(120_000),
        });
    } catch (error) {
        return { ok: false, message: `Server tidak bisa dihubungi (${String(error)})` };
    }
    const json = await readJson(response);
    if (!response.ok) return { ok: false, message: errorMessage(json, `OCR gagal (HTTP ${response.status})`) };
    const res = pick(json, ['res']) as OcrWords | undefined;
    return res && Array.isArray(res.words) ? { ok: true, data: res } : { ok: false, message: 'Jawaban OCR server tidak dikenali.' };
}

/** Kirim permintaan teks & tabel kuota ke dashboard (tab Rekap permintaan). */
export function rekapSync(config: BackendConfig, payload: { items: unknown[]; tables: unknown[] }) {
    return postJson<{ items: { created: number; updated: number }; tables: { created: number; updated: number } }>(
        config, '/api/v1/absen-wa/rekap/sync', payload, 30_000);
}

/** Status extension (tampil di tab Ringkasan Absen WA dashboard). */
export function sendHeartbeat(config: BackendConfig, payload: Record<string, unknown>) {
    return postJson<{ ok: boolean }>(config, '/api/v1/absen-wa/heartbeat', payload, 10_000);
}
