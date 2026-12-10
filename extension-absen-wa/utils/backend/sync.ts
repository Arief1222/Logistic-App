import { base64ToBlob } from '../encoding';
import { logger } from '../logger';
import type { MessageBatch } from '../whatsapp/types';
import { checkConnection, ingestMessage } from './client';
import { getBackendConfig, hasHostPermission } from './config';
import {
    deleteOutboxItem,
    getAllOutboxItems,
    getOutboxItem,
    putOutboxItem,
} from './outbox-db';
import { updateBackendStatus } from './status';

/** Jeda coba ulang bertahap: 15 dtk, 30 dtk, 1 mnt, 2 mnt, 5 mnt, 10 mnt. */
const BACKOFF_MS = [15_000, 30_000, 60_000, 120_000, 300_000, 600_000];
const MAX_BACKOFF_MS = 600_000;

const NOT_CONFIGURED_MESSAGE =
    'Server belum diatur. Isi alamat dashboard dan kunci extension di bagian "Server dashboard" popup ini.';
const NO_PERMISSION_MESSAGE =
    'Izin akses ke alamat server belum diberikan. Klik "Simpan & tes" di popup dan pilih Izinkan.';

export interface PingResponse {
    ok: boolean;
    message: string;
}

let flushing = false;

async function refreshCounts(): Promise<void> {
    const items = await getAllOutboxItems();
    await updateBackendStatus({
        pending: items.filter((item) => item.status === 'pending').length,
        rejected: items.filter((item) => item.status === 'rejected').length,
    });
}

/** Memasukkan pesan ke antrian pengiriman. Pesan yang sudah ada di antrian dilewati. */
export async function enqueueBatch(batch: MessageBatch): Promise<number> {
    const files = new Map((batch.files ?? []).map((file) => [file.key, file]));
    let added = 0;

    for (const message of batch.messages) {
        if (await getOutboxItem(message.key)) continue;

        const file = files.get(message.key);
        await putOutboxItem({
            key: message.key,
            message,
            photo: file ? base64ToBlob(file.base64, file.mimeType) : null,
            status: 'pending',
            attempts: 0,
            nextAttemptAt: Date.now(),
            lastError: null,
            createdAt: Date.now(),
        });
        added += 1;
    }

    if (added > 0) {
        await refreshCounts();
    }
    return added;
}

/** Mengirim pesan di antrian yang sudah jatuh tempo. Berhenti saat backend offline. */
export async function flushOutbox(): Promise<void> {
    if (flushing) return;
    flushing = true;

    try {
        const config = await getBackendConfig();
        if (!config) {
            await updateBackendStatus({ state: 'not_configured', lastError: NOT_CONFIGURED_MESSAGE });
            return;
        }
        if (!(await hasHostPermission(config.baseUrl))) {
            await updateBackendStatus({ state: 'not_configured', lastError: NO_PERMISSION_MESSAGE });
            return;
        }

        const now = Date.now();
        const due = (await getAllOutboxItems())
            .filter((item) => item.status === 'pending' && item.nextAttemptAt <= now)
            .sort((a, b) => a.createdAt - b.createdAt);

        for (const item of due) {
            const attemptAt = Date.now();
            const result = await ingestMessage(config, item.message, item.photo);

            if (result.kind === 'created' || result.kind === 'duplicate') {
                await deleteOutboxItem(item.key);
                await updateBackendStatus((current) => ({
                    state: 'ok',
                    lastSuccessAt: Date.now(),
                    lastAttemptAt: attemptAt,
                    lastError: null,
                    sentThisSession: current.sentThisSession + 1,
                }));
                continue;
            }

            if (result.kind === 'rejected') {
                // Data tidak valid: jangan dicoba ulang otomatis, simpan untuk diperiksa.
                await putOutboxItem({
                    ...item,
                    status: 'rejected',
                    attempts: item.attempts + 1,
                    lastError: result.message,
                });
                await updateBackendStatus({
                    lastAttemptAt: attemptAt,
                    lastError: `Ditolak server: ${result.message}`,
                });
                logger.warn('Pesan ditolak backend:', item.key, result.message);
                continue;
            }

            // offline / API key salah: jadwalkan ulang, hentikan putaran ini.
            const delay = BACKOFF_MS[Math.min(item.attempts, BACKOFF_MS.length - 1)] ?? MAX_BACKOFF_MS;
            await putOutboxItem({
                ...item,
                attempts: item.attempts + 1,
                nextAttemptAt: Date.now() + delay,
                lastError: result.message,
            });
            await updateBackendStatus({
                state: result.kind === 'unauthorized' ? 'unauthorized' : 'offline',
                lastAttemptAt: attemptAt,
                lastError: result.message,
            });
            break;
        }
    } catch (error) {
        logger.error('Gagal memproses antrian pengiriman:', error);
        await updateBackendStatus({ lastError: `Error antrian: ${String(error)}` }).catch(
            () => undefined,
        );
    } finally {
        flushing = false;
        await refreshCounts().catch((error: unknown) => {
            logger.error('Gagal menghitung antrian:', error);
        });
    }
}

/** Mengirim semua antrian sekarang juga, tanpa menunggu jadwal coba ulang. */
export async function forceFlush(): Promise<void> {
    const items = await getAllOutboxItems();
    for (const item of items) {
        if (item.status === 'pending' && item.nextAttemptAt > Date.now()) {
            await putOutboxItem({ ...item, nextAttemptAt: Date.now() });
        }
    }
    await flushOutbox();
}

/** Tes koneksi dari popup. Jika berhasil, antrian langsung dikirim. */
export async function pingBackend(): Promise<PingResponse> {
    const config = await getBackendConfig();
    if (!config) {
        await updateBackendStatus({ state: 'not_configured', lastError: NOT_CONFIGURED_MESSAGE });
        return { ok: false, message: NOT_CONFIGURED_MESSAGE };
    }
    if (!(await hasHostPermission(config.baseUrl))) {
        await updateBackendStatus({ state: 'not_configured', lastError: NO_PERMISSION_MESSAGE });
        return { ok: false, message: NO_PERMISSION_MESSAGE };
    }

    const result = await checkConnection(config);
    await updateBackendStatus(
        result.ok
            ? { state: 'ok', lastError: null, lastSuccessAt: Date.now() }
            : { state: result.state, lastError: result.message },
    );

    if (result.ok) {
        void forceFlush();
    }
    return { ok: result.ok, message: result.message };
}