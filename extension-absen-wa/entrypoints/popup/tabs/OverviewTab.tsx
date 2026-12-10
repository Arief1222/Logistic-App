import { DateFilterSection } from '../DataFilterSection';
import { useState, type FormEvent } from 'react';
import type { BackendStatus } from '@/utils/backend/status';
import { updateConfig, type ExtensionConfig } from '@/utils/config-store';
import { logger } from '@/utils/logger';
import { requestBackendFlush, requestBackendPing } from '@/utils/messages';
import { clearMessageLog, type MessageLog } from '@/utils/status-store';
import type { StoredWaStatus } from '@/utils/whatsapp/types';
import { Badge, Section } from '../components';
import { describeWhatsApp, type BadgeInfo } from '../display';
import { ServerSection } from '../ServerSection';

type NavigableTab = 'photos' | 'texts' | 'others';

interface OverviewTabProps {
  status: StoredWaStatus | null;
  config: ExtensionConfig;
  log: MessageLog | null;
  backend: BackendStatus;
  isLive: boolean;
  activeChat: string | null;
  onNavigate: (tab: NavigableTab) => void;
}

function describeBackend(backend: BackendStatus): BadgeInfo {
  switch (backend.state) {
    case 'ok':
      return { label: 'Terhubung', tone: 'ok' };
    case 'offline':
      return { label: 'Offline', tone: 'error' };
    case 'unauthorized':
      return { label: 'Kunci ditolak', tone: 'error' };
    case 'not_configured':
      return { label: 'Belum diatur', tone: 'warn' };
    case 'unknown':
      return { label: 'Belum dicek', tone: 'muted' };
  }
}

function formatClock(timestamp: number | null): string {
  return timestamp ? new Date(timestamp).toLocaleTimeString('id-ID') : '—';
}

export function OverviewTab({
  status,
  config,
  log,
  backend,
  isLive,
  activeChat,
  onNavigate,
}: OverviewTabProps) {
  const [groupInput, setGroupInput] = useState(config.targetGroupName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pingResult, setPingResult] = useState<{ ok: boolean; message: string } | null>(null);

  const savedTarget = config.targetGroupName.trim();
  const inputDirty = groupInput.trim() !== savedTarget;
  const stats = log?.stats;
  const scan = status?.scan ?? null;
  const failedTotal =
    (stats?.photosFailed ?? 0) + (stats?.failed ?? 0) + (stats?.unrecognized ?? 0);

  const run = async (action: () => Promise<unknown>, failMessage: string) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      logger.error(failMessage, err);
      setError(failMessage);
    } finally {
      setBusy(false);
    }
  };

  const handleSave = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void run(
      () => updateConfig({ targetGroupName: groupInput.trim() }),
      'Gagal menyimpan grup.',
    );
  };

  const handleToggle = () => {
    void run(
      () => updateConfig({ monitoringEnabled: !config.monitoringEnabled }),
      'Gagal mengubah status monitoring.',
    );
  };

  const handleReset = () => {
    void run(() => clearMessageLog(), 'Gagal mengosongkan data.');
  };

  const handlePing = () => {
    setPingResult(null);
    void run(async () => {
      setPingResult(await requestBackendPing());
    }, 'Gagal menguji koneksi.');
  };

  const handleFlush = () => {
    void run(() => requestBackendFlush(), 'Gagal mengirim ulang antrian.');
  };

  const showOpenGroupHint =
    config.monitoringEnabled &&
    savedTarget.length > 0 &&
    isLive &&
    activeChat !== savedTarget;

  return (
    <>
      {error && <p className="error">{error}</p>}

      <Section title="Status">
        <div className="card">
          <div className="row">
            <span className="row__label">WhatsApp Web</span>
            <Badge info={describeWhatsApp(status, isLive)} />
          </div>
          <div className="row">
            <span className="row__label">Chat yang dibuka</span>
            <span className="row__value" title={activeChat ?? ''}>
              {activeChat ?? '—'}
            </span>
          </div>
          <div className="row">
            <span className="row__label">Koneksi server</span>
            <Badge info={describeBackend(backend)} />
          </div>
        </div>
      </Section>

      <ServerSection />

      <Section title="Grup yang dipantau">
        <form className="form" onSubmit={handleSave}>
          <input
            className="input"
            type="text"
            placeholder="Nama grup persis seperti di WhatsApp"
            value={groupInput}
            onChange={(event) => setGroupInput(event.target.value)}
            disabled={busy}
          />
          <div className="btn-row">
            <button
              type="button"
              className="btn"
              disabled={busy || !activeChat}
              onClick={() => {
                if (activeChat) setGroupInput(activeChat);
              }}
            >
              Pakai chat yang dibuka
            </button>
            <button
              type="submit"
              className="btn btn--primary"
              disabled={busy || !inputDirty}
            >
              Simpan
            </button>
          </div>
        </form>

        <button
          type="button"
          className={`btn btn--block btn--lg ${config.monitoringEnabled ? 'btn--danger' : 'btn--primary'}`}
          disabled={busy || (!config.monitoringEnabled && (!savedTarget || inputDirty))}
          onClick={handleToggle}
        >
          {config.monitoringEnabled ? '■  Stop Monitoring' : '▶  Start Monitoring'}
        </button>

        {showOpenGroupHint && (
          <p className="hint">
            Buka grup <strong>{savedTarget}</strong> di WhatsApp Web agar pesan terbaca.
          </p>
        )}
      </Section>
      <DateFilterSection config={config} status={status} />
      <Section title="Pengiriman ke server">
        <div className="card">
          <div className="row">
            <span className="row__label">Menunggu dikirim</span>
            <span className="row__value">{backend.pending}</span>
          </div>
          <div className="row">
            <span className="row__label">Terkirim (sesi ini)</span>
            <span className="row__value">{backend.sentThisSession}</span>
          </div>
          <div className="row">
            <span className="row__label">Ditolak server</span>
            <span className="row__value">{backend.rejected}</span>
          </div>
          <div className="row">
            <span className="row__label">Terakhir berhasil</span>
            <span className="row__value">{formatClock(backend.lastSuccessAt)}</span>
          </div>
        </div>

        {backend.lastError && backend.state !== 'ok' && (
          <p className="hint">{backend.lastError}</p>
        )}

        <div className="btn-row btn-row--spaced">
          <button type="button" className="btn" disabled={busy} onClick={handlePing}>
            Tes koneksi
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy || backend.pending === 0}
            onClick={handleFlush}
          >
            Kirim ulang sekarang
          </button>
        </div>

        {pingResult && (
          <p className={pingResult.ok ? 'notice' : 'error error--spaced'}>{pingResult.message}</p>
        )}
      </Section>

      <Section
        title="Hasil sesi ini"
        action={
          <button type="button" className="link-btn" disabled={busy} onClick={handleReset}>
            Kosongkan
          </button>
        }
      >
        <div className="stat-grid">
          <button type="button" className="stat" onClick={() => onNavigate('photos')}>
            <span className="stat__num">{stats?.photosReady ?? 0}</span>
            <span className="stat__label">Foto</span>
          </button>
          <button type="button" className="stat" onClick={() => onNavigate('texts')}>
            <span className="stat__num">{stats?.texts ?? 0}</span>
            <span className="stat__label">Teks</span>
          </button>
          <button type="button" className="stat" onClick={() => onNavigate('others')}>
            <span className="stat__num">{(stats?.documents ?? 0) + (stats?.others ?? 0)}</span>
            <span className="stat__label">Lainnya</span>
          </button>
          <button
            type="button"
            className={`stat${failedTotal > 0 ? ' stat--error' : ''}`}
            onClick={() => onNavigate('photos')}
          >
            <span className="stat__num">{failedTotal}</span>
            <span className="stat__label">Gagal</span>
          </button>
        </div>
      </Section>

      <details className="diag">
        <summary>Diagnostik teknis</summary>
        <dl className="meta-list">
          <dt>Kondisi</dt>
          <dd>{status?.state ?? '—'}</dd>
          <dt>Pesan di layar</dt>
          <dd>{scan?.totalElements ?? '—'}</dd>
          <dt>Format ID baru/lama</dt>
          <dd>{scan ? `${scan.newIdFormat} / ${scan.legacyIdFormat}` : '—'}</dd>
          <dt>Baru dirender</dt>
          <dd>{scan?.rendered ?? '—'}</dd>
          <dt>Dikosongkan WA</dt>
          <dd>{scan?.virtualized ?? '—'}</dd>
          <dt>Menunggu konfirmasi</dt>
          <dd>{scan?.waitingConfirm ?? '—'}</dd>
          <dt>Antrian foto</dt>
          <dd>{scan?.pendingMedia ?? '—'}</dd>
          <dt>Percobaan terakhir</dt>
          <dd>{formatClock(backend.lastAttemptAt)}</dd>
          <dt>Foto gagal</dt>
          <dd>{stats?.photosFailed ?? 0}</dd>
          <dt>Tidak dikenali</dt>
          <dd>{stats?.unrecognized ?? 0}</dd>
        </dl>
      </details>
    </>
  );
}