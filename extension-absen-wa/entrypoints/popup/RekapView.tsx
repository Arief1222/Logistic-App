import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import '@/utils/rekap/ocrtable.js';
import '@/utils/rekap/permintaan.js';
import { requestRekapOcr, requestRekapSync } from '@/utils/messages';
import {
  ITEMS_KEY,
  SYNC_STATUS_KEY_PUBLIC,
  TABLES_KEY,
  VENDOR_KEY,
  countRekap,
  loadSyncStatus,
  markUnsynced,
  type RekapSyncStatus,
  type RekapTable,
} from '@/utils/rekap/store';
import { Section } from './components';

/* eslint-disable @typescript-eslint/no-explicit-any */
const G = globalThis as any;

const MAX_BYTES = 10 * 1024 * 1024;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

/** Fitur Rekap Permintaan di popup: ringkasan, buka panel di WhatsApp Web, dan seret & lepas gambar tabel kuota. */
export function RekapView() {
  const [counts, setCounts] = useState({ items: 0, tables: 0, unsynced: 0 });
  const [sync, setSync] = useState<RekapSyncStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [msg, setMsg] = useState('');
  const [out, setOut] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(() => {
    void countRekap().then(setCounts);
    void loadSyncStatus().then(setSync);
  }, []);

  useEffect(() => {
    refresh();
    const onChange = (changes: Record<string, unknown>) => {
      if (ITEMS_KEY in changes || TABLES_KEY in changes || SYNC_STATUS_KEY_PUBLIC in changes) refresh();
    };
    browser.storage.onChanged.addListener(onChange);
    return () => browser.storage.onChanged.removeListener(onChange);
  }, [refresh]);

  const openPanel = async () => {
    const tabs = await browser.tabs.query({ url: 'https://web.whatsapp.com/*' });
    const t = tabs[0];
    if (t?.id !== undefined) {
      await browser.tabs.update(t.id, { active: true });
      if (t.windowId !== undefined) await browser.windows.update(t.windowId, { focused: true });
      try {
        await browser.tabs.sendMessage(t.id, { type: 'REKAP_OPEN' });
      } catch {
        setMsg('Muat ulang tab WhatsApp Web (F5) supaya panel Rekap muncul.');
        return;
      }
      window.close();
    } else {
      await browser.tabs.create({ url: 'https://web.whatsapp.com/' });
    }
  };

  const readFiles = async (files: FileList | File[]) => {
    const imgs = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (!imgs.length) {
      setMsg('Yang dipilih bukan gambar. Pakai file PNG/JPG tabel kuota.');
      return;
    }
    setBusy(true);
    const lines: string[] = [];
    const stored = await browser.storage.local.get([TABLES_KEY, VENDOR_KEY]);
    const tables = (stored[TABLES_KEY] as Record<string, RekapTable>) || {};
    const vendor = typeof stored[VENDOR_KEY] === 'string' ? (stored[VENDOR_KEY] as string) : 'SHELTER';
    const added: string[] = [];
    for (const f of imgs) {
      if (f.size > MAX_BYTES) {
        lines.push(`${f.name}: lebih dari 10 MB.`);
        continue;
      }
      setMsg(`Membaca ${f.name} dengan PaddleOCR di server…`);
      const r = await requestRekapOcr(await blobToDataUrl(f));
      if (!r.ok || !r.res) {
        lines.push(`${f.name}: ${r.error || 'OCR gagal'}`);
        continue;
      }
      const waktu = f.lastModified ? new Date(f.lastModified) : new Date();
      const table = G.WARekapTable.parseTable(r.res.words, waktu);
      const rows = table.gateways.reduce((a: number, g: any) => a + g.blocks.reduce((b: number, bl: any) => b + bl.rows.length, 0), 0);
      if (!rows) {
        lines.push(`${f.name}: terbaca ${r.res.words.length} kata, tetapi tidak ada tabel kuota yang dikenali.`);
        continue;
      }
      const id = 'file|' + f.name + '|' + f.size + '|' + f.lastModified;
      tables[id] = { table, msgDate: waktu.toISOString(), chat: 'Unggahan popup' };
      added.push(id);
      lines.push(`${f.name}: ${table.gateways.length} gateway, ${rows} baris vendor.`);
    }
    if (added.length) {
      await browser.storage.local.set({ [TABLES_KEY]: tables });
      await markUnsynced([], added);
      const list = added.map((id) => tables[id]!);
      setOut(G.WARekapTable.buatRekapSemuaHari(list, vendor.split(',')));
      void requestRekapSync().then((st) => st && setSync(st));
    }
    setMsg(lines.join('\n'));
    setBusy(false);
    refresh();
  };

  const onDrag = (e: DragEvent<HTMLDivElement>, on: boolean) => {
    e.preventDefault();
    setDrag(on);
  };

  const when = sync?.at ? new Date(sync.at).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' }) : '';

  return (
    <>
      <Section title="Rekap Permintaan">
        <p className="hint hint--top">
          Permintaan PHL/MP dari chat dan tabel kuota di gambar direkap otomatis di WhatsApp Web (tombol <b>Rekap</b> di pojok
          kanan bawah), lalu dikirim ke dashboard: <b>Proyek → Absen WA → Rekap permintaan</b>.
        </p>
        <div className="rekap-stats">
          <div><b>{counts.items}</b><span>permintaan teks</span></div>
          <div><b>{counts.tables}</b><span>tabel kuota</span></div>
          <div><b>{counts.unsynced}</b><span>belum terkirim</span></div>
        </div>
        <p className={`hint ${sync && !sync.ok && sync.at ? '' : 'hint--ok'}`}>
          {sync ? `${sync.ok ? '✓' : '⚠'} ${sync.message}${when ? ` · ${when}` : ''}` : 'Memuat…'}
        </p>
        <div className="btn-row">
          <button type="button" className="btn btn--primary" onClick={() => void openPanel()}>
            Buka panel Rekap di WhatsApp
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => void requestRekapSync(true).then((st) => st && setSync(st))}
          >
            Kirim ulang
          </button>
        </div>
      </Section>

      <Section title="Baca gambar tabel kuota">
        <div
          className={`dropzone${drag ? ' is-drag' : ''}${busy ? ' is-busy' : ''}`}
          role="button"
          tabIndex={0}
          onClick={() => !busy && fileRef.current?.click()}
          onKeyDown={(e) => e.key === 'Enter' && !busy && fileRef.current?.click()}
          onDragEnter={(e) => onDrag(e, true)}
          onDragOver={(e) => onDrag(e, true)}
          onDragLeave={(e) => onDrag(e, false)}
          onDrop={(e) => {
            onDrag(e, false);
            if (!busy && e.dataTransfer.files.length) void readFiles(e.dataTransfer.files);
          }}
        >
          {busy ? 'Membaca…' : 'Seret & lepas gambar di sini, atau klik untuk memilih'}
          <small>Dibaca PaddleOCR di server Monitoring Center · maks. 10 MB</small>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => e.target.files && void readFiles(e.target.files)}
        />
        {msg && <p className="hint hint--top" style={{ whiteSpace: 'pre-line', marginTop: 8 }}>{msg}</p>}
        {out && <textarea className="rekap-out" readOnly value={out} onFocus={(e) => e.target.select()} />}
      </Section>
    </>
  );
}
