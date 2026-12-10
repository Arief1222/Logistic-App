/**
 * Host modul proyek (Gateway/SCM) di dalam Shadow DOM + sandbox (port dari ModHost dashboard lama).
 *
 * Modul ditulis sebagai halaman mandiri; sandbox membuatnya merasa berada di halaman sendiri:
 *   - document  → hanya isi modul (getElementById/querySelector di dalam modul)
 *   - window    → objek milik modul; properti global browser tetap bisa dibaca
 *   - fetch     → otomatis memakai sesi login; modul tidak pernah membaca token
 *   - parent    → jembatan pesan ke aplikasi (daftar site, hasil sinkron) lewat event "module-message"
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { saveState } from "@/shared/api/saveState";
import { sessionStore } from "@/shared/auth/session";
import { loadLegacyHelpers, loadScript } from "./bridge";

export type ModuleKind = "gw" | "scm";
export const MODULE_TAB: Record<ModuleKind, string> = { gw: "salaryModule", scm: "jntModule" };

export interface ModuleHandle {
  kind: ModuleKind;
  post: (data: unknown) => void;
}

const TOKEN_KEYS = new Set(["shelter_api_token"]);
const DOC_KEY_EVENTS = new Set(["keydown", "keyup", "keypress", "paste", "copy", "cut", "visibilitychange", "selectionchange"]);
// Jendela aplikasi yang sedang dipakai (Cari, dialog, laci, menu profil): tombol keyboard tidak diteruskan ke modul.
const DASH_OVERLAY = ".cmdk,.ui-dialog,.drawer,.user-dropdown,.notif-panel";
const FS_ON = new Set<string>();

function authFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const opts: RequestInit = Object.assign({}, init || {});
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  let same = false;
  try {
    same = new URL(url, location.href).origin === location.origin;
  } catch {
    /* URL tidak valid */
  }
  const token = sessionStore.token();
  if (same && token) {
    const h = new Headers(opts.headers || (typeof input !== "string" && !(input instanceof URL) ? input.headers : undefined) || {});
    if (!h.has("Authorization")) h.set("Authorization", "Bearer " + token);
    opts.headers = h;
  }
  const write = same && /^(POST|PUT|PATCH|DELETE)$/i.test(opts.method || "GET") && !/\/(xlsx\/|ai\/claude|module-names|module-bank-lookup|search)/.test(url || "");
  if (!write) return window.fetch(input, opts);
  saveState.begin();
  return window.fetch(input, opts).then(
    (r) => (saveState.end(r.ok || r.status === 409, r.ok ? "" : "HTTP " + r.status), r),
    (e) => (saveState.end(false, "Server tidak terjangkau"), Promise.reject(e)),
  );
}

const storageShim = (real: Storage) => ({
  getItem: (k: string) => (TOKEN_KEYS.has(k) ? "" : real.getItem(k)),
  setItem: (k: string, v: string) => (TOKEN_KEYS.has(k) ? undefined : real.setItem(k, v)),
  removeItem: (k: string) => (TOKEN_KEYS.has(k) ? undefined : real.removeItem(k)),
  key: (i: number) => real.key(i),
  get length() {
    return real.length;
  },
});

interface AuthSnapshot {
  user: () => unknown;
  perms: () => unknown;
}

function build(kind: ModuleKind, hostEl: HTMLElement, auth: AuthSnapshot) {
  const tab = MODULE_TAB[kind];
  const root = hostEl.shadowRoot || hostEl.attachShadow({ mode: "open" });
  const own: Record<PropertyKey, unknown> = {};
  const listeners: { message: ((ev: unknown) => void)[] } = { message: [] };
  const htmlEl = document.createElement("div");
  const bodyEl = document.createElement("div");
  htmlEl.className = "mod-html";
  htmlEl.dataset.ds = kind;
  bodyEl.className = "mod-body";
  htmlEl.appendChild(bodyEl);

  const visible = () => !hostEl.closest(".hidden") && hostEl.offsetParent !== null;
  /* Mode layar penuh modul (mis. "Mode periksa" SCM): kunci scroll halaman selama overlay terbuka. */
  const fsCheck = () => {
    if (bodyEl.querySelector(".fx") && visible()) FS_ON.add(tab);
    else FS_ON.delete(tab);
    document.body.classList.toggle("mod-fullscreen", FS_ON.size > 0);
  };
  new MutationObserver(fsCheck).observe(bodyEl, { childList: true, subtree: true });
  document.addEventListener("click", () => setTimeout(fsCheck, 0), true);

  /* Pendengar di dokumen utama melihat target = elemen host (Shadow DOM). Teruskan target asli di dalam modul. */
  const realTarget = (e: Event) =>
    new Proxy(e, {
      get(t: any, k) {
        if (k === "target") return (t.composedPath && t.composedPath()[0]) || t.target;
        const v = t[k];
        return typeof v === "function" ? v.bind(t) : v;
      },
    });
  const wrapKey = (fn: (e: Event) => unknown) => (e: Event) => {
    if (!visible()) return;
    const t = e.target as HTMLElement | null;
    if (t && t !== hostEl && t.closest && t.closest(DASH_OVERLAY)) return;
    if (document.querySelector(".cmdk")) return;
    return fn(realTarget(e));
  };

  const docShim: any = {
    getElementById: (id: string) => root.getElementById(id),
    querySelector: (s: string) => (s === "body" ? bodyEl : s === "html" ? htmlEl : root.querySelector(s)),
    querySelectorAll: (s: string) => root.querySelectorAll(s),
    getElementsByTagName: (t: string) => htmlEl.getElementsByTagName(t),
    getElementsByClassName: (c: string) => htmlEl.getElementsByClassName(c),
    createElement: (...a: [string, ElementCreationOptions?]) => document.createElement(...a),
    createElementNS: (ns: string, q: string) => document.createElementNS(ns, q),
    createTextNode: (t: string) => document.createTextNode(t),
    createDocumentFragment: () => document.createDocumentFragment(),
    createRange: () => document.createRange(),
    createTreeWalker: (r: Node, w?: number, f?: NodeFilter | null) => document.createTreeWalker(r, w, f),
    createEvent: (t: string) => document.createEvent(t),
    elementFromPoint: (x: number, y: number) => (root as any).elementFromPoint(x, y),
    execCommand: (...a: [string, boolean?, string?]) => document.execCommand(...a),
    write: () => {},
    addEventListener(type: string, fn: any, opt?: any) {
      if (DOC_KEY_EVENTS.has(type)) {
        const w = wrapKey(fn);
        fn.__mw = w;
        document.addEventListener(type, w, opt);
      } else htmlEl.addEventListener(type, fn, opt);
    },
    removeEventListener(type: string, fn: any, opt?: any) {
      if (DOC_KEY_EVENTS.has(type)) document.removeEventListener(type, fn.__mw || fn, opt);
      else htmlEl.removeEventListener(type, fn, opt);
    },
    dispatchEvent: (e: Event) => htmlEl.dispatchEvent(e),
    get activeElement() {
      return root.activeElement || document.activeElement;
    },
    get body() {
      return bodyEl;
    },
    get head() {
      return root;
    },
    get documentElement() {
      return htmlEl;
    },
    get readyState() {
      return "complete";
    },
    get visibilityState() {
      return document.visibilityState;
    },
    get hidden() {
      return document.hidden || !visible();
    },
    title: "",
    cookie: "",
    get fonts() {
      return document.fonts;
    },
  };
  const parentShim: any = {
    get currentUser() {
      return auth.user();
    },
    get currentPerms() {
      return auth.perms();
    },
    sessionStorage: storageShim(sessionStorage),
    postMessage(data: unknown) {
      window.dispatchEvent(new CustomEvent("module-message", { detail: { kind, tab, data } }));
    },
    location,
  };
  const winAdd = (type: string, fn: any, opt?: any) => {
    if (type === "message") listeners.message.push(fn);
    else window.addEventListener(type, type === "resize" || type === "scroll" ? fn : wrapKey(fn), opt);
  };
  const winRemove = (type: string, fn: any, opt?: any) => {
    if (type === "message") listeners.message = listeners.message.filter((x) => x !== fn);
    else window.removeEventListener(type, fn, opt);
  };
  const special: Record<string, unknown> = {
    document: docShim,
    parent: parentShim,
    top: parentShim,
    fetch: authFetch,
    sessionStorage: storageShim(sessionStorage),
    addEventListener: winAdd,
    removeEventListener: winRemove,
    print: () => window.print(),
  };
  const proxy: any = new Proxy(own, {
    has: (t, k) => k in t || k in special || k === "window" || k === "self" || k === "globalThis",
    get(t, k) {
      if (k === Symbol.unscopables) return undefined;
      if (k in t) return t[k];
      if (k === "window" || k === "self" || k === "globalThis") return proxy;
      if (typeof k === "string" && k in special) return special[k];
      const v = (window as any)[k];
      return typeof v === "function" && !/^[A-Z]/.test(String(k)) ? v.bind(window) : v;
    },
    set(t, k, v) {
      t[k] = v;
      return true;
    },
    deleteProperty(t, k) {
      delete t[k];
      return true;
    },
  });

  return {
    root,
    htmlEl,
    bodyEl,
    proxy,
    post(data: unknown) {
      const ev = { data, origin: location.origin, source: parentShim };
      listeners.message.forEach((fn) => {
        try {
          fn(ev);
        } catch (e) {
          console.warn(e);
        }
      });
    },
  };
}

const syncTheme = (el: HTMLElement) => (el.dataset.theme = document.body.dataset.theme === "dark" ? "dark" : "light");
const mounted = new Map<ModuleKind, Promise<ModuleHandle>>();

/** Pasang modul ke elemen host (sekali per halaman; pemanggilan berikutnya mengembalikan modul yang sama). */
export function mountModule(kind: ModuleKind, hostEl: HTMLElement, auth: AuthSnapshot): Promise<ModuleHandle> {
  const existing = mounted.get(kind);
  if (existing) return existing;
  const p = (async () => {
    await loadLegacyHelpers();
    const h = build(kind, hostEl, auth);
    const base = `/legacy/modules/${kind}`;
    const [markup, css] = await Promise.all([
      fetch(`${base}/markup.html`).then((r) => r.text()),
      fetch(`${base}/module.css`).then((r) => r.text()),
    ]);
    const style = document.createElement("style");
    style.textContent = css;
    h.root.innerHTML = "";
    h.root.appendChild(style);
    h.bodyEl.innerHTML = markup;
    h.root.appendChild(h.htmlEl);
    syncTheme(h.htmlEl);
    new MutationObserver(() => syncTheme(h.htmlEl)).observe(document.body, { attributes: true, attributeFilter: ["data-theme"] });
    const w = window as any;
    if (!w.__MOD || !w.__MOD[kind]) await loadScript(`${base}/module.js`);
    w.__MOD[kind].call(h.proxy, h.proxy);
    return { kind, post: h.post };
  })();
  mounted.set(kind, p);
  p.catch(() => mounted.delete(kind));
  return p;
}

export function getMountedModule(kind: ModuleKind): Promise<ModuleHandle> | undefined {
  return mounted.get(kind);
}
