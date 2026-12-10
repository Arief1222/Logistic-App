import { watchStorageKey } from '../storage-helpers';

/**
 * Alamat dashboard Monitoring Center & kunci extension.
 * Diisi dari popup (bukan saat build), disimpan di storage lokal extension.
 */
export interface BackendConfig {
  baseUrl: string;
  apiKey: string;
}

const BACKEND_KEY = 'backendConfig';

/** Normalisasi alamat server: hanya http/https, tanpa path/query. null = tidak valid. */
export function normalizeBaseUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  return url.origin;
}

/** Pola izin host untuk alamat server (mis. "https://absen.contoh.id/*"). */
export function originPattern(baseUrl: string): string {
  return `${new URL(baseUrl).origin}/*`;
}

/** true = alamat http di luar komputer/LAN sendiri (kunci terkirim tanpa enkripsi). */
export function isInsecure(baseUrl: string): boolean {
  const url = new URL(baseUrl);
  if (url.protocol === 'https:') return false;
  return !/^(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/.test(url.hostname);
}

function normalize(value: unknown): BackendConfig | null {
  if (typeof value !== 'object' || value === null) return null;
  const candidate = value as Partial<BackendConfig>;
  const baseUrl = typeof candidate.baseUrl === 'string' ? normalizeBaseUrl(candidate.baseUrl) : null;
  const apiKey = typeof candidate.apiKey === 'string' ? candidate.apiKey.trim() : '';
  if (!baseUrl || !apiKey) return null;
  return { baseUrl, apiKey };
}

/** Konfigurasi backend; null jika belum diisi di popup. */
export async function getBackendConfig(): Promise<BackendConfig | null> {
  const result = await browser.storage.local.get(BACKEND_KEY);
  return normalize(result[BACKEND_KEY]);
}

export async function saveBackendConfig(config: BackendConfig): Promise<void> {
  await browser.storage.local.set({ [BACKEND_KEY]: config });
}

export async function clearBackendConfig(): Promise<void> {
  await browser.storage.local.remove(BACKEND_KEY);
}

export function watchBackendConfig(callback: (config: BackendConfig | null) => void): () => void {
  return watchStorageKey('local', BACKEND_KEY, (value) => callback(normalize(value)));
}

/** Izin akses ke alamat server sudah diberikan? (diminta saat menyimpan di popup) */
export async function hasHostPermission(baseUrl: string): Promise<boolean> {
  try {
    return await browser.permissions.contains({ origins: [originPattern(baseUrl)] });
  } catch {
    return false;
  }
}

/**
 * Kode sambung dari dashboard (tab Absen WA → Kunci extension → "Salin kode sambung"):
 * "MCWA1." + base64url(JSON {u: alamat server, k: kunci}). Juga menerima teks "Alamat server: …  Kunci: shwa_…".
 * null = bukan kode sambung yang valid.
 */
export function parseConnectCode(raw: string): BackendConfig | null {
  const text = raw.trim();
  if (!text) return null;
  const m = /MCWA1\.([A-Za-z0-9_-]+)/.exec(text);
  if (m?.[1]) {
    try {
      const b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
      const json = JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))) as { u?: unknown; k?: unknown };
      const baseUrl = typeof json.u === 'string' ? normalizeBaseUrl(json.u) : null;
      const apiKey = typeof json.k === 'string' ? json.k.trim() : '';
      return baseUrl && apiKey.startsWith('shwa_') ? { baseUrl, apiKey } : null;
    } catch {
      return null;
    }
  }
  const url = /(https?:\/\/[^\s"'<>]+)/i.exec(text);
  const key = /(shwa_[A-Za-z0-9_-]{20,})/.exec(text);
  const baseUrl = url?.[1] ? normalizeBaseUrl(url[1]) : null;
  return baseUrl && key?.[1] ? { baseUrl, apiKey: key[1] } : null;
}
