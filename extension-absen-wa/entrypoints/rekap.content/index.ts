/**
 * Rekap Permintaan (dari WA Tools 1.0) — panel di WhatsApp Web.
 *
 * - Pesan permintaan PHL/MP di chat yang dibuka diurai otomatis (utils/rekap/permintaan.js).
 * - Gambar tabel kuota dibaca PaddleOCR di SERVER Monitoring Center (dulu Tesseract.js di browser), lalu diurai
 *   parser tabel yang sama (utils/rekap/ocrtable.js).
 * - Gambar juga bisa diseret & dilepas (drag & drop) atau ditempel (Ctrl+V) ke panel.
 * - Semua hasil disimpan di browser dan dikirim ke dashboard (tab Absen WA → Rekap permintaan).
 */
import '@/utils/rekap/ocrtable.js';
import '@/utils/rekap/permintaan.js';
import '@/utils/rekap/panel.css';
import { requestRekapOcr, requestRekapSync } from '@/utils/messages';
import {
  ITEMS_KEY,
  TABLES_KEY,
  VENDOR_KEY,
  loadSyncStatus,
  markUnsynced,
  type RekapItem,
  type RekapTable,
} from '@/utils/rekap/store';

/* eslint-disable @typescript-eslint/no-explicit-any */
const G = globalThis as any;
const TXT = () => G.WARekapText;
const TBL = () => G.WARekapTable;

const MAX_DROP_BYTES = 10 * 1024 * 1024;

export default defineContentScript({
  matches: ['https://web.whatsapp.com/*'],
  runAt: 'document_idle',

  async main(ctx) {
    let items: Record<string, RekapItem> = {};
    let tables: Record<string, RekapTable> = {};
    const smallImages: Record<string, { chat: string; waktu: string }> = {};
    let vendor = 'SHELTER';
    let lastOcrText = '';
    let busy = false;
    const queue: { id: string; dataUrl: () => Promise<string>; waktu: Date; chat: string }[] = [];
    let setStatus: (msg: string) => void = () => {};
    let openPanel: (() => void) | null = null;

    browser.runtime.onMessage.addListener((msg: any) => {
      if (msg && msg.type === 'REKAP_OPEN' && openPanel) openPanel();
      return undefined;
    });

    const stored = await browser.storage.local.get([ITEMS_KEY, TABLES_KEY, VENDOR_KEY]);
    items = (stored[ITEMS_KEY] as typeof items) || {};
    tables = (stored[TABLES_KEY] as typeof tables) || {};
    if (typeof stored[VENDOR_KEY] === 'string') vendor = stored[VENDOR_KEY] as string;

    const chatTitle = (): string => {
      const el = document.querySelector('#main header span[title]');
      return el ? el.getAttribute('title') || 'chat' : 'chat';
    };

    let syncTimer: ReturnType<typeof setTimeout> | null = null;
    function scheduleSync(): void {
      if (syncTimer) clearTimeout(syncTimer);
      syncTimer = setTimeout(() => {
        requestRekapSync()
          .then((st) => st && refreshInfo())
          .catch(() => {});
      }, 2500);
    }

    async function saveItems(newIds: string[]): Promise<void> {
      await browser.storage.local.set({ [ITEMS_KEY]: items });
      if (newIds.length) {
        await markUnsynced(newIds, []);
        scheduleSync();
      }
    }

    async function saveTable(id: string): Promise<void> {
      await browser.storage.local.set({ [TABLES_KEY]: tables });
      await markUnsynced([], [id]);
      scheduleSync();
    }

    /** Pindai pesan di layar: urai permintaan teks, antre gambar besar yang menyertai permintaan. */
    function scan(): number {
      const chat = chatTitle();
      const added: string[] = [];
      document.querySelectorAll('#main div.copyable-text[data-pre-plain-text]').forEach((el) => {
        const pre = el.getAttribute('data-pre-plain-text') || '';
        const waktu = TXT().waktuDariPrePlain(pre) as Date | null;
        if (!waktu) return;
        const span = el.querySelector('span.selectable-text') as HTMLElement | null;
        const teks = span ? span.innerText : '';
        const row = el.closest('[data-id]') || el.closest('[role="row"]') || el.parentElement;
        const img = row && (row.querySelector('img[src^="blob:"], img[src^="data:"]') as HTMLImageElement | null);
        const id = chat + '|' + pre + '|' + (teks || '').slice(0, 60);
        if (teks && !items[id]) {
          const r = TXT().parsePermintaan(teks, waktu, !!img);
          if (r) {
            const pengirim = (pre.match(/\]\s*(.*?):\s*$/) || [])[1] || '';
            items[id] = Object.assign(r, { chat, pengirim, waktuKirim: waktu.toISOString() });
            added.push(id);
          }
        }
        if (img && items[id] && !tables['img|' + id] && !smallImages[id]) {
          if (img.naturalWidth >= 800) enqueue('img|' + id, () => imgToDataUrl(img), waktu, chat);
          else smallImages[id] = { chat, waktu: waktu.toISOString() };
        }
      });
      if (added.length) void saveItems(added);
      return added.length;
    }

    async function imgToDataUrl(img: HTMLImageElement): Promise<string> {
      const blob = await (await fetch(img.src)).blob();
      return blobToDataUrl(blob);
    }

    function blobToDataUrl(blob: Blob): Promise<string> {
      return new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = reject;
        r.readAsDataURL(blob);
      });
    }

    function enqueue(id: string, dataUrl: () => Promise<string>, waktu: Date, chat: string): void {
      if (queue.some((q) => q.id === id)) return;
      queue.push({ id, dataUrl, waktu, chat });
      void runQueue();
    }

    async function runQueue(): Promise<void> {
      if (busy || !queue.length) return;
      busy = true;
      const job = queue.shift()!;
      try {
        setStatus('Membaca gambar dengan PaddleOCR di server…');
        const r = await requestRekapOcr(await job.dataUrl());
        if (!r.ok || !r.res) throw new Error(r.error || 'OCR gagal');
        lastOcrText = r.res.text || '';
        const table = TBL().parseTable(r.res.words, job.waktu);
        const rows = table.gateways.reduce((a: number, g: any) => a + g.blocks.reduce((b: number, bl: any) => b + bl.rows.length, 0), 0);
        if (rows > 0) {
          tables[job.id] = { table, msgDate: job.waktu.toISOString(), chat: job.chat };
          await saveTable(job.id);
          setStatus(`Gambar terbaca: ${table.gateways.length} gateway, ${rows} baris vendor.`);
        } else {
          setStatus(`Gambar dibaca (${r.res.words.length} kata, ${r.res.width}×${r.res.height}) tapi tidak ada tabel kuota yang dikenali. ` +
            'Tekan "Salin teks OCR" untuk melihat hasil bacanya.');
        }
      } catch (e: any) {
        setStatus('OCR gagal: ' + (e?.message || e));
      }
      busy = false;
      document.dispatchEvent(new CustomEvent('warekap-refresh'));
      void runQueue();
    }

    /** Gambar terbesar yang terlihat di layar (gambar yang dibuka besar di penampil WhatsApp). */
    function readVisibleImage(): void {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const list = Array.from(document.querySelectorAll('img[src^="blob:"]'))
        .map((el) => {
          const img = el as HTMLImageElement;
          const b = img.getBoundingClientRect();
          const w = Math.max(0, Math.min(b.right, vw) - Math.max(b.left, 0));
          const h = Math.max(0, Math.min(b.bottom, vh) - Math.max(b.top, 0));
          const cs = getComputedStyle(img);
          const hidden = cs.visibility === 'hidden' || cs.display === 'none' || parseFloat(cs.opacity) === 0;
          return { img, area: hidden ? 0 : w * h };
        })
        .filter((x) => x.area > 20000 && x.img.naturalWidth >= 300)
        .sort((a, b) => b.area - a.area || b.img.naturalWidth - a.img.naturalWidth);
      if (!list.length) {
        setStatus('Tidak ada gambar besar yang terlihat. Buka gambarnya, atau seret file gambar ke panel ini.');
        return;
      }
      const img = list[0]!.img;
      const id = 'viewer|' + img.naturalWidth + 'x' + img.naturalHeight + '|' + img.src.slice(-12);
      setStatus(`Membaca gambar terlihat (${img.naturalWidth}×${img.naturalHeight} px)…`);
      enqueue(id, () => imgToDataUrl(img), new Date(), chatTitle());
    }

    /** Drag & drop / tempel: file gambar dari komputer. */
    function readFiles(files: FileList | File[]): void {
      const imgs = Array.from(files).filter((f) => /^image\//.test(f.type));
      if (!imgs.length) {
        setStatus('Yang dilepas bukan gambar. Seret file PNG/JPG tabel kuota.');
        return;
      }
      imgs.forEach((f) => {
        if (f.size > MAX_DROP_BYTES) {
          setStatus(`${f.name}: lebih dari 10 MB.`);
          return;
        }
        const waktu = f.lastModified ? new Date(f.lastModified) : new Date();
        const id = 'file|' + f.name + '|' + f.size + '|' + f.lastModified;
        enqueue(id, () => blobToDataUrl(f), waktu, chatTitle());
      });
      setStatus(`${imgs.length} gambar diantre untuk dibaca…`);
    }

    let refreshInfo: () => void = () => {};

    function buildPanel(): void {
      const btn = document.createElement('button');
      btn.id = 'warekap-btn';
      btn.textContent = 'Rekap';
      btn.title = 'Rekap permintaan (bisa juga seret gambar tabel kuota ke tombol ini)';
      const panel = document.createElement('div');
      panel.id = 'warekap-panel';
      panel.innerHTML = `
      <div class="wr-head">
        <span class="wr-title">Rekap permintaan</span>
        <button class="wr-x" id="wr-close" aria-label="Tutup">×</button>
      </div>
      <div class="wr-grid">
        <label class="wr-field"><span>Tanggal</span><input type="date" id="wr-date"></label>
        <label class="wr-field"><span>Vendor dari gambar</span><input type="text" id="wr-vendor" placeholder="Semua vendor"></label>
      </div>
      <label class="wr-check wr-inline"><input type="checkbox" id="wr-alldays"> Kuota gambar: tampilkan semua hari</label>
      <div class="wr-meta" id="wr-info"></div>
      <textarea id="wr-out" spellcheck="false" placeholder="Rekap akan muncul di sini"></textarea>
      <div class="wr-drop" id="wr-drop">⇩ Seret &amp; lepas gambar tabel kuota di sini — atau tempel (Ctrl+V)</div>
      <div class="wr-status" id="wr-status"></div>
      <div class="wr-actions">
        <button class="wr-primary" id="wr-copy">Salin rekap</button>
        <button class="wr-secondary" id="wr-img">Baca gambar</button>
      </div>
      <details class="wr-more">
        <summary>Pengaturan</summary>
        <label class="wr-check"><input type="checkbox" id="wr-allchat"> Semua chat tersimpan</label>
        <div class="wr-sync" id="wr-sync"></div>
        <div class="wr-links">
          <button id="wr-refresh">Perbarui</button>
          <button id="wr-send">Kirim ulang ke dashboard</button>
          <button id="wr-dbg">Salin teks OCR</button>
          <button id="wr-clear">Hapus data</button>
        </div>
      </details>`;
      document.body.appendChild(panel);
      document.body.appendChild(btn);
      const $ = <T extends HTMLElement = HTMLInputElement>(id: string) => panel.querySelector('#' + id) as T;
      let edited = false;
      setStatus = (m) => {
        $('wr-status').textContent = m;
      };
      $('wr-date').value = TXT().ymd(new Date());
      $('wr-vendor').value = vendor;

      function render(force?: boolean): void {
        scan();
        panel.dataset.theme = document.body.classList.contains('dark') ? 'dark' : 'light';
        const chat = chatTitle();
        const all = $('wr-allchat').checked;
        const its = Object.values(items).filter((r) => all || r.chat === chat);
        const tbs = Object.values(tables).filter((t) => all || t.chat === chat);
        const date = $('wr-date').value;
        const out = TXT().rekapLengkap(its, tbs, date, vendor, $('wr-alldays').checked);
        if (force || !edited) {
          $<HTMLTextAreaElement>('wr-out').value = out;
          edited = false;
        }
        const small = Object.keys(smallImages).length;
        $('wr-info').textContent = `${its.length} permintaan teks · ${tbs.length} gambar terbaca${all ? ' · semua chat' : ''}` +
          (small && !tbs.length ? ' · buka gambarnya lalu tekan "Baca gambar"' : '');
        void refreshInfo();
      }

      refreshInfo = () => {
        loadSyncStatus()
          .then((st) => {
            const when = st.at ? new Date(st.at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) : '';
            $('wr-sync').textContent = (st.ok ? '✓ ' : '⚠ ') + st.message + (when ? ` (${when})` : '');
          })
          .catch(() => {});
      };

      btn.onclick = () => {
        panel.classList.toggle('open');
        render();
      };
      openPanel = () => {
        panel.classList.add('open');
        render(true);
      };
      $('wr-close').onclick = () => panel.classList.remove('open');
      $('wr-date').onchange = () => render(true);
      $('wr-allchat').onchange = () => render(true);
      $('wr-alldays').onchange = () => render(true);
      $('wr-out').oninput = () => {
        edited = true;
      };
      $('wr-refresh').onclick = () => render(true);
      $('wr-img').onclick = readVisibleImage;
      $('wr-dbg').onclick = () => {
        void navigator.clipboard.writeText(lastOcrText || '(belum ada hasil OCR)');
        setStatus('Teks OCR terakhir disalin.');
      };
      $('wr-send').onclick = () => {
        setStatus('Mengirim ulang ke dashboard…');
        requestRekapSync(true)
          .then((st) => {
            setStatus(st ? st.message : 'Tidak ada respons.');
            refreshInfo();
          })
          .catch((e) => setStatus(String(e)));
      };
      $('wr-vendor').onchange = () => {
        vendor = $('wr-vendor').value;
        void browser.storage.local.set({ [VENDOR_KEY]: vendor });
        render(true);
      };
      $('wr-clear').onclick = () => {
        if (!confirm('Hapus data rekap di browser ini? Data yang sudah terkirim ke dashboard tetap ada.')) return;
        items = {};
        tables = {};
        Object.keys(smallImages).forEach((k) => delete smallImages[k]);
        void browser.storage.local.set({ [ITEMS_KEY]: items, [TABLES_KEY]: tables });
        setStatus('');
        render(true);
      };
      $('wr-copy').onclick = () => {
        void navigator.clipboard.writeText($<HTMLTextAreaElement>('wr-out').value);
        $('wr-copy').textContent = 'Tersalin';
        setTimeout(() => ($('wr-copy').textContent = 'Salin rekap'), 1200);
      };
      document.addEventListener('warekap-refresh', () => render());

      // ---- Drag & drop + tempel gambar
      const drop = $('wr-drop');
      const over = (e: DragEvent) => {
        if (!e.dataTransfer || !Array.from(e.dataTransfer.types).includes('Files')) return;
        e.preventDefault();
        e.stopPropagation();
        panel.classList.add('wr-dragging');
      };
      const leave = () => panel.classList.remove('wr-dragging');
      const dropped = (e: DragEvent) => {
        if (!e.dataTransfer || !e.dataTransfer.files.length) return;
        e.preventDefault();
        e.stopPropagation();
        leave();
        panel.classList.add('open');
        readFiles(e.dataTransfer.files);
      };
      [panel, btn].forEach((el: HTMLElement) => {
        el.addEventListener('dragenter', over as EventListener);
        el.addEventListener('dragover', over as EventListener);
        el.addEventListener('dragleave', leave);
        el.addEventListener('drop', dropped as EventListener);
      });
      drop.onclick = () => {
        const inp = document.createElement('input');
        inp.type = 'file';
        inp.accept = 'image/*';
        inp.multiple = true;
        inp.onchange = () => inp.files && readFiles(inp.files);
        inp.click();
      };
      panel.addEventListener('paste', (e) => {
        const files = Array.from(e.clipboardData?.files || []);
        if (files.length) {
          e.preventDefault();
          readFiles(files);
        }
      });

      const mo = new MutationObserver(() => {
        clearTimeout((mo as any)._t);
        (mo as any)._t = setTimeout(() => {
          if (scan() && panel.classList.contains('open')) render();
        }, 600);
      });
      mo.observe(document.body, { childList: true, subtree: true });
      ctx.onInvalidated(() => {
        mo.disconnect();
        panel.remove();
        btn.remove();
      });
    }

    const wait = ctx.setInterval(() => {
      if (document.querySelector('#app')) {
        clearInterval(wait);
        buildPanel();
      }
    }, 1000);
  },
});
