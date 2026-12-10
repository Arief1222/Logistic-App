/**
 * Kondisi halaman WhatsApp Web.
 * - loading : halaman sedang memuat
 * - qr      : belum login (menampilkan QR code)
 * - ready   : sudah login, daftar chat tampil
 * - unknown : tidak ada selector yang cocok (kemungkinan DOM berubah)
 */
export type WaState = 'loading' | 'qr' | 'ready' | 'unknown';

/** Selector mana yang cocok (untuk diagnostik). null = tidak ada yang cocok. */
export interface MatchedSelectors {
  appReady: string | null;
  qrCode: string | null;
  loading: string | null;
  conversationTitle: string | null;
}

/** Hasil deteksi kondisi halaman di content script. */
export interface DetectionResult {
  state: WaState;
  activeChatTitle: string | null;
  matchedSelectors: MatchedSelectors;
}

/** Ringkasan pemindaian terakhir (ditampilkan di Diagnostik popup). */
export interface ScanDiagnostics {
  at: number;
  /** Jumlah elemen pesan (data-id) di layar. */
  totalElements: number;
  /** Pesan baru yang isinya sedang dirender. */
  rendered: number;
  /** Pesan yang isinya dikosongkan WhatsApp (data-virtualized). */
  virtualized: number;
  /** Pesan teks/lainnya yang masih menunggu konfirmasi jenis. */
  waitingConfirm: number;
  /** Pesan yang dilewati karena sebelum tanggal filter. */
  skippedBeforeDate: number;
  /** Format tanggal WhatsApp yang terdeteksi/dipakai. */
  dateOrder: 'mdy' | 'dmy' | null;
  /** Jumlah label pemisah tanggal (TODAY, YESTERDAY, 11/25/2026) yang terdeteksi. */
  daySeparators: number;
  /** Contoh label pemisah tanggal terakhir yang terbaca. */
  separatorSample: string | null;
  /** Foto yang masih dalam antrian pengambilan. */
  pendingMedia: number;
  newIdFormat: number;
  legacyIdFormat: number;
}

/** Data status yang dikirim content script ke background. */
export interface WaStatusPayload extends DetectionResult {
  url: string;
  detectedAt: number;
  scan: ScanDiagnostics | null;
}

/** Data status yang disimpan background dan dibaca popup. */
export interface StoredWaStatus extends WaStatusPayload {
  tabId: number | null;
  receivedAt: number;
}

/**
 * Format atribut data-id:
 * - new    : hanya Message ID, mis. "3AEBAC3C44F12B348CF7"
 * - legacy : "false_<chatId>@g.us_<messageId>_<participant>" (WhatsApp versi lama)
 */
export type IdFormat = 'new' | 'legacy';

/** Hasil penguraian atribut data-id. Data yang tidak tersedia = null. */
export interface ParsedDataId {
  raw: string;
  format: IdFormat;
  messageId: string;
  fromMe: boolean | null;
  chatId: string | null;
  participantId: string | null;
}

/** Jenis pesan. */
export type MessageKind = 'photo' | 'text' | 'document' | 'video' | 'audio' | 'other';

/**
 * Sumber gambar di gelembung pesan:
 * - blob  : file di memori browser
 * - data  : file tertanam langsung (base64)
 * - other : sumber lain
 */
export type ImageSource = 'blob' | 'data' | 'other';

/** Informasi dokumen. File TIDAK diunduh, hanya nama & keterangannya. */
export interface DocumentInfo {
  fileName: string | null;
  /** Keterangan dari WhatsApp, mis. "ZIP • 66 MB". */
  metaText: string | null;
}

/** Foto berhasil diambil dalam resolusi penuh. */
export interface MediaReady {
  status: 'ready';
  source: ImageSource;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  sha256: string;
  /** Pratinjau kecil (maks 160 px) HANYA untuk tampilan popup. */
  previewDataUrl: string | null;
  checks: number;
  warnings: string[];
}

/** Foto gagal diambil. Tidak ada data foto palsu. */
export interface MediaFailed {
  status: 'failed';
  reason: string;
  checks: number;
}

export type MediaResult = MediaReady | MediaFailed;

/** Pesan yang berhasil dibaca (semua jenis). */
export interface ParsedMessage {
  /** Nilai data-id asli, dipakai sebagai kunci anti-duplikasi. */
  key: string;
  messageId: string;
  idFormat: IdFormat;
  kind: MessageKind;
  /** Nama grup tempat pesan dibaca (judul chat yang sedang dibuka). */
  groupName: string | null;
  /** ID grup WhatsApp, hanya tersedia di format lama. */
  chatId: string | null;
  /** null = arah pesan tidak bisa dipastikan. */
  fromMe: boolean | null;
  senderId: string | null;
  senderName: string | null;
  /**
   * Teks pesan apa adanya (hanya di-trim):
   * isi pesan teks, atau caption foto/dokumen.
   */
  text: string | null;
  /** Hanya untuk kind = 'document'. */
  document: DocumentInfo | null;
  /** Hanya untuk kind = 'photo'. */
  imageSource: ImageSource | null;
  prePlainText: string | null;
  dateTimeText: string | null;
  timeText: string | null;
  /** Waktu kirim (epoch ms) dari teks tanggal WhatsApp. null = tidak diketahui. */
  sentAt: number | null;
  /** exact = dari pesan itu sendiri, estimated = diperkirakan dari pesan sekitar, unknown = tidak diketahui. */
  dateSource: 'exact' | 'separator' | 'estimated' | 'unknown';
  /** Tanggal pesan 'YYYY-MM-DD' (pasti atau perkiraan). null = tidak diketahui. */
  isoDate: string | null;
  parsedAt: number;
  warnings: string[];
  matchedSelectors: {
    text: string | null;
    prePlainText: string | null;
  };
  /** Hanya untuk kind = 'photo'. null = foto belum diproses. */
  media: MediaResult | null;
}

/** File foto yang dikirim dari content script ke background (base64). */
export interface PhotoFilePayload {
  key: string;
  mimeType: string;
  base64: string;
}

/** Hasil satu kali pemindaian / pemrosesan pesan. */
export interface MessageBatch {
  messages: ParsedMessage[];
  /** File foto asli untuk pesan berjenis photo (hanya saat foto selesai diproses). */
  files?: PhotoFilePayload[];
  unrecognized: number;
  failed: number;
}