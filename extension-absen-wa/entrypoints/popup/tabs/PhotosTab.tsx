import { useState } from 'react';
import type { ParsedMessage } from '@/utils/whatsapp/types';
import { CopyButton, EmptyState, WarningList } from '../components';
import {
  allWarnings,
  describeSender,
  displayText,
  formatBytes,
  messageTime,
} from '../display';

type PhotoFilter = 'all' | 'ready' | 'failed';

const FILTERS: { id: PhotoFilter; label: string }[] = [
  { id: 'all', label: 'Semua' },
  { id: 'ready', label: 'Berhasil' },
  { id: 'failed', label: 'Gagal' },
];

function statusOf(photo: ParsedMessage): 'ready' | 'failed' | 'pending' {
  if (photo.media?.status === 'ready') return 'ready';
  if (photo.media?.status === 'failed') return 'failed';
  return 'pending';
}

function PhotoTile({
  photo,
  showFullNumbers,
  onOpen,
}: {
  photo: ParsedMessage;
  showFullNumbers: boolean;
  onOpen: () => void;
}) {
  const state = statusOf(photo);
  const preview = photo.media?.status === 'ready' ? photo.media.previewDataUrl : null;

  return (
    <button type="button" className="photo-tile" onClick={onOpen}>
      <div className="photo-tile__thumb">
        {preview ? (
          <img src={preview} alt="Foto absensi" />
        ) : (
          <span aria-hidden="true">{state === 'failed' ? '⚠️' : '⏳'}</span>
        )}
        <span className={`photo-tile__status photo-tile__status--${state}`} />
      </div>
      <div className="photo-tile__body">
        <div className="photo-tile__caption">
          {photo.text ? displayText(photo.text, showFullNumbers) : 'Tanpa caption'}
        </div>
        <div className="photo-tile__time">{photo.timeText ?? messageTime(photo)}</div>
      </div>
    </button>
  );
}

function PhotoDetail({
  photo,
  showFullNumbers,
  onBack,
}: {
  photo: ParsedMessage;
  showFullNumbers: boolean;
  onBack: () => void;
}) {
  const media = photo.media;

  return (
    <div className="detail">
      <button type="button" className="detail-back" onClick={onBack}>
        ← Kembali ke galeri
      </button>

      {media?.status === 'ready' && media.previewDataUrl ? (
        <img className="detail-image" src={media.previewDataUrl} alt="Foto absensi" />
      ) : (
        <div className="detail-placeholder">
          {media?.status === 'failed' ? (
            <>
              <span aria-hidden="true">⚠️</span>
              <strong>Foto gagal diambil</strong>
              <span>{media.reason}</span>
            </>
          ) : (
            <>
              <span aria-hidden="true">⏳</span>
              <strong>Foto sedang diproses</strong>
            </>
          )}
        </div>
      )}

      <p className="detail-caption">
        {photo.text ? displayText(photo.text, showFullNumbers) : <em>Tanpa caption</em>}
      </p>
      <p className="detail-sub">
        {describeSender(photo)} · {messageTime(photo)}
      </p>

      <WarningList warnings={allWarnings(photo)} />

      <dl className="meta-list">
        {media?.status === 'ready' && (
          <>
            <dt>Resolusi</dt>
            <dd>
              {media.width} × {media.height} px
            </dd>
            <dt>Ukuran</dt>
            <dd>
              {formatBytes(media.sizeBytes)} ·{' '}
              {media.mimeType.replace('image/', '').toUpperCase()}
            </dd>
            <dt>SHA-256</dt>
            <dd className="mono">
              {media.sha256.slice(0, 20)}… <CopyButton text={media.sha256} />
            </dd>
          </>
        )}
        <dt>Message ID</dt>
        <dd className="mono">{photo.messageId}</dd>
        <dt>Grup</dt>
        <dd>{photo.groupName ?? '—'}</dd>
      </dl>
    </div>
  );
}

export function PhotosTab({
  photos,
  showFullNumbers,
}: {
  photos: ParsedMessage[];
  showFullNumbers: boolean;
}) {
  const [filter, setFilter] = useState<PhotoFilter>('all');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const selected = photos.find((photo) => photo.key === selectedKey) ?? null;
  if (selected) {
    return (
      <PhotoDetail
        photo={selected}
        showFullNumbers={showFullNumbers}
        onBack={() => setSelectedKey(null)}
      />
    );
  }

  if (photos.length === 0) {
    return (
      <EmptyState
        icon="🖼️"
        title="Belum ada foto"
        description="Foto yang dikirim ke grup yang dipantau akan muncul di sini."
      />
    );
  }

  const filtered = photos.filter((photo) => {
    if (filter === 'all') return true;
    return statusOf(photo) === filter;
  });

  return (
    <div>
      <div className="chips">
        {FILTERS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`chip${filter === item.id ? ' is-active' : ''}`}
            onClick={() => setFilter(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <EmptyState icon="🔍" title="Tidak ada foto" description="Tidak ada foto dengan filter ini." />
      ) : (
        <div className="photo-grid">
          {filtered.map((photo) => (
            <PhotoTile
              key={photo.key}
              photo={photo}
              showFullNumbers={showFullNumbers}
              onOpen={() => setSelectedKey(photo.key)}
            />
          ))}
        </div>
      )}
    </div>
  );
}