import { useEffect, useState, type FormEvent } from 'react';
import {
  clearBackendConfig,
  getBackendConfig,
  isInsecure,
  normalizeBaseUrl,
  originPattern,
  parseConnectCode,
  saveBackendConfig,
  watchBackendConfig,
  type BackendConfig,
} from '@/utils/backend/config';
import { logger } from '@/utils/logger';
import { requestBackendPing } from '@/utils/messages';
import { Section } from './components';

/** Alamat dashboard Monitoring Center + kunci extension (dibuat di dashboard: tab Absen WA → Kunci extension).
 *  Paling mudah: tempel "kode sambung" (alamat + kunci sekaligus) yang disalin dari dashboard. */
export function ServerSection() {
  const [saved, setSaved] = useState<BackendConfig | null>(null);
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const [code, setCode] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    void getBackendConfig().then((config) => {
      setSaved(config);
      setUrl(config?.baseUrl ?? '');
      setEditing(!config);
    });
    return watchBackendConfig(setSaved);
  }, []);

  /** Tempel kode sambung → alamat & kunci terisi otomatis. */
  const applyCode = (value: string) => {
    setCode(value);
    const parsed = parseConnectCode(value);
    if (parsed) {
      setUrl(parsed.baseUrl);
      setKey(parsed.apiKey);
      setResult({ ok: true, message: 'Kode sambung terbaca: alamat server & kunci sudah terisi. Klik "Simpan & tes".' });
    } else if (value.trim()) {
      setResult({ ok: false, message: 'Kode sambung tidak dikenali. Salin ulang dari dashboard (tab Absen WA → Kunci extension).' });
    } else {
      setResult(null);
    }
  };

  const handleSave = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setResult(null);
    // Kode sambung yang ditempel di kotak alamat juga diterima.
    const fromUrlBox = parseConnectCode(url);
    const baseUrl = fromUrlBox?.baseUrl ?? normalizeBaseUrl(url);
    const apiKey = fromUrlBox?.apiKey || key.trim() || saved?.apiKey || '';
    if (!baseUrl) {
      setResult({ ok: false, message: 'Alamat server tidak valid. Contoh: https://absen.perusahaan.id' });
      return;
    }
    if (!apiKey.startsWith('shwa_')) {
      setResult({ ok: false, message: 'Kunci extension harus diawali "shwa_". Buat di dashboard: tab Absen WA → Kunci extension.' });
      return;
    }
    // Izin harus diminta langsung dari klik pengguna (sebelum await lain).
    const permission = browser.permissions.request({ origins: [originPattern(baseUrl)] });
    setBusy(true);
    void (async () => {
      try {
        if (!(await permission)) {
          setResult({ ok: false, message: 'Izin akses ke server ditolak. Tanpa izin, data tidak bisa dikirim.' });
          return;
        }
        await saveBackendConfig({ baseUrl, apiKey });
        setKey('');
        setCode('');
        setEditing(false);
        setResult(await requestBackendPing());
      } catch (error) {
        logger.error('Gagal menyimpan server:', error);
        setResult({ ok: false, message: 'Gagal menyimpan pengaturan server.' });
      } finally {
        setBusy(false);
      }
    })();
  };

  const handleForget = () => {
    if (!window.confirm('Hapus alamat server & kunci dari extension ini?')) return;
    void clearBackendConfig().then(() => {
      setEditing(true);
      setResult(null);
    });
  };

  return (
    <Section title="Server dashboard">
      {!editing && saved ? (
        <div className="card">
          <div className="row">
            <span className="row__label">Alamat</span>
            <span className="row__value" title={saved.baseUrl}>
              {saved.baseUrl}
            </span>
          </div>
          <div className="row">
            <span className="row__label">Kunci</span>
            <span className="row__value">{saved.apiKey.slice(0, 10)}…</span>
          </div>
          <div className="btn-row btn-row--spaced">
            <button type="button" className="btn" disabled={busy} onClick={() => setEditing(true)}>
              Ubah
            </button>
            <button type="button" className="btn" disabled={busy} onClick={handleForget}>
              Hapus
            </button>
          </div>
        </div>
      ) : (
        <form className="form" onSubmit={handleSave}>
          <label className="hint" htmlFor="connect-code">
            Tempel <b>kode sambung</b> dari dashboard (Absen WA → Kunci extension → Salin kode sambung):
          </label>
          <input
            id="connect-code"
            className="input"
            type="text"
            autoComplete="off"
            spellCheck={false}
            placeholder="MCWA1.…"
            value={code}
            onChange={(event) => applyCode(event.target.value)}
            disabled={busy}
          />
          <p className="hint">atau isi manual:</p>
          <input
            className="input"
            type="text"
            placeholder="Alamat server, mis. https://absen.perusahaan.id"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            disabled={busy}
          />
          <input
            className="input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder={saved ? 'Kunci baru (kosongkan = tetap)' : 'Kunci extension (shwa_…)'}
            value={key}
            onChange={(event) => setKey(event.target.value)}
            disabled={busy}
          />
          <div className="btn-row">
            {saved && (
              <button type="button" className="btn" disabled={busy} onClick={() => setEditing(false)}>
                Batal
              </button>
            )}
            <button type="submit" className="btn btn--primary" disabled={busy || !url.trim()}>
              Simpan &amp; tes
            </button>
          </div>
          {normalizeBaseUrl(url) && isInsecure(normalizeBaseUrl(url) as string) && (
            <p className="hint">⚠️ Alamat http (bukan https) di luar jaringan lokal: kunci & foto terkirim tanpa enkripsi.</p>
          )}
        </form>
      )}
      {result && <p className={result.ok ? 'notice' : 'error error--spaced'}>{result.message}</p>}
    </Section>
  );
}
