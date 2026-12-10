import { logger } from '../logger';
import { extractOriginalImage, MediaError } from './media';
import { findPhotoImage, isMessageRendered } from './message-parser';
import { SELECTORS } from './selectors';
import type { MediaResult, ParsedMessage } from './types';

interface PendingEntry {
  message: ParsedMessage;
  checks: number;
  inFlight: boolean;
  lastReason: string;
}

export interface MediaQueueOptions {
  /** Jumlah maksimum pengecekan sebelum dinyatakan gagal. Default 20. */
  maxChecks?: number;
}

/** file = foto asli (null jika gagal). */
export type MediaResolvedHandler = (message: ParsedMessage, file: Blob | null) => void;

type LocateResult =
  | { found: true; image: HTMLImageElement }
  | { found: false; reason: string };

/** Mencari ulang elemen pesan berdasarkan data-id (DOM WhatsApp bisa dirender ulang). */
function findMessageElement(key: string): Element | null {
  const escaped = CSS.escape(key);
  for (const selector of SELECTORS.messageWithId) {
    try {
      const element = document.querySelector(`${selector}[data-id="${escaped}"]`);
      if (element) return element;
    } catch (error) {
      logger.warn('Selector pencarian pesan tidak valid:', selector, error);
    }
  }
  return null;
}

function locateImage(key: string): LocateResult {
  const element = findMessageElement(key);
  if (!element) {
    return { found: false, reason: 'Pesan tidak lagi ada di layar' };
  }
  if (!isMessageRendered(element)) {
    return {
      found: false,
      reason: 'Isi pesan sedang dikosongkan WhatsApp (pesan tidak terlihat di layar)',
    };
  }
  const image = findPhotoImage(element);
  if (!image) {
    return { found: false, reason: 'Gambar tidak ditemukan di pesan' };
  }
  if (!image.complete || image.naturalWidth === 0) {
    return { found: false, reason: 'Gambar belum selesai dimuat' };
  }
  return { found: true, image };
}

/**
 * Antrian foto yang menunggu diambil.
 * Setiap pesan berakhir di salah satu status: 'ready' atau 'failed'.
 */
export class MediaQueue {
  private readonly pending = new Map<string, PendingEntry>();
  private readonly maxChecks: number;
  private readonly onResolved: MediaResolvedHandler;

  constructor(onResolved: MediaResolvedHandler, options: MediaQueueOptions = {}) {
    this.onResolved = onResolved;
    this.maxChecks = options.maxChecks ?? 20;
  }

  get size(): number {
    return this.pending.size;
  }

  enqueue(message: ParsedMessage): void {
    if (this.pending.has(message.key)) return;
    this.pending.set(message.key, {
      message,
      checks: 0,
      inFlight: false,
      lastReason: 'Belum diperiksa',
    });
  }

  /** Memeriksa semua foto yang masih menunggu. */
  process(): void {
    for (const entry of this.pending.values()) {
      if (!entry.inFlight) {
        void this.check(entry);
      }
    }
  }

  private async check(entry: PendingEntry): Promise<void> {
    entry.checks += 1;

    const located = locateImage(entry.message.key);

    if (!located.found) {
      entry.lastReason = located.reason;
    } else {
      entry.inFlight = true;
      try {
        const extracted = await extractOriginalImage(located.image);
        this.resolve(
          entry,
          {
            status: 'ready',
            source: extracted.source,
            mimeType: extracted.mimeType,
            sizeBytes: extracted.sizeBytes,
            width: extracted.width,
            height: extracted.height,
            sha256: extracted.sha256,
            previewDataUrl: extracted.previewDataUrl,
            checks: entry.checks,
            warnings: extracted.warnings,
          },
          extracted.blob,
        );
        return;
      } catch (error) {
        if (error instanceof MediaError) {
          entry.lastReason = error.message;
          if (!error.retryable) {
            this.resolve(
              entry,
              { status: 'failed', reason: error.message, checks: entry.checks },
              null,
            );
            return;
          }
        } else {
          entry.lastReason = `Error tak terduga: ${String(error)}`;
          logger.warn('Error tak terduga saat mengambil foto:', entry.message.key, error);
        }
      } finally {
        entry.inFlight = false;
      }
    }

    if (entry.checks >= this.maxChecks) {
      this.resolve(
        entry,
        { status: 'failed', reason: entry.lastReason, checks: entry.checks },
        null,
      );
    }
  }

  private resolve(entry: PendingEntry, media: MediaResult, file: Blob | null): void {
    this.pending.delete(entry.message.key);
    this.onResolved({ ...entry.message, media }, file);
  }
}