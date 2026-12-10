import { watchStorageKey } from './storage-helpers';
import type {
  MessageBatch,
  ParsedMessage,
  StoredWaStatus,
} from './whatsapp/types';

const STATUS_KEY = 'waStatus';
const MESSAGE_LOG_KEY = 'messageLog';
const MAX_RECENT = 60;
const MAX_SEEN_KEYS = 2000;

// ======================================================
// Status WhatsApp Web
// ======================================================

function isStoredWaStatus(value: unknown): value is StoredWaStatus {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<StoredWaStatus>;
  return (
    typeof candidate.state === 'string' &&
    typeof candidate.receivedAt === 'number' &&
    typeof candidate.detectedAt === 'number'
  );
}

export async function saveWaStatus(status: StoredWaStatus): Promise<void> {
  await browser.storage.session.set({ [STATUS_KEY]: status });
}

export async function loadWaStatus(): Promise<StoredWaStatus | null> {
  const result = await browser.storage.session.get(STATUS_KEY);
  const value: unknown = result[STATUS_KEY];
  return isStoredWaStatus(value) ? value : null;
}

export async function clearWaStatus(): Promise<void> {
  await browser.storage.session.remove(STATUS_KEY);
}

export function watchWaStatus(
  callback: (status: StoredWaStatus | null) => void,
): () => void {
  return watchStorageKey('session', STATUS_KEY, (value) => {
    callback(isStoredWaStatus(value) ? value : null);
  });
}

// ======================================================
// Log pesan yang dibaca (sementara, hanya di browser ini)
// ======================================================

export interface MessageStats {
  photosReady: number;
  photosFailed: number;
  texts: number;
  documents: number;
  /** Video, audio, dan pesan lainnya. */
  others: number;
  unrecognized: number;
  failed: number;
}

export interface MessageLog {
  stats: MessageStats;
  /** Pesan terbaru (semua jenis), paling baru di depan. */
  recent: ParsedMessage[];
  /** Kunci pesan yang sudah tercatat (anti-duplikasi). */
  seenKeys: string[];
  lastChatId: string | null;
  updatedAt: number;
}

function emptyMessageLog(): MessageLog {
  return {
    stats: {
      photosReady: 0,
      photosFailed: 0,
      texts: 0,
      documents: 0,
      others: 0,
      unrecognized: 0,
      failed: 0,
    },
    recent: [],
    seenKeys: [],
    lastChatId: null,
    updatedAt: 0,
  };
}

function isMessageLog(value: unknown): value is MessageLog {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<MessageLog>;
  const stats = candidate.stats as Partial<MessageStats> | undefined;
  return (
    typeof stats === 'object' &&
    stats !== null &&
    typeof stats.photosReady === 'number' &&
    typeof stats.texts === 'number' &&
    typeof stats.documents === 'number' &&
    Array.isArray(candidate.recent) &&
    Array.isArray(candidate.seenKeys)
  );
}

export async function loadMessageLog(): Promise<MessageLog> {
  const result = await browser.storage.session.get(MESSAGE_LOG_KEY);
  const value: unknown = result[MESSAGE_LOG_KEY];
  // Format lama otomatis diganti log kosong.
  return isMessageLog(value) ? value : emptyMessageLog();
}

export async function clearMessageLog(): Promise<void> {
  await browser.storage.session.remove(MESSAGE_LOG_KEY);
}

export function watchMessageLog(
  callback: (log: MessageLog) => void,
): () => void {
  return watchStorageKey('session', MESSAGE_LOG_KEY, (value) => {
    callback(isMessageLog(value) ? value : emptyMessageLog());
  });
}

async function appendBatchNow(batch: MessageBatch): Promise<void> {
  const log = await loadMessageLog();
  const seen = new Set(log.seenKeys);

  const fresh = batch.messages.filter((message) => !seen.has(message.key));
  for (const message of fresh) {
    seen.add(message.key);
  }

  const count = (predicate: (message: ParsedMessage) => boolean): number =>
    fresh.filter(predicate).length;

  const lastFresh = fresh.length > 0 ? fresh[fresh.length - 1] : undefined;

  const next: MessageLog = {
    stats: {
      photosReady:
        log.stats.photosReady +
        count((m) => m.kind === 'photo' && m.media?.status === 'ready'),
      photosFailed:
        log.stats.photosFailed +
        count((m) => m.kind === 'photo' && m.media?.status === 'failed'),
      texts: log.stats.texts + count((m) => m.kind === 'text'),
      documents: log.stats.documents + count((m) => m.kind === 'document'),
      others:
        log.stats.others +
        count((m) => m.kind === 'video' || m.kind === 'audio' || m.kind === 'other'),
      unrecognized: log.stats.unrecognized + batch.unrecognized,
      failed: log.stats.failed + batch.failed,
    },
    recent: [...fresh].reverse().concat(log.recent).slice(0, MAX_RECENT),
    seenKeys: Array.from(seen).slice(-MAX_SEEN_KEYS),
    lastChatId: lastFresh?.chatId ?? log.lastChatId,
    updatedAt: Date.now(),
  };

  await browser.storage.session.set({ [MESSAGE_LOG_KEY]: next });
}

// Antrian agar penulisan berurutan (mencegah race condition).
let appendQueue: Promise<void> = Promise.resolve();

export function appendMessageBatch(batch: MessageBatch): Promise<void> {
  const task = appendQueue.then(() => appendBatchNow(batch));
  appendQueue = task.catch(() => undefined);
  return task;
}