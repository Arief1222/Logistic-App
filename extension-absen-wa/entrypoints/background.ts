import { rekapOcr, sendHeartbeat } from '@/utils/backend/client';
import { getBackendConfig, hasHostPermission } from '@/utils/backend/config';
import { loadBackendStatus } from '@/utils/backend/status';
import { enqueueBatch, flushOutbox, forceFlush, pingBackend } from '@/utils/backend/sync';
import { loadConfig } from '@/utils/config-store';
import { countRekap, syncRekap } from '@/utils/rekap/store';
import { logger } from '@/utils/logger';
import { isExtensionMessage } from '@/utils/messages';
import {
  appendMessageBatch,
  clearWaStatus,
  loadMessageLog,
  loadWaStatus,
  saveWaStatus,
} from '@/utils/status-store';
import type { MessageBatch } from '@/utils/whatsapp/types';

const FLUSH_ALARM = 'outbox-flush';

async function handleBatch(batch: MessageBatch): Promise<void> {
  await appendMessageBatch(batch); // log untuk popup
  await enqueueBatch(batch); // antrian pengiriman ke backend
  await flushOutbox();
}

/** Status extension → dashboard (tab Ringkasan Absen WA). Gagal = diam saja, dicoba lagi menit berikutnya. */
async function heartbeat(): Promise<void> {
  const config = await getBackendConfig();
  if (!config || !(await hasHostPermission(config.baseUrl))) return;
  const [cfg, wa, backend, log, rekap] = await Promise.all([
    loadConfig(),
    loadWaStatus(),
    loadBackendStatus(),
    loadMessageLog(),
    countRekap(),
  ]);
  const stats = log.stats;
  await sendHeartbeat(config, {
    version: browser.runtime.getManifest().version,
    group: cfg.targetGroupName,
    active_chat: wa?.activeChatTitle ?? '',
    wa_state: wa ? wa.state : 'closed',
    monitoring: cfg.monitoringEnabled ? 'running' : 'stopped',
    backend_state: backend.state,
    last_error: backend.lastError ?? '',
    last_success_at: backend.lastSuccessAt ? new Date(backend.lastSuccessAt).toISOString() : '',
    pending: backend.pending,
    rejected: backend.rejected,
    sent_session: backend.sentThisSession,
    photos: stats.photosReady,
    photos_failed: stats.photosFailed,
    texts: stats.texts,
    documents: stats.documents,
    others: stats.others,
    rekap_items: rekap.items,
    rekap_tables: rekap.tables,
    features: ['monitor', 'rekap'],
  });
}

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  return (await fetch(dataUrl)).blob();
}

export default defineBackground(() => {
  logger.info('Background service worker aktif', {
    extensionId: browser.runtime.id,
    version: browser.runtime.getManifest().version,
  });

  // Jadwal pengiriman ulang antrian (membangunkan service worker yang tertidur).
  void browser.alarms.create(FLUSH_ALARM, { periodInMinutes: 1 });
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === FLUSH_ALARM) {
      void flushOutbox();
      void syncRekap().catch((error: unknown) => logger.warn('Sinkron rekap gagal:', error));
      void heartbeat().catch((error: unknown) => logger.warn('Status extension gagal dikirim:', error));
    }
  });

  // Kirim sisa antrian saat browser dibuka kembali.
  void flushOutbox();

  browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    if (!isExtensionMessage(message)) return undefined;

    switch (message.type) {
      case 'WA_STATUS_UPDATE':
        saveWaStatus({
          ...message.payload,
          tabId: sender.tab?.id ?? null,
          receivedAt: Date.now(),
        }).catch((error: unknown) => {
          logger.error('Gagal menyimpan status WhatsApp:', error);
        });
        return undefined;

      case 'WA_MESSAGES_PARSED':
        handleBatch(message.payload).catch((error: unknown) => {
          logger.error('Gagal memproses hasil pembacaan pesan:', error);
        });
        return undefined;

      case 'BACKEND_PING':
        pingBackend()
          .then(sendResponse)
          .catch((error: unknown) => {
            sendResponse({ ok: false, message: `Error: ${String(error)}` });
          });
        return true; // respons asinkron

      case 'REKAP_OCR':
        (async () => {
          const config = await getBackendConfig();
          if (!config) {
            return { ok: false, error: 'Server belum diatur. Buka popup → Monitor Absensi → Server dashboard, tempel kode sambung.' };
          }
          if (!(await hasHostPermission(config.baseUrl))) {
            return { ok: false, error: 'Izin akses server belum diberikan. Klik "Simpan & tes" di popup.' };
          }
          const res = await rekapOcr(config, await dataUrlToBlob(message.payload.dataUrl));
          return res.ok ? { ok: true, res: res.data } : { ok: false, error: res.message };
        })()
          .then(sendResponse)
          .catch((error: unknown) => sendResponse({ ok: false, error: String(error) }));
        return true;

      case 'REKAP_SYNC':
        syncRekap(Boolean(message.payload.all))
          .then(sendResponse)
          .catch((error: unknown) => sendResponse({ at: Date.now(), ok: false, message: String(error), sentItems: 0, sentTables: 0 }));
        return true;

      case 'BACKEND_FLUSH_NOW':
        forceFlush()
          .then(() => sendResponse({ ok: true, message: 'Selesai' }))
          .catch((error: unknown) => {
            sendResponse({ ok: false, message: `Error: ${String(error)}` });
          });
        return true; // respons asinkron

      default:
        return undefined;
    }
  });

  browser.tabs.onRemoved.addListener((tabId) => {
    loadWaStatus()
      .then(async (current) => {
        if (current && current.tabId === tabId) {
          await clearWaStatus();
          logger.info('Tab WhatsApp Web ditutup, status dihapus');
        }
      })
      .catch((error: unknown) => {
        logger.error('Gagal memproses penutupan tab:', error);
      });
  });
});