export interface RekapItem {
  id: string;
  chat: string;
  sender: string;
  sent_at: string;
  tanggal: string;
  tanggal_eksplisit: boolean;
  shift: string;
  jam: string;
  qty: number | null;
  jenis: string;
  project: string;
  teks: string;
  mentions: string[];
  via_gambar: boolean;
  pengantar_gambar: boolean;
  hidden: boolean;
  key_name: string | null;
  site: string;
  received_at: string;
}
export interface RekapSummary {
  tanggal: string;
  project: string;
  slot: string;
  total: number;
  ada_qty: boolean;
  pesan: number;
  tanpa_jumlah: number;
  jenis: string[];
}
export interface RekapKuota {
  image_id: string;
  gateway: string;
  shift: string;
  vendor: string;
  hari: string;
  tanggal: string;
  jumlah: number;
  dikoreksi: boolean;
  cocok_total: boolean;
  chat: string;
  msg_date: string;
}
export interface RekapImage {
  id: string;
  chat: string;
  msg_date: string;
  rows: number;
  hidden: boolean;
  updated_at: string;
  key_name: string;
  dipakai: boolean;
}
export interface RekapResponse {
  date_from: string;
  date_to: string;
  items: RekapItem[];
  summary: RekapSummary[];
  kuota: RekapKuota[];
  images: RekapImage[];
  totals: { orang: number; pesan: number; tanpa_jumlah: number; kuota: number; kuota_baris_lama: number };
  chats: string[];
  projects: string[];
  vendors: string[];
  last_received: string;
}
