/**
 * Penyimpanan Rekap Permintaan di browser + sinkron ke dashboard.
 *
 * Kunci storage sama dengan WA Tools 1.0 (wa_rekap_items_v1 / wa_rekap_tables_v1 / wa_rekap_vendor_v1). Catatan: data
 * hanya ikut bila extension yang sama diperbarui (WA Tools 1.0 terpisah = data tidak pindah). Item yang belum terkirim ditandai di `wa_rekap_unsynced_v1`.
 */
import { getBackendConfig, hasHostPermission } from '../backend/config';
import { rekapSync } from '../backend/client';

export const ITEMS_KEY = 'wa_rekap_items_v1';
export const TABLES_KEY = 'wa_rekap_tables_v1';
export const VENDOR_KEY = 'wa_rekap_vendor_v1';
const UNSYNCED_KEY = 'wa_rekap_unsynced_v1';
const SYNC_STATUS_KEY = 'wa_rekap_sync_v1';
export const SYNC_STATUS_KEY_PUBLIC = SYNC_STATUS_KEY;

export interface RekapItem {
  tanggal: string;
  tanggalEksplisit: boolean;
  shift: string;
  jam: string;
  qty: number | null;
  jenis: string;
  project: string;
  mentions: string[];
  viaGambar: boolean;
  teks: string;
  chat?: string;
  pengirim?: string;
  waktuKirim?: string;
}

export interface RekapTable {
  table: unknown;
  words?: unknown;
  msgDate: string;
  chat: string;
}

export interface RekapSyncStatus {
  at: number | null;
  ok: boolean;
  message: string;
  sentItems: number;
  sentTables: number;
}

type Dict<T> = Record<string, T>;

async function getObj<T>(key: string): Promise<Dict<T>> {
  const res = await browser.storage.local.get(key);
  const v: unknown = res[key];
  return v && typeof v === 'object' ? (v as Dict<T>) : {};
}

export async function loadRekap(): Promise<{ items: Dict<RekapItem>; tables: Dict<RekapTable> }> {
  return { items: await getObj<RekapItem>(ITEMS_KEY), tables: await getObj<RekapTable>(TABLES_KEY) };
}

export async function loadSyncStatus(): Promise<RekapSyncStatus> {
  const res = await browser.storage.local.get(SYNC_STATUS_KEY);
  const v = res[SYNC_STATUS_KEY] as RekapSyncStatus | undefined;
  return v ?? { at: null, ok: false, message: 'Belum pernah dikirim ke dashboard.', sentItems: 0, sentTables: 0 };
}

/** Tandai item/tabel yang perlu dikirim (dipanggil content script/popup setelah menyimpan data baru). */
export async function markUnsynced(itemIds: string[], tableIds: string[]): Promise<void> {
  const cur = await getObj<boolean>(UNSYNCED_KEY);
  itemIds.forEach((id) => (cur['i|' + id] = true));
  tableIds.forEach((id) => (cur['t|' + id] = true));
  await browser.storage.local.set({ [UNSYNCED_KEY]: cur });
}

let syncing = false;

/** Kirim item/tabel yang belum terkirim. `all` = kirim ulang semuanya (tombol "Kirim ulang"). */
export async function syncRekap(all = false): Promise<RekapSyncStatus> {
  if (syncing) return loadSyncStatus();
  syncing = true;
  try {
    const config = await getBackendConfig();
    if (!config || !(await hasHostPermission(config.baseUrl))) {
      const st: RekapSyncStatus = { ...(await loadSyncStatus()), ok: false, message: 'Server belum diatur di popup (Monitor Absensi → Server dashboard).' };
      await browser.storage.local.set({ [SYNC_STATUS_KEY]: st });
      return st;
    }
    const { items, tables } = await loadRekap();
    const pending = await getObj<boolean>(UNSYNCED_KEY);
    const itemIds = Object.keys(items).filter((id) => all || pending['i|' + id]);
    const tableIds = Object.keys(tables).filter((id) => all || pending['t|' + id]);
    if (!itemIds.length && !tableIds.length) return loadSyncStatus();
    let sentItems = 0;
    let sentTables = 0;
    // Bertahap: 200 item / 20 tabel per kiriman (batas server 500 / 50).
    const rounds = Math.max(Math.ceil(itemIds.length / 200), Math.ceil(tableIds.length / 20));
    for (let k = 0; k < rounds; k++) {
      const ib = itemIds.slice(k * 200, (k + 1) * 200);
      const tb = tableIds.slice(k * 20, (k + 1) * 20);
      const res = await rekapSync(config, {
        items: ib.map((id) => items[id]),
        tables: tb.flatMap((id) => {
          const t = tables[id];
          return t ? [{ table: t.table, msgDate: t.msgDate, chat: t.chat }] : [];
        }),
      });
      if (!res.ok) {
        const st: RekapSyncStatus = { at: Date.now(), ok: false, message: res.message, sentItems, sentTables };
        await browser.storage.local.set({ [SYNC_STATUS_KEY]: st });
        return st;
      }
      ib.forEach((id) => delete pending['i|' + id]);
      tb.forEach((id) => delete pending['t|' + id]);
      sentItems += ib.length;
      sentTables += tb.length;
      await browser.storage.local.set({ [UNSYNCED_KEY]: pending });
    }
    const st: RekapSyncStatus = {
      at: Date.now(),
      ok: true,
      message: `${sentItems} permintaan & ${sentTables} tabel kuota terkirim ke dashboard.`,
      sentItems,
      sentTables,
    };
    await browser.storage.local.set({ [SYNC_STATUS_KEY]: st });
    return st;
  } finally {
    syncing = false;
  }
}

export async function countRekap(): Promise<{ items: number; tables: number; unsynced: number }> {
  const { items, tables } = await loadRekap();
  const pending = await getObj<boolean>(UNSYNCED_KEY);
  return { items: Object.keys(items).length, tables: Object.keys(tables).length, unsynced: Object.keys(pending).length };
}
