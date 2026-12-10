import { defineConfig } from 'wxt';

// Dokumentasi: https://wxt.dev/api/config.html
export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'WA Tools · Monitoring Center',
    description:
      'Satu extension untuk WhatsApp Web: Monitor Absensi (foto & pesan absen ke dashboard) dan Rekap Permintaan (permintaan PHL/MP + tabel kuota gambar, dibaca PaddleOCR di server).',
    // Least privilege:
    // - storage : status, pengaturan, antrian
    // - alarms  : jadwal kirim ulang antrian saat server offline
    permissions: ['storage', 'alarms'],
    // Alamat dashboard berbeda-beda per perusahaan: izin host diminta saat alamat disimpan di popup (hanya alamat itu).
    optional_host_permissions: ['https://*/*', 'http://*/*'],
  },
});
