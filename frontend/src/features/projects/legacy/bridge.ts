/**
 * Jembatan untuk modul proyek Gateway & SCM dan skrip pembantunya (public/legacy/).
 *
 * Kode modul tersebut (± 14 ribu baris, termasuk rumus gaji/invoice yang diverifikasi terhadap GW.html & SCM.html)
 * dipertahankan apa adanya. Skrip-skrip itu memakai beberapa fungsi global dari dashboard lama
 * (api, headers, esc, API, uiToast, v59Modal, currentUser, currentPerms, …). Modul ini menyediakannya dari aplikasi React.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { friendlyError } from "@/shared/api/client";
import { saveState } from "@/shared/api/saveState";
import { sessionStore } from "@/shared/auth/session";
import type { Permissions, User } from "@/shared/auth/types";

type ToastFn = (message: string, kind?: string, ms?: number) => void;

const state: { user: User | null; perms: Permissions | null; toast: ToastFn } = {
  user: null,
  perms: null,
  toast: (m) => console.log(m),
};

export function setBridgeAuth(user: User | null, perms: Permissions | null) {
  state.user = user;
  state.perms = perms;
}
export function setBridgeToaster(fn: ToastFn) {
  state.toast = fn;
}

const esc = (v: unknown) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

const headers = (extra: Record<string, string> = {}) => {
  const t = sessionStore.token();
  return { ...(t ? { Authorization: "Bearer " + t } : {}), ...extra };
};

const WRITE = /^(POST|PUT|PATCH|DELETE)$/i;
const SAVE_SKIP = /\/(search|xlsx\/read|auth\/login|auth\/logout|ai\/claude|alerts|module-names|module-bank-lookup|overview)/;

/** Sama dengan api() dashboard lama: mengembalikan Response, melempar Error dengan pesan ramah bila gagal. */
async function legacyApi(path: string, opts: RequestInit & { headers?: Record<string, string> } = {}): Promise<Response> {
  const track = WRITE.test(opts.method || "GET") && !SAVE_SKIP.test(path);
  if (track) saveState.begin();
  let r: Response;
  try {
    r = await fetch(location.origin + path, { ...opts, headers: headers(opts.headers || {}) });
  } catch {
    if (track) saveState.end(false, "Server tidak terjangkau");
    const err: any = new Error(friendlyError(0));
    err.status = 0;
    throw err;
  }
  if (!r.ok) {
    let b: any = {};
    try {
      b = await r.json();
    } catch {
      /* bukan JSON */
    }
    if (r.status === 401 && sessionStore.token()) window.dispatchEvent(new CustomEvent("session-expired", { detail: b.detail || "" }));
    const err: any = new Error(friendlyError(r.status, typeof b.detail === "string" ? b.detail : b.message));
    err.status = r.status;
    err.body = b;
    if (track) saveState.end([400, 403, 409].includes(r.status), err.message);
    throw err;
  }
  if (track) saveState.end(true);
  return r;
}

/** Dialog sederhana (dipakai v59.js & v59-template.js lewat window.v59Modal). */
function createModalApi() {
  let modalEl: HTMLDivElement | null = null;
  const onEsc = (e: KeyboardEvent) => e.key === "Escape" && closeModal();
  function closeModal() {
    if (modalEl) {
      modalEl.remove();
      modalEl = null;
      document.removeEventListener("keydown", onEsc);
    }
  }
  function openModal(html: string) {
    closeModal();
    const w = document.createElement("div");
    w.className = "ui-dialog doc-modal";
    w.setAttribute("role", "dialog");
    w.setAttribute("aria-modal", "true");
    w.innerHTML = `<div class="ui-dialog-card doc-edit-card">${html}</div>`;
    w.addEventListener("mousedown", (e) => e.target === w && closeModal());
    document.body.appendChild(w);
    modalEl = w;
    document.addEventListener("keydown", onEsc);
    const first = w.querySelector<HTMLElement>("input:not([readonly]),select");
    if (first) setTimeout(() => first.focus(), 30);
    return w;
  }
  /** Sembunyikan dialog tanpa menutupnya (proses tetap berjalan; dibuka lagi dari panel Proses). */
  function minimizeModal(w: HTMLElement) {
    w.classList.add("minimized");
    if (modalEl === w) {
      modalEl = null;
      document.removeEventListener("keydown", onEsc);
    }
  }
  function restoreModal(w: HTMLDivElement) {
    if (!w.isConnected) return;
    if (modalEl && modalEl !== w) closeModal();
    w.classList.remove("minimized");
    modalEl = w;
    document.addEventListener("keydown", onEsc);
  }
  const modalError = (w: HTMLElement, msg: string) => {
    const s = w.querySelector("[data-modal-status]");
    if (s) {
      s.textContent = msg;
      s.classList.add("warn-text");
    }
  };
  return { openModal, closeModal, modalError, minimizeModal, restoreModal };
}

function wibParts(v: unknown) {
  if (!v) return null;
  const d = new Date(v as string);
  if (Number.isNaN(d.getTime())) return null;
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

let installed = false;

/** Pasang fungsi global sekali (idempoten). */
export function installLegacyBridge() {
  if (installed) return;
  installed = true;
  const w = window as any;
  w.API = location.origin;
  w.esc = esc;
  w.headers = headers;
  w.api = legacyApi;
  w.friendlyError = friendlyError;
  w.wibParts = wibParts;
  w.uiToast = (m: string, kind = "info", ms = 4200) => state.toast(m, kind === "ok" ? "ok" : kind, ms);
  w.v59Modal = createModalApi();
  w.SaveState = { begin: saveState.begin, end: saveState.end };
  const getters: Record<string, () => unknown> = {
    currentUser: () => state.user,
    currentPerms: () => state.perms ?? { menus: [] },
    dashboardToken: () => sessionStore.token(),
  };
  for (const [k, get] of Object.entries(getters)) Object.defineProperty(w, k, { get, configurable: true });
}

const loaded = new Map<string, Promise<void>>();

/** Muat skrip klasik (bukan ES module) sekali saja. */
export function loadScript(src: string): Promise<void> {
  if (!loaded.has(src)) {
    loaded.set(
      src,
      new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = src;
        s.onload = () => resolve();
        s.onerror = () => {
          loaded.delete(src);
          reject(new Error("Gagal memuat " + src));
        };
        document.head.appendChild(s);
      }),
    );
  }
  return loaded.get(src)!;
}

/** Skrip pembantu bersama modul (urutan penting: v59 → template → OCR → parser rekap → WA). Parser rekap = salinan extension-absen-wa/utils/rekap. */
export async function loadLegacyHelpers() {
  installLegacyBridge();
  for (const f of ["v59.js", "v59-template.js", "v60-ocr.js", "rekap-ocrtable.js", "rekap-permintaan.js", "v62-wa.js"]) await loadScript(`/legacy/helpers/${f}`);
}
