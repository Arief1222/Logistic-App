import type { ImageSource } from './types';

/** Batasan file foto. */
export const MEDIA_LIMITS = {
  maxBytes: 10 * 1024 * 1024, // 10 MB
  /** Jika lebar DAN tinggi di bawah ini, dianggap thumbnail (bukan foto penuh). */
  minOriginalSide: 200,
  /** Sisi terpanjang pratinjau popup. */
  previewMaxSide: 320,
} as const;

const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type AllowedMimeType = (typeof ALLOWED_MIME_TYPES)[number];

/**
 * Error pengambilan foto.
 * retryable = true  -> boleh dicoba lagi nanti (mis. masih thumbnail)
 * retryable = false -> percuma dicoba lagi (mis. format salah, file terlalu besar)
 */
export class MediaError extends Error {
  readonly retryable: boolean;

  constructor(message: string, retryable: boolean) {
    super(message);
    this.name = 'MediaError';
    this.retryable = retryable;
  }
}

export interface ExtractedImage {
  /** File asli. Akan dikirim ke backend pada Tahap 6. */
  blob: Blob;
  source: ImageSource;
  mimeType: AllowedMimeType;
  sizeBytes: number;
  width: number;
  height: number;
  sha256: string;
  previewDataUrl: string | null;
  warnings: string[];
}

function asciiAt(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.subarray(start, end));
}

/** Menentukan format dari isi file (magic bytes), bukan dari label. */
function sniffMimeType(bytes: Uint8Array): AllowedMimeType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  if (bytes.length >= 12 && asciiAt(bytes, 0, 4) === 'RIFF' && asciiAt(bytes, 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

/** Membaca file dari URL "blob:". */
async function readBlobUrl(src: string): Promise<ArrayBuffer> {
  let response: Response;
  try {
    response = await fetch(src);
  } catch (error) {
    throw new MediaError(`Gagal membaca file foto: ${String(error)}`, true);
  }
  if (!response.ok) {
    throw new MediaError(`Gagal membaca file foto (status ${response.status})`, true);
  }
  return response.arrayBuffer();
}

/** Mengurai URL "data:image/...;base64,...." menjadi byte file. */
function decodeDataUrl(src: string): ArrayBuffer {
  const commaIndex = src.indexOf(',');
  if (commaIndex < 0) {
    throw new MediaError('Data gambar tidak valid', false);
  }
  const meta = src.slice(5, commaIndex);
  if (!meta.includes(';base64')) {
    throw new MediaError('Data gambar bukan format base64', false);
  }

  let binary: string;
  try {
    binary = atob(src.slice(commaIndex + 1));
  } catch {
    throw new MediaError('Data gambar rusak', false);
  }

  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes.buffer;
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

/** Pratinjau kecil untuk popup saja. BUKAN file yang disimpan sebagai bukti absensi. */
function createPreview(bitmap: ImageBitmap, maxSide: number): string | null {
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return null;

  context.drawImage(bitmap, 0, 0, width, height);
  return canvas.toDataURL('image/jpeg', 0.7);
}

/**
 * Mengambil file foto dari elemen <img> pesan WhatsApp.
 * Menerima sumber "blob:" dan "data:", tetapi MENOLAK thumbnail beresolusi kecil.
 * Tidak ada fallback ke screenshot.
 */
export async function extractOriginalImage(
  image: HTMLImageElement,
): Promise<ExtractedImage> {
  const src = image.getAttribute('src') ?? '';

  let source: ImageSource;
  let buffer: ArrayBuffer;
  if (src.startsWith('blob:')) {
    source = 'blob';
    buffer = await readBlobUrl(src);
  } else if (src.startsWith('data:')) {
    source = 'data';
    buffer = decodeDataUrl(src);
  } else {
    throw new MediaError('Sumber gambar tidak didukung', false);
  }

  if (buffer.byteLength === 0) {
    throw new MediaError('File foto kosong', false);
  }
  if (buffer.byteLength > MEDIA_LIMITS.maxBytes) {
    throw new MediaError(
      `Ukuran foto melebihi batas ${MEDIA_LIMITS.maxBytes / 1024 / 1024} MB`,
      false,
    );
  }

  const header = new Uint8Array(buffer, 0, Math.min(16, buffer.byteLength));
  const mimeType = sniffMimeType(header);
  if (!mimeType) {
    throw new MediaError('Format file bukan JPEG, PNG, atau WEBP', false);
  }

  const blob = new Blob([buffer], { type: mimeType });

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    throw new MediaError('File foto rusak atau tidak bisa dibaca', false);
  }

  try {
    if (
      bitmap.width < MEDIA_LIMITS.minOriginalSide &&
      bitmap.height < MEDIA_LIMITS.minOriginalSide
    ) {
      throw new MediaError(
        `Masih thumbnail (${bitmap.width}×${bitmap.height} px), menunggu foto resolusi penuh`,
        true,
      );
    }

    const warnings: string[] = [];
    if (mimeType === 'image/webp') {
      warnings.push('Format WEBP, kemungkinan stiker');
    }

    const sha256 = await sha256Hex(buffer);

    return {
      blob,
      source,
      mimeType,
      sizeBytes: buffer.byteLength,
      width: bitmap.width,
      height: bitmap.height,
      sha256,
      previewDataUrl: createPreview(bitmap, MEDIA_LIMITS.previewMaxSide),
      warnings,
    };
  } finally {
    bitmap.close();
  }
}