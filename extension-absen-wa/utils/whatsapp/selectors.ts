/**
 * SEMUA selector WhatsApp Web dikumpulkan di file ini.
 *
 * WhatsApp Web bukan API resmi dan struktur HTML-nya bisa berubah kapan saja.
 * Setiap kebutuhan punya beberapa kandidat, dicoba berurutan dari atas.
 * Jika WhatsApp berubah, cukup perbarui file ini.
 *
 * Terakhir diverifikasi: November 2026 (data-id = Message ID saja,
 * isi pesan memakai data-virtualized, foto bersumber data:/blob:).
 */
export const SELECTORS = {
  // ---------- Kondisi halaman ----------
  appReady: [
    '#pane-side',
    '#side',
    'div[aria-label="Chat list"]',
    'div[aria-label="Daftar chat"]',
  ],
  qrCode: [
    'canvas[aria-label*="Scan"]',
    'canvas[aria-label*="scan"]',
    'canvas[aria-label*="Pindai"]',
    'div[data-ref] canvas',
    'div[data-ref]',
  ],
  loading: ['progress', '#initial_startup', '[data-testid="startup"]'],

  // ---------- Panel percakapan ----------
  conversationPanel: ['#main'],
  conversationTitle: [
    '#main header span[dir="auto"][title]',
    '#main header span[dir="auto"]',
    '#main header [title]',
  ],

  // ---------- Pesan: struktur ----------
  /** Elemen pesan yang memiliki atribut data-id. */
  messageWithId: ['#main [data-id]'],
  /** Penanda isi pesan sedang dikosongkan WhatsApp. */
  messageVirtualized: ['[data-virtualized="true"]'],
  /** Penanda pesan keluar (dikirim akun ini). */
  messageOutgoingIndicator: [
    '[data-icon="tail-out"]',
    '[data-icon="msg-dblcheck"]',
    '[data-icon="msg-check"]',
    '[data-icon="msg-time"]',
  ],
  /** Penanda pesan masuk (dikirim orang lain). */
  messageIncomingIndicator: ['[data-icon="tail-in"]'],

  // ---------- Pesan: jenis ----------
  /** Penanda video. */
  messageVideoIndicator: [
    '[data-icon="media-play"]',
    '[data-icon="video-pip"]',
    '[data-icon="media-gif"]',
    'video',
  ],
  /** Penanda audio / voice note. */
  messageAudioIndicator: [
    '[data-icon="audio-play"]',
    '[data-icon="ptt-play"]',
    '[data-icon="audio-download"]',
    '[data-icon="ptt-status"]',
    'audio',
  ],
  /** Penanda dokumen (dilengkapi deteksi teks "ZIP • 66 MB" di parser). */
  messageDocumentIndicator: [
    '[data-icon^="document"]',
    '[data-icon*="-document"]',
    '[title^="Download \\""]',
    '[title^="Unduh \\""]',
  ],
  /** Gambar di dalam pesan. */
  messageImage: ['img[src^="blob:"]', 'img[src^="data:image"]'],

  // ---------- Pesan: isi ----------
  /** Teks pesan / caption. */
  messageText: [
    '[data-pre-plain-text] span.selectable-text',
    'span.selectable-text.copyable-text',
    'span.selectable-text',
    '[data-pre-plain-text]',
  ],
  /** Elemen dengan atribut "[jam, tanggal] Nama Pengirim: ". */
  messagePrePlainText: ['[data-pre-plain-text]'],
  /** Kandidat teks jam di pojok gelembung. */
  messageMetaTime: ['span[dir="auto"]'],
  /** Kandidat tombol "Baca selengkapnya". */
  messageReadMore: ['[role="button"]', 'span', 'div'],
} as const satisfies Record<string, readonly string[]>;