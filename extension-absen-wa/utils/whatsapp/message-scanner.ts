import { logger } from '../logger';
import {
  isoDateFromToday,
  parseDaySeparator,
  parseWhatsAppDateTime,
  type DateOrder,
  type DateOrderSetting,
} from './date';
import { queryFirst } from './dom';
import { isMessageRendered, parseDataId, parseMessageElement } from './message-parser';
import { SELECTORS } from './selectors';
import type { MessageBatch, MessageKind, ParsedMessage, ScanDiagnostics } from './types';

/** Pesan teks/lainnya baru dicatat setelah jenisnya stabil selama ini. */
const CONFIRM_MS = 5_000;

/** Label pemisah tanggal tidak lebih panjang dari ini. */
const MAX_SEPARATOR_LENGTH = 30;

/** Jenis yang punya penanda jelas, langsung dicatat tanpa menunggu. */
const IMMEDIATE_KINDS: ReadonlySet<MessageKind> = new Set([
  'photo',
  'document',
  'video',
  'audio',
]);

export interface ScanContext {
  groupName: string | null;
  /** Rentang tanggal 'YYYY-MM-DD'; '' = tanpa batas. */
  sinceDate: string;
  untilDate: string;
  dateOrder: DateOrderSetting;
}

export type ScanCounts = Omit<ScanDiagnostics, 'pendingMedia'>;

export interface ScanResult {
  batch: MessageBatch;
  counts: ScanCounts;
}

/** Isi panel percakapan urut dari atas ke bawah. */
type ScanItem =
  | { type: 'message'; element: Element; key: string }
  | { type: 'separator'; label: string };

/** Pesan di layar. message = null berarti hanya dipakai sebagai patokan tanggal. */
interface Candidate {
  key: string;
  message: ParsedMessage | null;
  isoDate: string | null;
}

type DateDecision = 'include' | 'include-estimated' | 'include-uncertain' | 'skip';

/**
 * Menelusuri panel percakapan dari atas ke bawah dan mengumpulkan pesan (data-id)
 * serta teks pendek di luar pesan (kandidat label pemisah tanggal).
 */
function collectOrderedItems(root: Element): ScanItem[] {
  const items: ScanItem[] = [];

  const visit = (element: Element): void => {
    for (const child of Array.from(element.children)) {
      if (child.tagName === 'HEADER' || child.tagName === 'FOOTER') continue;

      const key = child.getAttribute('data-id');
      if (key) {
        items.push({ type: 'message', element: child, key });
        continue; // isi pesan tidak ditelusuri
      }

      if (child.childElementCount === 0) {
        const text = (child.textContent ?? '').trim();
        if (text.length > 0 && text.length <= MAX_SEPARATOR_LENGTH) {
          items.push({ type: 'separator', label: text });
        }
        continue;
      }

      visit(child);
    }
  };

  visit(root);
  return items;
}

function isInRange(isoDate: string, since: string, until: string): boolean {
  return (!since || isoDate >= since) && (!until || isoDate <= until);
}

/** Tanggal terdekat sebelum (-1) atau sesudah (+1) posisi index. */
function findNearestDate(
  candidates: Candidate[],
  index: number,
  direction: -1 | 1,
): string | null {
  for (let i = index + direction; i >= 0 && i < candidates.length; i += direction) {
    const date = candidates[i]?.isoDate;
    if (date) return date;
  }
  return null;
}

/**
 * Memindai SEMUA pesan di panel percakapan yang sedang terbuka.
 *
 * Tanggal pesan diambil dari (urutan prioritas):
 *   1. teks tanggal pesan itu sendiri (data-pre-plain-text) → 'exact'
 *   2. label pemisah tanggal terdekat di atasnya (TODAY, 11/25/2026) → 'separator'
 *   3. perkiraan dari pesan di sekitarnya → 'estimated'
 * Jika tetap ragu saat filter aktif, pesan diambil (lebih baik daripada terlewat).
 */
export class MessageScanner {
  private readonly seen = new Set<string>();
  private readonly firstSeenAt = new Map<string, number>();
  private readonly knownDates = new Map<string, string>();
  private readonly skippedByDate = new Set<string>();
  private learnedOrder: DateOrder | null = null;

  /** Dipanggil saat filter tanggal berubah: pesan yang dilewati dievaluasi ulang. */
  resetDateFilter(): void {
    this.skippedByDate.clear();
  }

  scan(context: ScanContext, now: number = Date.now()): ScanResult {
    const batch: MessageBatch = { messages: [], unrecognized: 0, failed: 0 };
    const counts: ScanCounts = {
      at: now,
      totalElements: 0,
      rendered: 0,
      virtualized: 0,
      waitingConfirm: 0,
      skippedBeforeDate: 0,
      dateOrder: null,
      daySeparators: 0,
      separatorSample: null,
      newIdFormat: 0,
      legacyIdFormat: 0,
    };

    const order: DateOrder | null =
      context.dateOrder === 'auto' ? this.learnedOrder : context.dateOrder;
    const nowDate = new Date(now);

    const panel = queryFirst(SELECTORS.conversationPanel);
    if (!panel) {
      return { batch, counts };
    }

    // ---------- Tahap 1: susun pesan & tanggalnya, urut dari atas ----------
    const candidates: Candidate[] = [];
    let currentSeparatorDate: string | null = null;

    for (const item of collectOrderedItems(panel.element)) {
      if (item.type === 'separator') {
        const separator = parseDaySeparator(item.label, order, nowDate);
        if (separator) {
          currentSeparatorDate = separator.isoDate;
          counts.daySeparators += 1;
          counts.separatorSample = item.label;
          if (separator.detectedOrder) {
            this.learnedOrder = separator.detectedOrder;
          }
        }
        continue;
      }

      const { element, key } = item;
      counts.totalElements += 1;

      const format = parseDataId(key)?.format;
      if (format === 'new') counts.newIdFormat += 1;
      if (format === 'legacy') counts.legacyIdFormat += 1;

      if (this.seen.has(key) || this.skippedByDate.has(key)) {
        candidates.push({
          key,
          message: null,
          isoDate: this.knownDates.get(key) ?? currentSeparatorDate,
        });
        continue;
      }

      if (!isMessageRendered(element)) {
        counts.virtualized += 1;
        continue; // jangan tandai sudah dibaca
      }
      counts.rendered += 1;

      try {
        const outcome = parseMessageElement(element, context.groupName, now);
        if (outcome.kind === 'unrecognized') {
          this.markSeen(key);
          batch.unrecognized += 1;
          continue;
        }

        const exact = parseWhatsAppDateTime(outcome.message.dateTimeText, order);
        if (exact?.detectedOrder) {
          this.learnedOrder = exact.detectedOrder;
        }

        let message: ParsedMessage = outcome.message;
        if (exact) {
          message = {
            ...message,
            sentAt: exact.timestamp,
            dateSource: 'exact',
            isoDate: exact.isoDate,
          };
        } else if (currentSeparatorDate) {
          message = { ...message, dateSource: 'separator', isoDate: currentSeparatorDate };
        }

        if (message.isoDate) {
          this.knownDates.set(key, message.isoDate);
        }
        candidates.push({ key, message, isoDate: message.isoDate });
      } catch (error) {
        this.markSeen(key);
        batch.failed += 1;
        logger.warn('Gagal membaca pesan:', key, error);
      }
    }

    // ---------- Tahap 2: terapkan rentang tanggal & konfirmasi ----------
    const filterActive = Boolean(context.sinceDate || context.untilDate);
    const today = isoDateFromToday(0, nowDate);

    for (let index = 0; index < candidates.length; index += 1) {
      const candidate = candidates[index];
      if (!candidate || !candidate.message) continue;

      let message = candidate.message;

      if (filterActive) {
        const decision = this.decideByDate(candidates, index, context, today);

        if (decision === 'skip') {
          this.skippedByDate.add(candidate.key);
          this.firstSeenAt.delete(candidate.key);
          continue;
        }
        if (decision === 'include-estimated') {
          message = {
            ...message,
            dateSource: 'estimated',
            isoDate: findNearestDate(candidates, index, -1),
            warnings: [...message.warnings, 'Tanggal diperkirakan dari pesan di sekitarnya'],
          };
        } else if (decision === 'include-uncertain') {
          message = {
            ...message,
            warnings: [
              ...message.warnings,
              'Tanggal tidak diketahui, tetap diambil agar tidak terlewat',
            ],
          };
        }
      }

      this.finalizeOrWait(candidate.key, message, batch, counts, now);
    }

    counts.skippedBeforeDate = this.skippedByDate.size;
    counts.dateOrder = context.dateOrder === 'auto' ? this.learnedOrder : context.dateOrder;

    return { batch, counts };
  }

  /** Memutuskan apakah pesan masuk rentang tanggal. */
  private decideByDate(
    candidates: Candidate[],
    index: number,
    context: ScanContext,
    today: string,
  ): DateDecision {
    const { sinceDate, untilDate } = context;

    const own = candidates[index]?.isoDate ?? null;
    if (own) {
      return isInRange(own, sinceDate, untilDate) ? 'include' : 'skip';
    }

    // Pesan urut waktu: tanggal pesan ini berada di antara pesan sebelum & sesudahnya.
    const lower = findNearestDate(candidates, index, -1);
    const upper = findNearestDate(candidates, index, 1) ?? today;

    // Pasti di luar rentang.
    if (sinceDate && upper < sinceDate) return 'skip';
    if (untilDate && lower && lower > untilDate) return 'skip';

    // Pasti di dalam rentang.
    const lowerInside = !sinceDate || (lower !== null && lower >= sinceDate);
    const upperInside = !untilDate || upper <= untilDate;
    if (lowerInside && upperInside) return 'include-estimated';

    return 'include-uncertain';
  }

  private finalizeOrWait(
    key: string,
    message: ParsedMessage,
    batch: MessageBatch,
    counts: ScanCounts,
    now: number,
  ): void {
    if (IMMEDIATE_KINDS.has(message.kind)) {
      this.markSeen(key);
      batch.messages.push(message);
      return;
    }

    const firstSeen = this.firstSeenAt.get(key);
    if (firstSeen === undefined) {
      this.firstSeenAt.set(key, now);
      counts.waitingConfirm += 1;
    } else if (now - firstSeen >= CONFIRM_MS) {
      this.markSeen(key);
      batch.messages.push(message);
    } else {
      counts.waitingConfirm += 1;
    }
  }

  private markSeen(key: string): void {
    this.seen.add(key);
    this.firstSeenAt.delete(key);
  }
}