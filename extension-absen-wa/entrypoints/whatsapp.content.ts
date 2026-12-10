import { loadConfig, watchConfig, type ExtensionConfig } from '@/utils/config-store';
import { blobToBase64 } from '@/utils/encoding';
import { logger } from '@/utils/logger';
import { sendMessageBatch, sendStatusUpdate } from '@/utils/messages';
import { observeWhatsAppState } from '@/utils/whatsapp/detector';
import { observeDomChanges } from '@/utils/whatsapp/dom';
import { MediaQueue } from '@/utils/whatsapp/media-queue';
import { MessageScanner } from '@/utils/whatsapp/message-scanner';
import type { DetectionResult, ScanDiagnostics } from '@/utils/whatsapp/types';

const HEARTBEAT_MS = 15_000;
const SCAN_THROTTLE_MS = 1_000;
const PERIODIC_CHECK_MS = 3_000;
const MEDIA_MAX_CHECKS = 20; // 20 x 3 detik = sekitar 60 detik

export default defineContentScript({
  // HANYA berjalan di WhatsApp Web.
  matches: ['https://web.whatsapp.com/*'],
  runAt: 'document_idle',

  async main(ctx) {
    logger.info('Content script dimuat di WhatsApp Web');

    let latest: DetectionResult | null = null;
    let config: ExtensionConfig = await loadConfig();
    let lastScan: ScanDiagnostics | null = null;
    let lastScanSignature = '';
    const scanner = new MessageScanner();

    /** Pesan HANYA dibaca jika monitoring aktif DAN grup target sedang dibuka. */
    const isTargetChatOpen = (): boolean => {
      const target = config.targetGroupName.trim();
      return (
        config.monitoringEnabled &&
        target.length > 0 &&
        latest?.state === 'ready' &&
        latest.activeChatTitle === target
      );
    };

    const reportStatus = async (): Promise<void> => {
      if (!latest || ctx.isInvalid) return;
      try {
        await sendStatusUpdate({
          ...latest,
          url: location.href,
          detectedAt: Date.now(),
          scan: lastScan,
        });
      } catch (error) {
        logger.warn('Gagal mengirim status ke background:', error);
      }
    };

    const mediaQueue = new MediaQueue(
      (message, file) => {
        logger.info('Foto selesai diproses:', message.key, message.media);
        void (async () => {
          const files = file
            ? [{ key: message.key, mimeType: file.type, base64: await blobToBase64(file) }]
            : [];
          await sendMessageBatch({ messages: [message], files, unrecognized: 0, failed: 0 });
        })().catch((error: unknown) => {
          logger.warn('Gagal mengirim hasil foto ke background:', error);
        });
      },
      { maxChecks: MEDIA_MAX_CHECKS },
    );

    const scanMessages = (): void => {
      if (ctx.isInvalid || !isTargetChatOpen()) return;

      const { batch, counts } = scanner.scan({
        groupName: latest?.activeChatTitle ?? null,
        sinceDate: config.sinceDate,
        untilDate: config.untilDate,
        dateOrder: config.dateOrder,
      });

      // Foto masuk antrian pengambilan file; jenis lain langsung dikirim.
      const photos = batch.messages.filter((message) => message.kind === 'photo');
      const others = batch.messages.filter((message) => message.kind !== 'photo');

      for (const photo of photos) {
        mediaQueue.enqueue(photo);
      }
      if (photos.length > 0) {
        mediaQueue.process();
      }

      if (others.length > 0 || batch.unrecognized > 0 || batch.failed > 0) {
        sendMessageBatch({
          messages: others,
          unrecognized: batch.unrecognized,
          failed: batch.failed,
        }).catch((error: unknown) => {
          logger.warn('Gagal mengirim hasil pembacaan pesan:', error);
        });
      }

      if (batch.messages.length > 0 || batch.unrecognized > 0 || batch.failed > 0) {
        logger.info('Hasil pemindaian pesan:', batch, counts);
      }

      // Diagnostik: kirim ke popup hanya jika ada perubahan.
      lastScan = { ...counts, pendingMedia: mediaQueue.size };
      const signature = JSON.stringify({ ...lastScan, at: 0 });
      if (signature !== lastScanSignature) {
        lastScanSignature = signature;
        void reportStatus();
      }
    };

    const stopStateObserver = observeWhatsAppState((result) => {
      latest = result;
      logger.info('Status WhatsApp Web:', result);
      void reportStatus();
      scanMessages();
    });

    const stopMessageObserver = observeDomChanges(scanMessages, SCAN_THROTTLE_MS);

    const stopConfigWatcher = watchConfig((next) => {
      if (
        next.sinceDate !== config.sinceDate ||
        next.untilDate !== config.untilDate ||
        next.dateOrder !== config.dateOrder
      ) {
        scanner.resetDateFilter();
      }
      config = next;
      logger.info('Konfigurasi diperbarui:', next);
      scanMessages();
    });

    ctx.setInterval(() => {
      void reportStatus();
    }, HEARTBEAT_MS);

    // Pemeriksaan berkala: konfirmasi pesan teks & coba ulang foto.
    ctx.setInterval(() => {
      if (!isTargetChatOpen()) return;
      scanMessages();
      if (mediaQueue.size > 0) {
        mediaQueue.process();
      }
    }, PERIODIC_CHECK_MS);

    ctx.onInvalidated(() => {
      stopStateObserver();
      stopMessageObserver();
      stopConfigWatcher();
      logger.info('Content script dihentikan (extension di-reload/dinonaktifkan)');
    });
  },
});