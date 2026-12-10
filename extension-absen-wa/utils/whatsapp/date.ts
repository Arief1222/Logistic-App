/** Urutan tanggal di WhatsApp: mdy = 11/26/2026, dmy = 26/11/2026. */
export type DateOrder = 'mdy' | 'dmy';
export type DateOrderSetting = 'auto' | DateOrder;

export interface ParsedDateTime {
  /** Tanggal lokal, format 'YYYY-MM-DD'. */
  isoDate: string;
  /** Waktu kirim (epoch ms, zona waktu komputer). */
  timestamp: number;
  /** Urutan tanggal yang PASTI dari teks ini (null jika ambigu, mis. 05/06). */
  detectedOrder: DateOrder | null;
}

export interface SeparatorDate {
  isoDate: string;
  detectedOrder: DateOrder | null;
}

/** "08:15, 11/26/2026" atau "8:15 AM, 11/26/2026" atau "11.59, 26/11/26" */
const TIME_FIRST_PATTERN =
  /^(\d{1,2})[.:](\d{2})(?:\s?([AaPp])\.?[Mm]\.?)?,\s*(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/;

/** "26/11/2026, 08:15" */
const DATE_FIRST_PATTERN =
  /^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4}),?\s+(\d{1,2})[.:](\d{2})(?:\s?([AaPp])\.?[Mm]\.?)?$/;

/** Label pemisah: "11/25/2026" */
const NUMERIC_DATE_PATTERN = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/;
/** Label pemisah: "25 november 2026" */
const DAY_MONTH_YEAR_PATTERN = /^(\d{1,2})\s+([a-z]+)\.?\s+(\d{4})$/;
/** Label pemisah: "november 25, 2026" */
const MONTH_DAY_YEAR_PATTERN = /^([a-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/;

const TODAY_LABELS: ReadonlySet<string> = new Set(['today', 'hari ini']);
const YESTERDAY_LABELS: ReadonlySet<string> = new Set(['yesterday', 'kemarin']);

const WEEKDAYS: Record<string, number> = {
  sunday: 0, minggu: 0, ahad: 0,
  monday: 1, senin: 1,
  tuesday: 2, selasa: 2,
  wednesday: 3, rabu: 3,
  thursday: 4, kamis: 4,
  friday: 5, jumat: 5, "jum'at": 5,
  saturday: 6, sabtu: 6,
};

const MONTHS: Record<string, number> = {
  january: 1, jan: 1, januari: 1,
  february: 2, feb: 2, februari: 2,
  march: 3, mar: 3, maret: 3,
  april: 4, apr: 4,
  may: 5, mei: 5,
  june: 6, jun: 6, juni: 6,
  july: 7, jul: 7, juli: 7,
  august: 8, aug: 8, agustus: 8, agu: 8, agt: 8,
  september: 9, sep: 9, sept: 9,
  october: 10, oct: 10, oktober: 10, okt: 10,
  november: 11, nov: 11, nop: 11,
  december: 12, dec: 12, desember: 12, des: 12,
};

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** Date → 'YYYY-MM-DD' (zona waktu lokal). */
export function toIsoDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Tanggal hari ini + n hari ('YYYY-MM-DD'). n negatif = mundur. */
export function isoDateFromToday(days: number, now: Date = new Date()): string {
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  return toIsoDate(date);
}

function detectOrder(first: number, second: number): DateOrder | null {
  if (first > 12 && second <= 12) return 'dmy';
  if (second > 12 && first <= 12) return 'mdy';
  return null;
}

function normalizeYear(year: number): number {
  return year < 100 ? 2000 + year : year;
}

/** Membuat 'YYYY-MM-DD' jika tanggalnya benar-benar ada (menolak 31/02). */
function buildIsoDate(year: number, month: number, day: number): string | null {
  if (![year, month, day].every(Number.isInteger)) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(year, month - 1, day);
  if (date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return toIsoDate(date);
}

interface RawParts {
  hour: number;
  minute: number;
  meridiem: string | null;
  first: number;
  second: number;
  year: number;
}

function extractParts(text: string): RawParts | null {
  const trimmed = text.trim();

  const timeFirst = TIME_FIRST_PATTERN.exec(trimmed);
  if (timeFirst) {
    return {
      hour: Number(timeFirst[1]),
      minute: Number(timeFirst[2]),
      meridiem: timeFirst[3] ?? null,
      first: Number(timeFirst[4]),
      second: Number(timeFirst[5]),
      year: Number(timeFirst[6]),
    };
  }

  const dateFirst = DATE_FIRST_PATTERN.exec(trimmed);
  if (dateFirst) {
    return {
      first: Number(dateFirst[1]),
      second: Number(dateFirst[2]),
      year: Number(dateFirst[3]),
      hour: Number(dateFirst[4]),
      minute: Number(dateFirst[5]),
      meridiem: dateFirst[6] ?? null,
    };
  }

  return null;
}

/**
 * Mengurai teks tanggal dari atribut data-pre-plain-text WhatsApp.
 * null jika format tidak dikenali ATAU ambigu dan urutannya belum diketahui.
 */
export function parseWhatsAppDateTime(
  text: string | null,
  knownOrder: DateOrder | null,
): ParsedDateTime | null {
  if (!text) return null;
  const parts = extractParts(text);
  if (!parts) return null;

  const detectedOrder = detectOrder(parts.first, parts.second);
  const order = detectedOrder ?? knownOrder;
  if (!order) return null;

  const day = order === 'dmy' ? parts.first : parts.second;
  const month = order === 'dmy' ? parts.second : parts.first;
  const year = normalizeYear(parts.year);

  let hour = parts.hour;
  if (parts.meridiem) {
    const isPm = parts.meridiem.toLowerCase() === 'p';
    if (hour === 12) {
      hour = isPm ? 12 : 0;
    } else if (isPm) {
      hour += 12;
    }
  }
  if (!Number.isInteger(hour) || hour > 23 || !Number.isInteger(parts.minute) || parts.minute > 59) {
    return null;
  }

  const isoDate = buildIsoDate(year, month, day);
  if (!isoDate) return null;

  const date = new Date(year, month - 1, day, hour, parts.minute);
  return { isoDate, timestamp: date.getTime(), detectedOrder };
}

/**
 * Mengurai label pemisah tanggal di chat WhatsApp:
 * TODAY / HARI INI, YESTERDAY / KEMARIN, nama hari, "11/25/2026", "25 November 2026".
 */
export function parseDaySeparator(
  label: string,
  knownOrder: DateOrder | null,
  now: Date = new Date(),
): SeparatorDate | null {
  const text = label.trim().toLowerCase().replace(/\s+/g, ' ');
  if (text.length === 0 || text.length > 30) return null;

  if (TODAY_LABELS.has(text)) {
    return { isoDate: isoDateFromToday(0, now), detectedOrder: null };
  }
  if (YESTERDAY_LABELS.has(text)) {
    return { isoDate: isoDateFromToday(-1, now), detectedOrder: null };
  }

  const weekday = WEEKDAYS[text];
  if (weekday !== undefined) {
    // WhatsApp memakai nama hari untuk 2–6 hari terakhir.
    let diff = (now.getDay() - weekday + 7) % 7;
    if (diff === 0) diff = 7;
    return { isoDate: isoDateFromToday(-diff, now), detectedOrder: null };
  }

  const numeric = NUMERIC_DATE_PATTERN.exec(text);
  if (numeric) {
    const first = Number(numeric[1]);
    const second = Number(numeric[2]);
    const detectedOrder = detectOrder(first, second);
    const order = detectedOrder ?? knownOrder;
    if (!order) return null;
    const day = order === 'dmy' ? first : second;
    const month = order === 'dmy' ? second : first;
    const isoDate = buildIsoDate(normalizeYear(Number(numeric[3])), month, day);
    return isoDate ? { isoDate, detectedOrder } : null;
  }

  const dayMonthYear = DAY_MONTH_YEAR_PATTERN.exec(text);
  if (dayMonthYear) {
    const month = MONTHS[dayMonthYear[2] ?? ''];
    if (month === undefined) return null;
    const isoDate = buildIsoDate(Number(dayMonthYear[3]), month, Number(dayMonthYear[1]));
    return isoDate ? { isoDate, detectedOrder: null } : null;
  }

  const monthDayYear = MONTH_DAY_YEAR_PATTERN.exec(text);
  if (monthDayYear) {
    const month = MONTHS[monthDayYear[1] ?? ''];
    if (month === undefined) return null;
    const isoDate = buildIsoDate(Number(monthDayYear[3]), month, Number(monthDayYear[2]));
    return isoDate ? { isoDate, detectedOrder: null } : null;
  }

  return null;
}