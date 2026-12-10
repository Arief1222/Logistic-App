import { useState } from 'react';
import type { ParsedMessage } from '@/utils/whatsapp/types';
import { CopyButton, EmptyState, WarningList } from '../components';
import { allWarnings, describeSender, displayText, messageTime } from '../display';

export function TextsTab({
  texts,
  showFullNumbers,
  onToggleNumbers,
}: {
  texts: ParsedMessage[];
  showFullNumbers: boolean;
  onToggleNumbers: (value: boolean) => void;
}) {
  const [query, setQuery] = useState('');

  if (texts.length === 0) {
    return (
      <EmptyState
        icon="💬"
        title="Belum ada pesan teks"
        description="Pesan teks seperti NIK, alamat, atau nomor rekening akan muncul di sini."
      />
    );
  }

  const keyword = query.trim().toLowerCase();
  const filtered = keyword
    ? texts.filter(
        (message) =>
          (message.text ?? '').toLowerCase().includes(keyword) ||
          describeSender(message).toLowerCase().includes(keyword),
      )
    : texts;

  return (
    <div>
      <div className="toolbar">
        <input
          className="input"
          type="search"
          placeholder="🔍  Cari teks atau nama pengirim…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <label className="toggle">
          <input
            type="checkbox"
            checked={showFullNumbers}
            onChange={(event) => onToggleNumbers(event.target.checked)}
          />
          Tampilkan angka lengkap (NIK / no rekening)
        </label>
      </div>

      {filtered.length === 0 ? (
        <EmptyState icon="🔍" title="Tidak ditemukan" description="Coba kata kunci lain." />
      ) : (
        <ul className="list">
          {filtered.map((message) => (
            <li key={message.key} className="item">
              <div className="item__head">
                <span className="item__sender">{describeSender(message)}</span>
                <span className="item__time">{messageTime(message)}</span>
              </div>
              <div className="item__text">
                {displayText(message.text ?? '', showFullNumbers)}
              </div>
              <WarningList warnings={allWarnings(message)} />
              <div className="item__foot">
                <span className="mono item__id">ID {message.messageId.slice(0, 12)}…</span>
                {message.text && <CopyButton text={message.text} />}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}