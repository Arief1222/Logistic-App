import { logger } from '../logger';
import { observeDomChanges, queryFirst } from './dom';
import { SELECTORS } from './selectors';
import type { DetectionResult, WaState } from './types';

interface TitleResult {
  title: string | null;
  selector: string | null;
}

function readActiveChatTitle(): TitleResult {
  const panel = queryFirst(SELECTORS.conversationPanel);
  if (!panel) {
    return { title: null, selector: null };
  }

  const match = queryFirst(SELECTORS.conversationTitle);
  if (!match) {
    return { title: null, selector: null };
  }

  const raw =
    match.element.getAttribute('title') ?? match.element.textContent ?? '';
  const title = raw.trim();

  return {
    title: title.length > 0 ? title : null,
    selector: match.selector,
  };
}

/** Membaca kondisi WhatsApp Web saat ini (sekali baca). */
export function detectWhatsAppState(): DetectionResult {
  const appReady = queryFirst(SELECTORS.appReady);
  const qrCode = appReady ? null : queryFirst(SELECTORS.qrCode);
  const loading = appReady || qrCode ? null : queryFirst(SELECTORS.loading);

  let state: WaState = 'unknown';
  if (appReady) {
    state = 'ready';
  } else if (qrCode) {
    state = 'qr';
  } else if (loading) {
    state = 'loading';
  }

  const titleResult: TitleResult =
    state === 'ready'
      ? readActiveChatTitle()
      : { title: null, selector: null };

  return {
    state,
    activeChatTitle: titleResult.title,
    matchedSelectors: {
      appReady: appReady?.selector ?? null,
      qrCode: qrCode?.selector ?? null,
      loading: loading?.selector ?? null,
      conversationTitle: titleResult.selector,
    },
  };
}

export interface ObserveOptions {
  /** Jeda minimum antar-pengecekan (ms). Default 500. */
  throttleMs?: number;
}

/**
 * Memantau perubahan halaman dan memanggil onChange HANYA jika
 * kondisi atau judul chat berubah.
 */
export function observeWhatsAppState(
  onChange: (result: DetectionResult) => void,
  options: ObserveOptions = {},
): () => void {
  let lastKey: string | null = null;

  const evaluate = (): void => {
    try {
      const result = detectWhatsAppState();
      const key = `${result.state}|${result.activeChatTitle ?? ''}`;
      if (key !== lastKey) {
        lastKey = key;
        onChange(result);
      }
    } catch (error) {
      logger.error('Gagal mendeteksi status WhatsApp Web:', error);
    }
  };

  evaluate();
  return observeDomChanges(evaluate, options.throttleMs ?? 500);
}