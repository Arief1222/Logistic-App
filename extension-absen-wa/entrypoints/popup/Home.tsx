import { useState } from 'react';

interface HomeProps {
  onOpenMonitor: () => void;
}

const WA_URL = 'https://web.whatsapp.com/*';

/** Menu awal: memilih fitur yang mau dipakai. */
function Home({ onOpenMonitor }: HomeProps) {
  const manifest = browser.runtime.getManifest();
  const [note, setNote] = useState('');

  /** Rekap Permintaan berjalan sebagai panel di halaman WhatsApp Web. */
  async function openRekap() {
    setNote('');
    const tabs = await browser.tabs.query({ url: WA_URL });
    if (tabs.length === 0) {
      setNote('Buka web.whatsapp.com dulu, lalu pilih menu ini lagi.');
      return;
    }
    const tab = tabs.find((t) => t.active) ?? tabs[0];
    if (!tab || tab.id === undefined) {
      setNote('Tab WhatsApp Web tidak ditemukan. Buka web.whatsapp.com dulu.');
      return;
    }
    const tabId = tab.id;
    try {
      await browser.tabs.sendMessage(tabId, { type: 'REKAP_OPEN' });
      await browser.tabs.update(tabId, { active: true });
      if (tab.windowId !== undefined) {
        await browser.windows.update(tab.windowId, { focused: true });
      }
      window.close();
    } catch {
      setNote('Panel belum siap. Muat ulang halaman WhatsApp Web, lalu coba lagi.');
    }
  }

  return (
    <div className="home">
      <header className="home__header">
        <h1 className="home__title">Absen WA · Monitoring Center</h1>
        <span className="app-header__version">v{manifest.version}</span>
      </header>
      <p className="home__lead">Pilih fitur yang ingin dipakai.</p>

      <button type="button" className="home-card" onClick={onOpenMonitor}>
        <span className="home-card__text">
          <span className="home-card__title">Monitor Absensi</span>
          <span className="home-card__desc">
            Pantau grup absen WhatsApp dan kirim foto/pesan ke dashboard Monitoring Center.
          </span>
        </span>
        <span className="home-card__chevron" aria-hidden="true">
          ›
        </span>
      </button>

      <button type="button" className="home-card" onClick={() => void openRekap()}>
        <span className="home-card__text">
          <span className="home-card__title">Rekap Permintaan</span>
          <span className="home-card__desc">
            Rekap otomatis permintaan PHL/MP dari chat dan tabel kuota di gambar (PaddleOCR). Jumlahnya ikut terkirim ke tab Rekap Permintaan di dashboard.
          </span>
        </span>
        <span className="home-card__chevron" aria-hidden="true">
          ›
        </span>
      </button>

      {note && <p className="home__note">{note}</p>}
    </div>
  );
}

export default Home;
