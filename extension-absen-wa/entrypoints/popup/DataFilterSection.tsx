import { useState, type FormEvent } from 'react';
import { updateConfig, type ExtensionConfig } from '@/utils/config-store';
import { logger } from '@/utils/logger';
import { isoDateFromToday, toIsoDate, type DateOrderSetting } from '@/utils/whatsapp/date';
import type { StoredWaStatus } from '@/utils/whatsapp/types';
import { Section } from './components';

const ORDER_LABELS: Record<DateOrderSetting, string> = {
  auto: 'Otomatis (disarankan)',
  mdy: 'Bulan/Tanggal, mis. 11/26/2026',
  dmy: 'Tanggal/Bulan, mis. 26/11/2026',
};

const ORDER_OPTIONS: DateOrderSetting[] = ['auto', 'mdy', 'dmy'];

interface Preset {
  label: string;
  range: () => { since: string; until: string };
}

const PRESETS: Preset[] = [
  { label: 'Hari ini', range: () => ({ since: isoDateFromToday(0), until: isoDateFromToday(0) }) },
  { label: 'Kemarin', range: () => ({ since: isoDateFromToday(-1), until: isoDateFromToday(-1) }) },
  { label: '7 hari terakhir', range: () => ({ since: isoDateFromToday(-6), until: isoDateFromToday(0) }) },
  {
    label: 'Bulan ini',
    range: () => {
      const now = new Date();
      return {
        since: toIsoDate(new Date(now.getFullYear(), now.getMonth(), 1)),
        until: isoDateFromToday(0),
      };
    },
  },
];

function formatIndonesianDate(isoDate: string): string {
  return new Date(`${isoDate}T00:00:00`).toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export function describeRange(since: string, until: string): string {
  if (since && until) {
    return since === until
      ? `Hanya pesan tanggal ${formatIndonesianDate(since)}.`
      : `Pesan ${formatIndonesianDate(since)} s.d. ${formatIndonesianDate(until)}.`;
  }
  if (since) return `Pesan sejak ${formatIndonesianDate(since)}.`;
  if (until) return `Pesan sampai ${formatIndonesianDate(until)}.`;
  return 'Tanpa filter: semua pesan yang terlihat akan diambil.';
}

function describeDetectedOrder(order: 'mdy' | 'dmy' | null | undefined): string {
  if (order === 'mdy') return 'Bulan/Tanggal';
  if (order === 'dmy') return 'Tanggal/Bulan';
  return 'belum diketahui';
}

export function DateFilterSection({
  config,
  status,
}: {
  config: ExtensionConfig;
  status: StoredWaStatus | null;
}) {
  const [sinceInput, setSinceInput] = useState(config.sinceDate);
  const [untilInput, setUntilInput] = useState(config.untilDate);
  const [orderInput, setOrderInput] = useState<DateOrderSetting>(config.dateOrder);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const today = toIsoDate(new Date());
  const scan = status?.scan ?? null;
  const filterActive = Boolean(config.sinceDate || config.untilDate);
  const dirty =
    sinceInput !== config.sinceDate ||
    untilInput !== config.untilDate ||
    orderInput !== config.dateOrder;

  const save = async (patch: Partial<ExtensionConfig>) => {
    if (patch.sinceDate && patch.untilDate && patch.sinceDate > patch.untilDate) {
      setError('Tanggal "Dari" tidak boleh setelah tanggal "Sampai".');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await updateConfig(patch);
    } catch (err) {
      logger.error('Gagal menyimpan filter tanggal:', err);
      setError('Gagal menyimpan filter tanggal.');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void save({ sinceDate: sinceInput, untilDate: untilInput, dateOrder: orderInput });
  };

  const handlePreset = (preset: Preset) => {
    const { since, until } = preset.range();
    setSinceInput(since);
    setUntilInput(until);
    void save({ sinceDate: since, untilDate: until, dateOrder: orderInput });
  };

  const handleClear = () => {
    setSinceInput('');
    setUntilInput('');
    void save({ sinceDate: '', untilDate: '' });
  };

  return (
    <Section title="Filter tanggal">
      {error && <p className="error">{error}</p>}

      <div className="chips">
        {PRESETS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            className="chip"
            disabled={busy}
            onClick={() => handlePreset(preset)}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <form className="form" onSubmit={handleSubmit}>
        <div className="btn-row">
          <div className="form">
            <label className="field-label" htmlFor="since-date">
              Dari tanggal
            </label>
            <input
              id="since-date"
              className="input"
              type="date"
              value={sinceInput}
              max={untilInput || today}
              onChange={(event) => setSinceInput(event.target.value)}
              disabled={busy}
            />
          </div>
          <div className="form">
            <label className="field-label" htmlFor="until-date">
              Sampai tanggal
            </label>
            <input
              id="until-date"
              className="input"
              type="date"
              value={untilInput}
              min={sinceInput || undefined}
              max={today}
              onChange={(event) => setUntilInput(event.target.value)}
              disabled={busy}
            />
          </div>
        </div>

        <label className="field-label" htmlFor="date-order">
          Format tanggal di WhatsApp
        </label>
        <select
          id="date-order"
          className="input"
          value={orderInput}
          onChange={(event) => setOrderInput(event.target.value as DateOrderSetting)}
          disabled={busy}
        >
          {ORDER_OPTIONS.map((option) => (
            <option key={option} value={option}>
              {ORDER_LABELS[option]}
            </option>
          ))}
        </select>

        <div className="btn-row">
          <button
            type="button"
            className="btn"
            disabled={busy || !filterActive}
            onClick={handleClear}
          >
            Hapus filter
          </button>
          <button type="submit" className="btn btn--primary" disabled={busy || !dirty}>
            Simpan
          </button>
        </div>
      </form>

      <p className="hint hint--info">
        <strong>{filterActive ? 'Aktif: ' : ''}</strong>
        {describeRange(config.sinceDate, config.untilDate)}
        {scan && (
          <>
            <br />
            Dilewati: {scan.skippedBeforeDate ?? 0} pesan · Pemisah tanggal terdeteksi:{' '}
            {scan.daySeparators ?? 0}
            {scan.separatorSample ? ` (contoh: "${scan.separatorSample}")` : ''} · Format:{' '}
            {describeDetectedOrder(scan.dateOrder)}
          </>
        )}
      </p>
    </Section>
  );
}