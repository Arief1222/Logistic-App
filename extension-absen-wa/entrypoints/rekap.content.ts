// Fitur "Rekap Permintaan": panel di WhatsApp Web yang merekap chat permintaan
// (teks/caption) dan tabel kuota dari gambar (OCR). Kode aslinya ada di /rekap.
// @ts-nocheck
import '@/rekap/panel.css';
import '@/rekap/content.js';

export default defineContentScript({
  matches: ['https://web.whatsapp.com/*'],
  runAt: 'document_idle',
  main() {
    // Semua logika berjalan dari file yang di-import di atas.
  },
});
