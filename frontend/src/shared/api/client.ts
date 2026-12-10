/**
 * Klien HTTP untuk API backend (FastAPI).
 *
 * - Token sesi otomatis ditambahkan (Authorization: Bearer …).
 * - Pesan kesalahan diterjemahkan menjadi kalimat yang menyebut langkah berikutnya.
 * - 401 memicu event "session-expired" sehingga aplikasi kembali ke halaman login.
 */
import { sessionStore } from "@/shared/auth/session";
import { saveState } from "@/shared/api/saveState";

export class ApiError extends Error {
  status: number;
  body: Record<string, unknown>;
  constructor(message: string, status: number, body: Record<string, unknown> = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

export function friendlyError(status: number, detail?: unknown): string {
  const d = typeof detail === "string" ? detail : "";
  if (!status) return "Server tidak terjangkau. Periksa koneksi internet lalu coba lagi.";
  if (status === 403) return (d || "Akses ditolak.") + " Minta akun kunci menambah hak akses Anda bila memang perlu.";
  if (status === 404) return d || "Data tidak ditemukan — mungkin sudah dihapus. Muat ulang halaman.";
  if (status === 409) return d || "Data sudah diubah pengguna lain. Muat ulang halaman lalu ulangi perubahan.";
  if (status === 413) return d || "Data/berkas terlalu besar. Perkecil ukurannya lalu coba lagi.";
  if (status === 429) return d || "Terlalu banyak permintaan. Tunggu sebentar lalu coba lagi.";
  if (status >= 500)
    return (d ? d + " " : "") + "Terjadi kesalahan di server. Coba lagi; bila berulang, hubungi admin dengan menyebut waktu kejadian.";
  return d || `Permintaan tidak bisa diproses (HTTP ${status}).`;
}

type Query = Record<string, string | number | boolean | null | undefined>;

export interface RequestOptions extends Omit<RequestInit, "body"> {
  query?: Query;
  json?: unknown;
  form?: FormData;
  /** Jangan tampilkan status "Menyimpan…" di header (mis. pencarian, pratinjau). */
  silent?: boolean;
}

const WRITE = /^(POST|PUT|PATCH|DELETE)$/i;

export function buildUrl(path: string, query?: Query): string {
  if (!query) return path;
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === "") continue;
    qs.set(k, String(v));
  }
  const s = qs.toString();
  return s ? `${path}${path.includes("?") ? "&" : "?"}${s}` : path;
}

export function authHeaders(extra: HeadersInit = {}): Headers {
  const h = new Headers(extra);
  const token = sessionStore.token();
  if (token && !h.has("Authorization")) h.set("Authorization", `Bearer ${token}`);
  return h;
}

/** Permintaan mentah: mengembalikan Response (untuk unduhan berkas). Melempar ApiError bila gagal. */
export async function request(path: string, opts: RequestOptions = {}): Promise<Response> {
  const { query, json, form, silent, headers, ...init } = opts;
  const method = (init.method || (json !== undefined || form ? "POST" : "GET")).toUpperCase();
  const h = authHeaders(headers);
  let body: BodyInit | undefined;
  if (json !== undefined) {
    h.set("Content-Type", "application/json");
    body = JSON.stringify(json);
  } else if (form) body = form;
  const track = WRITE.test(method) && !silent;
  if (track) saveState.begin();
  let res: Response;
  try {
    res = await fetch(buildUrl(path, query), { ...init, method, headers: h, body });
  } catch {
    if (track) saveState.end(false, "Server tidak terjangkau");
    throw new ApiError(friendlyError(0), 0);
  }
  if (!res.ok) {
    let b: Record<string, unknown> = {};
    try {
      b = await res.json();
    } catch {
      /* bukan JSON */
    }
    if (res.status === 401 && sessionStore.token() && !b.otp_required) {
      window.dispatchEvent(new CustomEvent("session-expired", { detail: String(b.detail || "") }));
    }
    const err = new ApiError(friendlyError(res.status, b.detail ?? b.message), res.status, b);
    if (track) saveState.end([400, 403, 409].includes(res.status), err.message);
    throw err;
  }
  if (track) saveState.end(true);
  return res;
}

async function json<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const res = await request(path, opts);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  get: <T>(path: string, query?: Query, opts: RequestOptions = {}) => json<T>(path, { ...opts, query, method: "GET" }),
  post: <T>(path: string, body?: unknown, opts: RequestOptions = {}) => json<T>(path, { ...opts, json: body ?? {}, method: "POST" }),
  put: <T>(path: string, body?: unknown, opts: RequestOptions = {}) => json<T>(path, { ...opts, json: body ?? {}, method: "PUT" }),
  patch: <T>(path: string, body?: unknown, opts: RequestOptions = {}) => json<T>(path, { ...opts, json: body ?? {}, method: "PATCH" }),
  delete: <T>(path: string, opts: RequestOptions = {}) => json<T>(path, { ...opts, method: "DELETE" }),
  upload: <T>(path: string, form: FormData, opts: RequestOptions = {}) => json<T>(path, { ...opts, form, method: opts.method || "POST" }),
};

/** Unduh respons sebagai berkas dengan nama dari header Content-Disposition (bila ada). */
export async function downloadFile(path: string, fallbackName: string, opts: RequestOptions = {}): Promise<void> {
  const res = await request(path, { silent: true, ...opts });
  const cd = res.headers.get("content-disposition") || "";
  const m = /filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i.exec(cd);
  const name = m ? decodeURIComponent(m[1] || m[2]) : fallbackName;
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Buka berkas (PDF/gambar) yang butuh login di tab baru. */
export async function openFile(path: string): Promise<void> {
  const win = window.open("", "_blank");
  try {
    const res = await request(path, { silent: true });
    const url = URL.createObjectURL(await res.blob());
    if (win) win.location.href = url;
    else window.open(url, "_blank");
    setTimeout(() => URL.revokeObjectURL(url), 120_000);
  } catch (e) {
    win?.close();
    throw e;
  }
}

/** Unggah FormData dengan progres (XMLHttpRequest). Membalas JSON; melempar ApiError bila gagal. */
export function uploadWithProgress<T = unknown>(path: string, form: FormData, onProgress?: (fraction: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("POST", path);
    authHeaders().forEach((v, k) => x.setRequestHeader(k, v));
    x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    x.onload = () => {
      let b: Record<string, unknown> = {};
      try {
        b = JSON.parse(x.responseText || "{}");
      } catch {
        /* bukan JSON */
      }
      if (x.status >= 200 && x.status < 300) resolve(b as T);
      else {
        if (x.status === 401 && sessionStore.token()) window.dispatchEvent(new CustomEvent("session-expired", { detail: String(b.detail || "") }));
        reject(new ApiError(friendlyError(x.status, b.detail ?? b.message), x.status, b));
      }
    };
    x.onerror = () => reject(new ApiError(friendlyError(0), 0));
    x.send(form);
  });
}
