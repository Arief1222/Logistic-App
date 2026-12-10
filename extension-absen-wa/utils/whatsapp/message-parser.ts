import { queryFirst } from './dom';
import { SELECTORS } from './selectors';
import type {
    DocumentInfo,
    ImageSource,
    MessageKind,
    ParsedDataId,
    ParsedMessage,
} from './types';

/** Format lama: {fromMe}_{chatId}_{messageId}[_{participantId}] */
const LEGACY_DATA_ID_PATTERN =
    /^(true|false)_([^_]+@[^_]+)_([^_]+)(?:_([^_]+@[^_]+))?$/;

/** Format baru: hanya Message ID, mis. "3AEBAC3C44F12B348CF7" */
const NEW_DATA_ID_PATTERN = /^[A-Za-z0-9]{8,64}$/;

/** Pola data-pre-plain-text: "[08:15, 11/26/2026] Nama Pengirim: " */
const PRE_PLAIN_TEXT_PATTERN = /^\[([^\]]+)\]\s*(.*?):\s*$/;

/** Pola jam: 08.15 / 08:15 / 8:15 AM */
const TIME_PATTERN = /^\d{1,2}[.:]\d{2}(\s?[AaPp]\.?[Mm]\.?)?$/;

/** Pola ukuran file: "66 MB", "120 kB", "1,5 MB" */
const FILE_SIZE_PATTERN = /\b\d+(?:[.,]\d+)?\s?(?:B|KB|kB|MB|GB)\b/;

/** Pola nama file: "DokumentasiShelter-AbsensiOCR.zip" */
const FILE_NAME_PATTERN = /^[^\\/:*?"<>|\r\n]{1,200}\.[A-Za-z0-9]{2,5}$/;

/** Ekstensi file gambar: "foto.jpeg" yang dikirim sebagai dokumen. */
const IMAGE_FILE_PATTERN = /\.(jpe?g|png|webp|heic|heif)$/i;

const READ_MORE_TEXTS: ReadonlySet<string> = new Set([
    'Read more',
    'Baca selengkapnya',
]);

/** Gambar dengan lebar tampil di bawah ini dianggap ikon/emoji, bukan foto. */
const MIN_PHOTO_WIDTH_PX = 48;

// ======================================================
// Identitas pesan
// ======================================================

export function parseDataId(raw: string | null): ParsedDataId | null {
    if (!raw) return null;
    const trimmed = raw.trim();

    const legacy = LEGACY_DATA_ID_PATTERN.exec(trimmed);
    if (legacy) {
        const [, fromMe, chatId, messageId, participantId] = legacy;
        if (chatId && messageId) {
            return {
                raw: trimmed,
                format: 'legacy',
                messageId,
                fromMe: fromMe === 'true',
                chatId,
                participantId: participantId ?? null,
            };
        }
    }

    if (NEW_DATA_ID_PATTERN.test(trimmed)) {
        return {
            raw: trimmed,
            format: 'new',
            messageId: trimmed,
            fromMe: null,
            chatId: null,
            participantId: null,
        };
    }

    return null;
}

/** true jika isi pesan sedang dirender (tidak dikosongkan WhatsApp). */
export function isMessageRendered(element: Element): boolean {
    for (const selector of SELECTORS.messageVirtualized) {
        if (element.matches(selector)) return false;
    }
    return queryFirst(SELECTORS.messageVirtualized, element) === null;
}

/** Menentukan arah pesan dari ikon. null jika tidak bisa dipastikan. */
function detectFromMe(element: Element): boolean | null {
    if (queryFirst(SELECTORS.messageIncomingIndicator, element)) return false;
    if (queryFirst(SELECTORS.messageOutgoingIndicator, element)) return true;
    return null;
}

// ======================================================
// Teks, waktu, pengirim
// ======================================================

export interface PrePlainTextResult {
    dateTimeText: string | null;
    senderName: string | null;
}

export function parsePrePlainText(raw: string | null): PrePlainTextResult {
    if (!raw) return { dateTimeText: null, senderName: null };
    const match = PRE_PLAIN_TEXT_PATTERN.exec(raw);
    if (!match) return { dateTimeText: null, senderName: null };

    const dateTimeText = match[1]?.trim() ?? '';
    const senderName = match[2]?.trim() ?? '';

    return {
        dateTimeText: dateTimeText.length > 0 ? dateTimeText : null,
        senderName: senderName.length > 0 ? senderName : null,
    };
}

/** Mengambil teks termasuk emoji (WhatsApp merender emoji sebagai <img alt="...">). */
function extractText(node: Node): string {
    let output = '';
    node.childNodes.forEach((child) => {
        if (child.nodeType === Node.TEXT_NODE) {
            output += child.textContent ?? '';
        } else if (child instanceof HTMLImageElement) {
            output += child.alt;
        } else if (child instanceof HTMLBRElement) {
            output += '\n';
        } else {
            output += extractText(child);
        }
    });
    return output;
}

function trimOrNull(value: string): string | null {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
}

function findMetaTime(element: Element): string | null {
    const spans = Array.from(
        element.querySelectorAll(SELECTORS.messageMetaTime.join(',')),
    );
    let found: string | null = null;
    for (const span of spans) {
        const text = (span.textContent ?? '').trim();
        if (TIME_PATTERN.test(text)) {
            found = text; // ambil yang terakhir (jam biasanya di pojok bawah)
        }
    }
    return found;
}

/** Teks dari elemen paling dalam (tanpa anak elemen). */
function leafTexts(element: Element): string[] {
    return Array.from(element.querySelectorAll('span, div'))
        .filter((node) => node.childElementCount === 0)
        .map((node) => (node.textContent ?? '').trim())
        .filter((text) => text.length > 0);
}

function hasReadMore(element: Element): boolean {
    const candidates = Array.from(
        element.querySelectorAll(SELECTORS.messageReadMore.join(',')),
    );
    return candidates.some((node) =>
        READ_MORE_TEXTS.has((node.textContent ?? '').trim()),
    );
}

// ======================================================
// Foto & dokumen
// ======================================================

/**
 * Mencari <img> foto di dalam pesan.
 * Jika ada beberapa (mis. thumbnail buram + foto), dipilih yang resolusi aslinya terbesar.
 */
export function findPhotoImage(element: Element): HTMLImageElement | null {
    let best: HTMLImageElement | null = null;
    let bestArea = -1;

    for (const selector of SELECTORS.messageImage) {
        const images = Array.from(
            element.querySelectorAll<HTMLImageElement>(selector),
        );
        for (const image of images) {
            if (image.classList.contains('emoji')) continue;
            if (image.width > 0 && image.width < MIN_PHOTO_WIDTH_PX) continue;

            const area = image.naturalWidth * image.naturalHeight;
            if (area > bestArea) {
                best = image;
                bestArea = area;
            }
        }
    }
    return best;
}

export function getImageSource(image: HTMLImageElement): ImageSource {
    const src = image.getAttribute('src') ?? '';
    if (src.startsWith('blob:')) return 'blob';
    if (src.startsWith('data:')) return 'data';
    return 'other';
}

/** Mengembalikan info dokumen jika pesan adalah dokumen, selain itu null. */
function findDocumentInfo(element: Element): DocumentInfo | null {
    const indicator = queryFirst(SELECTORS.messageDocumentIndicator, element);
    const texts = leafTexts(element);
    const metaText =
        texts.find(
            (text) =>
                (text.includes('•') || text.includes('·')) && FILE_SIZE_PATTERN.test(text),
        ) ?? null;

    if (!indicator && !metaText) return null;

    let fileName: string | null = null;

    for (const node of Array.from(element.querySelectorAll('[title]'))) {
        const title = (node.getAttribute('title') ?? '').trim();
        const cleaned = title
            .replace(/^(Download|Unduh)\s+/i, '')
            .replace(/^["“]/, '')
            .replace(/["”]$/, '');
        if (FILE_NAME_PATTERN.test(cleaned)) {
            fileName = cleaned;
            break;
        }
    }

    if (!fileName) {
        fileName = texts.find((text) => FILE_NAME_PATTERN.test(text)) ?? null;
    }

    return { fileName, metaText };
}

// ======================================================
// Penguraian utama
// ======================================================

export type ParseOutcome =
    | { kind: 'message'; message: ParsedMessage }
    | { kind: 'unrecognized' };

/**
 * Mengurai satu elemen pesan yang SUDAH dirender, semua jenis.
 * Tidak pernah mengarang data: yang tidak terbaca = null.
 */
export function parseMessageElement(
    element: Element,
    groupName: string | null,
    now: number = Date.now(),
): ParseOutcome {
    const dataId = parseDataId(element.getAttribute('data-id'));
    if (!dataId) return { kind: 'unrecognized' };

    const warnings: string[] = [];

    // ----- Tentukan jenis pesan (urutan penting) -----
    let kind: MessageKind;
    let document: DocumentInfo | null = null;
    let image: HTMLImageElement | null = null;

    if (queryFirst(SELECTORS.messageVideoIndicator, element)) {
        kind = 'video';
    } else if (queryFirst(SELECTORS.messageAudioIndicator, element)) {
        kind = 'audio';
    } else {
        document = findDocumentInfo(element);
        if (document) {
            kind = 'document';
        } else {
            image = findPhotoImage(element);
            kind = image ? 'photo' : 'text';
        }
    }

    // ----- Teks / caption -----
    const textMatch = queryFirst(SELECTORS.messageText, element);
    let text = textMatch ? trimOrNull(extractText(textMatch.element)) : null;
    if (document && text !== null && text === document.fileName) {
        text = null; // nama file bukan caption
    }
    if (kind === 'text' && !text) {
        kind = 'other';
    }

    if (kind === 'photo' && !text) warnings.push('Caption kosong');
    if (kind === 'document' && !document?.fileName) warnings.push('Nama file tidak terbaca');
    if (kind === 'document' && document?.fileName && IMAGE_FILE_PATTERN.test(document.fileName)) {
        warnings.push('Gambar dikirim sebagai file, foto tidak diambil. Minta kirim ulang sebagai foto jika ini absensi.');
    }
    if (text && hasReadMore(element)) {
        warnings.push('Teks terpotong ("Baca selengkapnya"), buka pesan untuk teks lengkap');
    }

    // ----- Waktu & pengirim -----
    const preMatch = queryFirst(SELECTORS.messagePrePlainText, element);
    const prePlainText =
        preMatch?.element.getAttribute('data-pre-plain-text') ?? null;
    const pre = parsePrePlainText(prePlainText);

    const timeText = findMetaTime(element);
    if (!pre.dateTimeText && !timeText) warnings.push('Waktu pesan tidak terbaca');

    const fromMe = dataId.fromMe ?? detectFromMe(element);
    if (!pre.senderName && fromMe !== true) warnings.push('Nama pengirim tidak terbaca');

    return {
        kind: 'message',
        message: {
            key: dataId.raw,
            messageId: dataId.messageId,
            idFormat: dataId.format,
            kind,
            groupName,
            chatId: dataId.chatId,
            fromMe,
            senderId: dataId.participantId,
            senderName: pre.senderName,
            text,
            document,
            imageSource: image ? getImageSource(image) : null,
            prePlainText,
            dateTimeText: pre.dateTimeText,
            timeText,
            sentAt: null,
            dateSource: 'unknown',
            isoDate: null,
            parsedAt: now,
            warnings,
            matchedSelectors: {
                text: textMatch?.selector ?? null,
                prePlainText: preMatch?.selector ?? null,
            },
            media: null,
        },
    };
}